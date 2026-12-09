import { useCallback, type Dispatch } from 'react';
import type { EngineResult } from '../engine';
import { apiPost } from '../services/apiClient';
import type { RoleDefinition } from './roles';
import { buildProposalOverride, type SupplyAction, type SupplyState } from './supplyReducer';
import type { InventoryBatch, Medicine, ProposalItem } from '../types/supply';
import { nowTimestamp } from '../utils/format';

export interface ProposalActionsContext {
  state: SupplyState;
  dispatch: Dispatch<SupplyAction>;
  engine: EngineResult;
  effectiveMedicines: Medicine[];
  activeRole: RoleDefinition;
  isOffline: boolean;
  refreshFromServer: () => Promise<void>;
  showToast: (message: string, tone?: 'teal' | 'amber' | 'crimson') => void;
}

export function useProposalActions({
  state,
  dispatch,
  engine,
  effectiveMedicines,
  activeRole,
  isOffline,
  refreshFromServer,
  showToast,
}: ProposalActionsContext) {
  const acknowledgeProposal = useCallback(
    (proposal: ProposalItem) => {
      const ts = nowTimestamp();
      dispatch({
        type: 'APPLY_PROPOSAL_STATE',
        proposalId: proposal.id,
        override: buildProposalOverride(proposal, { status: 'acknowledged', updatedAt: ts }),
        audit: {
          id: `aud-${Date.now()}`,
          timestamp: ts,
          actor: activeRole.actorName,
          role: activeRole.label,
          action: 'PROPOSAL_ACKNOWLEDGED',
          entityRef: proposal.title,
          detail: `Acknowledged ${proposal.subtitle}.`,
        },
      });
      if (!isOffline) {
        void apiPost(`/api/proposals/${encodeURIComponent(proposal.id)}/acknowledge`, {}).then(() =>
          refreshFromServer()
        );
      }
      showToast(`Acknowledged: ${proposal.title}`, 'teal');
    },
    [activeRole, dispatch, isOffline, refreshFromServer, showToast]
  );

  const approveProposal = useCallback(
    (proposal: ProposalItem, editedQuantity?: number, _fastTrack?: boolean) => {
      const qty = editedQuantity ?? proposal.quantity;
      const ts = nowTimestamp();

      void (async () => {
        if (!isOffline) {
          const res = await apiPost(`/api/proposals/${encodeURIComponent(proposal.id)}/approve`, {
            quantity: qty,
            overrides: state.overrides,
          });
          if (!res.ok) {
            showToast(
              res.data.error ||
                `Approval blocked (HTTP ${res.status}). Switch to an authorized approver role.`,
              'crimson'
            );
            return;
          }
          await refreshFromServer();
          showToast(
            `${proposal.type === 'procurement' ? 'PO approved' : 'Transfer approved'}: ${qty} units (${proposal.subtitle}).`,
            'teal'
          );
          return;
        }

        const med = effectiveMedicines.find((m) => m.id === proposal.medicineId);
        dispatch({
          type: 'APPLY_PROPOSAL_STATE',
          proposalId: proposal.id,
          override: buildProposalOverride(proposal, {
            status: 'approved',
            quantity: qty,
            approverActor: activeRole.actorName,
            updatedAt: ts,
          }),
          credit:
            proposal.type === 'transfer' && proposal.donorFacilityId
              ? {
                  id: `crd-${Date.now()}`,
                  timestamp: ts,
                  donorFacilityId: proposal.donorFacilityId,
                  receiverFacilityId: proposal.targetFacilityId,
                  medicineId: proposal.medicineId,
                  units: qty,
                  valueInr: Math.round(qty * (med?.unitCostInr || 100)),
                  credits:
                    proposal.donorPreview?.creditsEarned || Math.max(5, Math.round(qty * 0.8)),
                  status: 'Pending Receipt',
                }
              : undefined,
          budgetDeltaInr: proposal.type === 'procurement' ? proposal.purchaseCostInr : 0,
          audit: {
            id: `aud-${Date.now()}`,
            timestamp: ts,
            actor: activeRole.actorName,
            role: activeRole.label,
            action: proposal.type === 'procurement' ? 'PO_APPROVED' : 'TRANSFER_APPROVED',
            entityRef: proposal.title,
            detail: `Approved ${qty} units (${proposal.subtitle}).`,
          },
        });
        showToast(`Approved offline: ${qty} units (${proposal.subtitle}).`, 'amber');
      })();
    },
    [
      activeRole,
      dispatch,
      effectiveMedicines,
      isOffline,
      refreshFromServer,
      showToast,
      state.overrides,
    ]
  );

  const dispatchTransfer = useCallback(
    (proposal: ProposalItem) => {
      if (proposal.type !== 'transfer' || !proposal.donorFacilityId) return;
      void (async () => {
        if (!isOffline) {
          const res = await apiPost(
            `/api/proposals/${encodeURIComponent(proposal.id)}/dispatch`,
            {}
          );
          if (!res.ok) {
            showToast(res.data.error || 'Dispatch blocked by role permissions.', 'crimson');
            return;
          }
          await refreshFromServer();
          showToast(
            `Dispatched ${proposal.quantity} units via ${proposal.routeWindow || 'District Shuttle'}.`,
            'teal'
          );
          return;
        }
        const ts = nowTimestamp();
        let remaining = proposal.quantity;
        const nextBatches = state.batches.map((b) => {
          if (
            b.facilityId !== proposal.donorFacilityId ||
            b.medicineId !== proposal.medicineId ||
            remaining <= 0
          ) {
            return b;
          }
          const usable = Math.max(0, b.quantity - b.quarantinedQty - b.reservedQty);
          const take = Math.min(usable, remaining);
          remaining -= take;
          return { ...b, quantity: b.quantity - take };
        });
        dispatch({
          type: 'APPLY_BATCH_UPDATES',
          batches: nextBatches,
          proposalPatch: {
            id: proposal.id,
            override: buildProposalOverride(proposal, {
              status: 'dispatched',
              dispatchedAt: ts,
              updatedAt: ts,
            }),
          },
          audit: {
            id: `aud-${Date.now()}`,
            timestamp: ts,
            actor: activeRole.actorName,
            role: activeRole.label,
            action: 'TRANSFER_DISPATCHED',
            entityRef: proposal.title,
            detail: `Dispatched ${proposal.quantity} units via ${proposal.routeWindow || 'District Shuttle'}.`,
          },
        });
        showToast(`Dispatched ${proposal.quantity} units.`, 'teal');
      })();
    },
    [activeRole, dispatch, isOffline, refreshFromServer, showToast, state.batches]
  );

  const dispatchRouteManifest = useCallback(
    (_manifestId: string, routeWindow: string, transferIds: string[]) => {
      const targets = engine.proposals.filter(
        (p) => transferIds.includes(p.id) && p.status === 'approved'
      );
      if (targets.length === 0) return;
      targets.forEach((p) => dispatchTransfer(p));
      showToast(`Dispatched manifest (${targets.length} transfers) on ${routeWindow}.`, 'teal');
    },
    [dispatchTransfer, engine.proposals, showToast]
  );

  const receiveProcurementOrder = useCallback(
    (proposal: ProposalItem) => {
      const ts = nowTimestamp();
      const newBatch: InventoryBatch = {
        id: `bat-po-${Date.now()}`,
        facilityId: proposal.targetFacilityId,
        medicineId: proposal.medicineId,
        batchNo: `PO-${Date.now().toString().slice(-4)}`,
        quantity: proposal.quantity,
        quarantinedQty: 0,
        reservedQty: 0,
        expiryDaysFromNow: 240,
        shelfLifeTotalDays: 365,
        lastUpdatedDaysAgo: 0,
        recordedVsCountedMismatchPct: 0,
        dispensingLogGapDays: 0,
        source: 'API Sync',
        shareable: true,
      };
      dispatch({
        type: 'APPLY_BATCH_UPDATES',
        batches: [...state.batches, newBatch],
        extraSavingsInr: proposal.savingsInr,
        proposalPatch: {
          id: proposal.id,
          override: buildProposalOverride(proposal, {
            status: 'received',
            receivedAt: ts,
            updatedAt: ts,
          }),
        },
        audit: {
          id: `aud-${Date.now()}`,
          timestamp: ts,
          actor: activeRole.actorName,
          role: activeRole.label,
          action: 'PO_RECEIVED',
          entityRef: proposal.title,
          detail: `Received ${proposal.quantity} contracted units into stock.`,
        },
      });
      showToast(`PO received: +${proposal.quantity} units added to stock.`, 'teal');
    },
    [activeRole, dispatch, showToast, state.batches]
  );

  const confirmReceipt = useCallback(
    (
      proposal: ProposalItem,
      receivedQty?: number,
      discrepancyNote?: string,
      discrepancyType?: 'Damaged' | 'Short Delivery' | 'Rejected at Dock'
    ) => {
      const qty = receivedQty ?? proposal.quantity;
      void (async () => {
        if (!isOffline) {
          const res = await apiPost(`/api/proposals/${encodeURIComponent(proposal.id)}/receive`, {
            receivedQty: qty,
            discrepancyNote,
            discrepancyType,
            overrides: state.overrides,
          });
          if (!res.ok) {
            showToast(res.data.error || 'Receipt confirmation blocked.', 'crimson');
            return;
          }
          await refreshFromServer();
          showToast(
            discrepancyNote || qty < proposal.quantity
              ? `Discrepancy logged (${qty}/${proposal.quantity}u) — fallback re-match computed.`
              : `Receipt confirmed: +${qty} units received & donor credits settled.`,
            discrepancyNote || qty < proposal.quantity ? 'amber' : 'teal'
          );
          return;
        }
        const ts = nowTimestamp();
        const isDisc = Boolean(discrepancyNote) || qty < proposal.quantity;
        const nextBatches =
          qty > 0
            ? [
                ...state.batches,
                {
                  id: `bat-rx-${Date.now()}`,
                  facilityId: proposal.targetFacilityId,
                  medicineId: proposal.medicineId,
                  batchNo: `${proposal.batchNo || 'RX'}-RCV`,
                  quantity: qty,
                  quarantinedQty: 0,
                  reservedQty: 0,
                  expiryDaysFromNow: 90,
                  shelfLifeTotalDays: 365,
                  lastUpdatedDaysAgo: 0,
                  recordedVsCountedMismatchPct: 0,
                  dispensingLogGapDays: 0,
                  source: 'Mobile Count' as const,
                  shareable: true,
                },
              ]
            : state.batches;
        dispatch({
          type: 'APPLY_BATCH_UPDATES',
          batches: nextBatches,
          extraSavingsInr: isDisc ? 0 : proposal.savingsInr,
          creditSettleMatch:
            !isDisc && proposal.donorFacilityId
              ? {
                  donorId: proposal.donorFacilityId,
                  receiverId: proposal.targetFacilityId,
                  medicineId: proposal.medicineId,
                }
              : undefined,
          proposalPatch: {
            id: proposal.id,
            override: buildProposalOverride(proposal, {
              status: isDisc ? 'discrepancy' : 'received',
              quantity: qty,
              receivedAt: ts,
              discrepancyNote,
              discrepancyType,
              shortfallUnits: Math.max(0, proposal.quantity - qty),
              fallbackTriggered: isDisc,
              updatedAt: ts,
            }),
          },
          audit: {
            id: `aud-${Date.now()}`,
            timestamp: ts,
            actor: activeRole.actorName,
            role: activeRole.label,
            action: isDisc ? 'RECEIPT_DISCREPANCY' : 'TRANSFER_RECEIVED',
            entityRef: proposal.title,
            detail: `Received ${qty}/${proposal.quantity} units.`,
          },
        });
      })();
    },
    [activeRole, dispatch, isOffline, refreshFromServer, showToast, state.batches, state.overrides]
  );

  const rejectOrFlagProposal = useCallback(
    (
      proposal: ProposalItem,
      mode: 'rejected' | 'snoozed' | 'wrong_alert' | 'discrepancy',
      reasonCode: string,
      note: string,
      discrepancyDetails?: {
        type: 'Damaged' | 'Short Delivery' | 'Rejected at Dock';
        receivedGoodQty: number;
      }
    ) => {
      if (mode === 'discrepancy') {
        confirmReceipt(
          proposal,
          discrepancyDetails?.receivedGoodQty ?? 0,
          `${reasonCode}${note ? `: ${note}` : ''}`,
          discrepancyDetails?.type ?? 'Short Delivery'
        );
        return;
      }
      const snooze = mode === 'snoozed';
      void (async () => {
        if (!isOffline) {
          const res = await apiPost(`/api/proposals/${encodeURIComponent(proposal.id)}/reject`, {
            reasonCode,
            note,
            snooze,
            overrides: state.overrides,
          });
          if (!res.ok) {
            showToast(res.data.error || 'Action failed.', 'crimson');
            return;
          }
          await refreshFromServer();
        } else {
          const ts = nowTimestamp();
          dispatch({
            type: 'APPLY_PROPOSAL_STATE',
            proposalId: proposal.id,
            override: buildProposalOverride(proposal, {
              status: snooze ? 'snoozed' : 'rejected',
              rejectionReason: `${reasonCode}: ${note}`,
              fallbackTriggered: !snooze,
              updatedAt: ts,
            }),
            audit: {
              id: `aud-${Date.now()}`,
              timestamp: ts,
              actor: activeRole.actorName,
              role: activeRole.label,
              action: snooze ? 'PROPOSAL_SNOOZED' : 'PROPOSAL_REJECTED',
              entityRef: proposal.title,
              detail: `${reasonCode}: ${note}`,
            },
          });
        }
        showToast(
          snooze
            ? `Snoozed: ${proposal.title}`
            : `Declined (${reasonCode}) — fallback donor / residual procurement recomputed.`,
          'amber'
        );
      })();
    },
    [activeRole, confirmReceipt, dispatch, isOffline, refreshFromServer, showToast, state.overrides]
  );

  return {
    acknowledgeProposal,
    approveProposal,
    dispatchTransfer,
    dispatchRouteManifest,
    receiveProcurementOrder,
    confirmReceipt,
    rejectOrFlagProposal,
  };
}
