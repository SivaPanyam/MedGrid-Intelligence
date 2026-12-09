import type Database from 'better-sqlite3';
import { Router } from 'express';
import type { InventoryBatch, SimulationOverrides } from '../../src/types/supply';
import { type AuthenticatedRequest, authenticateRequest, requirePermission } from '../auth';
import { appendAuditLog, loadPersistedState, setKvJson, upsertBatch } from '../db/database';
import { DEFAULT_SIMULATION_OVERRIDES } from '../db/seed';
import { makeId, nowStamp } from './routeUtils';
import {
  BatchHoldsSchema,
  ClinicalSubstitutesSchema,
  ClinicalTierSchema,
  DispenseSchema,
  ExpiryActionSchema,
  VerifyCountSchema,
} from './schemas';

export function createInventoryRouter(db: Database.Database): Router {
  const router = Router();

  // Expiry action ladder step
  router.post(
    '/expiry/:batchId/action',
    authenticateRequest,
    requirePermission('expiry_action'),
    (req: AuthenticatedRequest, res) => {
      const parsed = ExpiryActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid expiry action payload.' });
        return;
      }
      const batchId = String(req.params.batchId);
      const persisted = loadPersistedState(db);
      const nextResolved = {
        ...persisted.resolvedExpiryBatches,
        [batchId]: parsed.data.actionLabel,
      };
      setKvJson(db, 'resolved_expiry', nextResolved);
      appendAuditLog(db, {
        id: makeId('aud'),
        timestamp: nowStamp(),
        actor: req.user!.displayName,
        role: req.user!.role,
        action: 'EXPIRY_ACTION_RECORDED',
        entityRef: batchId,
        detail: `Recorded expiry ladder step: ${parsed.data.actionLabel}.`,
      });
      res.json({ ok: true, resolvedExpiryBatches: nextResolved });
    }
  );

  // Clinical governance: Tier change (CMO/Admin only!)
  router.post(
    '/clinical/tier',
    authenticateRequest,
    requirePermission('clinical_governance'),
    (req: AuthenticatedRequest, res) => {
      const parsed = ClinicalTierSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid tier change payload.' });
        return;
      }
      const persisted = loadPersistedState(db);
      const base = persisted.overrides ?? DEFAULT_SIMULATION_OVERRIDES;
      const nextOverrides: SimulationOverrides = {
        ...base,
        medicineXTier: parsed.data.medicineId === 'med-x' ? parsed.data.tier : base.medicineXTier,
        medicineTierOverrides: {
          ...base.medicineTierOverrides,
          [parsed.data.medicineId]: parsed.data.tier,
        },
      };
      setKvJson(db, 'overrides', nextOverrides);
      appendAuditLog(db, {
        id: makeId('aud'),
        timestamp: nowStamp(),
        actor: req.user!.displayName,
        role: req.user!.role,
        action: 'CLINICAL_TIER_UPDATED',
        entityRef: parsed.data.medicineId,
        detail: `Updated criticality tier to Tier ${parsed.data.tier}.`,
      });
      res.json({ ok: true, overrides: nextOverrides });
    }
  );

  // Clinical governance: Substitutes update (CMO/Admin only!)
  router.post(
    '/clinical/substitutes',
    authenticateRequest,
    requirePermission('clinical_governance'),
    (req: AuthenticatedRequest, res) => {
      const parsed = ClinicalSubstitutesSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid substitutes payload.' });
        return;
      }
      const persisted = loadPersistedState(db);
      const base = persisted.overrides ?? DEFAULT_SIMULATION_OVERRIDES;
      const nextOverrides: SimulationOverrides = {
        ...base,
        medicineSubstituteOverrides: {
          ...base.medicineSubstituteOverrides,
          [parsed.data.medicineId]: parsed.data.substitutes,
        },
      };
      setKvJson(db, 'overrides', nextOverrides);
      appendAuditLog(db, {
        id: makeId('aud'),
        timestamp: nowStamp(),
        actor: req.user!.displayName,
        role: req.user!.role,
        action: 'SUBSTITUTES_UPDATED',
        entityRef: parsed.data.medicineId,
        detail: `Updated approved therapeutic alternatives (${parsed.data.substitutes.length} items).`,
      });
      res.json({ ok: true, overrides: nextOverrides });
    }
  );

  // Update batch holds / shareability
  router.post(
    '/batches/:id/holds',
    authenticateRequest,
    requirePermission('verify_count'),
    (req: AuthenticatedRequest, res) => {
      const parsed = BatchHoldsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid batch holds payload.' });
        return;
      }
      const batchId = String(req.params.id);
      const persisted = loadPersistedState(db);
      const target = persisted.batches.find((b) => b.id === batchId);
      if (!target) {
        res.status(404).json({ error: `Batch '${batchId}' not found.` });
        return;
      }
      const updated: InventoryBatch = {
        ...target,
        quarantinedQty: Math.min(target.quantity, parsed.data.quarantinedQty),
        reservedQty: Math.min(
          Math.max(0, target.quantity - parsed.data.quarantinedQty),
          parsed.data.reservedQty
        ),
        shareable: parsed.data.shareable,
      };
      upsertBatch(db, updated);
      appendAuditLog(db, {
        id: makeId('aud'),
        timestamp: nowStamp(),
        actor: req.user!.displayName,
        role: req.user!.role,
        action: 'BATCH_HOLDS_UPDATED',
        entityRef: updated.batchNo,
        detail: `Updated holds: quarantined=${updated.quarantinedQty}, reserved=${updated.reservedQty}, shareable=${updated.shareable}.`,
      });
      res.json({ ok: true, batch: updated });
    }
  );

  // FEFO dispense
  router.post(
    '/batches/dispense',
    authenticateRequest,
    requirePermission('verify_count'),
    (req: AuthenticatedRequest, res) => {
      const parsed = DispenseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid dispense payload.' });
        return;
      }
      const { facilityId, medicineId, qty } = parsed.data;
      const persisted = loadPersistedState(db);
      const facBatches = persisted.batches
        .filter((b) => b.facilityId === facilityId && b.medicineId === medicineId)
        .sort((a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow);
      let remaining = qty;
      const tx = db.transaction(() => {
        for (const b of facBatches) {
          if (remaining <= 0) break;
          const usable = Math.max(0, b.quantity - b.quarantinedQty - b.reservedQty);
          const take = Math.min(usable, remaining);
          if (take > 0) {
            remaining -= take;
            upsertBatch(db, { ...b, quantity: b.quantity - take });
          }
        }
        appendAuditLog(db, {
          id: makeId('aud'),
          timestamp: nowStamp(),
          actor: req.user!.displayName,
          role: req.user!.role,
          action: 'FEFO_DISPENSE',
          entityRef: `${facilityId} · ${medicineId}`,
          detail: `Dispensed ${qty - remaining} units using FEFO priority.`,
        });
      });
      tx();
      res.json({ ok: true, dispensed: qty - remaining });
    }
  );

  // Verify physical count (updates batch quality metrics so confidence rises >=70%)
  router.post(
    '/batches/verify-count',
    authenticateRequest,
    requirePermission('verify_count'),
    (req: AuthenticatedRequest, res) => {
      const parsed = VerifyCountSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid count verification payload.' });
        return;
      }
      const { facilityId, medicineId, countedQty, expiryDays, batchNo, channel } = parsed.data;
      const persisted = loadPersistedState(db);
      const existing = persisted.batches.find(
        (b) => b.facilityId === facilityId && b.medicineId === medicineId
      );
      const stamp = nowStamp();

      const batchSource: InventoryBatch['source'] =
        channel === 'Weekly SMS'
          ? 'Offline SMS'
          : channel === 'API Sync'
            ? 'API Sync'
            : 'Mobile Count';

      const updated: InventoryBatch = existing
        ? {
            ...existing,
            quantity: countedQty,
            expiryDaysFromNow: expiryDays,
            batchNo: batchNo || existing.batchNo,
            lastUpdatedDaysAgo: 0,
            recordedVsCountedMismatchPct: 0,
            missingBatchMetadata: false,
            dispensingLogGapDays: 0,
            source: batchSource,
          }
        : {
            id: makeId('bat-vc'),
            facilityId,
            medicineId,
            batchNo: batchNo || `VER-${Date.now().toString().slice(-4)}`,
            quantity: countedQty,
            quarantinedQty: 0,
            reservedQty: 0,
            expiryDaysFromNow: expiryDays,
            shelfLifeTotalDays: 365,
            lastUpdatedDaysAgo: 0,
            recordedVsCountedMismatchPct: 0,
            missingBatchMetadata: false,
            dispensingLogGapDays: 0,
            source: batchSource,
            shareable: true,
          };

      const tx = db.transaction(() => {
        upsertBatch(db, updated);
        appendAuditLog(db, {
          id: makeId('aud'),
          timestamp: stamp,
          actor: req.user!.displayName,
          role: req.user!.role,
          action: 'PHYSICAL_COUNT_VERIFIED',
          entityRef: `${facilityId} · ${medicineId}`,
          detail: `Verified physical count ${countedQty} units (${expiryDays}d expiry); data confidence restored.`,
        });
      });
      tx();
      res.json({ ok: true, batch: updated });
    }
  );

  return router;
}
