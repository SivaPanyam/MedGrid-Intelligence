import {
  DONOR_SPIKE_MULTIPLIER,
  MIN_SHELF_LIFE_ARRIVAL_DAYS,
  ROI_ASSUMPTIONS,
  TARGET_COVER_DAYS,
  TARGET_SAFETY_DAYS,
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
  TransportRoute,
} from '../types/supply';
import { computeRemainingAtRiskAfterTransfers } from './expiry';
import { computeSlaMeta } from './prioritise';

export interface ExpiryAbsorptionParams {
  medicine: Medicine;
  donors: ForecastOutput[];
  medForecasts: ForecastOutput[];
  batches: InventoryBatch[];
  facilityById: Record<string, Facility>;
  routes: TransportRoute[];
  overrides: SimulationOverrides;
  proposalStates: Record<string, ProposalStateOverride>;
  governance: GovernanceDirectory;
  remainingDonorSurplus: Record<string, number>;
  committedOutflowByDonor: Record<string, number>;
  getRoute: (
    routes: TransportRoute[],
    originId: string,
    destinationId: string,
    extraTransitDays?: number
  ) => TransportRoute;
}

/**
 * Generates secondary expiry-absorption transfer offers strictly on POST-TRANSFER
 * remaining at-risk units so primary redistribution is netted out first.
 */
export function buildExpiryAbsorptionProposals(params: ExpiryAbsorptionParams): ProposalItem[] {
  const {
    medicine: med,
    donors,
    medForecasts,
    batches,
    facilityById,
    routes,
    overrides,
    proposalStates,
    governance,
    remainingDonorSurplus,
    committedOutflowByDonor,
    getRoute,
  } = params;

  const tierCfg = getTierConfig(med.tier);
  const proposals: ProposalItem[] = [];

  for (const donor of donors) {
    const donorFac = facilityById[donor.facilityId];
    if (!donorFac || !med.shareable || !donorFac.shareableDefault) continue;

    const availSurplus = remainingDonorSurplus[donor.facilityId] || 0;
    if (availSurplus < med.packSize) continue;

    const alreadyCommitted = committedOutflowByDonor[donor.facilityId] || 0;
    const donorBatches = batches
      .filter((b) => b.facilityId === donor.facilityId && b.medicineId === med.id)
      .sort((a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow);
    const leadBatch = donorBatches[0];
    if (leadBatch && !leadBatch.shareable) continue;

    const { remainingAtRiskUnits, earliestAtRiskExpiryDays } = computeRemainingAtRiskAfterTransfers(
      donorBatches,
      donor.expectedDailyDemand,
      alreadyCommitted
    );

    if (remainingAtRiskUnits < med.packSize) continue;

    const absorbers = medForecasts
      .filter(
        (f) => f.facilityId !== donor.facilityId && f.riskStatus === 'healthy' && f.daysOfCover < 30
      )
      .map((f) => {
        const capacityInWindow =
          Math.floor(f.expectedDailyDemand * earliestAtRiskExpiryDays) - f.usableStock;
        return { facForecast: f, capacity: Math.max(0, capacityInWindow) };
      })
      .filter((a) => a.capacity >= med.packSize)
      .sort(
        (a, b) =>
          b.capacity - a.capacity ||
          a.facForecast.facilityId.localeCompare(b.facForecast.facilityId)
      );

    for (const bestAbs of absorbers) {
      const absFac = facilityById[bestAbs.facForecast.facilityId];
      if (!absFac) continue;

      const route = getRoute(routes, donor.facilityId, absFac.id, overrides.extraTransitDays);
      const coldChainOk = !med.coldChain || (route.coldChainVehicle && absFac.coldChainCapable);
      const controlledOk =
        !med.controlled ||
        (route.controlledEscort && absFac.controlledVault && donorFac.controlledVault);
      const shelfLifeRemaining = earliestAtRiskExpiryDays - route.travelDays;
      const shelfLifeOk =
        shelfLifeRemaining >= MIN_SHELF_LIFE_ARRIVAL_DAYS ||
        (leadBatch ? shelfLifeRemaining >= leadBatch.shelfLifeTotalDays / 2 - 1 : true);

      const beforeDonorUnits = Math.max(0, donor.usableStock - alreadyCommitted);
      const safetyStockUnits = Math.ceil(TARGET_SAFETY_DAYS * donor.expectedDailyDemand);
      const transitDemandUnits = Math.ceil(route.travelDays * donor.expectedDailyDemand);
      const hardLockMinUnits = safetyStockUnits + transitDemandUnits;
      const maxSafeTransfer =
        Math.floor(Math.max(0, beforeDonorUnits - hardLockMinUnits) / med.packSize) * med.packSize;

      const offerQty = Math.min(
        Math.floor(bestAbs.capacity / med.packSize) * med.packSize,
        Math.floor(availSurplus / med.packSize) * med.packSize,
        Math.floor(remainingAtRiskUnits / med.packSize) * med.packSize,
        maxSafeTransfer
      );
      if (offerQty < med.packSize) continue;

      const propId = `exp-xfer-${donor.facilityId}-to-${absFac.id}-${med.id}`;
      const prevState = proposalStates[propId];
      const finalQty = Math.min(
        prevState?.quantity ?? offerQty,
        Math.max(0, beforeDonorUnits - hardLockMinUnits)
      );
      if (finalQty < med.packSize) continue;

      const afterDonorUnits = beforeDonorUnits - finalQty;
      const safetyLockPassed = afterDonorUnits >= hardLockMinUnits;
      const absorberCanConsume = bestAbs.capacity >= finalQty;
      const purchaseEquivalentCost = finalQty * med.unitCostInr;
      const transferEconomical = route.costInr <= purchaseEquivalentCost;

      if (
        !coldChainOk ||
        !controlledOk ||
        !shelfLifeOk ||
        !safetyLockPassed ||
        !absorberCanConsume ||
        !transferEconomical
      ) {
        continue;
      }

      const targetUnitsInt = Math.ceil(donor.targetUnits);
      const meetsTargetCover = afterDonorUnits >= targetUnitsInt;
      const beforeDonorCover = Number((beforeDonorUnits / donor.expectedDailyDemand).toFixed(1));
      const afterDonorCover = Number((afterDonorUnits / donor.expectedDailyDemand).toFixed(1));
      const spikeDemandDaily = Number(
        (donor.expectedDailyDemand * DONOR_SPIKE_MULTIPLIER).toFixed(2)
      );
      const afterCoverUnderSpikeDays = Number((afterDonorUnits / spikeDemandDaily).toFixed(1));
      const propStatus = prevState?.status || 'proposed';
      const slaMeta = computeSlaMeta({
        slaHours: tierCfg.slaHours,
        elapsedHours: overrides.slaHoursElapsed,
        baseApprover: donorFac.approverName,
        baseRole: donorFac.approverTitle,
        status: propStatus,
        fastTrack: false,
        baseLabel: tierCfg.slaLabel,
        governance,
      });

      const savingsInr = Math.max(0, Math.round(finalQty * med.unitCostInr - route.costInr));

      proposals.push({
        id: propId,
        type: 'transfer',
        medicineId: med.id,
        targetFacilityId: absFac.id,
        donorFacilityId: donor.facilityId,
        quantity: finalQty,
        priorityScore: Number(
          (
            tierCfg.weight *
            1.65 *
            (donor.dataConfidencePct / 100) *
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
        status: propStatus,
        dataConfidencePct: Math.min(donor.dataConfidencePct, bestAbs.facForecast.dataConfidencePct),
        forecastConfidenceLabel: `Expiry Window: ${earliestAtRiskExpiryDays}d`,
        title: `Prevent Expiry · Offer ${finalQty} units of ${med.name}`,
        subtitle: `${donorFac.shortName} → ${absFac.shortName} (Absorbs expiring batch)`,
        reasonCodes: [
          'EXPIRY_ABSORPTION_MATCH',
          'FEFO_WASTE_AVOIDED',
          'DONOR_SAFETY_LOCK_VERIFIED',
        ],
        whySummary: `${donorFac.shortName} retains ${remainingAtRiskUnits} post-transfer units expiring in ${earliestAtRiskExpiryDays} days. ${absFac.shortName} is healthy (${bestAbs.facForecast.daysOfCover}d cover) with ${earliestAtRiskExpiryDays}-day demand of ${Math.round(bestAbs.facForecast.expectedDailyDemand * earliestAtRiskExpiryDays)} units, allowing safe absorption of ${finalQty} units before expiry.`,
        whoAffected: `${donorFac.name} & ${absFac.name} (Waste Prevention)`,
        recommendedActionText: `Offer ${finalQty} units from ${donorFac.shortName} to ${absFac.shortName} to utilize spare ${earliestAtRiskExpiryDays}-day demand and avoid ₹${(finalQty * med.unitCostInr).toLocaleString('en-IN')} expiry write-off.`,
        noActionOutcome: `${finalQty} units worth ₹${(finalQty * med.unitCostInr).toLocaleString('en-IN')} expire unused at ${donorFac.shortName} within ${earliestAtRiskExpiryDays} days.`,
        constraints: [
          {
            label: 'Donor Safety-Stock Lock',
            passed: safetyLockPassed,
            detail: `${donorFac.shortName} retains ${afterDonorUnits}u (${afterDonorCover}d) vs ${hardLockMinUnits}u hard lock & ${targetUnitsInt}u (${TARGET_COVER_DAYS}d target)`,
          },
          {
            label: 'Receiver Absorption Capacity',
            passed: absorberCanConsume,
            detail: `${absFac.shortName} has ${bestAbs.capacity}u spare consumption capacity within ${earliestAtRiskExpiryDays}d`,
          },
          {
            label: med.coldChain ? 'Cold-Chain Van Available' : 'Transport Verified',
            passed: coldChainOk && controlledOk && shelfLifeOk,
            detail: `${route.deliveryWindow} (${shelfLifeRemaining}d shelf life on arrival)`,
          },
          {
            label: 'Transfer vs. Waste Economics',
            passed: transferEconomical,
            detail: `Route ₹${route.costInr} vs. ₹${Math.round(purchaseEquivalentCost).toLocaleString('en-IN')} expiry value saved`,
          },
        ],
        donorPreview: {
          donorFacilityId: donor.facilityId,
          donorName: donorFac.shortName,
          beforeUnits: beforeDonorUnits,
          afterUnits: afterDonorUnits,
          beforeDaysOfCover: beforeDonorCover,
          afterDaysOfCover: afterDonorCover,
          safetyStockUnits,
          safetyStockDays: TARGET_SAFETY_DAYS,
          transitDemandUnits,
          hardLockMinUnits,
          targetUnits: targetUnitsInt,
          targetDays: TARGET_COVER_DAYS,
          meetsTargetCover,
          spikeDemandDaily,
          afterCoverUnderSpikeDays,
          safetyLockPassed,
          creditsEarned: Math.max(
            ROI_ASSUMPTIONS.minTransferCredits,
            Math.round((finalQty * med.unitCostInr) / ROI_ASSUMPTIONS.inrPerTransferCredit) +
              ROI_ASSUMPTIONS.expiryPreventionCreditBonus
          ),
          expiryWasteAvoidedUnits: finalQty,
        },
        transferCostInr: route.costInr,
        purchaseCostInr: Math.round(purchaseEquivalentCost),
        savingsInr,
        savingsFormula: 'max(0, OfferQty × UnitCost − RouteCost)',
        batchNo: leadBatch?.batchNo,
        routeWindow: route.deliveryWindow,
        dispatchedAt: prevState?.dispatchedAt,
        receivedAt: prevState?.receivedAt,
        discrepancyNote: prevState?.discrepancyNote,
        discrepancyType: prevState?.discrepancyType,
        shortfallUnits: prevState?.shortfallUnits,
        rejectionReason: prevState?.rejectionReason,
      });

      if (prevState?.status !== 'rejected' && prevState?.status !== 'discrepancy') {
        remainingDonorSurplus[donor.facilityId] = Math.max(0, availSurplus - finalQty);
        committedOutflowByDonor[donor.facilityId] =
          (committedOutflowByDonor[donor.facilityId] || 0) + finalQty;
      }
      break;
    }
  }

  return proposals;
}
