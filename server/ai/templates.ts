import type {
  ForecastOutput,
  MonthlyReportAIResponse,
  ProposalItem,
  WhatIfAdvisoryResponse,
  WhyBriefingResponse,
} from '../../src/types/supply';

/**
 * Deterministic template fallbacks used whenever GEMINI_API_KEY is absent,
 * Gemini times out / rate-limits, or AI numeric verification fails after retry (WP5).
 * Every number is drawn directly from the server-computed payload.
 */

export function buildWhyBriefingTemplate(params: {
  proposal: ProposalItem;
  targetForecast?: ForecastOutput;
  donorForecast?: ForecastOutput;
  medicineName: string;
}): WhyBriefingResponse {
  const { proposal, targetForecast, donorForecast, medicineName } = params;

  const donorAssurance = proposal.donorPreview
    ? `${proposal.donorPreview.donorName} moves from ${proposal.donorPreview.beforeUnits} to ${proposal.donorPreview.afterUnits} units (${proposal.donorPreview.afterDaysOfCover}d cover), staying above its ${proposal.donorPreview.hardLockMinUnits}-unit hard safety lock (${proposal.donorPreview.safetyStockUnits}u safety + ${proposal.donorPreview.transitDemandUnits}u transit) and surviving a +50% surge with ${proposal.donorPreview.afterCoverUnderSpikeDays}d cover.`
    : 'No donor stock is reduced by this recommendation.';

  const checklist = proposal.constraints.map(
    (c) => `${c.passed ? 'Pass' : 'Attention'} — ${c.label}: ${c.detail}`
  );

  return {
    headline: `${proposal.title} (${proposal.slaLabel})`,
    clinicalSummary:
      proposal.whySummary +
      (targetForecast
        ? ` Data confidence is ${targetForecast.dataConfidencePct}% with expected demand ${targetForecast.expectedDailyDemand}/day (80% PI: ${targetForecast.piLowDaily}–${targetForecast.piHighDaily}).`
        : ''),
    actionRationale: `${proposal.recommendedActionText} Projected savings: ₹${proposal.savingsInr.toLocaleString('en-IN')}.`,
    donorAssurance:
      donorAssurance +
      (donorForecast && donorForecast.expiryRiskUnits > 0
        ? ` Donor holds ${donorForecast.expiryRiskUnits} units at expiry risk within ${donorForecast.earliestExpiryDays} days.`
        : ''),
    noActionConsequence: proposal.noActionOutcome,
    decisionChecklist:
      checklist.length > 0
        ? checklist
        : [`Review ${medicineName} quantities and approve before SLA window expires.`],
    source: 'template',
    model: 'deterministic-template',
  };
}

export function buildWhatIfTemplate(params: {
  scenarioSummary: string;
  medicineName: string;
  criticalCount: number;
  proposedTransferUnits: number;
  proposedPurchaseUnits: number;
  expiryRiskUnits: number;
}): WhatIfAdvisoryResponse {
  const {
    scenarioSummary,
    medicineName,
    criticalCount,
    proposedTransferUnits,
    proposedPurchaseUnits,
    expiryRiskUnits,
  } = params;

  return {
    scenarioAssessment: `Under "${scenarioSummary}", ${medicineName} shows ${criticalCount} critical facility alert(s), ${proposedTransferUnits} units matched for internal redistribution, ${proposedPurchaseUnits} units queued for residual procurement, and ${expiryRiskUnits} units on the expiry watch.`,
    recommendedAdjustments: [
      proposedTransferUnits > 0
        ? `Approve ${proposedTransferUnits} units of inter-facility transfers first to close immediate runway gaps.`
        : 'No eligible surplus transfers available; monitor daily dispensing rates.',
      proposedPurchaseUnits > 0
        ? `Release consolidated rate-contract purchase order for ${proposedPurchaseUnits} residual units.`
        : 'Internal redistribution covers the immediate planning horizon without emergency buying.',
      expiryRiskUnits > 0
        ? `Enforce FEFO dispensing and expiry-absorption steps on ${expiryRiskUnits} at-risk units.`
        : 'Zero units currently at expiry risk under this scenario.',
    ],
    clinicalSafetyNote:
      criticalCount > 0
        ? `${criticalCount} facility site(s) are below P90 supplier lead time; notify clinical leads of CMO-approved therapeutic substitutes where transit exceeds runway.`
        : 'All monitored facilities remain within safe clinical stock thresholds.',
    procurementTrigger:
      proposedPurchaseUnits > 0
        ? `Trigger consolidated procurement of ${proposedPurchaseUnits} units now to avoid off-contract spot premiums.`
        : 'No residual procurement triggered under current scenario parameters.',
    confidenceCaveat:
      'Deterministic policy template generated from server-recomputed engine metrics; verify any low-confidence (<70%) site counts before dispatch.',
    source: 'template',
    model: 'deterministic-template',
  };
}

export function buildMonthlyReportTemplate(params: {
  summaryMetrics: Record<string, unknown>;
  periodLabel: string;
}): MonthlyReportAIResponse {
  const m = params.summaryMetrics;
  const stockoutPrevented = Number(m.criticalShortages ?? 0);
  const expiryValue = Number(m.expiryAtRiskInr ?? 0);
  const savings = Number(m.projectedSavingsInr ?? 0);
  const lowConf = Number(m.lowConfidenceSites ?? 0);

  return {
    executiveSummary: `${params.periodLabel}: MedGrid tracked ${stockoutPrevented} critical shortage alert(s), flagged ₹${expiryValue.toLocaleString('en-IN')} in near-expiry inventory for FEFO intervention, and identified ₹${savings.toLocaleString('en-IN')} in combined redistribution and rate-contract procurement savings.`,
    keyWins: [
      `Identified ₹${savings.toLocaleString('en-IN')} in quantifiable wastage and emergency-premium savings through redistribution-first matching.`,
      'Enforced hard donor safety-stock locks and FEFO expiry netting across all inter-facility transfer proposals.',
      'Maintained SHA-256 hash-chained audit trail across approvals, dispatches, and physical count verifications.',
    ],
    persistentRisks: [
      lowConf > 0
        ? `${lowConf} facility-medicine pair(s) remain below the 70% data-confidence gate and require bin-count reconciliation.`
        : 'Data confidence across active sites meets the 70% automation gate.',
      expiryValue > 0
        ? `₹${expiryValue.toLocaleString('en-IN')} in short-dated inventory requires active Step 1–4 expiry ladder execution.`
        : 'Near-expiry stock is currently cleared across the network.',
    ],
    committeeActions: [
      'Review Tier 1 fast-track SLA compliance and CMO auto-escalation logs for the review cycle.',
      'Confirm quarterly donor transfer-credit settlements to sustain facility participation.',
      'Audit offline mobile/SMS count submission cadence at rural PHC/CHC nodes.',
    ],
    source: 'template',
    model: 'deterministic-template',
  };
}
