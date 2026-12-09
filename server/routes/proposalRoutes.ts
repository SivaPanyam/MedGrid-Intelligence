import type Database from 'better-sqlite3';
import { Router } from 'express';
import { DEFAULT_GOVERNANCE_DIRECTORY } from '../../src/config/constants';
import type { InventoryBatch, ProposalStateOverride } from '../../src/types/supply';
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
  setKvJson,
  upsertBatch,
  upsertProposalState,
  upsertTransferRecord,
} from '../db/database';
import { createComputeEngine, makeId, nowStamp } from './routeUtils';
import { ApproveProposalSchema, ReceiveProposalSchema, RejectProposalSchema } from './schemas';

export function createProposalRouter(db: Database.Database): Router {
  const router = Router();
  const computeEngine = createComputeEngine(db);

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
      const engineProposal = engine.proposals.find((p) => p.id === propId);
      const saved = persisted.proposalStates[propId];
      const isTransfer =
        (engineProposal && engineProposal.type === 'transfer' && engineProposal.donorFacilityId) ||
        (saved &&
          saved.type === 'transfer' &&
          saved.donorFacilityId &&
          saved.targetFacilityId &&
          saved.medicineId &&
          saved.quantity);

      if (!isTransfer) {
        res.status(404).json({ error: `Transfer proposal '${propId}' not found.` });
        return;
      }

      const donorFacilityId = engineProposal?.donorFacilityId ?? saved!.donorFacilityId!;
      const targetFacilityId = engineProposal?.targetFacilityId ?? saved!.targetFacilityId!;
      const medicineId = engineProposal?.medicineId ?? saved!.medicineId!;
      const quantity = engineProposal?.quantity ?? saved!.quantity!;
      const title = engineProposal?.title ?? `Transfer ${quantity}u (${medicineId})`;
      const routeWindow = engineProposal?.routeWindow ?? 'District Shuttle';

      const stamp = nowStamp();
      let remaining = quantity;
      const donorBatches = persisted.batches
        .filter((b) => b.facilityId === donorFacilityId && b.medicineId === medicineId)
        .sort((a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow);

      const nextState: ProposalStateOverride = {
        status: 'dispatched',
        type: 'transfer',
        donorFacilityId,
        targetFacilityId,
        medicineId,
        quantity,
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
          donorFacilityId,
          receiverFacilityId: targetFacilityId,
          medicineId,
          quantity,
          status: 'dispatched',
          dispatchedAt: stamp,
        });
        appendAuditLog(db, {
          id: makeId('aud'),
          timestamp: stamp,
          actor: req.user!.displayName,
          role: req.user!.role,
          action: 'TRANSFER_DISPATCHED',
          entityRef: title,
          detail: `Dispatched ${quantity} units via ${routeWindow} (FEFO deducted).`,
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
        res
          .status(400)
          .json({ error: 'Invalid receipt payload.', details: parsed.error.flatten() });
        return;
      }

      const propId = String(req.params.id);
      const { persisted, engine } = computeEngine(parsed.data.overrides);
      const engineProposal = engine.proposals.find((p) => p.id === propId);
      const saved = persisted.proposalStates[propId];
      const isTransfer =
        (engineProposal && engineProposal.type === 'transfer') ||
        (saved &&
          saved.type === 'transfer' &&
          saved.targetFacilityId &&
          saved.medicineId &&
          saved.quantity);

      if (!isTransfer) {
        res.status(404).json({ error: `Transfer proposal '${propId}' not found.` });
        return;
      }

      const donorFacilityId = engineProposal?.donorFacilityId ?? saved?.donorFacilityId;
      const targetFacilityId = engineProposal?.targetFacilityId ?? saved!.targetFacilityId!;
      const medicineId = engineProposal?.medicineId ?? saved!.medicineId!;
      const expectedQty = engineProposal?.quantity ?? saved!.quantity!;
      const batchNo = engineProposal?.batchNo;
      const title = engineProposal?.title ?? `Transfer ${expectedQty}u (${medicineId})`;

      const qty = parsed.data.receivedQty ?? expectedQty;
      const isDiscrepancy = Boolean(parsed.data.discrepancyNote) || qty < expectedQty;
      const stamp = nowStamp();

      const nextState: ProposalStateOverride = {
        status: isDiscrepancy ? 'discrepancy' : 'received',
        type: 'transfer',
        donorFacilityId,
        targetFacilityId,
        medicineId,
        quantity: qty,
        receivedAt: stamp,
        discrepancyNote: parsed.data.discrepancyNote,
        discrepancyType: parsed.data.discrepancyType,
        shortfallUnits: Math.max(0, expectedQty - qty),
        fallbackTriggered: isDiscrepancy,
        updatedAt: stamp,
      };

      const tx = db.transaction(() => {
        if (qty > 0) {
          const newBatch: InventoryBatch = {
            id: makeId('bat-rx'),
            facilityId: targetFacilityId,
            medicineId,
            batchNo: batchNo ? `${batchNo}-RX` : `RX-${Date.now().toString().slice(-4)}`,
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
          donorFacilityId: donorFacilityId || '',
          receiverFacilityId: targetFacilityId,
          medicineId,
          quantity: qty,
          status: nextState.status,
          receivedAt: stamp,
          discrepancyNote: parsed.data.discrepancyNote,
        });

        if (!isDiscrepancy && donorFacilityId) {
          db.prepare(
            `UPDATE credits SET status = 'Credited'
             WHERE donor_facility_id = ? AND receiver_facility_id = ? AND medicine_id = ? AND status = 'Pending Receipt'`
          ).run(donorFacilityId, targetFacilityId, medicineId);
        }

        if (isDiscrepancy) {
          insertFeedbackEntry(db, {
            id: makeId('fb'),
            timestamp: stamp,
            proposalId: propId,
            medicineId,
            facilityId: targetFacilityId,
            actor: req.user!.displayName,
            action: 'discrepancy',
            reasonCode: parsed.data.discrepancyType || 'Short Delivery',
            note: parsed.data.discrepancyNote || `Received ${qty}/${expectedQty} units.`,
            tuningEffect: 'Auto-recomputed fallback donor match / procurement residual.',
          });
        }

        appendAuditLog(db, {
          id: makeId('aud'),
          timestamp: stamp,
          actor: req.user!.displayName,
          role: req.user!.role,
          action: isDiscrepancy ? 'RECEIPT_DISCREPANCY' : 'TRANSFER_RECEIVED',
          entityRef: title,
          detail: isDiscrepancy
            ? `Discrepancy (${parsed.data.discrepancyType || 'Short Delivery'}): received ${qty}/${expectedQty} units.`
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
        res
          .status(400)
          .json({ error: 'Invalid rejection payload.', details: parsed.error.flatten() });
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

  return router;
}
