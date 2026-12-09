import {
  EXPIRY_RESEQUENCE_WINDOW_DAYS,
  EXPIRY_RETURN_WINDOW_DAYS,
  EXPIRY_WATCH_WINDOW_DAYS,
} from '../config/constants';
import type {
  ExpiryActionStep,
  ExpiryWatchItem,
  InventoryBatch,
  Medicine,
  SupplierContract,
} from '../types/supply';

export interface BatchExpirySimulationResult {
  totalAtRiskUnits: number;
  earliestExpiryDays: number;
  items: ExpiryWatchItem[];
}

/**
 * Pure FEFO batch-by-batch expiry simulation for one (facility, medicine) pair.
 * Computes exact at-risk units and assigns the 5-step Expiry Action Ladder.
 */
export function simulateBatchFefoExpiry(params: {
  batches: InventoryBatch[];
  dailyDemand: number;
  facilityId: string;
  medicine: Medicine;
  supplier?: SupplierContract;
  resolvedExpiryBatches?: Record<string, string>;
}): BatchExpirySimulationResult {
  const {
    batches,
    dailyDemand,
    facilityId,
    medicine,
    supplier,
    resolvedExpiryBatches = {},
  } = params;

  const sorted = [...batches].sort((a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow);
  let cumulativeDaysConsumed = 0;
  let totalAtRiskUnits = 0;
  const earliestExpiryDays = sorted.length > 0 ? sorted[0].expiryDaysFromNow : 180;
  const items: ExpiryWatchItem[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const b = sorted[i];
    const batchUsable = Math.max(0, b.quantity - b.quarantinedQty - b.reservedQty);
    if (batchUsable <= 0 || b.expiryDaysFromNow <= 0) continue;

    const remainingWindowDays = Math.max(0, b.expiryDaysFromNow - cumulativeDaysConsumed);
    const consumableBeforeExpiry =
      dailyDemand > 0 ? Math.floor(remainingWindowDays * dailyDemand) : 0;
    const atRisk = Math.max(0, batchUsable - consumableBeforeExpiry);
    if (dailyDemand > 0) {
      cumulativeDaysConsumed += Math.min(batchUsable, consumableBeforeExpiry) / dailyDemand;
    }

    if (atRisk > 0 && b.expiryDaysFromNow <= EXPIRY_WATCH_WINDOW_DAYS) {
      totalAtRiskUnits += atRisk;

      let step: ExpiryActionStep = 'transfer_high_demand';
      let stepLabel = 'Step 2 · Transfer to Higher-Demand Facility';
      let detail = `${atRisk} units exceed ${b.expiryDaysFromNow}-day local consumption (${consumableBeforeExpiry} units). Prioritise inter-facility transfer.`;

      if (sorted.length > 1 && i === 0 && b.expiryDaysFromNow <= EXPIRY_RESEQUENCE_WINDOW_DAYS) {
        step = 'resequence_fefo';
        stepLabel = 'Step 1 · Re-sequence FEFO Dispensing + Transfer';
        detail = `Older batch ${b.batchNo} (${b.expiryDaysFromNow}d) sits behind newer stock. Enforce FEFO dispensing first and transfer excess.`;
      } else if (b.expiryDaysFromNow <= EXPIRY_RETURN_WINDOW_DAYS) {
        step = supplier?.returnableBeforeExpiry ? 'supplier_return' : 'programme_use';
        stepLabel = supplier?.returnableBeforeExpiry
          ? 'Step 3 · Supplier Return / Exchange'
          : 'Step 4 · Approved Programme / Camp Use';
        detail = `Only ${b.expiryDaysFromNow} days left — below transfer threshold. Route to ${
          supplier?.returnableBeforeExpiry
            ? 'contracted supplier return'
            : 'approved community camp / programme use'
        }.`;
      } else if (medicine.tier === 3 && atRisk > 25 && b.expiryDaysFromNow <= 25) {
        step = 'documented_writeoff';
        stepLabel = 'Step 5 · Documented Write-off Review';
        detail = 'Slow-moving routine batch near expiry with no network absorber.';
      }

      items.push({
        batchId: b.id,
        batchNo: b.batchNo,
        facilityId,
        medicineId: medicine.id,
        quantity: batchUsable,
        expiryDaysFromNow: b.expiryDaysFromNow,
        consumableBeforeExpiry,
        atRiskUnits: atRisk,
        atRiskValueInr: Math.round(atRisk * medicine.unitCostInr),
        recommendedStep: step,
        recommendedStepLabel: stepLabel,
        actionLadderDetail: detail,
        resolvedAction: resolvedExpiryBatches[b.id],
      });
    }
  }

  return { totalAtRiskUnits, earliestExpiryDays, items };
}

/**
 * Recomputes a donor's remaining at-risk units AFTER netting committed FEFO transfer outflows.
 * Fixes the WP3 b_high defect where secondary expiry-absorption offers previously used
 * pre-transfer donor.expiryRiskUnits instead of post-transfer remaining at-risk units.
 */
export function computeRemainingAtRiskAfterTransfers(
  batches: InventoryBatch[],
  dailyDemand: number,
  committedOutflowUnits: number
): { remainingAtRiskUnits: number; earliestAtRiskExpiryDays: number } {
  const sorted = [...batches].sort((a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow);
  let outflowRemaining = Math.max(0, committedOutflowUnits);
  let cumulativeDaysConsumed = 0;
  let remainingAtRiskUnits = 0;
  let earliestAtRiskExpiryDays = sorted.length > 0 ? sorted[0].expiryDaysFromNow : 180;

  for (const b of sorted) {
    const rawUsable = Math.max(0, b.quantity - b.quarantinedQty - b.reservedQty);
    if (rawUsable <= 0 || b.expiryDaysFromNow <= 0) continue;

    // FEFO dispatch draws from the earliest-expiring batch first
    const pulled = Math.min(rawUsable, outflowRemaining);
    outflowRemaining -= pulled;
    const afterTransferQty = rawUsable - pulled;
    if (afterTransferQty <= 0) continue;

    const remainingWindowDays = Math.max(0, b.expiryDaysFromNow - cumulativeDaysConsumed);
    const consumableBeforeExpiry =
      dailyDemand > 0 ? Math.floor(remainingWindowDays * dailyDemand) : 0;
    const atRisk = Math.max(0, afterTransferQty - consumableBeforeExpiry);
    if (dailyDemand > 0) {
      cumulativeDaysConsumed += Math.min(afterTransferQty, consumableBeforeExpiry) / dailyDemand;
    }

    if (atRisk > 0 && b.expiryDaysFromNow <= EXPIRY_WATCH_WINDOW_DAYS) {
      if (remainingAtRiskUnits === 0) {
        earliestAtRiskExpiryDays = b.expiryDaysFromNow;
      }
      remainingAtRiskUnits += atRisk;
    }
  }

  return { remainingAtRiskUnits, earliestAtRiskExpiryDays };
}
