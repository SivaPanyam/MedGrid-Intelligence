import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { DEFAULT_GOVERNANCE_DIRECTORY } from '../config/constants';
import {
  SEED_FACILITIES,
  SEED_MEDICINES,
  SEED_SUPPLIERS,
  SEED_TRANSPORT_ROUTES,
} from '../data/seedNetwork';
import { runSupplyIntelligenceEngine } from '../engine';
import {
  apiPost,
  fetchServerState,
  switchDemoRole,
  verifyServerAuditChain,
  type AuditVerifyResult,
} from '../services/apiClient';
import {
  loadOfflineDraftsFromDb,
  saveAllOfflineDraftsToDb,
  saveOfflineDraftToDb,
} from '../services/offlineDb';
import { DEFAULT_OVERRIDES, ROLES, type NavViewId, type RoleDefinition } from '../store/roles';
import {
  buildProposalOverride,
  createInitialSupplyState,
  supplyReducer,
} from '../store/supplyReducer';
import type {
  CriticalityTier,
  InventoryBatch,
  OfflineCountDraft,
  ProposalItem,
  RoleId,
  SimulationOverrides,
} from '../types/supply';
import {
  parseAndValidateBatchesCsv,
  type ConsumptionCsvRow,
} from '../utils/csvImport';
import { nowTimestamp } from '../utils/format';
import { useOnlineStatus } from './useOnlineStatus';

export { DEFAULT_OVERRIDES, ROLES, type NavViewId, type RoleDefinition };

export function useSupplyStore() {
  const [state, dispatch] = useReducer(supplyReducer, undefined, createInitialSupplyState);
  const [activeRoleId, setActiveRoleIdState] = useState<RoleId>('donor_manager');
  const [toast, setToast] = useState<{
    message: string;
    tone: 'teal' | 'amber' | 'crimson';
  } | null>(null);
  const [auditVerification, setAuditVerification] = useState<AuditVerifyResult | null>(null);

  const online = useOnlineStatus();

  const showToast = useCallback(
    (message: string, tone: 'teal' | 'amber' | 'crimson' = 'teal') => {
      setToast({ message, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4400);
    return () => clearTimeout(t);
  }, [toast]);

  // Initial load: authenticate default demo role (JWT in memory), hydrate from SQLite, and load IndexedDB drafts
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await switchDemoRole('donor_manager');
        const serverState = await fetchServerState();
        if (active) {
          dispatch({ type: 'HYDRATE_FROM_SERVER', payload: serverState });
        }
      } catch {
        // Offline or initial startup fallback: local seed state already active
      }
      const drafts = await loadOfflineDraftsFromDb();
      if (active && drafts.length > 0) {
        dispatch({ type: 'SET_OFFLINE_QUEUE', queue: drafts });
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const setActiveRoleId = useCallback((roleId: RoleId) => {
    setActiveRoleIdState(roleId);
    void switchDemoRole(roleId).catch(() => {
      // Offline mode: local role view switch still works
    });
  }, []);

  const activeRole = useMemo(
    () => ROLES.find((r) => r.id === activeRoleId) || ROLES[0],
    [activeRoleId]
  );

  const effectiveMedicines = useMemo(
    () =>
      SEED_MEDICINES.map((m) => ({
        ...m,
        tier:
          state.overrides.medicineTierOverrides[m.id] ??
          (m.demoCode === 'X' ? state.overrides.medicineXTier : m.tier),
        substitutes: state.overrides.medicineSubstituteOverrides[m.id] ?? m.substitutes,
        shareable:
          typeof state.shareableMedicines[m.id] === 'boolean'
            ? state.shareableMedicines[m.id]
            : m.shareable,
      })),
    [
      state.overrides.medicineXTier,
      state.overrides.medicineTierOverrides,
      state.overrides.medicineSubstituteOverrides,
      state.shareableMedicines,
    ]
  );

  const engine = useMemo(
    () =>
      runSupplyIntelligenceEngine({
        facilities: SEED_FACILITIES,
        medicines: effectiveMedicines,
        batches: state.batches,
        consumptionSeries: state.consumptionSeries,
        routes: SEED_TRANSPORT_ROUTES,
        suppliers: SEED_SUPPLIERS,
        budgets: state.budgets,
        governance: DEFAULT_GOVERNANCE_DIRECTORY,
        overrides: state.overrides,
        proposalStates: state.proposalStates,
        resolvedExpiryBatches: state.resolvedExpiryBatches,
      }),
    [
      effectiveMedicines,
      state.batches,
      state.consumptionSeries,
      state.budgets,
      state.overrides,
      state.proposalStates,
      state.resolvedExpiryBatches,
    ]
  );

  const refreshFromServer = useCallback(async () => {
    try {
      const fresh = await fetchServerState();
      dispatch({ type: 'HYDRATE_FROM_SERVER', payload: fresh });
    } catch {
      // ignore if offline
    }
  }, []);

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
      if (!online.isOffline) {
        void apiPost(`/api/proposals/${encodeURIComponent(proposal.id)}/acknowledge`, {}).then(() =>
          refreshFromServer()
        );
      }
      showToast(`Acknowledged: ${proposal.title}`, 'teal');
    },
    [activeRole, online.isOffline, refreshFromServer, showToast]
  );

  const approveProposal = useCallback(
    (proposal: ProposalItem, editedQuantity?: number, _fastTrack?: boolean) => {
      const qty = editedQuantity ?? proposal.quantity;
      const ts = nowTimestamp();

      void (async () => {
        if (!online.isOffline) {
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
    [activeRole, effectiveMedicines, online.isOffline, refreshFromServer, showToast, state.overrides]
  );

  const dispatchTransfer = useCallback(
    (proposal: ProposalItem) => {
      if (proposal.type !== 'transfer' || !proposal.donorFacilityId) return;
      void (async () => {
        if (!online.isOffline) {
          const res = await apiPost(`/api/proposals/${encodeURIComponent(proposal.id)}/dispatch`, {});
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
    [activeRole, online.isOffline, refreshFromServer, showToast, state.batches]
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
    [activeRole, showToast, state.batches]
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
        if (!online.isOffline) {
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
    [activeRole, online.isOffline, refreshFromServer, showToast, state.batches, state.overrides]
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
        if (!online.isOffline) {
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
    [activeRole, confirmReceipt, online.isOffline, refreshFromServer, showToast, state.overrides]
  );

  const executeExpiryAction = useCallback(
    (
      batchId: string,
      actionType: 'resequence_fefo' | 'supplier_return' | 'programme_use' | 'documented_writeoff',
      atRiskUnits: number,
      valueInr: number,
      reasonNote?: string
    ) => {
      const labelMap: Record<typeof actionType, string> = {
        resequence_fefo: 'Step 1 · FEFO Re-sequenced',
        supplier_return: 'Step 3 · Supplier Return Initiated',
        programme_use: 'Step 4 · Programme / Camp Use Approved',
        documented_writeoff: 'Step 5 · Documented Write-off Logged',
      };
      const actionLabel = `${labelMap[actionType]} (${atRiskUnits}u)${reasonNote ? ` · ${reasonNote}` : ''}`;
      const savingsDelta = actionType === 'documented_writeoff' ? 0 : valueInr;
      const ts = nowTimestamp();

      dispatch({
        type: 'RECORD_EXPIRY_ACTION',
        batchId,
        actionLabel,
        savingsDelta,
        audit: {
          id: `aud-${Date.now()}`,
          timestamp: ts,
          actor: activeRole.actorName,
          role: activeRole.label,
          action: 'EXPIRY_ACTION_RECORDED',
          entityRef: batchId,
          detail: actionLabel,
        },
      });
      if (!online.isOffline) {
        void apiPost(`/api/expiry/${encodeURIComponent(batchId)}/action`, { actionLabel }).then(() =>
          refreshFromServer()
        );
      }
      showToast(`Expiry ladder action logged: ${labelMap[actionType]}`, 'teal');
    },
    [activeRole, online.isOffline, refreshFromServer, showToast]
  );

  const setMedicineTier = useCallback(
    (medicineId: string, tier: CriticalityTier) => {
      void (async () => {
        if (!online.isOffline) {
          const res = await apiPost('/api/clinical/tier', { medicineId, tier });
          if (!res.ok) {
            showToast(res.data.error || 'Only CMO / Admin can modify criticality tiers.', 'crimson');
            return;
          }
          await refreshFromServer();
        } else {
          dispatch({
            type: 'SET_MEDICINE_TIER',
            medicineId,
            tier,
            audit: {
              id: `aud-${Date.now()}`,
              timestamp: nowTimestamp(),
              actor: activeRole.actorName,
              role: activeRole.label,
              action: 'CLINICAL_TIER_UPDATED',
              entityRef: medicineId,
              detail: `Set to Tier ${tier}.`,
            },
          });
        }
        showToast(`Updated ${medicineId} to Criticality Tier ${tier}.`, 'teal');
      })();
    },
    [activeRole, online.isOffline, refreshFromServer, showToast]
  );

  const updateMedicineSubstitutes = useCallback(
    (medicineId: string, substitutes: string[]) => {
      void (async () => {
        if (!online.isOffline) {
          const res = await apiPost('/api/clinical/substitutes', { medicineId, substitutes });
          if (!res.ok) {
            showToast(
              res.data.error || 'Only CMO / Admin can modify therapeutic substitutes.',
              'crimson'
            );
            return;
          }
          await refreshFromServer();
        } else {
          dispatch({
            type: 'SET_MEDICINE_SUBSTITUTES',
            medicineId,
            substitutes,
            audit: {
              id: `aud-${Date.now()}`,
              timestamp: nowTimestamp(),
              actor: activeRole.actorName,
              role: activeRole.label,
              action: 'SUBSTITUTES_UPDATED',
              entityRef: medicineId,
              detail: `Updated approved alternatives (${substitutes.length}).`,
            },
          });
        }
        showToast(`Updated clinician-approved substitutes for ${medicineId}.`, 'teal');
      })();
    },
    [activeRole, online.isOffline, refreshFromServer, showToast]
  );

  const recordDispensing = useCallback(
    (facilityId: string, medicineId: string, qty: number) => {
      void (async () => {
        if (!online.isOffline) {
          const res = await apiPost('/api/batches/dispense', { facilityId, medicineId, qty });
          if (res.ok) {
            await refreshFromServer();
            showToast(`Dispensed ${qty} units via FEFO priority.`, 'teal');
            return;
          }
        }
        let rem = qty;
        const nextBatches = state.batches.map((b) => {
          if (b.facilityId !== facilityId || b.medicineId !== medicineId || rem <= 0) return b;
          const usable = Math.max(0, b.quantity - b.quarantinedQty - b.reservedQty);
          const take = Math.min(usable, rem);
          rem -= take;
          return { ...b, quantity: b.quantity - take };
        });
        dispatch({
          type: 'APPLY_BATCH_UPDATES',
          batches: nextBatches,
          audit: {
            id: `aud-${Date.now()}`,
            timestamp: nowTimestamp(),
            actor: activeRole.actorName,
            role: activeRole.label,
            action: 'FEFO_DISPENSE',
            entityRef: `${facilityId} · ${medicineId}`,
            detail: `Dispensed ${qty - rem} units.`,
          },
        });
        showToast(`Dispensed ${qty - rem} units (FEFO).`, 'teal');
      })();
    },
    [activeRole, online.isOffline, refreshFromServer, showToast, state.batches]
  );

  const updateBatchQuarantineReserve = useCallback(
    (batchId: string, quarantinedQty: number, reservedQty: number, shareable?: boolean) => {
      const existing = state.batches.find((b) => b.id === batchId);
      const effectiveShareable = shareable ?? existing?.shareable ?? true;
      void (async () => {
        if (!online.isOffline) {
          const res = await apiPost(`/api/batches/${encodeURIComponent(batchId)}/holds`, {
            quarantinedQty,
            reservedQty,
            shareable: effectiveShareable,
          });
          if (res.ok) {
            await refreshFromServer();
            showToast('Updated batch quarantine, reservation, and shareability holds.', 'teal');
            return;
          }
        }
        dispatch({
          type: 'APPLY_BATCH_UPDATES',
          batches: state.batches.map((b) =>
            b.id === batchId
              ? { ...b, quarantinedQty, reservedQty, shareable: effectiveShareable }
              : b
          ),
        });
      })();
    },
    [online.isOffline, refreshFromServer, showToast, state.batches]
  );

  const verifyPhysicalCount = useCallback(
    (
      facilityId: string,
      medicineId: string,
      countedQty: number,
      expiryDays: number,
      batchNo?: string
    ) => {
      void (async () => {
        if (!online.isOffline) {
          const res = await apiPost('/api/batches/verify-count', {
            facilityId,
            medicineId,
            countedQty,
            expiryDays,
            batchNo,
          });
          if (!res.ok) {
            showToast(res.data.error || 'Count verification blocked.', 'crimson');
            return;
          }
          await refreshFromServer();
          showToast(`Verified physical count (${countedQty}u) — data confidence restored.`, 'teal');
          return;
        }
        const ts = nowTimestamp();
        const nextBatches = state.batches.map((b) =>
          b.facilityId === facilityId && b.medicineId === medicineId
            ? {
                ...b,
                batchNo: batchNo || b.batchNo,
                quantity: countedQty,
                expiryDaysFromNow: expiryDays,
                lastUpdatedDaysAgo: 0,
                recordedVsCountedMismatchPct: 0,
                missingBatchMetadata: false,
                dispensingLogGapDays: 0,
                source: 'Mobile Count' as const,
              }
            : b
        );
        dispatch({
          type: 'APPLY_BATCH_UPDATES',
          batches: nextBatches,
          audit: {
            id: `aud-${Date.now()}`,
            timestamp: ts,
            actor: activeRole.actorName,
            role: activeRole.label,
            action: 'PHYSICAL_COUNT_VERIFIED',
            entityRef: `${facilityId} · ${medicineId}`,
            detail: `Counted ${countedQty} units (${expiryDays}d expiry).`,
          },
        });
        showToast(`Verified physical count (${countedQty}u).`, 'teal');
      })();
    },
    [activeRole, online.isOffline, refreshFromServer, showToast, state.batches]
  );

  const syncOfflineQueue = useCallback(async () => {
    const pending = state.offlineQueue.filter((d) => !d.synced);
    if (pending.length === 0) return;

    if (online.isOffline) {
      showToast('Device is still offline — drafts remain safely stored in IndexedDB.', 'amber');
      return;
    }

    const res = await apiPost<{
      syncedIds: string[];
      conflicts: Array<{ draftId: string; reason: string }>;
    }>('/api/offline/sync', { drafts: pending });

    if (!res.ok) {
      showToast(res.data.error || 'Offline sync failed — drafts retained in IndexedDB.', 'crimson');
      return;
    }

    const syncedSet = new Set(res.data.syncedIds || []);
    const conflictMap = new Map((res.data.conflicts || []).map((c) => [c.draftId, c.reason]));

    const nextQueue = state.offlineQueue.map((d) =>
      syncedSet.has(d.id)
        ? { ...d, synced: true, conflictNote: undefined }
        : conflictMap.has(d.id)
        ? { ...d, synced: true, conflictNote: conflictMap.get(d.id) }
        : d
    );
    dispatch({ type: 'SET_OFFLINE_QUEUE', queue: nextQueue });
    await saveAllOfflineDraftsToDb(nextQueue);
    await refreshFromServer();

    if (conflictMap.size > 0) {
      showToast(
        `Synced ${syncedSet.size} offline draft(s); ${conflictMap.size} resolved via server-wins policy.`,
        'amber'
      );
    } else {
      showToast(`Synced ${syncedSet.size} offline IndexedDB count(s) to server.`, 'teal');
    }
  }, [online.isOffline, refreshFromServer, showToast, state.offlineQueue]);

  useEffect(() => {
    if (!online.isOffline && state.offlineQueue.some((d) => !d.synced)) {
      void syncOfflineQueue();
    }
  }, [online.isOffline, state.offlineQueue, syncOfflineQueue]);

  const submitOfflineCount = useCallback(
    (draftInput: Omit<OfflineCountDraft, 'id' | 'submittedAt' | 'synced'>) => {
      const draft: OfflineCountDraft = {
        ...draftInput,
        id: `off-${Date.now()}`,
        submittedAt: nowTimestamp(),
        synced: !online.isOffline,
      };
      dispatch({ type: 'ENQUEUE_OFFLINE_DRAFT', draft });
      void saveOfflineDraftToDb(draft);

      if (!online.isOffline) {
        verifyPhysicalCount(
          draftInput.facilityId,
          draftInput.medicineId,
          draftInput.countedQty,
          draftInput.expiryDaysFromNow,
          draftInput.batchNo
        );
      } else {
        showToast(
          `Saved ${draftInput.channel} count to IndexedDB offline queue (auto-syncs on reconnect).`,
          'amber'
        );
      }
    },
    [online.isOffline, showToast, verifyPhysicalCount]
  );

  const importValidatedBatches = useCallback(
    (
      rows: Array<Omit<InventoryBatch, 'id' | 'source'>>,
      source: InventoryBatch['source'] = 'HMIS CSV'
    ) => {
      if (rows.length === 0) return;
      void (async () => {
        if (!online.isOffline) {
          const res = await apiPost('/api/import/batches', { rows, source });
          if (!res.ok) {
            showToast(res.data.error || 'Batch import rejected by server validation.', 'crimson');
            return;
          }
          await refreshFromServer();
          showToast(`Imported & persisted ${rows.length} validated inventory batch(es).`, 'teal');
          return;
        }
        const merged = [...state.batches];
        for (const r of rows) {
          const idx = merged.findIndex(
            (b) =>
              b.facilityId === r.facilityId &&
              b.medicineId === r.medicineId &&
              b.batchNo === r.batchNo
          );
          const item: InventoryBatch = {
            ...r,
            id:
              idx >= 0
                ? merged[idx].id
                : `bat-imp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            source,
          };
          if (idx >= 0) merged[idx] = item;
          else merged.push(item);
        }
        dispatch({ type: 'APPLY_BATCH_UPDATES', batches: merged });
        showToast(`Imported ${rows.length} validated batch(es) locally.`, 'teal');
      })();
    },
    [online.isOffline, refreshFromServer, showToast, state.batches]
  );

  const importValidatedConsumption = useCallback(
    (rows: ConsumptionCsvRow[]) => {
      if (rows.length === 0) return;
      void (async () => {
        if (!online.isOffline) {
          const res = await apiPost('/api/import/consumption', { rows });
          if (!res.ok) {
            showToast(res.data.error || 'Consumption import rejected.', 'crimson');
            return;
          }
          await refreshFromServer();
          showToast(
            `Imported ${rows.length} daily consumption observations — forecasts recomputed.`,
            'teal'
          );
          return;
        }
        dispatch({
          type: 'MERGE_CONSUMPTION_SERIES',
          rows,
          audit: {
            id: `aud-${Date.now()}`,
            timestamp: nowTimestamp(),
            actor: activeRole.actorName,
            role: activeRole.label,
            action: 'CONSUMPTION_CSV_IMPORT',
            entityRef: `${rows.length} rows`,
            detail: 'Imported daily consumption CSV locally.',
          },
        });
      })();
    },
    [activeRole, online.isOffline, refreshFromServer, showToast]
  );

  const importCsvBatches = useCallback(
    (csvText: string): { updatedCount: number; errors: string[] } => {
      const result = parseAndValidateBatchesCsv(
        csvText,
        new Set(SEED_FACILITIES.map((f) => f.id)),
        new Set(SEED_MEDICINES.map((m) => m.id))
      );
      if (result.validRows.length > 0) {
        importValidatedBatches(result.validRows, 'HMIS CSV');
      }
      return {
        updatedCount: result.validRows.length,
        errors: result.issues
          .filter((i) => i.severity === 'error')
          .map((i) => `Row ${i.rowNumber} (${i.field}): ${i.message}`),
      };
    },
    [importValidatedBatches]
  );

  const importFhirInventoryReport = useCallback(
    (jsonText: string): { updatedCount: number; error?: string } => {
      try {
        const parsed = JSON.parse(jsonText) as {
          inventoryListing?: Array<{
            location?: { reference?: string };
            items?: Array<{
              itemCode?: string;
              batchLotNumber?: string;
              item?: { concept?: { coding?: Array<{ code?: string }> } };
              quantity?: { value?: number };
              lotNumber?: string;
              expiryDays?: number;
            }>;
          }>;
        };
        const extracted: Array<Omit<InventoryBatch, 'id' | 'source'>> = [];
        for (const listing of parsed.inventoryListing || []) {
          const facId = (listing.location?.reference || '').replace(/^Location\//, '');
          for (const it of listing.items || []) {
            const medId = it.itemCode || it.item?.concept?.coding?.[0]?.code || '';
            const qty = Number(it.quantity?.value ?? 0);
            if (facId && medId && Number.isFinite(qty)) {
              extracted.push({
                facilityId: facId,
                medicineId: medId,
                batchNo:
                  it.batchLotNumber || it.lotNumber || `FHIR-${Date.now().toString().slice(-4)}`,
                quantity: Math.round(qty),
                quarantinedQty: 0,
                reservedQty: 0,
                expiryDaysFromNow: it.expiryDays ?? 120,
                shelfLifeTotalDays: 365,
                lastUpdatedDaysAgo: 0,
                recordedVsCountedMismatchPct: 0,
                dispensingLogGapDays: 0,
                shareable: true,
              });
            }
          }
        }
        if (extracted.length === 0) {
          return { updatedCount: 0, error: 'No valid FHIR InventoryReport items found in JSON.' };
        }
        importValidatedBatches(extracted, 'API Sync');
        return { updatedCount: extracted.length };
      } catch {
        return { updatedCount: 0, error: 'Invalid JSON syntax in FHIR InventoryReport.' };
      }
    },
    [importValidatedBatches]
  );

  const toggleMedicineShareable = useCallback(
    (medicineId: string, shareable: boolean) => {
      dispatch({
        type: 'TOGGLE_SHAREABLE',
        medicineId,
        shareable,
        audit: {
          id: `aud-${Date.now()}`,
          timestamp: nowTimestamp(),
          actor: activeRole.actorName,
          role: activeRole.label,
          action: shareable ? 'SHAREABILITY_UNLOCKED' : 'SHAREABILITY_LOCKED',
          entityRef: medicineId,
          detail: `Set shareable=${shareable}.`,
        },
      });
      showToast(
        `${medicineId} marked ${shareable ? 'shareable' : 'non-shareable'}.`,
        shareable ? 'teal' : 'amber'
      );
    },
    [activeRole, showToast]
  );

  const simulateSlaAdvance = useCallback(
    (hoursDelta: number) => {
      const next = Math.max(0, Number((state.overrides.slaHoursElapsed + hoursDelta).toFixed(1)));
      dispatch({ type: 'UPDATE_OVERRIDES', patch: { slaHoursElapsed: next } });
      showToast(`Simulated SLA clock: ${next}h elapsed.`, 'amber');
    },
    [showToast, state.overrides.slaHoursElapsed]
  );

  const updateOverrides = useCallback((patch: Partial<SimulationOverrides>) => {
    dispatch({ type: 'UPDATE_OVERRIDES', patch });
  }, []);

  const setCustomDemandMultiplier = useCallback(
    (facilityId: string, medicineId: string, multiplier: number) => {
      dispatch({ type: 'SET_CUSTOM_DEMAND_MULTIPLIER', facilityId, medicineId, multiplier });
    },
    []
  );

  const setMedicineXTier = useCallback(
    (tier: CriticalityTier) => setMedicineTier('med-x', tier),
    [setMedicineTier]
  );

  const verifyAuditChain = useCallback(async () => {
    try {
      const res = await verifyServerAuditChain();
      setAuditVerification(res);
      showToast(res.detail, res.valid ? 'teal' : 'crimson');
    } catch {
      showToast('Audit chain verification requires server connectivity.', 'amber');
    }
  }, [showToast]);

  const resetSimulation = useCallback(() => {
    void (async () => {
      if (!online.isOffline) {
        const res = await apiPost('/api/simulation/reset', {});
        if (res.ok) {
          await refreshFromServer();
          showToast(
            'Reset operational state to golden baseline (hash-chained audit preserved).',
            'teal'
          );
          return;
        }
      }
      dispatch({ type: 'RESET_STATE' });
      showToast('Simulation reset to clean baseline scenario.', 'teal');
    })();
  }, [online.isOffline, refreshFromServer, showToast]);

  return {
    facilities: SEED_FACILITIES,
    medicines: effectiveMedicines,
    suppliers: SEED_SUPPLIERS,
    routes: SEED_TRANSPORT_ROUTES,
    batches: state.batches,
    budgets: state.budgets,
    credits: state.credits,
    feedback: state.feedback,
    auditLog: state.auditLog,
    auditVerification,
    overrides: state.overrides,
    offlineQueue: state.offlineQueue,
    offlineMode: online.isOffline,
    browserOnline: online.browserOnline,
    manualOfflineOverride: online.manualOfflineOverride,
    setOfflineMode: online.setManualOfflineOverride,
    extraRealizedSavingsInr: state.extraRealizedSavingsInr,
    engine,
    activeRole,
    activeRoleId,
    setActiveRoleId,
    toast,
    showToast,
    acknowledgeProposal,
    approveProposal,
    dispatchTransfer,
    dispatchRouteManifest,
    receiveProcurementOrder,
    confirmReceipt,
    rejectOrFlagProposal,
    executeExpiryAction,
    setMedicineTier,
    updateMedicineSubstitutes,
    recordDispensing,
    updateBatchQuarantineReserve,
    verifyPhysicalCount,
    submitOfflineCount,
    syncOfflineQueue,
    importCsvBatches,
    importValidatedBatches,
    importValidatedConsumption,
    importFhirInventoryReport,
    toggleMedicineShareable,
    simulateSlaAdvance,
    updateOverrides,
    setCustomDemandMultiplier,
    setMedicineXTier,
    verifyAuditChain,
    resetSimulation,
  };
}
