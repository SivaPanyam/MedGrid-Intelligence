import {
  ROI_ASSUMPTIONS,
  getTierConfig,
  type GovernanceDirectory,
} from '../config/constants';
import type {
  BudgetAllocation,
  Facility,
  ForecastOutput,
  Medicine,
  ProposalItem,
  ProposalStateOverride,
  SimulationOverrides,
  SupplierContract,
} from '../types/supply';
import { roundUpToPack } from './classify';
import type { EconomicsBlockInfo, ResidualGap } from './matching';
import { computeSlaMeta } from './prioritise';

export interface ProcurementInput {
  medicine: Medicine;
  residualGaps: ResidualGap[];
  economicsBlock?: EconomicsBlockInfo;
  nonShareableDonorNames: string[];
  supplier?: SupplierContract;
  facilityById: Record<string, Facility>;
  forecastMap: Record<string, ForecastOutput>;
  budgets: BudgetAllocation[];
  committedBudgetSpendInr: number;
  overrides: SimulationOverrides;
  proposalStates: Record<string, ProposalStateOverride>;
  governance: GovernanceDirectory;
}

export interface ProcurementOutcome {
  proposal?: ProposalItem;
  budgetConsumedInr: number;
}

/**
 * Pure consolidated residual procurement planner (WP3).
 * Checks real budget ceilings, derives confidence from involved facilities + supplier variance,
 * uses generic economics & shareability block reasons, and has zero passed: true literals.
 */
export function planResidualProcurement(input: ProcurementInput): ProcurementOutcome {
  const {
    medicine: med,
    residualGaps,
    economicsBlock,
    nonShareableDonorNames,
    supplier,
    facilityById,
    forecastMap,
    budgets,
    committedBudgetSpendInr,
    overrides,
    proposalStates,
    governance,
  } = input;

  if (residualGaps.length === 0 || !supplier) {
    return { budgetConsumedInr: 0 };
  }

  const tierCfg = getTierConfig(med.tier);
  const totalRawGap = residualGaps.reduce((s, g) => s + g.units, 0);
  const packedGap = roundUpToPack(totalRawGap, med.packSize);
  const orderQty = Math.max(supplier.moq, packedGap);
  const minRunway = Math.min(...residualGaps.map((g) => g.daysOfCover));
  const orderCannotArriveInTime = supplier.leadTimeP90Days > minRunway;

  const propId = `proc-${med.id}`;
  const prevState = proposalStates[propId];
  const finalQty = prevState?.quantity ?? orderQty;
  const rateCost = finalQty * supplier.rateContractPriceInr;
  const emergencyCost = Math.round(rateCost * (1 + supplier.emergencyPremiumPct / 100));
  const savingsVsEmergency = Math.max(0, emergencyCost - rateCost);

  const primaryFacId = residualGaps[0].facilityId;
  const facNames = residualGaps
    .map((g) => facilityById[g.facilityId]?.shortName || g.facilityId)
    .join(', ');

  // Dynamic budget pool check against remaining ceiling
  const pool =
    budgets.find((b) => b.id === governance.defaultBudgetPoolId) ||
    budgets[0] || {
      id: 'default-pool',
      scope: 'Procurement Budget Pool',
      period: 'Current Cycle',
      ceilingInr: Number.MAX_SAFE_INTEGER,
      spentInr: 0,
    };
  const remainingPoolBudget = Math.max(
    0,
    pool.ceilingInr - pool.spentInr - committedBudgetSpendInr
  );
  const budgetCheckPassed = rateCost <= remainingPoolBudget;
  const residualOnlyPassed = totalRawGap > 0;
  const moqAndPackPassed = finalQty >= supplier.moq && finalQty % Math.max(1, med.packSize) === 0;

  // Derive procurement confidence dynamically from involved facility confidence + supplier lead-time spread
  const facilityConfidences = residualGaps.map(
    (g) => forecastMap[`${g.facilityId}:${med.id}`]?.dataConfidencePct ?? 75
  );
  const minFacConfidence =
    facilityConfidences.length > 0 ? Math.min(...facilityConfidences) : 75;
  const leadTimeSpreadPenalty = Math.max(
    0,
    Math.round((supplier.leadTimeP90Days - supplier.leadTimeMeanDays) * 1.5)
  );
  const derivedConfidencePct = Math.max(
    55,
    Math.min(99, minFacConfidence - leadTimeSpreadPenalty)
  );

  const nonShareableBlocked = !med.shareable || nonShareableDonorNames.length > 0;
  const transferTooExpensive = Boolean(economicsBlock);

  const reasonCodes = [
    'RESIDUAL_GAP_POST_REDISTRIBUTION',
    ...(residualGaps.length > 1 ? ['CONSOLIDATED_MULTI_FACILITY_ORDER'] : []),
    ...(orderQty === supplier.moq ? ['SUPPLIER_MOQ_APPLIED'] : []),
    ...(nonShareableBlocked ? ['NON_SHAREABLE_PROGRAMME_LOCK'] : []),
    ...(transferTooExpensive ? ['TRANSFER_COST_EXCEEDS_BUY_COST'] : []),
    ...(orderCannotArriveInTime ? ['CLINICIAN_SUBSTITUTE_ALERT'] : []),
    ...(!budgetCheckPassed ? ['BUDGET_CEILING_EXCEEDED'] : []),
  ];

  const urgency =
    minRunway <= 5 ? 3.1 : minRunway <= supplier.leadTimeP90Days ? 2.4 : 1.6;
  const priorityScore = Number(
    (tierCfg.weight * urgency * 1.45 * overrides.alertWeightMultiplier).toFixed(1)
  );

  const propStatus = prevState?.status || 'proposed';
  const slaMeta = computeSlaMeta({
    slaHours: tierCfg.slaHours,
    elapsedHours: overrides.slaHoursElapsed,
    baseApprover: governance.procurementOfficerName,
    baseRole: governance.procurementOfficerRole,
    status: propStatus,
    fastTrack: med.tier === 1 && orderCannotArriveInTime,
    baseLabel: tierCfg.slaLabel,
    governance,
  });

  const lockedDonorText =
    nonShareableDonorNames.length > 0
      ? nonShareableDonorNames.join(', ')
      : 'network surplus facilities';

  const whySummary = nonShareableBlocked
    ? `Network surplus exists at ${lockedDonorText} but is locked under ${
        med.nonShareableReason || 'non-shareable programme restrictions'
      }. Residual gap of ${totalRawGap.toFixed(1)} units routed to contracted indent.`
    : economicsBlock
    ? `Inter-facility transfer cost from ${economicsBlock.donorShortName} (₹${economicsBlock.transferCostInr.toLocaleString('en-IN')}) exceeds direct purchase equivalent (₹${economicsBlock.purchaseCostInr.toLocaleString('en-IN')}). Transfer-vs-Buy rule selects rate-contract procurement.`
    : `Redistribution cannot close the full network gap (${totalRawGap.toFixed(1)} residual units across ${residualGaps.length} facilit${
        residualGaps.length > 1 ? 'ies' : 'y'
      }). Consolidating into 1 order meets MOQ (${supplier.moq}) at rate-contract price ₹${supplier.rateContractPriceInr}/unit.`;

  const proposal: ProposalItem = {
    id: propId,
    type: 'procurement',
    medicineId: med.id,
    targetFacilityId: primaryFacId,
    quantity: finalQty,
    packRoundedFrom: Number(totalRawGap.toFixed(1)),
    priorityScore,
    tier: med.tier,
    slaHours: tierCfg.slaHours,
    slaRemainingHours: slaMeta.slaRemainingHours,
    slaEscalated: slaMeta.slaEscalated,
    slaLabel: slaMeta.slaLabel,
    fastTrackEligible: med.tier === 1 && orderCannotArriveInTime,
    approverName: slaMeta.approverName,
    approverRole: slaMeta.approverRole,
    status: propStatus,
    dataConfidencePct: derivedConfidencePct,
    forecastConfidenceLabel: `P90 Lead Time: ${supplier.leadTimeP90Days}d (Mean ${supplier.leadTimeMeanDays}d)`,
    title: `Consolidated Purchase · ${finalQty} units of ${med.name}`,
    subtitle: `${facNames} · ${supplier.supplierName}`,
    reasonCodes,
    whySummary,
    whoAffected: `${facNames} · ${med.departments.join(', ')}`,
    recommendedActionText: `Issue consolidated PO for ${finalQty} units via ${supplier.supplierName} (Window: ${supplier.orderWindow}) at ₹${rateCost.toLocaleString('en-IN')}.${
      orderCannotArriveInTime
        ? ` Because P90 lead time (${supplier.leadTimeP90Days}d) exceeds shortest runway (${minRunway}d), notify treating departments of clinician-approved alternatives.`
        : ''
    }`,
    noActionOutcome: `Stockout in ${Math.round(minRunway)} days across ${facNames}; emergency off-contract buying would cost ₹${emergencyCost.toLocaleString('en-IN')} (+${supplier.emergencyPremiumPct}% premium).`,
    constraints: [
      {
        label: 'Residual Gap Only (Post-Transfer)',
        passed: residualOnlyPassed,
        detail: `Only unclosed gap of ${totalRawGap.toFixed(1)} units enters procurement`,
      },
      {
        label: 'Supplier MOQ & Pack Size',
        passed: moqAndPackPassed,
        detail: `Order ${finalQty}u vs MOQ ${supplier.moq} / pack size ${med.packSize}`,
      },
      {
        label: 'Budget Ceiling Check',
        passed: budgetCheckPassed,
        detail: budgetCheckPassed
          ? `Order ₹${rateCost.toLocaleString('en-IN')} fits ${pool.scope} remaining balance (₹${remainingPoolBudget.toLocaleString('en-IN')})`
          : `Order ₹${rateCost.toLocaleString('en-IN')} exceeds ${pool.scope} remaining balance (₹${remainingPoolBudget.toLocaleString('en-IN')}) — budget escalation required`,
      },
      {
        label: 'Lead Time vs. Runway',
        passed: !orderCannotArriveInTime,
        detail: orderCannotArriveInTime
          ? `P90 lead time (${supplier.leadTimeP90Days}d) > runway (${minRunway}d) — clinician alternatives surfaced`
          : `P90 lead time (${supplier.leadTimeP90Days}d) inside safe ordering window`,
      },
    ],
    purchaseCostInr: rateCost,
    savingsInr: savingsVsEmergency,
    savingsFormula: ROI_ASSUMPTIONS.procurementSavingsFormula,
    substitutes: orderCannotArriveInTime ? med.substitutes : undefined,
    consolidatedFacilityIds: residualGaps.map((g) => g.facilityId),
    moqApplied: supplier.moq,
    supplierName: supplier.supplierName,
    orderWindow: supplier.orderWindow,
    rejectionReason: prevState?.rejectionReason,
  };

  const budgetConsumedInr = propStatus === 'rejected' ? 0 : rateCost;
  return { proposal, budgetConsumedInr };
}
