import {
  DATA_CONFIDENCE_THRESHOLD,
  DEFAULT_GOVERNANCE_DIRECTORY,
  TOP_N_DAILY_ACTIONS,
  getTierConfig,
  type GovernanceDirectory,
} from '../config/constants';
import type {
  Facility,
  ForecastOutput,
  InventoryBatch,
  Medicine,
  ProposalItem,
  ProposalStateOverride,
  SimulationOverrides,
} from '../types/supply';

export interface SlaMeta {
  slaRemainingHours: number;
  slaEscalated: boolean;
  approverName: string;
  approverRole: string;
  slaLabel: string;
}

export function computeSlaMeta(params: {
  slaHours: number;
  elapsedHours: number;
  baseApprover: string;
  baseRole: string;
  status: string;
  fastTrack: boolean;
  baseLabel: string;
  governance?: GovernanceDirectory;
}): SlaMeta {
  const {
    slaHours,
    elapsedHours,
    baseApprover,
    baseRole,
    status,
    fastTrack,
    baseLabel,
    governance = DEFAULT_GOVERNANCE_DIRECTORY,
  } = params;

  const isPending = status === 'proposed' || status === 'acknowledged';
  const remaining = Math.max(0, Number((slaHours - (elapsedHours || 0)).toFixed(1)));
  const escalated = isPending && remaining <= 0;

  return {
    slaRemainingHours: remaining,
    slaEscalated: escalated,
    approverName: escalated ? governance.escalationTargetName : baseApprover,
    approverRole: escalated ? governance.escalationTargetRole : baseRole,
    slaLabel: escalated
      ? 'SLA Breached · Auto-Escalated'
      : fastTrack
      ? `4h Fast Track (${remaining}h left)`
      : `${baseLabel} (${remaining}h left)`,
  };
}

export function createVerifyCountProposals(params: {
  forecasts: ForecastOutput[];
  facilityById: Record<string, Facility>;
  medById: Record<string, Medicine>;
  batches: InventoryBatch[];
  overrides: SimulationOverrides;
  proposalStates: Record<string, ProposalStateOverride>;
  governance: GovernanceDirectory;
}): ProposalItem[] {
  const {
    forecasts,
    facilityById,
    medById,
    batches,
    overrides,
    proposalStates,
    governance,
  } = params;

  const proposals: ProposalItem[] = [];

  for (const fo of forecasts) {
    if (fo.dataConfidencePct >= DATA_CONFIDENCE_THRESHOLD) continue;

    const fac = facilityById[fo.facilityId];
    const med = medById[fo.medicineId];
    if (!fac || !med) continue;

    const facBatches = batches.filter(
      (b) => b.facilityId === fo.facilityId && b.medicineId === fo.medicineId
    );
    const hasBatchRecord = facBatches.length > 0;
    const confidenceOk = fo.dataConfidencePct >= DATA_CONFIDENCE_THRESHOLD;
    const tierCfg = getTierConfig(med.tier);
    const id = `verify-${fo.facilityId}-${fo.medicineId}`;
    const override = proposalStates[id];
    const status = override?.status || 'proposed';
    const slaMeta = computeSlaMeta({
      slaHours: tierCfg.slaHours,
      elapsedHours: overrides.slaHoursElapsed,
      baseApprover: fac.approverName,
      baseRole: fac.approverTitle,
      status,
      fastTrack: false,
      baseLabel: tierCfg.slaLabel,
      governance,
    });

    proposals.push({
      id,
      type: 'verify_count',
      medicineId: med.id,
      targetFacilityId: fac.id,
      quantity: fo.usableStock,
      priorityScore: Number(
        (
          tierCfg.weight *
          2.1 *
          (fac.departmentsServed / 10) *
          1.45 *
          overrides.alertWeightMultiplier
        ).toFixed(1)
      ),
      tier: med.tier,
      slaHours: tierCfg.slaHours,
      slaRemainingHours: slaMeta.slaRemainingHours,
      slaEscalated: slaMeta.slaEscalated,
      slaLabel: slaMeta.slaLabel,
      fastTrackEligible: false,
      approverName: slaMeta.approverName,
      approverRole: slaMeta.approverRole,
      status,
      dataConfidencePct: fo.dataConfidencePct,
      forecastConfidenceLabel: `Low Data Confidence (${fo.dataConfidencePct}%)`,
      title: `Verify Physical Count · ${med.name}`,
      subtitle: `${fac.shortName} · Recorded ${fo.usableStock} units (${fo.dataConfidencePct}% confidence)`,
      reasonCodes: [
        'DATA_CONFIDENCE_BELOW_70',
        ...fo.dataQualityIssues.map(() => 'AUDIT_VARIANCE_FLAG'),
      ],
      whySummary: `Confidence score is ${fo.dataConfidencePct}% due to ${fo.dataQualityIssues.join('; ')}. Platform holds transfer/purchase recommendations until a quick physical count confirms usable stock.`,
      whoAffected: `${fac.name} (${fac.departmentsServed} departments · ~${fac.dailyPatients} daily patients)`,
      recommendedActionText: `Perform a 2-minute bin count for ${med.name} at ${fac.shortName} and update batch expiry date before issuing any order.`,
      noActionOutcome: `Acting on stale ledger figures risks either an avoidable ₹${Math.round(med.unitCostInr * 30).toLocaleString('en-IN')} over-order or an unflagged stockout.`,
      constraints: [
        {
          label: `Data Confidence ≥ ${DATA_CONFIDENCE_THRESHOLD}%`,
          passed: confidenceOk,
          detail: `Current score ${fo.dataConfidencePct}% — physical count required first`,
        },
        {
          label: 'Active Batch Record Present',
          passed: hasBatchRecord,
          detail: hasBatchRecord
            ? `${facBatches.length} batch record(s) found requiring physical verification`
            : 'No batch record on file — initial bin count required',
        },
      ],
      savingsInr: Math.round(med.unitCostInr * 25),
    });
  }

  return proposals;
}

export function prioritiseProposals(proposals: ProposalItem[]): {
  sorted: ProposalItem[];
  top5Actions: ProposalItem[];
  backlogActions: ProposalItem[];
} {
  const sorted = [...proposals].sort(
    (a, b) => b.priorityScore - a.priorityScore || a.id.localeCompare(b.id)
  );
  const activeForTop5 = sorted.filter(
    (p) => p.status === 'proposed' || p.status === 'acknowledged' || p.status === 'discrepancy'
  );
  const top5Actions = activeForTop5.slice(0, TOP_N_DAILY_ACTIONS);
  const top5Ids = new Set(top5Actions.map((p) => p.id));
  const backlogActions = sorted.filter((p) => !top5Ids.has(p.id));
  return { sorted, top5Actions, backlogActions };
}
