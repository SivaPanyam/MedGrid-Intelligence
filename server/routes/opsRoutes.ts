import type Database from 'better-sqlite3';
import { Router } from 'express';
import { DEFAULT_GOVERNANCE_DIRECTORY } from '../../src/config/constants';
import { SEED_SUPPLIERS, SEED_TRANSPORT_ROUTES } from '../../src/data/seedNetwork';
import { runSupplyIntelligenceEngine } from '../../src/engine';
import type { InventoryBatch, ProposalStateOverride, SimulationOverrides } from '../../src/types/supply';
import {
  type AuthenticatedRequest,
  authenticateRequest,
  canPerformAction,
  requirePermission,
} from '../auth';
import {
  appendAuditLog,
  insertCreditEntry,
  insertFeedbackEntry,
  loadPersistedState,
  setKvJson,
  upsertBatch,
  upsertConsumptionPoints,
  upsertProposalState,
  upsertTransferRecord,
  verifyAuditChain,
} from '../db/database';
import { DEFAULT_SIMULATION_OVERRIDES, seedDatabase } from '../db/seed';
import {
  ApproveProposalSchema,
  BatchHoldsSchema,
  ClinicalSubstitutesSchema,
  ClinicalTierSchema,
  DispenseSchema,
  ExpiryActionSchema,
  ImportBatchesSchema,
  ImportConsumptionSchema,
  OfflineSyncSchema,
  ReceiveProposalSchema,
  RejectProposalSchema,
  SimulationOverridesSchema,
  VerifyCountSchema,
} from './schemas';

function nowStamp(): string {
  return new Date().toISOString().slice(0, 16).replace('T', ' ');
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createOpsRouter(db: Database.Database): Router {
  const router = Router();

  const computeEngine = (overridePatch?: Partial<SimulationOverrides>) => {
    const persisted = loadPersistedState(db);
    const overrides: SimulationOverrides = {
      ...DEFAULT_SIMULATION_OVERRIDES,
      ...(persisted.overrides ?? {}),
      ...(overridePatch ?? {}),
    };
    const engine = runSupplyIntelligenceEngine({
      facilities: persisted.facilities,
      medicines: persisted.medicines,
      batches: persisted.batches,
      consumptionSeries: persisted.consumptionSeries,
      routes: SEED_TRANSPORT_ROUTES,
      suppliers: SEED_SUPPLIERS,
      budgets: persisted.budgets,
      governance: DEFAULT_GOVERNANCE_DIRECTORY,
      overrides,
      proposalStates: persisted.proposalStates,
      resolvedExpiryBatches: persisted.resolvedExpiryBatches,
      skipSensitivity: true,
    });
    return { persisted, overrides, engine };
  };

  // Public read of state snapshot (demo-friendly initial load; all mutations require JWT + RBAC)
  router.get('/state', (_req, res) => {
    const persisted = loadPersistedState(db);
    res.json({
      ...persisted,
      overrides: persisted.overrides ?? DEFAULT_SIMULATION_OVERRIDES,
    });
  });

  // WP7 Audit chain integrity verification endpoint
  router.get('/audit/verify', (_req, res) => {
    const verification = verifyAuditChain(db);
    res.status(verification.valid ? 200 : 409).json(verification);
  });

  // Save simulation overrides
  router.post('/simulation/overrides', authenticateRequest, (req: AuthenticatedRequest, res) => {
    const parsed = SimulationOverridesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid simulation overrides.', details: parsed.error.flatten() });
      return;
    }
    const persisted = loadPersistedState(db);
    const next: SimulationOverrides = {
      ...DEFAULT_SIMULATION_OVERRIDES,
      ...(persisted.overrides ?? {}),
      ...parsed.data,
    };
    setKvJson(db, 'overrides', next);
    res.json({ overrides: next });
  });

  // Reset demo state (audit chain preserved!)
  router.post(
    '/simulation/reset',
    authenticateRequest,
    requirePermission('reset_simulation'),
    (_req, res) => {
      seedDatabase(db, { forceReset: true });
      const persisted = loadPersistedState(db);
      res.json({ ...persisted, overrides: persisted.overrides ?? DEFAULT_SIMULATION_OVERRIDES });
    }
  );

  // Acknowledge proposal
  router.post(
    '/proposals/:id/acknowledge',
    authenticateRequest,
    requirePermission('acknowledge_or_reject'),
    (req: AuthenticatedRequest, res) => {
      const propId = String(req.params.id);
      const { engine } = computeEngine();
      const proposal = engine.proposals.find((p) => p.id === propId);
      if (!proposal) {
        res.status(404).json({ error: `Proposal '${propId}' not found.` });
        return;
      }

      const nextState: ProposalStateOverride = {
        status: 'acknowledged',
        type: proposal.type,
        donorFacilityId: proposal.donorFacilityId,
        targetFacilityId: proposal.targetFacilityId,
        medicineId: proposal.medicineId,
        quantity: proposal.quantity,
        updatedAt: nowStamp(),
      };
      upsertProposalState(db, propId, nextState);
      appendAuditLog(db, {
        id: makeId('aud'),
        timestamp: nowStamp(),
        actor: req.user!.displayName,
        role: req.user!.role,
        action: 'PROPOSAL_ACKNOWLEDGED',
        entityRef: proposal.title,
        detail: `Acknowledged ${proposal.subtitle}; SLA review active.`,
      });

      res.json({ ok: true, proposalState: nextState });
    }
  );

  // Approve proposal (RBAC enforced server-side: Tier 1 blocks pharmacist; PO requires procurement/admin/cmo/district)
  router.post('/proposals/:id/approve', authenticateRequest, (req: AuthenticatedRequest, res) => {
    const parsed = ApproveProposalSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid approval payload.', details: parsed.error.flatten() });
      return;
    }

    const propId = String(req.params.id);
    const { persisted, engine } = computeEngine(parsed.data.overrides);
    const proposal = engine.proposals.find((p) => p.id === propId);
    if (!proposal) {
      res.status(404).json({ error: `Proposal '${propId}' not found.` });
      return;
    }

    const user = req.user!;
    // Enforce server-side RBAC by proposal type & criticality tier
    if (proposal.type === 'procurement') {
      if (!canPerformAction(user.role, 'approve_procurement')) {
        res.status(403).json({
          error: `Role '${user.role}' cannot approve purchase orders.`,
        });
        return;
      }
    } else if (proposal.type === 'transfer') {
      if (proposal.tier === 1 && !canPerformAction(user.role, 'approve_tier1')) {
        res.status(403).json({
          error: `Role '${user.role}' is not authorized to approve Tier 1 life-critical transfers.`,
        });
        return;
      }
      if (!canPerformAction(user.role, 'approve_transfer')) {
        res.status(403).json({
          error: `Role '${user.role}' is not authorized to approve inter-facility transfers.`,
        });
        return;
      }
    }

    const qty = parsed.data.quantity ?? proposal.quantity;
    const stamp = nowStamp();
    const nextState: ProposalStateOverride = {
      status: 'approved',
      type: proposal.type,
      donorFacilityId: proposal.donorFacilityId,
      targetFacilityId: proposal.targetFacilityId,
      medicineId: proposal.medicineId,
      quantity: qty,
      approverActor: user.displayName,
      updatedAt: stamp,
    };

    const tx = db.transaction(() => {
      upsertProposalState(db, propId, nextState);

      if (proposal.type === 'transfer' && proposal.donorFacilityId) {
        upsertTransferRecord(db, {
          id: `trf-${propId}`,
          proposalId: propId,
          donorFacilityId: proposal.donorFacilityId,
          receiverFacilityId: proposal.targetFacilityId,
          medicineId: proposal.medicineId,
          quantity: qty,
          status: 'approved',
        });

        const med = persisted.medicines.find((m) => m.id === proposal.medicineId);
        insertCreditEntry(db, {
          id: makeId('crd'),
          timestamp: stamp,
          donorFacilityId: proposal.donorFacilityId,
          receiverFacilityId: proposal.targetFacilityId,
          medicineId: proposal.medicineId,
          units: qty,
          valueInr: Math.round(qty * (med?.unitCostInr || 100)),
          credits: proposal.donorPreview?.creditsEarned || Math.max(5, Math.round(qty * 0.8)),
          status: 'Pending Receipt',
        });
      }

      if (proposal.type === 'procurement' && proposal.purchaseCostInr) {
        const updatedBudgets = persisted.budgets.map((b) =>
          b.id === DEFAULT_GOVERNANCE_DIRECTORY.defaultBudgetPoolId
            ? { ...b, spentInr: b.spentInr + (proposal.purchaseCostInr || 0) }
            : b
        );
        setKvJson(db, 'budgets', updatedBudgets);
      }

      appendAuditLog(db, {
        id: makeId('aud'),
        timestamp: stamp,
        actor: user.displayName,
        role: user.role,
        action: proposal.type === 'procurement' ? 'PO_APPROVED' : 'TRANSFER_APPROVED',
        entityRef: proposal.title,
        detail: `Approved ${qty} units (${proposal.subtitle}) by ${user.displayName} [${user.role}].`,
      });
    });

    tx();
    res.json({ ok: true, proposalState: nextState });
  });

  // Dispatch transfer (FEFO deduction from donor batches)
  router.post(
    '/proposals/:id/dispatch',
    authenticateRequest,
    requirePermission('dispatch_transfer'),
    (req: AuthenticatedRequest, res) => {
      const propId = String(req.params.id);
      const { persisted, engine } = computeEngine();
      const proposal = engine.proposals.find((p) => p.id === propId);
      if (!proposal || proposal.type !== 'transfer' || !proposal.donorFacilityId) {
        res.status(404).json({ error: `Transfer proposal '${propId}' not found.` });
        return;
      }

      const stamp = nowStamp();
      let remaining = proposal.quantity;
      const donorBatches = persisted.batches
        .filter(
          (b) => b.facilityId === proposal.donorFacilityId && b.medicineId === proposal.medicineId
        )
        .sort((a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow);

      const nextState: ProposalStateOverride = {
        status: 'dispatched',
        type: 'transfer',
        donorFacilityId: proposal.donorFacilityId,
        targetFacilityId: proposal.targetFacilityId,
        medicineId: proposal.medicineId,
        quantity: proposal.quantity,
        dispatchedAt: stamp,
        updatedAt: stamp,
      };

      const tx = db.transaction(() => {
        for (const b of donorBatches) {
          if (remaining <= 0) break;
          const usable = Math.max(0, b.quantity - b.quarantinedQty - b.reservedQty);
          const take = Math.min(usable, remaining);
          if (take > 0) {
            remaining -= take;
            upsertBatch(db, { ...b, quantity: b.quantity - take });
          }
        }
        upsertProposalState(db, propId, nextState);
        upsertTransferRecord(db, {
          id: `trf-${propId}`,
          proposalId: propId,
          donorFacilityId: proposal.donorFacilityId!,
          receiverFacilityId: proposal.targetFacilityId,
          medicineId: proposal.medicineId,
          quantity: proposal.quantity,
          status: 'dispatched',
          dispatchedAt: stamp,
        });
        appendAuditLog(db, {
          id: makeId('aud'),
          timestamp: stamp,
          actor: req.user!.displayName,
          role: req.user!.role,
          action: 'TRANSFER_DISPATCHED',
          entityRef: proposal.title,
          detail: `Dispatched ${proposal.quantity} units via ${proposal.routeWindow || 'District Shuttle'} (FEFO deducted).`,
        });
      });

      tx();
      res.json({ ok: true, proposalState: nextState });
    }
  );

  // Receive transfer (full or discrepancy)
  router.post(
    '/proposals/:id/receive',
    authenticateRequest,
    requirePermission('receive_transfer'),
    (req: AuthenticatedRequest, res) => {
      const parsed = ReceiveProposalSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid receipt payload.', details: parsed.error.flatten() });
        return;
      }

      const propId = String(req.params.id);
      const { persisted, engine } = computeEngine(parsed.data.overrides);
      const proposal = engine.proposals.find((p) => p.id === propId);
      if (!proposal || proposal.type !== 'transfer') {
        res.status(404).json({ error: `Transfer proposal '${propId}' not found.` });
        return;
      }

      const qty = parsed.data.receivedQty ?? proposal.quantity;
      const isDiscrepancy = Boolean(parsed.data.discrepancyNote) || qty < proposal.quantity;
      const stamp = nowStamp();

      const nextState: ProposalStateOverride = {
        status: isDiscrepancy ? 'discrepancy' : 'received',
        type: 'transfer',
        donorFacilityId: proposal.donorFacilityId,
        targetFacilityId: proposal.targetFacilityId,
        medicineId: proposal.medicineId,
        quantity: qty,
        receivedAt: stamp,
        discrepancyNote: parsed.data.discrepancyNote,
        discrepancyType: parsed.data.discrepancyType,
        shortfallUnits: Math.max(0, proposal.quantity - qty),
        fallbackTriggered: isDiscrepancy,
        updatedAt: stamp,
      };

      const tx = db.transaction(() => {
        if (qty > 0) {
          const newBatch: InventoryBatch = {
            id: makeId('bat-rx'),
            facilityId: proposal.targetFacilityId,
            medicineId: proposal.medicineId,
            batchNo: proposal.batchNo ? `${proposal.batchNo}-RX` : `RX-${Date.now().toString().slice(-4)}`,
            quantity: qty,
            quarantinedQty: 0,
            reservedQty: 0,
            expiryDaysFromNow: 90,
            shelfLifeTotalDays: 365,
            lastUpdatedDaysAgo: 0,
            recordedVsCountedMismatchPct: 0,
            dispensingLogGapDays: 0,
            source: 'API Sync',
            shareable: true,
          };
          upsertBatch(db, newBatch);
        }

        upsertProposalState(db, propId, nextState);
        upsertTransferRecord(db, {
          id: `trf-${propId}`,
          proposalId: propId,
          donorFacilityId: proposal.donorFacilityId || '',
          receiverFacilityId: proposal.targetFacilityId,
          medicineId: proposal.medicineId,
          quantity: qty,
          status: nextState.status,
          receivedAt: stamp,
          discrepancyNote: parsed.data.discrepancyNote,
        });

        // Mark credit settled if receipt succeeded cleanly
        if (!isDiscrepancy && proposal.donorFacilityId) {
          db.prepare(
            `UPDATE credits SET status = 'Credited'
             WHERE donor_facility_id = ? AND receiver_facility_id = ? AND medicine_id = ? AND status = 'Pending Receipt'`
          ).run(proposal.donorFacilityId, proposal.targetFacilityId, proposal.medicineId);
        }

        if (isDiscrepancy) {
          insertFeedbackEntry(db, {
            id: makeId('fb'),
            timestamp: stamp,
            proposalId: propId,
            medicineId: proposal.medicineId,
            facilityId: proposal.targetFacilityId,
            actor: req.user!.displayName,
            action: 'discrepancy',
            reasonCode: parsed.data.discrepancyType || 'Short Delivery',
            note: parsed.data.discrepancyNote || `Received ${qty}/${proposal.quantity} units.`,
            tuningEffect: 'Auto-recomputed fallback donor match / procurement residual.',
          });
        }

        appendAuditLog(db, {
          id: makeId('aud'),
          timestamp: stamp,
          actor: req.user!.displayName,
          role: req.user!.role,
          action: isDiscrepancy ? 'RECEIPT_DISCREPANCY' : 'TRANSFER_RECEIVED',
          entityRef: proposal.title,
          detail: isDiscrepancy
            ? `Discrepancy (${parsed.data.discrepancyType || 'Short Delivery'}): received ${qty}/${proposal.quantity} units.`
            : `Confirmed receipt of ${qty} units into receiver inventory.`,
        });
      });

      tx();
      res.json({ ok: true, proposalState: nextState });
    }
  );

  // Reject or snooze proposal
  router.post(
    '/proposals/:id/reject',
    authenticateRequest,
    requirePermission('acknowledge_or_reject'),
    (req: AuthenticatedRequest, res) => {
      const parsed = RejectProposalSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid rejection payload.', details: parsed.error.flatten() });
        return;
      }

      const propId = String(req.params.id);
      const { engine } = computeEngine(parsed.data.overrides);
      const proposal = engine.proposals.find((p) => p.id === propId);
      if (!proposal) {
        res.status(404).json({ error: `Proposal '${propId}' not found.` });
        return;
      }

      const stamp = nowStamp();
      const status = parsed.data.snooze ? 'snoozed' : 'rejected';
      const nextState: ProposalStateOverride = {
        status,
        type: proposal.type,
        donorFacilityId: proposal.donorFacilityId,
        targetFacilityId: proposal.targetFacilityId,
        medicineId: proposal.medicineId,
        quantity: proposal.quantity,
        rejectionReason: `${parsed.data.reasonCode}${parsed.data.note ? `: ${parsed.data.note}` : ''}`,
        fallbackTriggered: !parsed.data.snooze,
        updatedAt: stamp,
      };

      const tx = db.transaction(() => {
        upsertProposalState(db, propId, nextState);
        insertFeedbackEntry(db, {
          id: makeId('fb'),
          timestamp: stamp,
          proposalId: propId,
          medicineId: proposal.medicineId,
          facilityId: proposal.targetFacilityId,
          actor: req.user!.displayName,
          action: parsed.data.snooze ? 'snoozed' : 'rejected',
          reasonCode: parsed.data.reasonCode,
          note: parsed.data.note || 'Logged via approval drawer.',
          tuningEffect: parsed.data.snooze
            ? 'Proposal snoozed for next review cycle.'
            : 'Triggered automatic fallback re-match / residual procurement.',
        });
        appendAuditLog(db, {
          id: makeId('aud'),
          timestamp: stamp,
          actor: req.user!.displayName,
          role: req.user!.role,
          action: parsed.data.snooze ? 'PROPOSAL_SNOOZED' : 'PROPOSAL_REJECTED',
          entityRef: proposal.title,
          detail: `${status.toUpperCase()} (${parsed.data.reasonCode}). ${parsed.data.note}`,
        });
      });

      tx();
      res.json({ ok: true, proposalState: nextState });
    }
  );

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

  // WP6 Validated Batches CSV / FHIR import
  router.post(
    '/import/batches',
    authenticateRequest,
    requirePermission('data_import'),
    (req: AuthenticatedRequest, res) => {
      const parsed = ImportBatchesSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid batch import payload.', details: parsed.error.flatten() });
        return;
      }
      const persisted = loadPersistedState(db);
      const facSet = new Set(persisted.facilities.map((f) => f.id));
      const medSet = new Set(persisted.medicines.map((m) => m.id));
      const invalidRows: string[] = [];

      parsed.data.rows.forEach((r, idx) => {
        if (!facSet.has(r.facilityId)) invalidRows.push(`Row ${idx + 1}: unknown facility '${r.facilityId}'`);
        if (!medSet.has(r.medicineId)) invalidRows.push(`Row ${idx + 1}: unknown medicine '${r.medicineId}'`);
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

  // WP6 Validated Daily Consumption CSV import
  router.post(
    '/import/consumption',
    authenticateRequest,
    requirePermission('data_import'),
    (req: AuthenticatedRequest, res) => {
      const parsed = ImportConsumptionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid consumption import payload.', details: parsed.error.flatten() });
        return;
      }
      const persisted = loadPersistedState(db);
      const facSet = new Set(persisted.facilities.map((f) => f.id));
      const medSet = new Set(persisted.medicines.map((m) => m.id));
      const invalidRows: string[] = [];

      parsed.data.rows.forEach((r, idx) => {
        if (!facSet.has(r.facilityId)) invalidRows.push(`Row ${idx + 1}: unknown facility '${r.facilityId}'`);
        if (!medSet.has(r.medicineId)) invalidRows.push(`Row ${idx + 1}: unknown medicine '${r.medicineId}'`);
      });
      if (invalidRows.length > 0) {
        res.status(400).json({ error: 'Consumption import contains unknown references.', invalidRows });
        return;
      }

      // Compute dayIndex per series relative to sorted dates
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

  // WP8 Offline queue sync with server-wins conflict detection
  router.post(
    '/offline/sync',
    authenticateRequest,
    requirePermission('verify_count'),
    (req: AuthenticatedRequest, res) => {
      const parsed = OfflineSyncSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid offline sync payload.', details: parsed.error.flatten() });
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
          // Server-wins conflict check: if batch was already updated today via API Sync with different qty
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
