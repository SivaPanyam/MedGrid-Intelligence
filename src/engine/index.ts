import {
  DEFAULT_GOVERNANCE_DIRECTORY,
  TARGET_COVER_DAYS,
  TARGET_PLANNING_DAYS,
  TARGET_SAFETY_DAYS,
  getTierConfig,
  type GovernanceDirectory,
} from '../config/constants';
import { getSeedConsumptionSeries } from '../data/generateConsumption';
import type {
  BudgetAllocation,
  DailyConsumptionPoint,
  ExpiryWatchItem,
  Facility,
  ForecastOutput,
  InventoryBatch,
  Medicine,
  ProposalItem,
  ProposalStateOverride,
  RouteManifest,
  SensitivityRow,
  SimulationOverrides,
  SupplierContract,
  TransportRoute,
} from '../types/supply';
import { classifyAllFacilityMedicines, computeDataConfidence, roundUpToPack } from './classify';
import { computeRemainingAtRiskAfterTransfers, simulateBatchFefoExpiry } from './expiry';
import { buildRouteManifests } from './manifests';
import { getRoute, matchMedicineRedistribution } from './matching';
import { planResidualProcurement } from './procurement';
import { computeSlaMeta, createVerifyCountProposals, prioritiseProposals } from './prioritise';
import { computeMedicineXSensitivity } from './sensitivity';

export {
  TARGET_COVER_DAYS,
  TARGET_PLANNING_DAYS,
  TARGET_SAFETY_DAYS,
  getTierConfig,
  roundUpToPack,
  computeDataConfidence,
  simulateBatchFefoExpiry,
  computeRemainingAtRiskAfterTransfers,
  getRoute,
  computeSlaMeta,
  computeMedicineXSensitivity,
};

export interface EngineParams {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  consumptionSeries?: Record<string, DailyConsumptionPoint[]>;
  routes: TransportRoute[];
  suppliers: SupplierContract[];
  budgets?: BudgetAllocation[];
  governance?: GovernanceDirectory;
  overrides: SimulationOverrides;
  proposalStates: Record<string, ProposalStateOverride>;
  resolvedExpiryBatches?: Record<string, string>;
  skipSensitivity?: boolean;
}

export interface EngineResult {
  forecasts: ForecastOutput[];
  forecastMap: Record<string, ForecastOutput>;
  expiryWatchlist: ExpiryWatchItem[];
  proposals: ProposalItem[];
  top5Actions: ProposalItem[];
  backlogActions: ProposalItem[];
  routeManifests: RouteManifest[];
  medicineXSensitivity: SensitivityRow[];
}

/**
 * Extracts active in-flight transfer and on-order quantities from structured proposal overrides.
 * Supports arbitrary facility and medicine IDs without fragile regex matching.
 */
function aggregateInFlightQuantities(
  proposalStates: Record<string, ProposalStateOverride>,
  facilityIds: Set<string>,
  medicineIds: Set<string>
): { incomingByKey: Record<string, number>; onOrderByMed: Record<string, number> } {
  const incomingByKey: Record<string, number> = {};
  const onOrderByMed: Record<string, number> = {};

  for (const [propId, st] of Object.entries(proposalStates)) {
    if ((st.status !== 'approved' && st.status !== 'dispatched') || !st.quantity) continue;

    if (st.type === 'transfer' && st.targetFacilityId && st.medicineId) {
      const k = `${st.targetFacilityId}:${st.medicineId}`;
      incomingByKey[k] = (incomingByKey[k] || 0) + st.quantity;
      continue;
    }
    if (st.type === 'procurement' && st.medicineId) {
      onOrderByMed[st.medicineId] = (onOrderByMed[st.medicineId] || 0) + st.quantity;
      continue;
    }

    // Structured fallback for legacy override records saved before type/targetFacilityId fields existed
    if (propId.startsWith('proc-')) {
      const medId = propId.slice('proc-'.length);
      if (medicineIds.has(medId)) {
        onOrderByMed[medId] = (onOrderByMed[medId] || 0) + st.quantity;
      }
      continue;
    }

    const stripped = propId.startsWith('exp-xfer-')
      ? propId.slice('exp-xfer-'.length)
      : propId.startsWith('xfer-')
        ? propId.slice('xfer-'.length)
        : null;

    if (stripped) {
      const toIdx = stripped.indexOf('-to-');
      if (toIdx > 0) {
        const rest = stripped.slice(toIdx + 4);
        for (const facId of facilityIds) {
          if (rest.startsWith(`${facId}-`)) {
            const medId = rest.slice(facId.length + 1);
            if (medicineIds.has(medId)) {
              const k = `${facId}:${medId}`;
              incomingByKey[k] = (incomingByKey[k] || 0) + st.quantity;
            }
            break;
          }
        }
      }
    }
  }

  return { incomingByKey, onOrderByMed };
}

/**
 * Pure, deterministic MedGrid Supply Intelligence Engine composer (WP2 + WP3).
 */
export function runSupplyIntelligenceEngine(params: EngineParams): EngineResult {
  const {
    facilities,
    medicines,
    batches,
    consumptionSeries = getSeedConsumptionSeries(),
    routes,
    suppliers,
    budgets = [],
    governance = DEFAULT_GOVERNANCE_DIRECTORY,
    overrides,
    proposalStates,
    resolvedExpiryBatches = {},
    skipSensitivity = false,
  } = params;

  const facilityById = Object.fromEntries(facilities.map((f) => [f.id, f]));
  const supplierByMed = Object.fromEntries(suppliers.map((s) => [s.medicineId, s]));

  const effectiveMedicines = medicines.map((m) => ({
    ...m,
    tier:
      overrides.medicineTierOverrides?.[m.id] ??
      (m.demoCode === 'X' ? overrides.medicineXTier : m.tier),
    substitutes: overrides.medicineSubstituteOverrides?.[m.id] ?? m.substitutes,
  }));
  const medById = Object.fromEntries(effectiveMedicines.map((m) => [m.id, m]));

  const facilityIdSet = new Set(facilities.map((f) => f.id));
  const medicineIdSet = new Set(effectiveMedicines.map((m) => m.id));
  const { incomingByKey, onOrderByMed } = aggregateInFlightQuantities(
    proposalStates,
    facilityIdSet,
    medicineIdSet
  );

  // Stage 1: Real time-series forecasting, risk classification, and FEFO expiry simulation
  const { forecasts, forecastMap, expiryWatchlist } = classifyAllFacilityMedicines({
    facilities,
    medicines: effectiveMedicines,
    batches,
    consumptionSeries,
    supplierByMed,
    overrides,
    incomingByKey,
    onOrderByMed,
    resolvedExpiryBatches,
  });

  // Stage 2A: Data quality verification gate (<70% confidence)
  const proposals: ProposalItem[] = createVerifyCountProposals({
    forecasts,
    facilityById,
    medById,
    batches,
    overrides,
    proposalStates,
    governance,
  });

  // Stage 2B/2C/2D: Per-medicine redistribution, post-transfer expiry absorption, and residual procurement
  let committedBudgetSpendInr = 0;
  for (const med of effectiveMedicines) {
    const supplier = supplierByMed[med.id];
    const matchOutcome = matchMedicineRedistribution({
      medicine: med,
      forecasts,
      batches,
      facilityById,
      routes,
      supplier,
      overrides,
      proposalStates,
      governance,
    });
    proposals.push(...matchOutcome.proposals);

    const procOutcome = planResidualProcurement({
      medicine: med,
      residualGaps: matchOutcome.residualGaps,
      economicsBlock: matchOutcome.economicsBlock,
      nonShareableDonorNames: matchOutcome.nonShareableDonorNames,
      supplier,
      facilityById,
      forecastMap,
      budgets,
      committedBudgetSpendInr,
      overrides,
      proposalStates,
      governance,
    });
    if (procOutcome.proposal) {
      proposals.push(procOutcome.proposal);
      committedBudgetSpendInr += procOutcome.budgetConsumedInr;
    }
  }

  // Stage 3: Prioritise Top-5 daily action queue + backlog
  const { sorted, top5Actions, backlogActions } = prioritiseProposals(proposals);

  // Stage 4: Group approved/in-transit transfers into batched route manifests
  const routeManifests = buildRouteManifests(sorted, medById);

  // Stage 5: Compute live Medicine X sensitivity matrix from real engine runs
  const medicineXSensitivity = skipSensitivity
    ? []
    : computeMedicineXSensitivity({
        facilities,
        medicines: effectiveMedicines,
        batches,
        consumptionSeries,
        routes,
        supplierByMed,
        baseOverrides: overrides,
        governance,
      });

  return {
    forecasts,
    forecastMap,
    expiryWatchlist,
    proposals: sorted,
    top5Actions,
    backlogActions,
    routeManifests,
    medicineXSensitivity,
  };
}

/**
 * Generates 30-day stock depletion trajectory with 80% prediction interval for the Shortage Timeline chart.
 */
export function buildShortageTrajectory(
  fo: ForecastOutput,
  incomingTransferQty = 0,
  transferArrivalDay = 1
) {
  const rows: Array<{
    day: number;
    dayLabel: string;
    expected: number;
    optimistic: number;
    pessimistic: number;
    withTransfer: number;
    safetyLine: number;
    reorderLine: number;
  }> = [];

  const safetyLine = Math.ceil(TARGET_SAFETY_DAYS * fo.expectedDailyDemand);

  for (let d = 0; d <= 30; d++) {
    const arrivalBoost = d >= transferArrivalDay ? incomingTransferQty : 0;
    const expected = Math.max(0, Number((fo.usableStock - fo.expectedDailyDemand * d).toFixed(1)));
    const optimistic = Math.max(0, Number((fo.usableStock - fo.piLowDaily * d).toFixed(1)));
    const pessimistic = Math.max(0, Number((fo.usableStock - fo.piHighDaily * d).toFixed(1)));
    const withTransfer = Math.max(
      0,
      Number((fo.usableStock + arrivalBoost - fo.expectedDailyDemand * d).toFixed(1))
    );

    rows.push({
      day: d,
      dayLabel: d === 0 ? 'Today' : `D+${d}`,
      expected,
      optimistic,
      pessimistic,
      withTransfer,
      safetyLine,
      reorderLine: fo.reorderPointUnits,
    });
  }

  return rows;
}
