import {
  DATA_CONFIDENCE_PENALTIES,
  DATA_CONFIDENCE_THRESHOLD,
  DEFAULT_SUPPLIER_P90_DAYS,
  OVERSTOCK_DAYS_THRESHOLD,
  SCENARIO_MULTIPLIERS,
  TARGET_COVER_DAYS,
  getTierConfig,
} from '../config/constants';
import type {
  DailyConsumptionPoint,
  ExpiryWatchItem,
  Facility,
  ForecastOutput,
  InventoryBatch,
  Medicine,
  RiskStatus,
  SimulationOverrides,
  SupplierContract,
} from '../types/supply';
import { simulateBatchFefoExpiry } from './expiry';
import { forecastSeries } from './forecast';

export function roundUpToPack(qty: number, packSize: number): number {
  if (qty <= 0) return 0;
  const safePack = Math.max(1, packSize);
  return Math.ceil(qty / safePack) * safePack;
}

export function computeDataConfidence(batches: InventoryBatch[]): {
  score: number;
  issues: string[];
} {
  if (batches.length === 0) {
    return {
      score: DATA_CONFIDENCE_PENALTIES.noBatchScore,
      issues: ['No active inventory batch record found'],
    };
  }

  let penalty = 0;
  const issues: string[] = [];

  const maxAge = Math.max(...batches.map((b) => b.lastUpdatedDaysAgo));
  if (maxAge >= DATA_CONFIDENCE_PENALTIES.staleSevereDays) {
    penalty += DATA_CONFIDENCE_PENALTIES.staleSeverePenalty;
    issues.push(`Last inventory update was ${maxAge} days ago`);
  } else if (maxAge >= DATA_CONFIDENCE_PENALTIES.staleModerateDays) {
    penalty += DATA_CONFIDENCE_PENALTIES.staleModeratePenalty;
    issues.push(`Inventory count is ${maxAge} days old`);
  }

  const maxMismatch = Math.max(...batches.map((b) => b.recordedVsCountedMismatchPct));
  if (maxMismatch >= DATA_CONFIDENCE_PENALTIES.mismatchSeverePct) {
    penalty += DATA_CONFIDENCE_PENALTIES.mismatchSeverePenalty;
    issues.push(`${maxMismatch}% mismatch between ledger and last physical count`);
  } else if (maxMismatch >= DATA_CONFIDENCE_PENALTIES.mismatchModeratePct) {
    penalty += DATA_CONFIDENCE_PENALTIES.mismatchModeratePenalty;
    issues.push(`${maxMismatch}% recorded-vs-counted variance`);
  }

  if (batches.some((b) => b.missingBatchMetadata)) {
    penalty += DATA_CONFIDENCE_PENALTIES.missingMetadataPenalty;
    issues.push('Missing manufacturer batch / verified expiry metadata');
  }

  const maxGap = Math.max(...batches.map((b) => b.dispensingLogGapDays));
  if (maxGap >= DATA_CONFIDENCE_PENALTIES.dispensingGapDays) {
    penalty += DATA_CONFIDENCE_PENALTIES.dispensingGapPenalty;
    issues.push(`${maxGap}-day gap in daily dispensing logs`);
  }

  const score = Math.max(
    DATA_CONFIDENCE_PENALTIES.minScore,
    Math.min(DATA_CONFIDENCE_PENALTIES.maxScore, 100 - penalty)
  );
  return { score, issues };
}

/**
 * Resolves scenario + what-if demand multiplier for a (facility, medicine) pair.
 */
export function resolveDemandMultiplier(
  facility: Facility,
  medicine: Medicine,
  overrides: SimulationOverrides
): { multiplier: number; forceSpike: boolean } {
  let multiplier = 1.0;
  let forceSpike = false;

  if (
    medicine.demoCode === 'X' &&
    overrides.medicineXScenario !== 'base' &&
    overrides.medicineXScenario !== 'custom'
  ) {
    const preset = SCENARIO_MULTIPLIERS.medicineX[overrides.medicineXScenario];
    if (facility.code === 'A') {
      multiplier *= preset.aMult;
      if (preset.aMult > 1.2) forceSpike = true;
    } else if (facility.code === 'B') {
      multiplier *= preset.bMult;
      if (preset.bMult > 1.2) forceSpike = true;
    }
  }

  if (medicine.demoCode === 'Y' && facility.code === 'A' && overrides.medicineYOutbreak) {
    multiplier *= SCENARIO_MULTIPLIERS.medicineYOutbreakMultiplier;
    forceSpike = true;
  }

  const key = `${facility.id}:${medicine.id}`;
  const customMult = overrides.customDemandMultipliers[key];
  if (typeof customMult === 'number' && customMult > 0 && customMult !== 1) {
    multiplier *= customMult;
    if (customMult >= 1.25) forceSpike = true;
  }

  return { multiplier, forceSpike };
}

export interface ClassifyResult {
  forecasts: ForecastOutput[];
  forecastMap: Record<string, ForecastOutput>;
  expiryWatchlist: ExpiryWatchItem[];
}

export function classifyAllFacilityMedicines(params: {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  consumptionSeries: Record<string, DailyConsumptionPoint[]>;
  supplierByMed: Record<string, SupplierContract>;
  overrides: SimulationOverrides;
  incomingByKey: Record<string, number>;
  onOrderByMed: Record<string, number>;
  resolvedExpiryBatches?: Record<string, string>;
}): ClassifyResult {
  const {
    facilities,
    medicines,
    batches,
    consumptionSeries,
    supplierByMed,
    overrides,
    incomingByKey,
    onOrderByMed,
    resolvedExpiryBatches = {},
  } = params;

  const forecasts: ForecastOutput[] = [];
  const forecastMap: Record<string, ForecastOutput> = {};
  const expiryWatchlist: ExpiryWatchItem[] = [];

  for (const fac of facilities) {
    for (const med of medicines) {
      const key = `${fac.id}:${med.id}`;
      const facBatches = batches
        .filter((b) => b.facilityId === fac.id && b.medicineId === med.id)
        .sort((a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow);

      const rawSeries = consumptionSeries[key] ?? [];
      const { multiplier, forceSpike } = resolveDemandMultiplier(fac, med, overrides);
      const fc = forecastSeries(rawSeries, {
        demandMultiplier: multiplier,
        forceSpike,
      });

      const dailyDemand = fc.expectedDailyDemand;
      const totalOnHand = facBatches.reduce((sum, b) => sum + b.quantity, 0);
      const quarantinedOrReserved = facBatches.reduce(
        (sum, b) => sum + b.quarantinedQty + b.reservedQty,
        0
      );
      const expiredUnits = facBatches
        .filter((b) => b.expiryDaysFromNow <= 0)
        .reduce((sum, b) => sum + b.quantity, 0);

      const usableStock = Math.max(0, totalOnHand - expiredUnits - quarantinedOrReserved);
      const incomingQty = incomingByKey[key] || 0;
      const onOrderQty = onOrderByMed[med.id] || 0;

      const daysOfCover =
        dailyDemand > 0 ? Number((usableStock / dailyDemand).toFixed(1)) : 999;
      const stockoutDayExpected = Math.max(0, Math.round(daysOfCover));
      const stockoutDayWorst = Math.max(0, Math.floor(usableStock / fc.piHighDaily));
      const stockoutDayBest = Math.max(0, Math.ceil(usableStock / fc.piLowDaily));

      const confidence = computeDataConfidence(facBatches);
      const supplier = supplierByMed[med.id];
      const leadTimeP90 = supplier ? supplier.leadTimeP90Days : DEFAULT_SUPPLIER_P90_DAYS;
      const tierCfg = getTierConfig(med.tier);
      const tierAlertThresholdDays = leadTimeP90 + tierCfg.bufferDays;

      const expirySim = simulateBatchFefoExpiry({
        batches: facBatches,
        dailyDemand,
        facilityId: fac.id,
        medicine: med,
        supplier,
        resolvedExpiryBatches,
      });
      expiryWatchlist.push(...expirySim.items);

      const targetUnits = Number((TARGET_COVER_DAYS * dailyDemand).toFixed(2));
      const reorderPointUnits = Math.ceil(
        dailyDemand * leadTimeP90 + tierCfg.zScore * fc.stdDevDaily * Math.sqrt(leadTimeP90)
      );
      const deficitUnits = Math.max(
        0,
        Number((targetUnits - usableStock - incomingQty).toFixed(2))
      );
      const surplusUnits = Math.max(0, Math.floor(usableStock - targetUnits));

      let riskStatus: RiskStatus = 'healthy';
      if (confidence.score < DATA_CONFIDENCE_THRESHOLD) {
        riskStatus = 'low_confidence';
      } else if (daysOfCover < leadTimeP90) {
        riskStatus = 'critical';
      } else if (daysOfCover < tierAlertThresholdDays || expirySim.totalAtRiskUnits > 0) {
        riskStatus = 'warning';
      } else if (daysOfCover >= OVERSTOCK_DAYS_THRESHOLD && expirySim.totalAtRiskUnits === 0) {
        riskStatus = 'overstock';
      }

      const overstockUnits =
        daysOfCover >= OVERSTOCK_DAYS_THRESHOLD
          ? Math.max(0, usableStock - Math.ceil(targetUnits))
          : 0;

      const fo: ForecastOutput = {
        facilityId: fac.id,
        medicineId: med.id,
        methodLevel: fc.methodLevel,
        methodLabel: fc.methodLabel,
        activeMethod: fc.activeMethod,
        expectedDailyDemand: dailyDemand,
        piLowDaily: fc.piLowDaily,
        piHighDaily: fc.piHighDaily,
        usableStock,
        totalOnHand,
        quarantinedOrReserved,
        incomingQty,
        onOrderQty,
        daysOfCover,
        stockoutDayBest,
        stockoutDayExpected,
        stockoutDayWorst,
        dataConfidencePct: confidence.score,
        dataQualityIssues: confidence.issues,
        riskStatus,
        leadTimeP90,
        tierAlertThresholdDays,
        targetCoverDays: TARGET_COVER_DAYS,
        targetUnits,
        reorderPointUnits,
        surplusUnits,
        deficitUnits,
        expiryRiskUnits: expirySim.totalAtRiskUnits,
        earliestExpiryDays: expirySim.earliestExpiryDays,
        overstockCapitalInr: Math.round(overstockUnits * med.unitCostInr),
        spikeActive: fc.spikeDetected,
        wapeBaselinePct: fc.wapeBaselinePct,
        wapeModelPct: fc.wapeModelPct,
        forecastBias: fc.bias,
        modelDemoted: fc.modelDemoted,
        historyChartPoints: fc.historyChartPoints,
      };

      forecasts.push(fo);
      forecastMap[key] = fo;
    }
  }

  expiryWatchlist.sort(
    (a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow || b.atRiskValueInr - a.atRiskValueInr
  );

  return { forecasts, forecastMap, expiryWatchlist };
}
