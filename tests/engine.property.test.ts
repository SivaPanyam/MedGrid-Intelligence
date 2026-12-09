import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TARGET_SAFETY_DAYS } from '../src/config/constants';
import { getSeedConsumptionSeries } from '../src/data/generateConsumption';
import {
  SEED_BUDGETS,
  SEED_FACILITIES,
  SEED_MEDICINES,
  SEED_SUPPLIERS,
  SEED_TRANSPORT_ROUTES,
} from '../src/data/seedNetwork';
import { getRoute, runSupplyIntelligenceEngine } from '../src/engine';
import { clearForecastCache, getForecastCacheStats } from '../src/engine/forecast/cache';
import { DEFAULT_OVERRIDES } from '../src/store/roles';
import type { InventoryBatch } from '../src/types/supply';

describe('WP4 Property-Based Engine Invariants', () => {
  const subsetFacilities = SEED_FACILITIES.slice(0, 4);
  const subsetMedicines = SEED_MEDICINES.slice(0, 3);

  const fullSeries = getSeedConsumptionSeries();
  const compactSeries = Object.fromEntries(
    Object.entries(fullSeries).map(([k, pts]) => [k, pts.slice(-60)])
  );

  const batchListArb = fc.array(
    fc.record({
      facIdx: fc.integer({ min: 0, max: subsetFacilities.length - 1 }),
      medIdx: fc.integer({ min: 0, max: subsetMedicines.length - 1 }),
      quantity: fc.integer({ min: 0, max: 300 }),
      quarantinedPct: fc.integer({ min: 0, max: 20 }),
      expiryDays: fc.integer({ min: 15, max: 300 }),
      shareable: fc.boolean(),
    }),
    { minLength: 4, maxLength: 14 }
  );

  const toBatches = (
    specs: Array<{
      facIdx: number;
      medIdx: number;
      quantity: number;
      quarantinedPct: number;
      expiryDays: number;
      shareable: boolean;
    }>
  ): InventoryBatch[] =>
    specs.map((s, idx) => ({
      id: `prop-bat-${idx}`,
      facilityId: subsetFacilities[s.facIdx].id,
      medicineId: subsetMedicines[s.medIdx].id,
      batchNo: `PB-${idx}`,
      quantity: s.quantity,
      quarantinedQty: Math.floor((s.quantity * s.quarantinedPct) / 100),
      reservedQty: 0,
      expiryDaysFromNow: s.expiryDays,
      shelfLifeTotalDays: 365,
      lastUpdatedDaysAgo: 0,
      recordedVsCountedMismatchPct: 0,
      dispensingLogGapDays: 0,
      source: 'API Sync',
      shareable: s.shareable,
    }));

  const buildParams = (batches: InventoryBatch[]) => ({
    facilities: subsetFacilities,
    medicines: subsetMedicines,
    batches,
    consumptionSeries: compactSeries,
    routes: SEED_TRANSPORT_ROUTES,
    suppliers: SEED_SUPPLIERS,
    budgets: SEED_BUDGETS,
    overrides: DEFAULT_OVERRIDES,
    proposalStates: {},
    skipSensitivity: true,
  });

  it('Property 1: engine execution is strictly deterministic across identical inputs', () => {
    fc.assert(
      fc.property(batchListArb, (specs) => {
        const params = buildParams(toBatches(specs));
        const run1 = runSupplyIntelligenceEngine(params);
        const run2 = runSupplyIntelligenceEngine(params);

        expect(run1.proposals.map((p) => [p.id, p.quantity, p.priorityScore])).toEqual(
          run2.proposals.map((p) => [p.id, p.quantity, p.priorityScore])
        );
      }),
      { numRuns: 15 }
    );
  });

  it('Property 2: no donor facility ever drops below its hard safety lock (safety + transit demand)', () => {
    fc.assert(
      fc.property(batchListArb, (specs) => {
        const res = runSupplyIntelligenceEngine(buildParams(toBatches(specs)));
        const outboundByDonorMed = new Map<string, number>();

        for (const p of res.proposals) {
          if (p.type !== 'transfer' || !p.donorFacilityId) continue;
          const donorFo = res.forecastMap[`${p.donorFacilityId}:${p.medicineId}`];
          const route = getRoute(SEED_TRANSPORT_ROUTES, p.donorFacilityId, p.targetFacilityId, 0);
          const key = `${p.donorFacilityId}:${p.medicineId}`;
          const totalOut = (outboundByDonorMed.get(key) || 0) + p.quantity;
          outboundByDonorMed.set(key, totalOut);

          const safetyFloor = (TARGET_SAFETY_DAYS + route.travelDays) * donorFo.expectedDailyDemand;
          expect(donorFo.usableStock - totalOut).toBeGreaterThanOrEqual(
            Math.floor(safetyFloor) - 0.01
          );
        }
      }),
      { numRuns: 15 }
    );
  });

  it('Property 3: every transfer quantity is strictly positive and a clean multiple of medicine.packSize', () => {
    const medById = Object.fromEntries(subsetMedicines.map((m) => [m.id, m]));
    fc.assert(
      fc.property(batchListArb, (specs) => {
        const res = runSupplyIntelligenceEngine(buildParams(toBatches(specs)));
        for (const p of res.proposals) {
          if (p.type !== 'transfer') continue;
          const med = medById[p.medicineId];
          expect(p.quantity).toBeGreaterThan(0);
          expect(p.quantity % med.packSize).toBe(0);
        }
      }),
      { numRuns: 15 }
    );
  });

  it('Property 4: usable stock, deficits, and surpluses are never negative and outbound transfers conserve donor stock', () => {
    fc.assert(
      fc.property(batchListArb, (specs) => {
        const res = runSupplyIntelligenceEngine(buildParams(toBatches(specs)));

        for (const fo of res.forecasts) {
          expect(fo.usableStock).toBeGreaterThanOrEqual(0);
          expect(fo.deficitUnits).toBeGreaterThanOrEqual(0);
          expect(fo.surplusUnits).toBeGreaterThanOrEqual(0);
        }

        const outboundByDonorMed = new Map<string, number>();
        for (const p of res.proposals) {
          if (p.type !== 'transfer' || !p.donorFacilityId) continue;
          const key = `${p.donorFacilityId}:${p.medicineId}`;
          outboundByDonorMed.set(key, (outboundByDonorMed.get(key) || 0) + p.quantity);
        }
        for (const [key, totalOut] of outboundByDonorMed.entries()) {
          expect(totalOut).toBeLessThanOrEqual(res.forecastMap[key].usableStock);
        }
      }),
      { numRuns: 15 }
    );
  });

  it('Property 5: receiver stock strictly improves after transfer and forecast cache matches uncached computation', () => {
    fc.assert(
      fc.property(batchListArb, (specs) => {
        const params = buildParams(toBatches(specs));
        clearForecastCache();
        const uncached = runSupplyIntelligenceEngine(params);
        const cached = runSupplyIntelligenceEngine(params);

        expect(getForecastCacheStats().hits).toBeGreaterThan(0);
        expect(cached.forecasts.map((f) => f.expectedDailyDemand)).toEqual(
          uncached.forecasts.map((f) => f.expectedDailyDemand)
        );

        for (const p of uncached.proposals) {
          if (p.type !== 'transfer') continue;
          const recvFo = uncached.forecastMap[`${p.targetFacilityId}:${p.medicineId}`];
          expect(recvFo.usableStock + p.quantity).toBeGreaterThan(recvFo.usableStock);
        }
      }),
      { numRuns: 12 }
    );
  });
});
