import { DEFAULT_GOVERNANCE_DIRECTORY } from '../config/constants';
import { getSeedConsumptionSeries } from '../data/generateConsumption';
import {
  SEED_AUDIT_LOG,
  SEED_BATCHES,
  SEED_BUDGETS,
  SEED_CREDITS_LEDGER,
  SEED_FEEDBACK_LOG,
} from '../data/seedNetwork';
import type {
  AuditLogEntry,
  BudgetAllocation,
  CreditLedgerEntry,
  CriticalityTier,
  DailyConsumptionPoint,
  FeedbackEntry,
  InventoryBatch,
  OfflineCountDraft,
  ProposalItem,
  ProposalStateOverride,
  SimulationOverrides,
} from '../types/supply';
import { DEFAULT_OVERRIDES } from './roles';

export interface SupplyStoreState {
  batches: InventoryBatch[];
  consumptionSeries: Record<string, DailyConsumptionPoint[]>;
  budgets: BudgetAllocation[];
  credits: CreditLedgerEntry[];
  feedback: FeedbackEntry[];
  auditLog: AuditLogEntry[];
  proposalStates: Record<string, ProposalStateOverride>;
  overrides: SimulationOverrides;
  offlineQueue: OfflineCountDraft[];
  shareableMedicines: Record<string, boolean>;
  resolvedExpiryBatches: Record<string, string>;
  extraRealizedSavingsInr: number;
}

export type SupplyState = SupplyStoreState;

export function createInitialSupplyState(): SupplyStoreState {
  return {
    batches: SEED_BATCHES,
    consumptionSeries: getSeedConsumptionSeries(),
    budgets: SEED_BUDGETS,
    credits: SEED_CREDITS_LEDGER,
    feedback: SEED_FEEDBACK_LOG,
    auditLog: SEED_AUDIT_LOG,
    proposalStates: {},
    overrides: DEFAULT_OVERRIDES,
    offlineQueue: [],
    shareableMedicines: {},
    resolvedExpiryBatches: {},
    extraRealizedSavingsInr: 0,
  };
}

export type SupplyAction =
  | { type: 'HYDRATE_FROM_SERVER'; payload: Partial<SupplyStoreState> }
  | { type: 'SET_OFFLINE_QUEUE'; queue: OfflineCountDraft[] }
  | { type: 'ENQUEUE_OFFLINE_DRAFT'; draft: OfflineCountDraft }
  | { type: 'UPDATE_OVERRIDES'; patch: Partial<SimulationOverrides> }
  | {
      type: 'SET_CUSTOM_DEMAND_MULTIPLIER';
      facilityId: string;
      medicineId: string;
      multiplier: number;
    }
  | { type: 'TOGGLE_SHAREABLE'; medicineId: string; shareable: boolean; audit: AuditLogEntry }
  | { type: 'SET_MEDICINE_TIER'; medicineId: string; tier: CriticalityTier; audit: AuditLogEntry }
  | {
      type: 'SET_MEDICINE_SUBSTITUTES';
      medicineId: string;
      substitutes: string[];
      audit: AuditLogEntry;
    }
  | {
      type: 'RECORD_EXPIRY_ACTION';
      batchId: string;
      actionLabel: string;
      savingsDelta: number;
      audit: AuditLogEntry;
    }
  | {
      type: 'APPLY_PROPOSAL_STATE';
      proposalId: string;
      override: ProposalStateOverride;
      audit: AuditLogEntry;
      feedback?: FeedbackEntry;
      credit?: CreditLedgerEntry;
      budgetDeltaInr?: number;
      savingsDeltaInr?: number;
    }
  | {
      type: 'APPLY_BATCH_UPDATES';
      batches: InventoryBatch[];
      audit?: AuditLogEntry;
      extraSavingsInr?: number;
      proposalPatch?: { id: string; override: ProposalStateOverride };
      creditSettleMatch?: { donorId: string; receiverId: string; medicineId: string };
      feedback?: FeedbackEntry;
    }
  | {
      type: 'MERGE_CONSUMPTION_SERIES';
      rows: Array<{
        facilityId: string;
        medicineId: string;
        date: string;
        dispensed: number;
        isSpike: boolean;
      }>;
      audit: AuditLogEntry;
    }
  | { type: 'RESET_STATE' };

export function supplyReducer(state: SupplyStoreState, action: SupplyAction): SupplyStoreState {
  switch (action.type) {
    case 'HYDRATE_FROM_SERVER':
      return {
        ...state,
        batches: action.payload.batches?.length ? action.payload.batches : state.batches,
        consumptionSeries:
          action.payload.consumptionSeries &&
          Object.keys(action.payload.consumptionSeries).length > 0
            ? action.payload.consumptionSeries
            : state.consumptionSeries,
        budgets: action.payload.budgets?.length ? action.payload.budgets : state.budgets,
        credits: action.payload.credits ?? state.credits,
        feedback: action.payload.feedback ?? state.feedback,
        auditLog: action.payload.auditLog?.length ? action.payload.auditLog : state.auditLog,
        proposalStates: action.payload.proposalStates ?? state.proposalStates,
        resolvedExpiryBatches: action.payload.resolvedExpiryBatches ?? state.resolvedExpiryBatches,
        overrides: action.payload.overrides
          ? { ...DEFAULT_OVERRIDES, ...action.payload.overrides }
          : state.overrides,
      };

    case 'SET_OFFLINE_QUEUE':
      return { ...state, offlineQueue: action.queue };

    case 'ENQUEUE_OFFLINE_DRAFT':
      return { ...state, offlineQueue: [action.draft, ...state.offlineQueue] };

    case 'UPDATE_OVERRIDES':
      return {
        ...state,
        overrides: { ...state.overrides, ...action.patch },
      };

    case 'SET_CUSTOM_DEMAND_MULTIPLIER':
      return {
        ...state,
        overrides: {
          ...state.overrides,
          medicineXScenario:
            action.medicineId === 'med-x' ? 'custom' : state.overrides.medicineXScenario,
          customDemandMultipliers: {
            ...state.overrides.customDemandMultipliers,
            [`${action.facilityId}:${action.medicineId}`]: action.multiplier,
          },
        },
      };

    case 'TOGGLE_SHAREABLE':
      return {
        ...state,
        shareableMedicines: {
          ...state.shareableMedicines,
          [action.medicineId]: action.shareable,
        },
        batches: state.batches.map((b) =>
          b.medicineId === action.medicineId ? { ...b, shareable: action.shareable } : b
        ),
        auditLog: [action.audit, ...state.auditLog],
      };

    case 'SET_MEDICINE_TIER':
      return {
        ...state,
        overrides: {
          ...state.overrides,
          medicineXTier:
            action.medicineId === 'med-x' ? action.tier : state.overrides.medicineXTier,
          medicineTierOverrides: {
            ...state.overrides.medicineTierOverrides,
            [action.medicineId]: action.tier,
          },
        },
        auditLog: [action.audit, ...state.auditLog],
      };

    case 'SET_MEDICINE_SUBSTITUTES':
      return {
        ...state,
        overrides: {
          ...state.overrides,
          medicineSubstituteOverrides: {
            ...state.overrides.medicineSubstituteOverrides,
            [action.medicineId]: action.substitutes,
          },
        },
        auditLog: [action.audit, ...state.auditLog],
      };

    case 'RECORD_EXPIRY_ACTION':
      return {
        ...state,
        resolvedExpiryBatches: {
          ...state.resolvedExpiryBatches,
          [action.batchId]: action.actionLabel,
        },
        extraRealizedSavingsInr: state.extraRealizedSavingsInr + action.savingsDelta,
        auditLog: [action.audit, ...state.auditLog],
      };

    case 'APPLY_PROPOSAL_STATE': {
      const nextBudgets = action.budgetDeltaInr
        ? state.budgets.map((b) =>
            b.id === DEFAULT_GOVERNANCE_DIRECTORY.defaultBudgetPoolId
              ? { ...b, spentInr: b.spentInr + (action.budgetDeltaInr || 0) }
              : b
          )
        : state.budgets;

      return {
        ...state,
        budgets: nextBudgets,
        proposalStates: {
          ...state.proposalStates,
          [action.proposalId]: action.override,
        },
        credits: action.credit ? [action.credit, ...state.credits] : state.credits,
        feedback: action.feedback ? [action.feedback, ...state.feedback] : state.feedback,
        extraRealizedSavingsInr: state.extraRealizedSavingsInr + (action.savingsDeltaInr || 0),
        auditLog: [action.audit, ...state.auditLog],
      };
    }

    case 'APPLY_BATCH_UPDATES': {
      const nextCredits = action.creditSettleMatch
        ? state.credits.map((c) =>
            c.donorFacilityId === action.creditSettleMatch!.donorId &&
            c.receiverFacilityId === action.creditSettleMatch!.receiverId &&
            c.medicineId === action.creditSettleMatch!.medicineId &&
            c.status === 'Pending Receipt'
              ? { ...c, status: 'Credited' as const }
              : c
          )
        : state.credits;

      return {
        ...state,
        batches: action.batches,
        credits: nextCredits,
        proposalStates: action.proposalPatch
          ? {
              ...state.proposalStates,
              [action.proposalPatch.id]: action.proposalPatch.override,
            }
          : state.proposalStates,
        feedback: action.feedback ? [action.feedback, ...state.feedback] : state.feedback,
        extraRealizedSavingsInr: state.extraRealizedSavingsInr + (action.extraSavingsInr || 0),
        auditLog: action.audit ? [action.audit, ...state.auditLog] : state.auditLog,
      };
    }

    case 'MERGE_CONSUMPTION_SERIES': {
      const nextSeries = { ...state.consumptionSeries };
      for (const r of action.rows) {
        const key = `${r.facilityId}:${r.medicineId}`;
        const existing = [...(nextSeries[key] || [])];
        const idx = existing.findIndex((p) => p.date === r.date);
        if (idx >= 0) {
          existing[idx] = { ...existing[idx], dispensed: r.dispensed, isSpike: r.isSpike };
        } else {
          existing.push({
            date: r.date,
            dayIndex: existing.length,
            dispensed: r.dispensed,
            isSpike: r.isSpike,
          });
        }
        existing.sort((a, b) => a.date.localeCompare(b.date));
        nextSeries[key] = existing.map((p, i) => ({ ...p, dayIndex: i }));
      }
      return {
        ...state,
        consumptionSeries: nextSeries,
        auditLog: [action.audit, ...state.auditLog],
      };
    }

    case 'RESET_STATE':
      return createInitialSupplyState();

    default:
      return state;
  }
}

/** Helper to build a structured ProposalStateOverride from a ProposalItem. */
export function buildProposalOverride(
  proposal: ProposalItem,
  patch: Partial<ProposalStateOverride> & {
    status: ProposalStateOverride['status'];
    updatedAt: string;
  }
): ProposalStateOverride {
  return {
    type: proposal.type,
    donorFacilityId: proposal.donorFacilityId,
    targetFacilityId: proposal.targetFacilityId,
    medicineId: proposal.medicineId,
    quantity: proposal.quantity,
    ...patch,
  };
}
