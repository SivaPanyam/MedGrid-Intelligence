import {
  DATA_CONFIDENCE_THRESHOLD,
  DEFAULT_FALLBACK_ROUTE,
  DONOR_SPIKE_MULTIPLIER,
  FAST_TRACK_RUNWAY_DAYS,
  MIN_SHELF_LIFE_ARRIVAL_DAYS,
  ROI_ASSUMPTIONS,
  TARGET_COVER_DAYS,
  TARGET_SAFETY_DAYS,
  TRANSFER_VS_BUY_COST_RATIO_THRESHOLD,
  getTierConfig,
  type GovernanceDirectory,
} from '../config/constants';
import type {
  DonorImpactPreview,
  Facility,
  ForecastOutput,
  InventoryBatch,
  Medicine,
  ProposalItem,
  ProposalStateOverride,
  SimulationOverrides,
  SupplierContract,
  TransportRoute,
} from '../types/supply';
import { roundUpToPack } from './classify';
import { computeRemainingAtRiskAfterTransfers } from './expiry';
import { computeSlaMeta } from './prioritise';

export interface ResidualGap {
  facilityId: string;
  units: number;
  daysOfCover: number;
}

export interface EconomicsBlockInfo {
  transferCostInr: number;
  purchaseCostInr: number;
  donorShortName: string;
}

export interface MedicineMatchOutcome {
  proposals: ProposalItem[];
  residualGaps: ResidualGap[];
  economicsBlock?: EconomicsBlockInfo;
  nonShareableDonorNames: string[];
  committedOutflowByDonor: Record<string, number>;
}

export function getRoute(
  routes: TransportRoute[],
  originId: string,
  destinationId: string,
  extraTransitDays = 0
): TransportRoute {
  const found = routes.find((r) => r.originId === originId && r.destinationId === destinationId);
  if (found) {
    return { ...found, travelDays: Math.max(0, found.travelDays + extraTransitDays) };
  }
  return {
    originId,
    destinationId,
    ...DEFAULT_FALLBACK_ROUTE,
    travelDays: Math.max(0, DEFAULT_FALLBACK_ROUTE.travelDays + extraTransitDays),
  };
}

export function matchMedicineRedistribution(params: {
  medicine: Medicine;
  forecasts: ForecastOutput[];
  batches: InventoryBatch[];
  facilityById: Record<string, Facility>;
  routes: TransportRoute[];
  supplier?: SupplierContract;
  overrides: SimulationOverrides;
  proposalStates: Record<string, ProposalStateOverride>;
  governance: GovernanceDirectory;
}): MedicineMatchOutcome {
  const {
    medicine: med,
    forecasts,
    batches,
    facilityById,
    routes,
    supplier,
    overrides,
    proposalStates,
    governance,
  } = params;

  const tierCfg = getTierConfig(med.tier);
  const proposals: ProposalItem[] = [];
  const medForecasts = forecasts.filter(
    (f) => f.medicineId === med.id && f.dataConfidencePct >= DATA_CONFIDENCE_THRESHOLD
  );

  const receivers = medForecasts
    .filter(
      (f) =>
        f.deficitUnits > 0 &&
        (f.daysOfCover < f.targetCoverDays - 1 ||
          f.riskStatus === 'critical' ||
          f.riskStatus === 'warning')
    )
    .sort((a, b) => a.daysOfCover - b.daysOfCover || a.facilityId.localeCompare(b.facilityId));

  const donors = medForecasts
    .filter((f) => f.surplusUnits >= med.packSize)
    .sort(
      (a, b) =>
        b.expiryRiskUnits - a.expiryRiskUnits ||
        b.surplusUnits - a.surplusUnits ||
        a.facilityId.localeCompare(b.facilityId)
    );

  const remainingDonorSurplus: Record<string, number> = {};
  const committedOutflowByDonor: Record<string, number> = {};
  for (const fo of medForecasts) {
    remainingDonorSurplus[fo.facilityId] = fo.surplusUnits;
    committedOutflowByDonor[fo.facilityId] = 0;
  }

  const residualGaps: ResidualGap[] = [];
  const nonShareableSet = new Set<string>();
  let economicsBlock: EconomicsBlockInfo | undefined;

  // 1. Primary need-driven matching
  for (const rec of receivers) {
    const recFac = facilityById[rec.facilityId];
    if (!recFac) continue;

    let remainingNeed = rec.deficitUnits;
    let matchedDonor = false;

    const candidates = donors
      .filter((d) => d.facilityId !== rec.facilityId)
      .map((d) => {
        const donorFac = facilityById[d.facilityId];
        const availSurplus = remainingDonorSurplus[d.facilityId] || 0;
        const alreadyCommitted = committedOutflowByDonor[d.facilityId] || 0;
        const currentDonorUnits = Math.max(0, d.usableStock - alreadyCommitted);
        const route = getRoute(routes, d.facilityId, rec.facilityId, overrides.extraTransitDays);
        const donorBatches = batches
          .filter((b) => b.facilityId === d.facilityId && b.medicineId === med.id)
          .sort((a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow);
        const leadBatch = donorBatches[0];

        const shareableOk =
          med.shareable && (leadBatch ? leadBatch.shareable : true) && donorFac.shareableDefault;
        const coldChainOk = !med.coldChain || (route.coldChainVehicle && recFac.coldChainCapable);
        const controlledOk =
          !med.controlled ||
          (route.controlledEscort && recFac.controlledVault && donorFac.controlledVault);
        const shelfLifeRemaining = (leadBatch?.expiryDaysFromNow ?? 120) - route.travelDays;
        const shelfLifeOk =
          shelfLifeRemaining >= MIN_SHELF_LIFE_ARRIVAL_DAYS ||
          (leadBatch ? shelfLifeRemaining >= leadBatch.shelfLifeTotalDays / 2 - 1 : true);

        const safetyStockUnits = Math.ceil(TARGET_SAFETY_DAYS * d.expectedDailyDemand);
        const transitDemandUnits = Math.ceil(route.travelDays * d.expectedDailyDemand);
        const hardLockMinUnits = safetyStockUnits + transitDemandUnits;

        const rawTransfer = roundUpToPack(remainingNeed, med.packSize);
        const maxPackedSurplus = Math.floor(availSurplus / med.packSize) * med.packSize;
        const maxSafeTransfer =
          Math.floor(Math.max(0, currentDonorUnits - hardLockMinUnits) / med.packSize) *
          med.packSize;
        const transferQty = Math.min(rawTransfer, maxPackedSurplus, maxSafeTransfer);

        const propId = `xfer-${d.facilityId}-to-${rec.facilityId}-${med.id}`;
        const prevState = proposalStates[propId];
        const rejectedByDonor =
          prevState?.status === 'rejected' || prevState?.status === 'discrepancy';

        const postTransferAtRisk = computeRemainingAtRiskAfterTransfers(
          donorBatches,
          d.expectedDailyDemand,
          alreadyCommitted
        ).remainingAtRiskUnits;

        const purchaseEquivalentCost =
          transferQty * (supplier?.rateContractPriceInr || med.unitCostInr);
        const economicsThreshold =
          postTransferAtRisk > 0
            ? purchaseEquivalentCost
            : purchaseEquivalentCost * TRANSFER_VS_BUY_COST_RATIO_THRESHOLD;
        const transferCostExceedsBuy = transferQty > 0 && route.costInr > economicsThreshold;

        if (!shareableOk && availSurplus >= med.packSize) {
          nonShareableSet.add(donorFac.shortName);
        }
        if (
          shareableOk &&
          coldChainOk &&
          controlledOk &&
          shelfLifeOk &&
          transferCostExceedsBuy &&
          !economicsBlock
        ) {
          economicsBlock = {
            transferCostInr: route.costInr,
            purchaseCostInr: Math.round(purchaseEquivalentCost),
            donorShortName: donorFac.shortName,
          };
        }

        const matchScore =
          route.travelDays * 20 +
          route.costInr / 50 -
          (postTransferAtRisk > 0 ? 45 : 0) +
          (d.daysOfCover < 25 ? 25 : 0);

        return {
          donor: d,
          donorFac,
          route,
          leadBatch,
          currentDonorUnits,
          safetyStockUnits,
          transitDemandUnits,
          hardLockMinUnits,
          postTransferAtRisk,
          transferQty,
          shareableOk,
          coldChainOk,
          controlledOk,
          shelfLifeRemaining,
          shelfLifeOk,
          transferCostExceedsBuy,
          purchaseEquivalentCost,
          rejectedByDonor,
          propId,
          matchScore,
        };
      })
      .sort(
        (a, b) =>
          a.matchScore - b.matchScore || a.donor.facilityId.localeCompare(b.donor.facilityId)
      );

    for (const cand of candidates) {
      if (cand.transferQty <= 0) continue;

      const allHardPass =
        cand.shareableOk &&
        cand.coldChainOk &&
        cand.controlledOk &&
        cand.shelfLifeOk &&
        !cand.transferCostExceedsBuy;
      if (!allHardPass) continue;

      const prevState = proposalStates[cand.propId];
      const requestedQty = prevState?.quantity ?? cand.transferQty;
      const effectiveQty = Math.min(
        requestedQty,
        Math.max(0, cand.currentDonorUnits - cand.hardLockMinUnits)
      );
      const finalQty = effectiveQty > 0 ? effectiveQty : cand.transferQty;

      const beforeDonorUnits = cand.currentDonorUnits;
      const afterDonorUnits = beforeDonorUnits - finalQty;
      const beforeDonorCover = Number(
        (beforeDonorUnits / cand.donor.expectedDailyDemand).toFixed(1)
      );
      const afterDonorCover = Number((afterDonorUnits / cand.donor.expectedDailyDemand).toFixed(1));
      const targetUnitsInt = Math.ceil(cand.donor.targetUnits);
      const safetyLockPassed = afterDonorUnits >= cand.hardLockMinUnits;
      const meetsTargetCover = afterDonorUnits >= targetUnitsInt;
      if (!safetyLockPassed) continue;

      const spikeDemandDaily = Number(
        (cand.donor.expectedDailyDemand * DONOR_SPIKE_MULTIPLIER).toFixed(2)
      );
      const afterCoverUnderSpikeDays = Number((afterDonorUnits / spikeDemandDaily).toFixed(1));
      const expiryAvoidedUnits = Math.min(finalQty, cand.postTransferAtRisk);
      const creditsEarned = Math.max(
        ROI_ASSUMPTIONS.minTransferCredits,
        Math.round((finalQty * med.unitCostInr) / ROI_ASSUMPTIONS.inrPerTransferCredit) +
          (expiryAvoidedUnits > 0 ? ROI_ASSUMPTIONS.expiryPreventionCreditBonus : 0)
      );

      const urgencyFactor =
        rec.daysOfCover <= 4 ? 3.4 : rec.daysOfCover <= rec.leadTimeP90 ? 2.5 : 1.7;
      const impactFactor = Math.min(2.2, 0.8 + recFac.departmentsServed / 10);
      const priorityScore = Number(
        (
          tierCfg.weight *
          urgencyFactor *
          impactFactor *
          (rec.dataConfidencePct / 100) *
          overrides.alertWeightMultiplier
        ).toFixed(1)
      );

      const fastTrackEligible = med.tier === 1 && rec.daysOfCover <= FAST_TRACK_RUNWAY_DAYS;
      const emergencyPremiumPct =
        supplier?.emergencyPremiumPct ?? ROI_ASSUMPTIONS.defaultEmergencyPremiumPct;
      const savingsInr = Math.max(
        0,
        Math.round(
          expiryAvoidedUnits * med.unitCostInr +
            finalQty * med.unitCostInr * (emergencyPremiumPct / 100) -
            cand.route.costInr
        )
      );

      const donorPreview: DonorImpactPreview = {
        donorFacilityId: cand.donor.facilityId,
        donorName: cand.donorFac.shortName,
        beforeUnits: beforeDonorUnits,
        afterUnits: afterDonorUnits,
        beforeDaysOfCover: beforeDonorCover,
        afterDaysOfCover: afterDonorCover,
        safetyStockUnits: cand.safetyStockUnits,
        safetyStockDays: TARGET_SAFETY_DAYS,
        transitDemandUnits: cand.transitDemandUnits,
        hardLockMinUnits: cand.hardLockMinUnits,
        targetUnits: targetUnitsInt,
        targetDays: TARGET_COVER_DAYS,
        meetsTargetCover,
        spikeDemandDaily,
        afterCoverUnderSpikeDays,
        safetyLockPassed,
        creditsEarned,
        expiryWasteAvoidedUnits: expiryAvoidedUnits,
      };

      const isFallback = matchedDonor === false && candidates.some((c) => c.rejectedByDonor);
      const effSlaHours = fastTrackEligible ? 4 : tierCfg.slaHours;
      const propStatus = prevState?.status || 'proposed';
      const slaMeta = computeSlaMeta({
        slaHours: effSlaHours,
        elapsedHours: overrides.slaHoursElapsed,
        baseApprover: recFac.approverName,
        baseRole: recFac.approverTitle,
        status: propStatus,
        fastTrack: fastTrackEligible,
        baseLabel: tierCfg.slaLabel,
        governance,
      });

      proposals.push({
        id: cand.propId,
        type: 'transfer',
        medicineId: med.id,
        targetFacilityId: rec.facilityId,
        donorFacilityId: cand.donor.facilityId,
        quantity: finalQty,
        packRoundedFrom: Number(remainingNeed.toFixed(1)),
        priorityScore: isFallback ? Number((priorityScore + 1.5).toFixed(1)) : priorityScore,
        tier: med.tier,
        slaHours: effSlaHours,
        slaRemainingHours: slaMeta.slaRemainingHours,
        slaEscalated: slaMeta.slaEscalated,
        slaLabel: slaMeta.slaLabel,
        fastTrackEligible,
        approverName: slaMeta.approverName,
        approverRole: slaMeta.approverRole,
        status: propStatus,
        dataConfidencePct: Math.min(rec.dataConfidencePct, cand.donor.dataConfidencePct),
        forecastConfidenceLabel: `80% PI: ${rec.piLowDaily}–${rec.piHighDaily} units/day`,
        title: `Transfer ${finalQty} units · ${med.name}`,
        subtitle: `${cand.donorFac.shortName} → ${recFac.shortName}${isFallback ? ' (Fallback Match)' : ''}`,
        reasonCodes: [
          rec.daysOfCover <= 5 ? 'IMMINENT_STOCKOUT' : 'BELOW_TARGET_COVER',
          expiryAvoidedUnits > 0 ? 'EXPIRY_WASTE_AVOIDED' : 'NETWORK_SURPLUS_REBALANCE',
          'DONOR_SAFETY_LOCK_VERIFIED',
          'PACK_SIZE_ROUNDED',
          ...(fastTrackEligible ? ['TIER1_FAST_TRACK_ELIGIBLE'] : []),
          ...(isFallback ? ['FAILURE_FALLBACK_REMATCH'] : []),
        ],
        whySummary: `${recFac.shortName} holds ${rec.usableStock} usable units (${rec.daysOfCover}d cover at ${rec.expectedDailyDemand}/day, below ${rec.leadTimeP90}d P90 supplier lead time). ${cand.donorFac.shortName} holds ${beforeDonorUnits} units (${beforeDonorCover}d cover${
          cand.postTransferAtRisk > 0
            ? `, with ${cand.postTransferAtRisk} units at expiry risk in ${cand.donor.earliestExpiryDays}d`
            : ''
        }).`,
        whoAffected: `${recFac.name} · ${med.departments.join(', ')} (${tierCfg.label})`,
        recommendedActionText: `Transfer ${finalQty} units (need ${remainingNeed.toFixed(1)}, rounded to pack size ${med.packSize}) from ${cand.donorFac.shortName} to ${recFac.shortName} via ${cand.route.deliveryWindow}. Receiver moves ${rec.usableStock} → ${rec.usableStock + finalQty} units (${Number(((rec.usableStock + finalQty) / rec.expectedDailyDemand).toFixed(1))}d cover).`,
        noActionOutcome: `Expected stockout at ${recFac.shortName} in ${rec.stockoutDayExpected} days (range ${rec.stockoutDayWorst}–${rec.stockoutDayBest}d)${
          expiryAvoidedUnits > 0
            ? ` and ${expiryAvoidedUnits} units (₹${(expiryAvoidedUnits * med.unitCostInr).toLocaleString('en-IN')}) expire unused at ${cand.donorFac.shortName}.`
            : `, forcing off-contract emergency purchase at +${emergencyPremiumPct}% premium.`
        }`,
        constraints: [
          {
            label: 'Donor Safety-Stock Lock',
            passed: safetyLockPassed,
            detail: `${cand.donorFac.shortName} retains ${afterDonorUnits}u (${afterDonorCover}d) vs ${cand.hardLockMinUnits}u hard lock (${cand.safetyStockUnits}u safety + ${cand.transitDemandUnits}u transit) & ${targetUnitsInt}u (${TARGET_COVER_DAYS}d target)`,
          },
          {
            label: 'Shelf Life After Transit',
            passed: cand.shelfLifeOk,
            detail: `${cand.shelfLifeRemaining} days remaining on arrival (${cand.route.travelDays}d transit)`,
          },
          {
            label: med.coldChain ? 'Cold-Chain Vehicle Match' : 'Storage & Shareability',
            passed: cand.coldChainOk && cand.shareableOk,
            detail: med.coldChain
              ? `Verified refrigerated transport (${cand.route.deliveryWindow})`
              : 'Item marked shareable; ownership rules satisfied',
          },
          ...(med.controlled
            ? [
                {
                  label: 'Controlled-Drug Vault & Escort',
                  passed: cand.controlledOk,
                  detail: 'Licensed narcotic vault verified at both facilities',
                },
              ]
            : []),
          {
            label: 'Transfer vs. Buy Economics',
            passed: !cand.transferCostExceedsBuy,
            detail: `Transfer ₹${cand.route.costInr} vs. purchase ₹${Math.round(cand.purchaseEquivalentCost).toLocaleString('en-IN')}`,
          },
        ],
        donorPreview,
        transferCostInr: cand.route.costInr,
        purchaseCostInr: Math.round(cand.purchaseEquivalentCost),
        savingsInr,
        savingsFormula: ROI_ASSUMPTIONS.transferSavingsFormula,
        batchNo: cand.leadBatch?.batchNo,
        routeWindow: cand.route.deliveryWindow,
        dispatchedAt: prevState?.dispatchedAt,
        receivedAt: prevState?.receivedAt,
        discrepancyNote: prevState?.discrepancyNote,
        discrepancyType: prevState?.discrepancyType,
        shortfallUnits: prevState?.shortfallUnits,
        rejectionReason: prevState?.rejectionReason,
        isFallback,
      });

      if (!cand.rejectedByDonor) {
        remainingDonorSurplus[cand.donor.facilityId] = Math.max(
          0,
          (remainingDonorSurplus[cand.donor.facilityId] || 0) - finalQty
        );
        committedOutflowByDonor[cand.donor.facilityId] =
          (committedOutflowByDonor[cand.donor.facilityId] || 0) + finalQty;
        remainingNeed = Math.max(0, remainingNeed - finalQty);
        matchedDonor = true;
        if (remainingNeed < 1) break;
      }
    }

    if (remainingNeed >= 1) {
      residualGaps.push({
        facilityId: rec.facilityId,
        units: remainingNeed,
        daysOfCover: rec.daysOfCover,
      });
    }
  }

  // 2. Secondary Expiry Absorption Offer — computed strictly on POST-TRANSFER remaining at-risk units (WP3 b_high fix!)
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

    // Gate: must still have at least 1 pack at expiry risk AFTER primary transfers!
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

  return {
    proposals,
    residualGaps,
    economicsBlock,
    nonShareableDonorNames: Array.from(nonShareableSet),
    committedOutflowByDonor,
  };
}
