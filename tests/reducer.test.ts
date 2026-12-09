import { describe, expect, it } from 'vitest';
import { createInitialSupplyState, supplyReducer } from '../src/store/supplyReducer';
import type { AuditLogEntry } from '../src/types/supply';

const sampleAudit: AuditLogEntry = {
  id: 'aud-test-1',
  timestamp: '2026-12-08 10:00',
  actor: 'Dr. Sunita Deshmukh',
  role: 'CMO',
  action: 'TEST_ACTION',
  entityRef: 'med-x',
  detail: 'Unit test audit record.',
};

describe('WP4 Pure Supply Reducer Tests', () => {
  it('updates simulation overrides and custom demand multipliers cleanly', () => {
    const initial = createInitialSupplyState();
    const s1 = supplyReducer(initial, {
      type: 'UPDATE_OVERRIDES',
      patch: { medicineYOutbreak: true, extraTransitDays: 2 },
    });
    expect(s1.overrides.medicineYOutbreak).toBe(true);
    expect(s1.overrides.extraTransitDays).toBe(2);

    const s2 = supplyReducer(s1, {
      type: 'SET_CUSTOM_DEMAND_MULTIPLIER',
      facilityId: 'fac-a',
      medicineId: 'med-x',
      multiplier: 1.5,
    });
    expect(s2.overrides.medicineXScenario).toBe('custom');
    expect(s2.overrides.customDemandMultipliers['fac-a:med-x']).toBe(1.5);
  });

  it('updates clinical tier and substitutes and appends audit entries', () => {
    const initial = createInitialSupplyState();
    const s1 = supplyReducer(initial, {
      type: 'SET_MEDICINE_TIER',
      medicineId: 'med-x',
      tier: 2,
      audit: sampleAudit,
    });
    expect(s1.overrides.medicineXTier).toBe(2);
    expect(s1.overrides.medicineTierOverrides['med-x']).toBe(2);
    expect(s1.auditLog[0].id).toBe('aud-test-1');

    const s2 = supplyReducer(s1, {
      type: 'SET_MEDICINE_SUBSTITUTES',
      medicineId: 'med-x',
      substitutes: ['Insulin Detemir'],
      audit: { ...sampleAudit, id: 'aud-test-2' },
    });
    expect(s2.overrides.medicineSubstituteOverrides['med-x']).toEqual(['Insulin Detemir']);
  });

  it('applies proposal states, updates budgets/credits, merges consumption CSV rows, and resets cleanly', () => {
    const initial = createInitialSupplyState();
    const startSpent = initial.budgets[0].spentInr;

    const s1 = supplyReducer(initial, {
      type: 'APPLY_PROPOSAL_STATE',
      proposalId: 'xfer-fac-b-to-fac-a-med-x',
      override: {
        status: 'approved',
        type: 'transfer',
        donorFacilityId: 'fac-b',
        targetFacilityId: 'fac-a',
        medicineId: 'med-x',
        quantity: 20,
        updatedAt: '2026-12-08 10:10',
      },
      budgetDeltaInr: 1000,
      savingsDeltaInr: 5000,
      audit: sampleAudit,
    });

    expect(s1.proposalStates['xfer-fac-b-to-fac-a-med-x'].status).toBe('approved');
    expect(s1.budgets[0].spentInr).toBe(startSpent + 1000);
    expect(s1.extraRealizedSavingsInr).toBe(5000);

    const s2 = supplyReducer(s1, {
      type: 'MERGE_CONSUMPTION_SERIES',
      rows: [
        {
          facilityId: 'fac-a',
          medicineId: 'med-x',
          date: '2026-12-09',
          dispensed: 3.5,
          isSpike: true,
        },
      ],
      audit: { ...sampleAudit, id: 'aud-test-3' },
    });
    const seriesA = s2.consumptionSeries['fac-a:med-x'];
    expect(seriesA[seriesA.length - 1].date).toBe('2026-12-09');
    expect(seriesA[seriesA.length - 1].dispensed).toBe(3.5);

    const reset = supplyReducer(s2, { type: 'RESET_STATE' });
    expect(Object.keys(reset.proposalStates)).toHaveLength(0);
    expect(reset.extraRealizedSavingsInr).toBe(0);
  });
});
