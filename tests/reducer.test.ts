import { describe, expect, it } from 'vitest';
import {
  buildProposalOverride,
  createInitialSupplyState,
  supplyReducer,
} from '../src/store/supplyReducer';
import type { AuditLogEntry, OfflineCountDraft, ProposalItem } from '../src/types/supply';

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

    // Non-med-x multiplier preserves medicineXScenario
    const s3 = supplyReducer(s2, {
      type: 'SET_CUSTOM_DEMAND_MULTIPLIER',
      facilityId: 'fac-a',
      medicineId: 'med-y',
      multiplier: 1.2,
    });
    expect(s3.overrides.medicineXScenario).toBe('custom');
  });

  it('updates clinical tier, substitutes, shareability, and expiry actions', () => {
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

    const s1b = supplyReducer(s1, {
      type: 'SET_MEDICINE_TIER',
      medicineId: 'med-y',
      tier: 1,
      audit: sampleAudit,
    });
    expect(s1b.overrides.medicineXTier).toBe(2);

    const s2 = supplyReducer(s1b, {
      type: 'SET_MEDICINE_SUBSTITUTES',
      medicineId: 'med-x',
      substitutes: ['Insulin Detemir'],
      audit: { ...sampleAudit, id: 'aud-test-2' },
    });
    expect(s2.overrides.medicineSubstituteOverrides['med-x']).toEqual(['Insulin Detemir']);

    const s3 = supplyReducer(s2, {
      type: 'TOGGLE_SHAREABLE',
      medicineId: 'med-x',
      shareable: false,
      audit: sampleAudit,
    });
    expect(s3.shareableMedicines['med-x']).toBe(false);
    expect(s3.batches.filter((b) => b.medicineId === 'med-x').every((b) => !b.shareable)).toBe(
      true
    );

    const s4 = supplyReducer(s3, {
      type: 'RECORD_EXPIRY_ACTION',
      batchId: 'bat-b-x-1',
      actionLabel: 'Step 1 · FEFO Re-sequenced',
      savingsDelta: 4500,
      audit: sampleAudit,
    });
    expect(s4.resolvedExpiryBatches['bat-b-x-1']).toBe('Step 1 · FEFO Re-sequenced');
    expect(s4.extraRealizedSavingsInr).toBe(4500);
  });

  it('applies proposal states, batch updates with credit settlement, offline queue, hydration, and reset', () => {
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
      credit: {
        id: 'crd-unit-1',
        timestamp: '2026-12-08 10:10',
        donorFacilityId: 'fac-b',
        receiverFacilityId: 'fac-a',
        medicineId: 'med-x',
        units: 20,
        valueInr: 4400,
        credits: 20,
        status: 'Pending Receipt',
      },
      feedback: {
        id: 'fb-unit-1',
        timestamp: '2026-12-08 10:10',
        proposalId: 'xfer-fac-b-to-fac-a-med-x',
        medicineId: 'med-x',
        facilityId: 'fac-a',
        actor: 'Approver',
        action: 'acknowledged',
        reasonCode: 'Fast Track',
        note: 'Unit test',
        tuningEffect: 'None',
      },
      budgetDeltaInr: 1000,
      savingsDeltaInr: 5000,
      audit: sampleAudit,
    });

    expect(s1.proposalStates['xfer-fac-b-to-fac-a-med-x'].status).toBe('approved');
    expect(s1.budgets[0].spentInr).toBe(startSpent + 1000);
    expect(s1.extraRealizedSavingsInr).toBe(5000);
    expect(s1.credits[0].status).toBe('Pending Receipt');

    // APPLY_BATCH_UPDATES settles matching credit & applies proposal patch
    const s1b = supplyReducer(s1, {
      type: 'APPLY_BATCH_UPDATES',
      batches: s1.batches,
      extraSavingsInr: 250,
      creditSettleMatch: { donorId: 'fac-b', receiverId: 'fac-a', medicineId: 'med-x' },
      proposalPatch: {
        id: 'xfer-fac-b-to-fac-a-med-x',
        override: { status: 'received', updatedAt: '2026-12-08 11:00' },
      },
      feedback: {
        id: 'fb-unit-2',
        timestamp: '2026-12-08 11:00',
        proposalId: 'xfer-fac-b-to-fac-a-med-x',
        medicineId: 'med-x',
        facilityId: 'fac-a',
        actor: 'Pharmacist',
        action: 'count_verified',
        reasonCode: 'Received',
        note: 'Full receipt',
        tuningEffect: 'None',
      },
      audit: sampleAudit,
    });
    expect(s1b.credits[0].status).toBe('Credited');
    expect(s1b.proposalStates['xfer-fac-b-to-fac-a-med-x'].status).toBe('received');

    // Offline queue actions
    const draft: OfflineCountDraft = {
      id: 'off-1',
      facilityId: 'fac-c',
      medicineId: 'med-x',
      batchNo: 'IGL-2602C',
      countedQty: 18,
      expiryDaysFromNow: 120,
      channel: 'Offline Mobile',
      submittedAt: '2026-12-08 11:10',
      synced: false,
    };
    const sOff1 = supplyReducer(s1b, { type: 'ENQUEUE_OFFLINE_DRAFT', draft });
    expect(sOff1.offlineQueue).toHaveLength(1);
    const sOff2 = supplyReducer(sOff1, {
      type: 'SET_OFFLINE_QUEUE',
      queue: [{ ...draft, synced: true }],
    });
    expect(sOff2.offlineQueue[0].synced).toBe(true);

    // HYDRATE_FROM_SERVER with both populated and empty fields
    const hydratedFull = supplyReducer(sOff2, {
      type: 'HYDRATE_FROM_SERVER',
      payload: {
        batches: sOff2.batches.slice(0, 2),
        consumptionSeries: { 'fac-a:med-x': sOff2.consumptionSeries['fac-a:med-x'] },
        budgets: sOff2.budgets,
        credits: [],
        feedback: [],
        auditLog: [sampleAudit],
        proposalStates: {},
        resolvedExpiryBatches: { 'bat-1': 'Done' },
        overrides: { ...sOff2.overrides, extraTransitDays: 1 },
      },
    });
    expect(hydratedFull.batches).toHaveLength(2);
    expect(hydratedFull.overrides.extraTransitDays).toBe(1);

    const hydratedPartial = supplyReducer(hydratedFull, {
      type: 'HYDRATE_FROM_SERVER',
      payload: {},
    });
    expect(hydratedPartial.batches).toHaveLength(2);

    // MERGE_CONSUMPTION_SERIES (both new date and updating existing date)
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
        {
          facilityId: 'fac-a',
          medicineId: 'med-x',
          date: '2026-12-09',
          dispensed: 4.0,
          isSpike: false,
        },
      ],
      audit: { ...sampleAudit, id: 'aud-test-3' },
    });
    const seriesA = s2.consumptionSeries['fac-a:med-x'];
    expect(seriesA[seriesA.length - 1].date).toBe('2026-12-09');
    expect(seriesA[seriesA.length - 1].dispensed).toBe(4.0);

    // buildProposalOverride helper
    const built = buildProposalOverride(
      {
        type: 'transfer',
        donorFacilityId: 'fac-b',
        targetFacilityId: 'fac-a',
        medicineId: 'med-x',
        quantity: 20,
      } as ProposalItem,
      { status: 'acknowledged', updatedAt: '2026-12-08 12:00' }
    );
    expect(built.status).toBe('acknowledged');
    expect(built.quantity).toBe(20);

    const reset = supplyReducer(s2, { type: 'RESET_STATE' });
    expect(Object.keys(reset.proposalStates)).toHaveLength(0);
    expect(reset.extraRealizedSavingsInr).toBe(0);
  });
});
