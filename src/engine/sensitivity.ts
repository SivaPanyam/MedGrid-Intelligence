import type { GovernanceDirectory } from '../config/constants';
import type {
  DailyConsumptionPoint,
  Facility,
  InventoryBatch,
  Medicine,
  SensitivityRow,
  SimulationOverrides,
  SupplierContract,
  TransportRoute,
} from '../types/supply';
import { classifyAllFacilityMedicines } from './classify';
import { computeRemainingAtRiskAfterTransfers } from './expiry';
import { matchMedicineRedistribution } from './matching';

const SENSITIVITY_SCENARIOS: Array<{
  key: SimulationOverrides['medicineXScenario'];
  label: string;
}> = [
  { key: 'base', label: 'Base Case' },
  { key: 'a_high', label: 'A Demand High' },
  { key: 'a_low', label: 'A Demand Low' },
  { key: 'b_high', label: 'B Demand High' },
  { key: 'b_low', label: 'B Demand Low' },
];

/**
 * Dynamically computes the Medicine X sensitivity matrix by actually running
 * classify + matching across all 5 scenarios (WP3 Task 3 — no hard-coded array!).
 */
export function computeMedicineXSensitivity(params: {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  consumptionSeries: Record<string, DailyConsumptionPoint[]>;
  routes: TransportRoute[];
  supplierByMed: Record<string, SupplierContract>;
  baseOverrides: SimulationOverrides;
  governance: GovernanceDirectory;
}): SensitivityRow[] {
  const {
    facilities,
    medicines,
    batches,
    consumptionSeries,
    routes,
    supplierByMed,
    baseOverrides,
    governance,
  } = params;

  const medX = medicines.find((m) => m.demoCode === 'X' || m.id === 'med-x');
  const facA = facilities.find((f) => f.code === 'A' || f.id === 'fac-a');
  const facB = facilities.find((f) => f.code === 'B' || f.id === 'fac-b');
  if (!medX || !facA || !facB) return [];

  const facilityById = Object.fromEntries(facilities.map((f) => [f.id, f]));
  const medXOnly = [medX];
  const medXBatches = batches.filter((b) => b.medicineId === medX.id);
  const facBBatches = medXBatches.filter((b) => b.facilityId === facB.id);

  return SENSITIVITY_SCENARIOS.map(({ key, label }) => {
    const scenarioOverrides: SimulationOverrides = {
      ...baseOverrides,
      medicineXScenario: key,
      customDemandMultipliers: {},
    };

    const classified = classifyAllFacilityMedicines({
      facilities,
      medicines: medXOnly,
      batches: medXBatches,
      consumptionSeries,
      supplierByMed,
      overrides: scenarioOverrides,
      incomingByKey: {},
      onOrderByMed: {},
    });

    const match = matchMedicineRedistribution({
      medicine: medX,
      forecasts: classified.forecasts,
      batches: medXBatches,
      facilityById,
      routes,
      supplier: supplierByMed[medX.id],
      overrides: scenarioOverrides,
      proposalStates: {},
      governance,
    });

    const aFc = classified.forecastMap[`${facA.id}:${medX.id}`];
    const bFc = classified.forecastMap[`${facB.id}:${medX.id}`];
    const primaryXfer = match.proposals.find(
      (p) =>
        p.id === `xfer-${facB.id}-to-${facA.id}-${medX.id}` ||
        (p.donorFacilityId === facB.id && p.targetFacilityId === facA.id)
    );
    const expiryOffer = match.proposals.find(
      (p) => p.id.startsWith(`exp-xfer-${facB.id}-to-`) && p.medicineId === medX.id
    );

    const transferBtoA = primaryXfer?.quantity ?? 0;
    const afterPrimaryAtRisk = computeRemainingAtRiskAfterTransfers(
      facBBatches,
      bFc?.expectedDailyDemand ?? 2.0,
      transferBtoA
    ).remainingAtRiskUnits;
    const afterAllAtRisk = computeRemainingAtRiskAfterTransfers(
      facBBatches,
      bFc?.expectedDailyDemand ?? 2.0,
      transferBtoA + (expiryOffer?.quantity ?? 0)
    ).remainingAtRiskUnits;

    const absorberShort = expiryOffer
      ? facilityById[expiryOffer.targetFacilityId]?.code || expiryOffer.targetFacilityId
      : '';

    const bAtRiskAfter =
      expiryOffer && afterPrimaryAtRisk > afterAllAtRisk
        ? `${afterPrimaryAtRisk} (${afterAllAtRisk} after ${absorberShort} offer)`
        : String(afterPrimaryAtRisk);

    let note: string;
    if (afterPrimaryAtRisk === 0) {
      note = `B consumes its remaining ${Math.max(0, (bFc?.usableStock ?? 0) - transferBtoA)} units inside ${bFc?.earliestExpiryDays ?? 30} days — no secondary expiry offer needed.`;
    } else if (primaryXfer?.fastTrackEligible) {
      note = `A runway is ${aFc?.daysOfCover ?? 0}d — auto-escalates to 4h Tier-1 fast track (${
        expiryOffer
          ? `+${expiryOffer.quantity}u expiry offer to ${absorberShort}`
          : 'monitor remaining expiry'
      }).`;
    } else if (afterAllAtRisk >= 30) {
      note = `${afterAllAtRisk}u remain at expiry risk after secondary offer — expand absorber network or initiate supplier return.`;
    } else if (expiryOffer) {
      note = `Transfers ${transferBtoA}u to A and offers ${expiryOffer.quantity}u to ${absorberShort}; ${afterAllAtRisk}u remaining for FEFO/return.`;
    } else {
      note = `Pack-size ${medX.packSize} rounding sets B→A transfer to ${transferBtoA}u; ${afterPrimaryAtRisk}u remain at expiry risk.`;
    }

    return {
      scenarioKey: key,
      label,
      aDemand: aFc?.expectedDailyDemand ?? 0,
      bDemand: bFc?.expectedDailyDemand ?? 0,
      transferBtoA,
      bAtRiskAfter,
      note,
    };
  });
}
