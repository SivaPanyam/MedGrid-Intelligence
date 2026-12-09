import type Database from 'better-sqlite3';
import { Router } from 'express';
import type { InventoryBatch } from '../../src/types/supply';
import { type AuthenticatedRequest, authenticateRequest, requirePermission } from '../auth';
import {
  appendAuditLog,
  loadPersistedState,
  upsertBatch,
  upsertConsumptionPoints,
} from '../db/database';
import { makeId, nowStamp } from './routeUtils';
import { ImportBatchesSchema, ImportConsumptionSchema, OfflineSyncSchema } from './schemas';

export function createImportSyncRouter(db: Database.Database): Router {
  const router = Router();

  // Validated Batches CSV / FHIR import
  router.post(
    '/import/batches',
    authenticateRequest,
    requirePermission('data_import'),
    (req: AuthenticatedRequest, res) => {
      const parsed = ImportBatchesSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: 'Invalid batch import payload.', details: parsed.error.flatten() });
        return;
      }
      const persisted = loadPersistedState(db);
      const facSet = new Set(persisted.facilities.map((f) => f.id));
      const medSet = new Set(persisted.medicines.map((m) => m.id));
      const invalidRows: string[] = [];

      parsed.data.rows.forEach((r, idx) => {
        if (!facSet.has(r.facilityId))
          invalidRows.push(`Row ${idx + 1}: unknown facility '${r.facilityId}'`);
        if (!medSet.has(r.medicineId))
          invalidRows.push(`Row ${idx + 1}: unknown medicine '${r.medicineId}'`);
      });
      if (invalidRows.length > 0) {
        res.status(400).json({ error: 'Import contains unknown references.', invalidRows });
        return;
      }

      const stamp = nowStamp();
      const tx = db.transaction(() => {
        for (const r of parsed.data.rows) {
          const existing = persisted.batches.find(
            (b) =>
              b.facilityId === r.facilityId &&
              b.medicineId === r.medicineId &&
              b.batchNo === r.batchNo
          );
          const batch: InventoryBatch = {
            id: existing?.id || makeId('bat-imp'),
            facilityId: r.facilityId,
            medicineId: r.medicineId,
            batchNo: r.batchNo,
            quantity: r.quantity,
            quarantinedQty: r.quarantinedQty,
            reservedQty: r.reservedQty,
            expiryDaysFromNow: r.expiryDaysFromNow,
            shelfLifeTotalDays: r.shelfLifeTotalDays,
            lastUpdatedDaysAgo: r.lastUpdatedDaysAgo,
            recordedVsCountedMismatchPct: r.recordedVsCountedMismatchPct,
            missingBatchMetadata: r.missingBatchMetadata ?? false,
            dispensingLogGapDays: r.dispensingLogGapDays,
            source: parsed.data.source,
            shareable: r.shareable,
          };
          upsertBatch(db, batch);
        }
        appendAuditLog(db, {
          id: makeId('aud'),
          timestamp: stamp,
          actor: req.user!.displayName,
          role: req.user!.role,
          action: 'BATCH_CSV_IMPORT',
          entityRef: `${parsed.data.rows.length} batches (${parsed.data.source})`,
          detail: `Validated and committed ${parsed.data.rows.length} inventory batch record(s).`,
        });
      });
      tx();
      res.json({ ok: true, importedCount: parsed.data.rows.length });
    }
  );

  // Validated Daily Consumption CSV import
  router.post(
    '/import/consumption',
    authenticateRequest,
    requirePermission('data_import'),
    (req: AuthenticatedRequest, res) => {
      const parsed = ImportConsumptionSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: 'Invalid consumption import payload.', details: parsed.error.flatten() });
        return;
      }
      const persisted = loadPersistedState(db);
      const facSet = new Set(persisted.facilities.map((f) => f.id));
      const medSet = new Set(persisted.medicines.map((m) => m.id));
      const invalidRows: string[] = [];

      parsed.data.rows.forEach((r, idx) => {
        if (!facSet.has(r.facilityId))
          invalidRows.push(`Row ${idx + 1}: unknown facility '${r.facilityId}'`);
        if (!medSet.has(r.medicineId))
          invalidRows.push(`Row ${idx + 1}: unknown medicine '${r.medicineId}'`);
      });
      if (invalidRows.length > 0) {
        res
          .status(400)
          .json({ error: 'Consumption import contains unknown references.', invalidRows });
        return;
      }

      const byPair = new Map<string, typeof parsed.data.rows>();
      for (const r of parsed.data.rows) {
        const key = `${r.facilityId}:${r.medicineId}`;
        const list = byPair.get(key) || [];
        list.push(r);
        byPair.set(key, list);
      }

      const toUpsert: Array<{
        facilityId: string;
        medicineId: string;
        date: string;
        dayIndex: number;
        dispensed: number;
        isSpike: boolean;
      }> = [];

      for (const [key, rows] of byPair.entries()) {
        const existing = persisted.consumptionSeries[key] || [];
        const baseIdx = existing.length;
        const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
        sorted.forEach((r, i) => {
          toUpsert.push({
            facilityId: r.facilityId,
            medicineId: r.medicineId,
            date: r.date,
            dayIndex: baseIdx + i,
            dispensed: r.dispensed,
            isSpike: r.isSpike,
          });
        });
      }

      upsertConsumptionPoints(db, toUpsert);
      appendAuditLog(db, {
        id: makeId('aud'),
        timestamp: nowStamp(),
        actor: req.user!.displayName,
        role: req.user!.role,
        action: 'CONSUMPTION_CSV_IMPORT',
        entityRef: `${toUpsert.length} daily records`,
        detail: `Validated and imported ${toUpsert.length} daily dispensing observations across ${byPair.size} series.`,
      });

      res.json({ ok: true, importedCount: toUpsert.length, seriesUpdated: byPair.size });
    }
  );

  // Offline queue sync with server-wins conflict detection
  router.post(
    '/offline/sync',
    authenticateRequest,
    requirePermission('verify_count'),
    (req: AuthenticatedRequest, res) => {
      const parsed = OfflineSyncSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: 'Invalid offline sync payload.', details: parsed.error.flatten() });
        return;
      }

      const persisted = loadPersistedState(db);
      const stamp = nowStamp();
      const syncedIds: string[] = [];
      const conflicts: Array<{ draftId: string; reason: string }> = [];

      const tx = db.transaction(() => {
        for (const d of parsed.data.drafts) {
          const existing = persisted.batches.find(
            (b) => b.facilityId === d.facilityId && b.medicineId === d.medicineId
          );
          if (
            existing &&
            existing.source === 'API Sync' &&
            existing.lastUpdatedDaysAgo === 0 &&
            existing.quantity !== d.countedQty
          ) {
            conflicts.push({
              draftId: d.id,
              reason: `Server-wins conflict: ${existing.batchNo} already synced today with ${existing.quantity}u (offline draft had ${d.countedQty}u).`,
            });
            continue;
          }

          const batch: InventoryBatch = existing
            ? {
                ...existing,
                batchNo: d.batchNo || existing.batchNo,
                quantity: d.countedQty,
                expiryDaysFromNow: d.expiryDaysFromNow,
                lastUpdatedDaysAgo: 0,
                recordedVsCountedMismatchPct: 0,
                missingBatchMetadata: false,
                dispensingLogGapDays: 0,
                source: d.channel === 'Weekly SMS' ? 'Offline SMS' : 'Mobile Count',
              }
            : {
                id: makeId('bat-off'),
                facilityId: d.facilityId,
                medicineId: d.medicineId,
                batchNo: d.batchNo,
                quantity: d.countedQty,
                quarantinedQty: 0,
                reservedQty: 0,
                expiryDaysFromNow: d.expiryDaysFromNow,
                shelfLifeTotalDays: 365,
                lastUpdatedDaysAgo: 0,
                recordedVsCountedMismatchPct: 0,
                missingBatchMetadata: false,
                dispensingLogGapDays: 0,
                source: d.channel === 'Weekly SMS' ? 'Offline SMS' : 'Mobile Count',
                shareable: true,
              };

          upsertBatch(db, batch);
          syncedIds.push(d.id);
        }

        if (syncedIds.length > 0 || conflicts.length > 0) {
          appendAuditLog(db, {
            id: makeId('aud'),
            timestamp: stamp,
            actor: req.user!.displayName,
            role: req.user!.role,
            action: 'OFFLINE_QUEUE_SYNC',
            entityRef: `${syncedIds.length} synced · ${conflicts.length} conflicts`,
            detail: `Reconciled offline count drafts (${syncedIds.length} applied, ${conflicts.length} server-wins conflicts).`,
          });
        }
      });

      tx();
      res.json({ ok: true, syncedIds, conflicts });
    }
  );

  return router;
}
