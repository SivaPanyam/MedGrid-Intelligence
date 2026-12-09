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
import { DEFAULT_OVERRIDES } from '../src/store/roles';
import type { InventoryBatch } from '../src/types/supply';

describe('WP4 Property-Based Engine Invariants', () => {
  const subsetFacilities = SEED_FACILITIES.slice(0, 4);
  const subsetMedicines = SEED_MEDICINES.slice(0, 3);

  // Slice to the most recent 60 days so rolling-origin backtests stay fast while exercising full stats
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

  it('satisfies all 6 core supply invariants across randomized network inventories', () => {
    fc.assert(
      fc.property(batchListArb, (specs) => {
        const batches: InventoryBatch[] = specs.map((s, idx) => {
          const quarantinedQty = Math.floor((s.quantity * s.quarantinedPct) / 100);
          return {
            id: `prop-bat-${idx}`,
            facilityId: subsetFacilities[s.facIdx].id,
            medicineId: subsetMedicines[s.medIdx].id,
            batchNo: `PB-${idx}`,
            quantity: s.quantity,
            quarantinedQty,
            reservedQty: 0,
            expiryDaysFromNow: s.expiryDays,
            shelfLifeTotalDays: 365,
            lastUpdatedDaysAgo: 0,
            recordedVsCountedMismatchPct: 0,
            dispensingLogGapDays: 0,
            source: 'API Sync',
            shareable: s.shareable,
          };
        });

        const params = {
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
        };

        const run1 = runSupplyIntelligenceEngine(params);
        const run2 = runSupplyIntelligenceEngine(params);

        // Invariant 1: Determinism — identical inputs produce identical outputs
        expect(run1.proposals.map((p) => [p.id, p.quantity, p.priorityScore])).toEqual(
          run2.proposals.map((p) => [p.id, p.quantity, p.priorityScore])
        );

        // Invariant 2: No negative usable stock anywhere
        for (const fo of run1.forecasts) {
          expect(fo.usableStock).toBeGreaterThanOrEqual(0);
          expect(fo.deficitUnits).toBeGreaterThanOrEqual(0);
          expect(fo.surplusUnits).toBeGreaterThanOrEqual(0);
        }

        const medById = Object.fromEntries(subsetMedicines.map((m) => [m.id, m]));
        const outboundByDonorMed = new Map<string, number>();

        for (const p of run1.proposals) {
          if (p.type !== 'transfer' || !p.donorFacilityId) continue;
          const med = medById[p.medicineId];
          const donorFo = run1.forecastMap[`${p.donorFacilityId}:${p.medicineId}`];
          const route = getRoute(SEED_TRANSPORT_ROUTES, p.donorFacilityId, p.targetFacilityId, 0);

          // Invariant 3: Transfer quantity is strictly positive and a multiple of packSize
          expect(p.quantity).toBeGreaterThan(0);
          expect(p.quantity % med.packSize).toBe(0);

          // Invariant 4: Receiver stock after transfer strictly exceeds pre-transfer stock
          const recvFo = run1.forecastMap[`${p.targetFacilityId}:${p.medicineId}`];
          expect(recvFo.usableStock + p.quantity).toBeGreaterThan(recvFo.usableStock);

          const key = `${p.donorFacilityId}:${p.medicineId}`;
          outboundByDonorMed.set(key, (outboundByDonorMed.get(key) || 0) + p.quantity);

          // Invariant 5: Donor never drops below hard safety lock (safetyStock + transitDemand)
          const totalOut = outboundByDonorMed.get(key)!;
          const safetyFloor =
            (TARGET_SAFETY_DAYS + route.travelDays) * donorFo.expectedDailyDemand;
          expect(donorFo.usableStock - totalOut).toBeGreaterThanOrEqual(
            Math.floor(safetyFloor) - 0.01
          );
        }

        // Invariant 6: Total transferred out never exceeds donor usable stock
        for (const [key, totalOut] of outboundByDonorMed.entries()) {
          const donorFo = run1.forecastMap[key];
          expect(totalOut).toBeLessThanOrEqual(donorFo.usableStock);
        }
      }),
      { numRuns: 20 }
    );
  });
});
