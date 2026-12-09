import type { RoleId, SimulationOverrides } from '../types/supply';

export type NavViewId =
  | 'overview'
  | 'timeline'
  | 'expiry_transfers'
  | 'procurement'
  | 'inventory_clinical'
  | 'data_quality'
  | 'district_roi';

export interface RoleDefinition {
  id: RoleId;
  label: string;
  actorName: string;
  actorTitle: string;
  facilityId?: string;
  defaultNav: NavViewId;
  focusSummary: string;
}

export const ROLES: RoleDefinition[] = [
  {
    id: 'donor_manager',
    label: 'Donor Approver (Fac B)',
    actorName: 'Rajeshwar Gowda',
    actorTitle: 'Facility Operations Manager · Mandya Apex',
    facilityId: 'fac-b',
    defaultNav: 'overview',
    focusSummary:
      'Approve Tier-1 & inter-facility transfers, donor safety-stock lock & transfer credits',
  },
  {
    id: 'pharmacist',
    label: 'Hospital Pharmacist (Fac A)',
    actorName: 'Dr. Kavitha Rao',
    actorTitle: 'Chief Hospital Pharmacist · Mysuru DGH',
    facilityId: 'fac-a',
    defaultNav: 'overview',
    focusSummary:
      'Daily Top-5 actions, Why inspector, physical count verification & receipt confirmation',
  },
  {
    id: 'procurement',
    label: 'Procurement Officer',
    actorName: 'Vikramaditya Nair',
    actorTitle: 'District Procurement Officer',
    defaultNav: 'procurement',
    focusSummary: 'Consolidated residual orders, MOQs, rate contracts & budget ceilings',
  },
  {
    id: 'cmo',
    label: 'Chief Medical Officer (CMO)',
    actorName: 'Dr. Sunita Deshmukh',
    actorTitle: 'District Chief Medical Officer',
    defaultNav: 'inventory_clinical',
    focusSummary:
      'Criticality tiers (1/2/3), approved substitutes, early doctor alerts & SLA escalations',
  },
  {
    id: 'logistics',
    label: 'Logistics Coordinator',
    actorName: 'Prakash Kulkarni',
    actorTitle: 'District Cold-Chain & Fleet Lead',
    defaultNav: 'expiry_transfers',
    focusSummary: 'Batched route manifests, delivery windows, cold-chain & discrepancy fallback',
  },
  {
    id: 'district_official',
    label: 'District Official / Finance',
    actorName: 'Arvind Menon, IAS',
    actorTitle: 'District Health & Finance Officer',
    defaultNav: 'district_roi',
    focusSummary: 'Network heatmap, pilot KPI scorecard, ₹ ROI & monthly reports',
  },
  {
    id: 'rural_phc',
    label: 'Rural PHC Nurse (Fac C)',
    actorName: 'Anitha Kumari',
    actorTitle: 'Senior Nursing Officer · Nanjangud PHC',
    facilityId: 'fac-c',
    defaultNav: 'data_quality',
    focusSummary: 'Offline-first quick count entry, SMS fallback & sync queue',
  },
];

export const DEFAULT_OVERRIDES: SimulationOverrides = {
  medicineYOutbreak: false,
  medicineXScenario: 'base',
  customDemandMultipliers: {},
  extraTransitDays: 0,
  medicineXTier: 1,
  medicineTierOverrides: {},
  medicineSubstituteOverrides: {},
  slaHoursElapsed: 0.8,
  alertWeightMultiplier: 1.0,
};
