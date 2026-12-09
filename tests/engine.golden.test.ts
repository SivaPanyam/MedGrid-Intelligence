import { describe, expect, it } from 'vitest';
import { getSeedConsumptionSeries } from '../src/data/generateConsumption';
import {
  SEED_BATCHES,
  SEED_BUDGETS,
  SEED_FACILITIES,
  SEED_MEDICINES,
  SEED_SUPPLIERS,
  SEED_TRANSPORT_ROUTES,
} from '../src/data/seedNetwork';
import { runSupplyIntelligenceEngine } from '../src/engine';
import { DEFAULT_OVERRIDES } from '../src/store/roles';
import type {
  Facility,
  InventoryBatch,
  ProposalStateOverride,
  SimulationOverrides,
} from '../src/types/supply';

function runBaseline(
  overridePatch: Partial<SimulationOverrides> = {},
  proposalStates: Record<string, ProposalStateOverride> = {},
  skipSensitivity = true
) {
  return runSupplyIntelligenceEngine({
    facilities: SEED_FACILITIES,
    medicines: SEED_MEDICINES,
    batches: SEED_BATCHES,
    consumptionSeries: getSeedConsumptionSeries(),
    routes: SEED_TRANSPORT_ROUTES,
    suppliers: SEED_SUPPLIERS,
    budgets: SEED_BUDGETS,
    overrides: { ...DEFAULT_OVERRIDES, ...overridePatch },
    proposalStates,
    skipSensitivity,
  });
}

describe('WP4 Golden Baseline Scenarios', () => {
  it('Medicine X base: preserves golden Days of Cover, B->A qty 20, and expiry offer qty 10', () => {
    const res = runBaseline({}, {}, false);
    const facA = res.forecastMap['fac-a:med-x'];
    const facB = res.forecastMap['fac-b:med-x'];
    const facC = res.forecastMap['fac-c:med-x'];
    const facD = res.forecastMap['fac-d:med-x'];
    const facE = res.forecastMap['fac-e:med-x'];

    expect(facA.daysOfCover).toBeGreaterThanOrEqual(3.5);
    expect(facA.daysOfCover).toBeLessThanOrEqual(4.5);
    expect(facA.riskStatus).toBe('critical');

    expect(facB.daysOfCover).toBeGreaterThanOrEqual(44);
    expect(facB.daysOfCover).toBeLessThanOrEqual(56);
    expect(facB.expiryRiskUnits).toBeGreaterThanOrEqual(35);
    expect(facB.expiryRiskUnits).toBeLessThanOrEqual(45);

    expect(facC.daysOfCover).toBeGreaterThanOrEqual(16);
    expect(facC.daysOfCover).toBeLessThanOrEqual(24);
    expect(facD.daysOfCover).toBeGreaterThanOrEqual(15);
    expect(facD.daysOfCover).toBeLessThanOrEqual(23);
    expect(facE.daysOfCover).toBeGreaterThanOrEqual(20);
    expect(facE.daysOfCover).toBeLessThanOrEqual(28);

    const primary = res.proposals.find((p) => p.id === 'xfer-fac-b-to-fac-a-med-x');
    expect(primary).toBeDefined();
    expect(primary!.quantity).toBe(20);

    const expiryOffer = res.proposals.find((p) => p.id === 'exp-xfer-fac-b-to-fac-d-med-x');
    expect(expiryOffer).toBeDefined();
    expect(expiryOffer!.quantity).toBe(10);

    // Computed sensitivity table matches live engine outputs across all 5 presets
    expect(res.medicineXSensitivity).toHaveLength(5);
    const baseRow = res.medicineXSensitivity.find((r) => r.scenarioKey === 'base');
    expect(baseRow?.transferBtoA).toBe(primary!.quantity);
  });

  it('Medicine X a_high: B->A qty 30 + expiry offer qty 10', () => {
    const res = runBaseline({ medicineXScenario: 'a_high' });
    const primary = res.proposals.find((p) => p.id === 'xfer-fac-b-to-fac-a-med-x');
    expect(primary).toBeDefined();
    expect(primary!.quantity).toBe(30);

    const expiryOffer = res.proposals.find((p) => p.id === 'exp-xfer-fac-b-to-fac-d-med-x');
    expect(expiryOffer).toBeDefined();
    expect(expiryOffer!.quantity).toBe(10);
  });

  it('Medicine X b_high (WP3 fix): B->A qty 20 and NO extra expiry offer', () => {
    const res = runBaseline({ medicineXScenario: 'b_high' });
    const primary = res.proposals.find((p) => p.id === 'xfer-fac-b-to-fac-a-med-x');
    expect(primary).toBeDefined();
    expect(primary!.quantity).toBe(20);

    const expiryOffers = res.proposals.filter(
      (p) => p.medicineId === 'med-x' && p.id.startsWith('exp-xfer-')
    );
    expect(expiryOffers).toHaveLength(0);
  });

  it('Medicine X a_low and b_low produce valid redistribution plans', () => {
    const aLow = runBaseline({ medicineXScenario: 'a_low' });
    const pALow = aLow.proposals.find((p) => p.id === 'xfer-fac-b-to-fac-a-med-x');
    expect(pALow).toBeDefined();
    expect(pALow!.quantity).toBeGreaterThanOrEqual(10);

    const bLow = runBaseline({ medicineXScenario: 'b_low' });
    const pBLow = bLow.proposals.find((p) => p.id === 'xfer-fac-b-to-fac-a-med-x');
    expect(pBLow).toBeDefined();
    expect(pBLow!.quantity).toBe(20);
  });

  it('Medicine Y outbreak: hybrid transfer of 10 + consolidated procurement order of 25 (MOQ)', () => {
    const res = runBaseline({ medicineYOutbreak: true });
    const yTransfers = res.proposals.filter(
      (p) => p.medicineId === 'med-y' && p.type === 'transfer'
    );
    const totalTransferQty = yTransfers.reduce((s, p) => s + p.quantity, 0);
    expect(totalTransferQty).toBe(10);

    const yProc = res.proposals.find(
      (p) => p.medicineId === 'med-y' && p.type === 'procurement'
    );
    expect(yProc).toBeDefined();
    expect(yProc!.quantity).toBeGreaterThanOrEqual(25);
  });

  it('Medicine Z: Fac C ~60d cover, 0 expiry risk, overstock flag', () => {
    const res = runBaseline();
    const facC = res.forecastMap['fac-c:med-z'];
    expect(facC.daysOfCover).toBeGreaterThanOrEqual(52);
    expect(facC.daysOfCover).toBeLessThanOrEqual(68);
    expect(facC.expiryRiskUnits).toBe(0);
    expect(facC.riskStatus).toBe('overstock');
  });

  it('Low-confidence sites (fac-d Ceftriaxone, fac-e ORS): emit verify_count and NO transfer/purchase', () => {
    const res = runBaseline();
    for (const [facId, medId] of [
      ['fac-d', 'med-ceftriaxone'],
      ['fac-e', 'med-ors'],
    ]) {
      const fo = res.forecastMap[`${facId}:${medId}`];
      expect(fo.riskStatus).toBe('low_confidence');
      expect(fo.dataConfidencePct).toBeLessThan(70);

      const verify = res.proposals.find(
        (p) => p.type === 'verify_count' && p.targetFacilityId === facId && p.medicineId === medId
      );
      expect(verify).toBeDefined();

      const blockedTransfer = res.proposals.find(
        (p) =>
          p.type === 'transfer' &&
          (p.targetFacilityId === facId || p.donorFacilityId === facId) &&
          p.medicineId === medId
      );
      expect(blockedTransfer).toBeUndefined();
    }
  });

  it('Respects non-shareable (med-tb), cold-chain (med-x/med-oxytocin), controlled-drug (med-morphine), and generic transfer-vs-buy (med-paracetamol)', () => {
    const res = runBaseline();

    // med-tb is non-shareable -> no transfers generated for med-tb
    expect(
      res.proposals.filter((p) => p.medicineId === 'med-tb' && p.type === 'transfer')
    ).toHaveLength(0);

    // Cold chain constraint explicitly evaluated on med-x transfer
    const xferX = res.proposals.find((p) => p.id === 'xfer-fac-b-to-fac-a-med-x');
    expect(
      xferX?.constraints.some((c) => c.label.toLowerCase().includes('cold-chain') && c.passed)
    ).toBe(true);

    // Controlled drug constraint explicitly evaluated on morphine if proposed
    const morphProposals = res.proposals.filter((p) => p.medicineId === 'med-morphine');
    for (const mp of morphProposals) {
      if (mp.type === 'transfer') {
        expect(mp.constraints.some((c) => c.label.toLowerCase().includes('controlled'))).toBe(true);
      }
    }

    // Paracetamol should route to direct procurement via generic transfer-vs-buy rule (no transfer)
    const paraTransfers = res.proposals.filter(
      (p) => p.medicineId === 'med-paracetamol' && p.type === 'transfer'
    );
    expect(paraTransfers).toHaveLength(0);
    const paraProc = res.proposals.find(
      (p) => p.medicineId === 'med-paracetamol' && p.type === 'procurement'
    );
    expect(paraProc).toBeDefined();
  });

  it('Triggers automatic fallback re-match when primary Medicine X transfer is rejected', () => {
    const res = runBaseline(
      {},
      {
        'xfer-fac-b-to-fac-a-med-x': {
          status: 'rejected',
          type: 'transfer',
          donorFacilityId: 'fac-b',
          targetFacilityId: 'fac-a',
          medicineId: 'med-x',
          quantity: 20,
          rejectionReason: 'Donor Hold',
          fallbackTriggered: true,
          updatedAt: '2026-12-08 09:00',
        },
      }
    );

    const medXActions = res.proposals.filter(
      (p) => p.medicineId === 'med-x' && p.id !== 'xfer-fac-b-to-fac-a-med-x' && p.status !== 'rejected'
    );
    // Fallback should generate either an alternative donor transfer or residual procurement for fac-a
    expect(medXActions.length).toBeGreaterThan(0);
  });

  it('Handles an arbitrary 6th facility ID (fac-z99) without any hard-coded facility assumptions', () => {
    const extraFacility: Facility = {
      id: 'fac-z99',
      code: 'Z99',
      name: 'District Annex Z99',
      shortName: 'Annex Z99',
      type: 'Community Health Centre',
      location: 'North Zone',
      coldChainCapable: true,
      controlledVault: true,
      owner: 'District Health Dept',
      shareableDefault: true,
      connectivity: 'Reliable Fiber',
      departmentsServed: 6,
      dailyPatients: 180,
      approverName: 'Dr. Test Lead',
      approverTitle: 'Medical Officer',
    };
    const extraBatch: InventoryBatch = {
      id: 'bat-z99-x',
      facilityId: 'fac-z99',
      medicineId: 'med-x',
      batchNo: 'Z99-X-01',
      quantity: 2,
      quarantinedQty: 0,
      reservedQty: 0,
      expiryDaysFromNow: 120,
      shelfLifeTotalDays: 365,
      lastUpdatedDaysAgo: 0,
      recordedVsCountedMismatchPct: 0,
      dispensingLogGapDays: 0,
      source: 'API Sync',
      shareable: true,
    };
    const series = {
      ...getSeedConsumptionSeries(),
      'fac-z99:med-x': getSeedConsumptionSeries()['fac-a:med-x'],
    };

    const res = runSupplyIntelligenceEngine({
      facilities: [...SEED_FACILITIES, extraFacility],
      medicines: SEED_MEDICINES,
      batches: [...SEED_BATCHES, extraBatch],
      consumptionSeries: series,
      routes: SEED_TRANSPORT_ROUTES,
      suppliers: SEED_SUPPLIERS,
      budgets: SEED_BUDGETS,
      overrides: DEFAULT_OVERRIDES,
      proposalStates: {},
      skipSensitivity: true,
    });

    expect(res.forecastMap['fac-z99:med-x']).toBeDefined();
    expect(res.forecastMap['fac-z99:med-x'].riskStatus).toBe('critical');
    const z99Action = res.proposals.find(
      (p) => p.targetFacilityId === 'fac-z99' && p.medicineId === 'med-x'
    );
    expect(z99Action).toBeDefined();
  });
});
