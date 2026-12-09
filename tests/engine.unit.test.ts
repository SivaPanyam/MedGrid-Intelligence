import { describe, expect, it } from 'vitest';
import {
  DATA_CONFIDENCE_PENALTIES,
  DEFAULT_GOVERNANCE_DIRECTORY,
  getTierConfig,
  ROI_ASSUMPTIONS,
  TARGET_COVER_DAYS,
} from '../src/config/constants';
import { getSeedConsumptionSeries } from '../src/data/generateConsumption';
import {
  SEED_BATCHES,
  SEED_BUDGETS,
  SEED_FACILITIES,
  SEED_MEDICINES,
  SEED_SUPPLIERS,
  SEED_TRANSPORT_ROUTES,
} from '../src/data/seedNetwork';
import {
  buildShortageTrajectory,
  computeDataConfidence,
  computeRemainingAtRiskAfterTransfers,
  computeSlaMeta,
  getRoute,
  roundUpToPack,
  runSupplyIntelligenceEngine,
  simulateBatchFefoExpiry,
} from '../src/engine';
import { DEFAULT_OVERRIDES } from '../src/store/roles';
import type { BudgetAllocation, InventoryBatch } from '../src/types/supply';

describe('WP4 Engine Unit Tests', () => {
  it('rounds positive quantities up to packSize multiples and returns 0 for <= 0', () => {
    expect(roundUpToPack(0, 10)).toBe(0);
    expect(roundUpToPack(-5, 10)).toBe(0);
    expect(roundUpToPack(1, 10)).toBe(10);
    expect(roundUpToPack(10, 10)).toBe(10);
    expect(roundUpToPack(11, 10)).toBe(20);
    expect(roundUpToPack(17, 5)).toBe(20);
    expect(roundUpToPack(7, 0)).toBe(7);
  });

  it('returns distinct clinical tier configurations for Tiers 1, 2, and 3', () => {
    const t1 = getTierConfig(1);
    const t2 = getTierConfig(2);
    const t3 = getTierConfig(3);
    expect(t1.zScore).toBeGreaterThan(t2.zScore);
    expect(t2.zScore).toBeGreaterThan(t3.zScore);
    expect(t1.slaHours).toBeLessThan(t2.slaHours);
    expect(t2.slaHours).toBeLessThan(t3.slaHours);
  });

  it('scores data confidence accurately and flags staleness, mismatch, metadata, and log gaps', () => {
    expect(computeDataConfidence([]).score).toBe(DATA_CONFIDENCE_PENALTIES.noBatchScore);

    const healthyBatch: InventoryBatch = {
      id: 'b-ok',
      facilityId: 'fac-a',
      medicineId: 'med-x',
      batchNo: 'B-01',
      quantity: 50,
      quarantinedQty: 0,
      reservedQty: 0,
      expiryDaysFromNow: 120,
      shelfLifeTotalDays: 365,
      lastUpdatedDaysAgo: 0,
      recordedVsCountedMismatchPct: 1,
      dispensingLogGapDays: 0,
      source: 'API Sync',
      shareable: true,
    };
    const healthy = computeDataConfidence([healthyBatch]);
    expect(healthy.score).toBe(DATA_CONFIDENCE_PENALTIES.maxScore);
    expect(healthy.issues).toHaveLength(0);

    const degraded = computeDataConfidence([
      {
        ...healthyBatch,
        lastUpdatedDaysAgo: 10,
        recordedVsCountedMismatchPct: 18,
        missingBatchMetadata: true,
        dispensingLogGapDays: 5,
      },
    ]);
    expect(degraded.score).toBeLessThan(70);
    expect(degraded.issues.length).toBeGreaterThanOrEqual(4);
  });

  it('simulates FEFO batch expiry and computes remaining at-risk units after committed transfers', () => {
    const medX = SEED_MEDICINES.find((m) => m.id === 'med-x')!;
    const batches: InventoryBatch[] = [
      {
        id: 'b1',
        facilityId: 'fac-b',
        medicineId: 'med-x',
        batchNo: 'EARLY',
        quantity: 100,
        quarantinedQty: 0,
        reservedQty: 0,
        expiryDaysFromNow: 30,
        shelfLifeTotalDays: 60,
        lastUpdatedDaysAgo: 0,
        recordedVsCountedMismatchPct: 0,
        dispensingLogGapDays: 0,
        source: 'API Sync',
        shareable: true,
      },
    ];

    // At 2.0/day for 30 days -> 60 consumable, 40 at risk
    const simBase = simulateBatchFefoExpiry({
      batches,
      dailyDemand: 2.0,
      facilityId: 'fac-b',
      medicine: medX,
    });
    expect(simBase.totalAtRiskUnits).toBe(40);
    expect(simBase.items[0]?.atRiskUnits).toBe(40);

    // After transferring 20 units out at 2.0/day -> 80 left, 60 consumable -> 20 remaining at risk
    const afterBase = computeRemainingAtRiskAfterTransfers(batches, 2.0, 20);
    expect(afterBase.remainingAtRiskUnits).toBe(20);

    // Under b_high (~3.0/day) after transferring 20 units out -> 80 left, 90 consumable -> 0 at risk!
    const afterBHigh = computeRemainingAtRiskAfterTransfers(batches, 3.0, 20);
    expect(afterBHigh.remainingAtRiskUnits).toBe(0);
  });

  it('computes SLA deadline, escalation threshold, and breach labels', () => {
    const t1Fresh = computeSlaMeta({
      slaHours: 4,
      elapsedHours: 0,
      baseApprover: 'Rajeshwar Gowda',
      baseRole: 'Donor Manager',
      status: 'proposed',
      fastTrack: true,
      baseLabel: '4h Fast Track',
      governance: DEFAULT_GOVERNANCE_DIRECTORY,
    });
    expect(t1Fresh.slaRemainingHours).toBe(4);
    expect(t1Fresh.slaEscalated).toBe(false);
    expect(t1Fresh.approverName).toBe('Rajeshwar Gowda');

    const t1Breach = computeSlaMeta({
      slaHours: 4,
      elapsedHours: 5,
      baseApprover: 'Rajeshwar Gowda',
      baseRole: 'Donor Manager',
      status: 'proposed',
      fastTrack: true,
      baseLabel: '4h Fast Track',
      governance: DEFAULT_GOVERNANCE_DIRECTORY,
    });
    expect(t1Breach.slaRemainingHours).toBe(0);
    expect(t1Breach.slaEscalated).toBe(true);
    expect(t1Breach.approverName).toBe(DEFAULT_GOVERNANCE_DIRECTORY.escalationTargetName);
    expect(t1Breach.slaLabel).toContain('Escalated');
  });

  it('resolves direct and fallback transport routes cleanly', () => {
    const direct = getRoute(SEED_TRANSPORT_ROUTES, 'fac-b', 'fac-a', 0);
    expect(direct.travelDays).toBeGreaterThan(0);
    expect(direct.costInr).toBeGreaterThan(0);

    const delayed = getRoute(SEED_TRANSPORT_ROUTES, 'fac-b', 'fac-a', 2);
    expect(delayed.travelDays).toBe(direct.travelDays + 2);

    const unknown = getRoute(SEED_TRANSPORT_ROUTES, 'fac-custom-1', 'fac-custom-2', 0);
    expect(unknown.travelDays).toBeGreaterThan(0);
    expect(unknown.coldChainVehicle).toBe(true);
  });

  it('evaluates transparent transfer savings without an arbitrary 0.4 multiplier', () => {
    const result = runSupplyIntelligenceEngine({
      facilities: SEED_FACILITIES,
      medicines: SEED_MEDICINES,
      batches: SEED_BATCHES,
      consumptionSeries: getSeedConsumptionSeries(),
      routes: SEED_TRANSPORT_ROUTES,
      suppliers: SEED_SUPPLIERS,
      budgets: SEED_BUDGETS,
      overrides: DEFAULT_OVERRIDES,
      proposalStates: {},
      skipSensitivity: true,
    });

    const xfer = result.proposals.find((p) => p.id === 'xfer-fac-b-to-fac-a-med-x');
    expect(xfer).toBeDefined();
    expect(xfer!.quantity).toBe(20);
    const medX = SEED_MEDICINES.find((m) => m.id === 'med-x')!;
    const supplier = SEED_SUPPLIERS.find((s) => s.medicineId === 'med-x');
    const route = getRoute(SEED_TRANSPORT_ROUTES, 'fac-b', 'fac-a', 0);
    const emergencyPct =
      supplier?.emergencyPremiumPct ?? ROI_ASSUMPTIONS.defaultEmergencyPremiumPct;
    const expiryAvoided = xfer!.donorPreview?.expiryWasteAvoidedUnits ?? 0;

    const expectedSavings = Math.max(
      0,
      Math.round(
        expiryAvoided * medX.unitCostInr +
          xfer!.quantity * medX.unitCostInr * (emergencyPct / 100) -
          route.costInr
      )
    );
    expect(xfer!.savingsInr).toBe(expectedSavings);
    expect(xfer!.savingsFormula).not.toContain('0.4');
  });

  it('fails the Budget Ceiling Check constraint (passed: false) when the procurement budget pool is exhausted', () => {
    const exhaustedBudgets: BudgetAllocation[] = SEED_BUDGETS.map((b) => ({
      ...b,
      spentInr: b.ceilingInr - 50,
    }));

    const result = runSupplyIntelligenceEngine({
      facilities: SEED_FACILITIES,
      medicines: SEED_MEDICINES,
      batches: SEED_BATCHES,
      consumptionSeries: getSeedConsumptionSeries(),
      routes: SEED_TRANSPORT_ROUTES,
      suppliers: SEED_SUPPLIERS,
      budgets: exhaustedBudgets,
      overrides: { ...DEFAULT_OVERRIDES, medicineYOutbreak: true },
      proposalStates: {},
      skipSensitivity: true,
    });

    const proc = result.proposals.find((p) => p.type === 'procurement');
    expect(proc).toBeDefined();
    const budgetCheck = proc!.constraints.find((c) => c.label === 'Budget Ceiling Check');
    expect(budgetCheck).toBeDefined();
    expect(budgetCheck!.passed).toBe(false);
    expect(proc!.reasonCodes).toContain('BUDGET_CEILING_EXCEEDED');
  });

  it('builds a 31-point shortage depletion trajectory with arrival boost and safety lines', () => {
    const result = runSupplyIntelligenceEngine({
      facilities: SEED_FACILITIES,
      medicines: SEED_MEDICINES,
      batches: SEED_BATCHES,
      consumptionSeries: getSeedConsumptionSeries(),
      routes: SEED_TRANSPORT_ROUTES,
      suppliers: SEED_SUPPLIERS,
      budgets: SEED_BUDGETS,
      overrides: DEFAULT_OVERRIDES,
      proposalStates: {},
      skipSensitivity: true,
    });

    const foA = result.forecastMap['fac-a:med-x'];
    expect(foA).toBeDefined();
    expect(foA.targetCoverDays).toBe(TARGET_COVER_DAYS);
    const traj = buildShortageTrajectory(foA, 20, 1);
    expect(traj).toHaveLength(31);
    expect(traj[0].dayLabel).toBe('Today');
    expect(traj[1].withTransfer).toBeGreaterThan(traj[1].expected);
  });

  it('aggregates structured and legacy in-flight proposals and builds batched route manifests', () => {
    const result = runSupplyIntelligenceEngine({
      facilities: SEED_FACILITIES,
      medicines: SEED_MEDICINES,
      batches: [
        ...SEED_BATCHES,
        {
          id: 'bat-expired-test',
          facilityId: 'fac-a',
          medicineId: 'med-x',
          batchNo: 'EXP-OLD',
          quantity: 12,
          quarantinedQty: 0,
          reservedQty: 0,
          expiryDaysFromNow: -3,
          shelfLifeTotalDays: 365,
          lastUpdatedDaysAgo: 0,
          recordedVsCountedMismatchPct: 0,
          dispensingLogGapDays: 0,
          source: 'API Sync',
          shareable: true,
        },
      ],
      consumptionSeries: getSeedConsumptionSeries(),
      routes: SEED_TRANSPORT_ROUTES,
      suppliers: SEED_SUPPLIERS,
      budgets: SEED_BUDGETS,
      overrides: {
        ...DEFAULT_OVERRIDES,
        medicineYOutbreak: true,
        customDemandMultipliers: {
          'fac-a:med-x': 1.35,
          'fac-c:med-x': 0.9,
        },
      },
      proposalStates: {
        // Structured transfer override
        'xfer-fac-b-to-fac-a-med-x': {
          status: 'approved',
          type: 'transfer',
          donorFacilityId: 'fac-b',
          targetFacilityId: 'fac-a',
          medicineId: 'med-x',
          quantity: 20,
          updatedAt: '2026-12-08 10:00',
        },
        // Legacy transfer override without type/targetFacilityId
        'exp-xfer-fac-b-to-fac-d-med-x': {
          status: 'dispatched',
          quantity: 10,
          updatedAt: '2026-12-08 10:05',
        },
        // Legacy procurement override
        'proc-med-y': {
          status: 'approved',
          quantity: 25,
          updatedAt: '2026-12-08 10:10',
        },
      },
      skipSensitivity: true,
    });

    // Expired batch excluded from usableStock
    expect(result.forecastMap['fac-a:med-x'].usableStock).toBe(5);
    expect(result.forecastMap['fac-a:med-x'].incomingQty).toBe(20);
    expect(result.forecastMap['fac-d:med-x'].incomingQty).toBe(10);
    expect(result.forecastMap['fac-a:med-y'].onOrderQty).toBe(25);
    expect(result.forecastMap['fac-a:med-x'].spikeActive).toBe(true);

    // Approved/dispatched transfers are grouped into route manifests
    expect(result.routeManifests.length).toBeGreaterThanOrEqual(1);
    expect(result.routeManifests[0].totalUnits).toBeGreaterThan(0);
  });

  it('covers all expiry action ladder branches (resequence, supplier return, programme use, Tier-3 write-off)', () => {
    const medT3 = SEED_MEDICINES.find((m) => m.tier === 3)!;
    const medT1 = SEED_MEDICINES.find((m) => m.tier === 1)!;
    const supReturn = { ...SEED_SUPPLIERS[0], returnableBeforeExpiry: true };
    const supNoReturn = { ...SEED_SUPPLIERS[0], returnableBeforeExpiry: false };

    const makeBatch = (id: string, qty: number, exp: number): InventoryBatch => ({
      id,
      facilityId: 'fac-c',
      medicineId: medT3.id,
      batchNo: id,
      quantity: qty,
      quarantinedQty: 0,
      reservedQty: 0,
      expiryDaysFromNow: exp,
      shelfLifeTotalDays: 365,
      lastUpdatedDaysAgo: 0,
      recordedVsCountedMismatchPct: 0,
      dispensingLogGapDays: 0,
      source: 'API Sync',
      shareable: true,
    });

    // Step 1 resequence when older batch <= 35d sits ahead of newer stock
    const reseq = simulateBatchFefoExpiry({
      batches: [makeBatch('B-OLD', 40, 25), makeBatch('B-NEW', 40, 180)],
      dailyDemand: 0.5,
      facilityId: 'fac-c',
      medicine: medT1,
    });
    expect(reseq.items[0].recommendedStep).toBe('resequence_fefo');

    // Step 3 supplier return when <= 20d and returnable
    const supRet = simulateBatchFefoExpiry({
      batches: [makeBatch('B-RET', 30, 15)],
      dailyDemand: 0.5,
      facilityId: 'fac-c',
      medicine: medT1,
      supplier: supReturn,
    });
    expect(supRet.items[0].recommendedStep).toBe('supplier_return');

    // Step 4 programme use when <= 20d and not returnable
    const progUse = simulateBatchFefoExpiry({
      batches: [makeBatch('B-PRG', 30, 15)],
      dailyDemand: 0.5,
      facilityId: 'fac-c',
      medicine: medT1,
      supplier: supNoReturn,
    });
    expect(progUse.items[0].recommendedStep).toBe('programme_use');

    // Step 5 documented write-off for Tier 3 with >25 at-risk units and 21-25d expiry
    const writeOff = simulateBatchFefoExpiry({
      batches: [makeBatch('B-WO', 60, 24)],
      dailyDemand: 0.5,
      facilityId: 'fac-c',
      medicine: medT3,
    });
    expect(writeOff.items[0].recommendedStep).toBe('documented_writeoff');
  });
});
