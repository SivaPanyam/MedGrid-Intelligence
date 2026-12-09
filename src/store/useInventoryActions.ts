import { useCallback, type Dispatch } from 'react';
import { apiPost } from '../services/apiClient';
import type { CriticalityTier } from '../types/supply';
import { nowTimestamp } from '../utils/format';
import type { RoleDefinition } from './roles';
import type { SupplyAction, SupplyState } from './supplyReducer';
import { useImportSyncActions } from './useImportSyncActions';

export interface InventoryActionsContext {
  state: SupplyState;
  dispatch: Dispatch<SupplyAction>;
  activeRole: RoleDefinition;
  isOffline: boolean;
  refreshFromServer: () => Promise<void>;
  showToast: (message: string, tone?: 'teal' | 'amber' | 'crimson') => void;
}

export function useInventoryActions({
  state,
  dispatch,
  activeRole,
  isOffline,
  refreshFromServer,
  showToast,
}: InventoryActionsContext) {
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
      if (!isOffline) {
        void apiPost(`/api/expiry/${encodeURIComponent(batchId)}/action`, { actionLabel }).then(
          () => refreshFromServer()
        );
      }
      showToast(`Expiry ladder action logged: ${labelMap[actionType]}`, 'teal');
    },
    [activeRole, dispatch, isOffline, refreshFromServer, showToast]
  );

  const setMedicineTier = useCallback(
    (medicineId: string, tier: CriticalityTier) => {
      void (async () => {
        if (!isOffline) {
          const res = await apiPost('/api/clinical/tier', { medicineId, tier });
          if (!res.ok) {
            showToast(
              res.data.error || 'Only CMO / Admin can modify criticality tiers.',
              'crimson'
            );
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
    [activeRole, dispatch, isOffline, refreshFromServer, showToast]
  );

  const updateMedicineSubstitutes = useCallback(
    (medicineId: string, substitutes: string[]) => {
      void (async () => {
        if (!isOffline) {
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
    [activeRole, dispatch, isOffline, refreshFromServer, showToast]
  );

  const recordDispensing = useCallback(
    (facilityId: string, medicineId: string, qty: number) => {
      void (async () => {
        if (!isOffline) {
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
    [activeRole, dispatch, isOffline, refreshFromServer, showToast, state.batches]
  );

  const updateBatchQuarantineReserve = useCallback(
    (batchId: string, quarantinedQty: number, reservedQty: number, shareable?: boolean) => {
      const existing = state.batches.find((b) => b.id === batchId);
      const effectiveShareable = shareable ?? existing?.shareable ?? true;
      void (async () => {
        if (!isOffline) {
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
    [dispatch, isOffline, refreshFromServer, showToast, state.batches]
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
        if (!isOffline) {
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
    [activeRole, dispatch, isOffline, refreshFromServer, showToast, state.batches]
  );

  const importSync = useImportSyncActions({
    state,
    dispatch,
    activeRole,
    isOffline,
    refreshFromServer,
    showToast,
    verifyPhysicalCount,
  });

  return {
    executeExpiryAction,
    setMedicineTier,
    updateMedicineSubstitutes,
    recordDispensing,
    updateBatchQuarantineReserve,
    verifyPhysicalCount,
    ...importSync,
  };
}
