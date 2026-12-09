import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { DEFAULT_GOVERNANCE_DIRECTORY } from '../config/constants';
import {
  SEED_FACILITIES,
  SEED_MEDICINES,
  SEED_SUPPLIERS,
  SEED_TRANSPORT_ROUTES,
} from '../data/seedNetwork';
import type { EngineParams } from '../engine';
import {
  apiPost,
  fetchServerState,
  switchDemoRole,
  verifyServerAuditChain,
  type AuditVerifyResult,
} from '../services/apiClient';
import { loadOfflineDraftsFromDb } from '../services/offlineDb';
import { DEFAULT_OVERRIDES, ROLES, type NavViewId, type RoleDefinition } from '../store/roles';
import { createInitialSupplyState, supplyReducer } from '../store/supplyReducer';
import { useInventoryActions } from '../store/useInventoryActions';
import { useProposalActions } from '../store/useProposalActions';
import type { CriticalityTier, RoleId, SimulationOverrides } from '../types/supply';
import { nowTimestamp } from '../utils/format';
import { useEngineWorker } from './useEngineWorker';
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

  const showToast = useCallback((message: string, tone: 'teal' | 'amber' | 'crimson' = 'teal') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4400);
    return () => clearTimeout(t);
  }, [toast]);

  // Initial load: authenticate default non-privileged demo role, hydrate from SQLite, load IndexedDB drafts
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
        // Offline or demo-switch disabled fallback: local seed state already active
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

  const setActiveRoleId = useCallback(
    (roleId: RoleId) => {
      setActiveRoleIdState(roleId);
      void switchDemoRole(roleId).catch((err) => {
        if (roleId === 'admin' || roleId === 'cmo') {
          showToast(
            err instanceof Error
              ? err.message
              : 'Admin and CMO roles require password login via /api/auth/login (previewing read-only perspective).',
            'amber'
          );
        }
      });
    },
    [showToast]
  );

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

  const engineParams: EngineParams = useMemo(
    () => ({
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

  const engine = useEngineWorker(engineParams);

  const refreshFromServer = useCallback(async () => {
    try {
      const fresh = await fetchServerState();
      dispatch({ type: 'HYDRATE_FROM_SERVER', payload: fresh });
    } catch {
      // ignore if offline
    }
  }, []);

  const proposalActions = useProposalActions({
    state,
    dispatch,
    engine,
    effectiveMedicines,
    activeRole,
    isOffline: online.isOffline,
    refreshFromServer,
    showToast,
  });

  const inventoryActions = useInventoryActions({
    state,
    dispatch,
    activeRole,
    isOffline: online.isOffline,
    refreshFromServer,
    showToast,
  });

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
    (tier: CriticalityTier) => inventoryActions.setMedicineTier('med-x', tier),
    [inventoryActions]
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
    ...proposalActions,
    ...inventoryActions,
    toggleMedicineShareable,
    simulateSlaAdvance,
    updateOverrides,
    setCustomDemandMultiplier,
    setMedicineXTier,
    verifyAuditChain,
    resetSimulation,
  };
}
