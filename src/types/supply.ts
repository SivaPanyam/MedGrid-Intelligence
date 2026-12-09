export type RoleId =
  | 'pharmacist'
  | 'donor_manager'
  | 'procurement'
  | 'cmo'
  | 'logistics'
  | 'district_official'
  | 'rural_phc'
  | 'admin';

export type CriticalityTier = 1 | 2 | 3;

export type ForecastMethodLevel = 0 | 1 | 2 | 3;

export type RiskStatus = 'critical' | 'warning' | 'healthy' | 'overstock' | 'low_confidence';

export type ProposalType =
  | 'transfer'
  | 'procurement'
  | 'verify_count'
  | 'expiry_action'
  | 'substitute_alert';

export type ProposalStatus =
  | 'proposed'
  | 'acknowledged'
  | 'approved'
  | 'dispatched'
  | 'received'
  | 'rejected'
  | 'snoozed'
  | 'discrepancy';

export type ExpiryActionStep =
  | 'resequence_fefo'
  | 'transfer_high_demand'
  | 'supplier_return'
  | 'programme_use'
  | 'documented_writeoff';

export interface Facility {
  id: string;
  code: string;
  name: string;
  shortName: string;
  type:
    | 'District Hospital'
    | 'Apex Referral Center'
    | 'Rural PHC'
    | 'Taluk Hospital'
    | 'Community Health Centre';
  location: string;
  coldChainCapable: boolean;
  controlledVault: boolean;
  owner: string;
  shareableDefault: boolean;
  connectivity: 'Reliable Fiber' | '4G Backup' | 'Patchy / Offline-First';
  departmentsServed: number;
  dailyPatients: number;
  approverName: string;
  approverTitle: string;
}

export interface Medicine {
  id: string;
  demoCode?: 'X' | 'Y' | 'Z';
  name: string;
  genericName: string;
  strength: string;
  form: string;
  tier: CriticalityTier;
  coldChain: boolean;
  controlled: boolean;
  packSize: number;
  unitCostInr: number;
  substitutes: string[];
  departments: string[];
  shareable: boolean;
  nonShareableReason?: string;
  historyWeeks: number;
  intermittentZeroRate: number; // 0..1
  seasonalSpikeFactor: number;
}

export interface InventoryBatch {
  id: string;
  facilityId: string;
  medicineId: string;
  batchNo: string;
  quantity: number;
  quarantinedQty: number;
  reservedQty: number;
  expiryDaysFromNow: number;
  shelfLifeTotalDays: number;
  lastUpdatedDaysAgo: number;
  recordedVsCountedMismatchPct: number;
  missingBatchMetadata?: boolean;
  dispensingLogGapDays: number;
  source: 'HMIS CSV' | 'Mobile Count' | 'Offline SMS' | 'API Sync';
  shareable: boolean;
  nonShareableReason?: string;
}

export interface DailyConsumptionPoint {
  date: string; // YYYY-MM-DD
  dayIndex: number;
  dispensed: number;
  isSpike: boolean;
}

export interface TransportRoute {
  originId: string;
  destinationId: string;
  travelDays: number;
  costInr: number;
  coldChainVehicle: boolean;
  controlledEscort: boolean;
  deliveryWindow: string;
}

export interface SupplierContract {
  id: string;
  supplierName: string;
  medicineId: string;
  leadTimeMeanDays: number;
  leadTimeP90Days: number;
  moq: number;
  rateContractPriceInr: number;
  emergencyPremiumPct: number;
  orderWindow: string;
  returnableBeforeExpiry: boolean;
}

export interface BudgetAllocation {
  id: string;
  scope: string;
  period: string;
  ceilingInr: number;
  spentInr: number;
}

export interface HistoricalDayPoint {
  dayIndex: number;
  dateLabel: string;
  dispensed: number;
  forecastBaseline: number;
  forecastModel: number;
  piLow?: number;
  piHigh?: number;
  isSpike: boolean;
  isOutOfSample?: boolean;
}

export interface ForecastOutput {
  facilityId: string;
  medicineId: string;
  methodLevel: ForecastMethodLevel;
  methodLabel: string;
  activeMethod?: string;
  expectedDailyDemand: number;
  piLowDaily: number;
  piHighDaily: number;
  usableStock: number;
  totalOnHand: number;
  quarantinedOrReserved: number;
  incomingQty: number;
  onOrderQty: number;
  daysOfCover: number;
  stockoutDayBest: number;
  stockoutDayExpected: number;
  stockoutDayWorst: number;
  dataConfidencePct: number;
  dataQualityIssues: string[];
  riskStatus: RiskStatus;
  leadTimeP90: number;
  tierAlertThresholdDays: number;
  targetCoverDays: number;
  targetUnits: number;
  reorderPointUnits: number;
  surplusUnits: number;
  deficitUnits: number;
  expiryRiskUnits: number;
  earliestExpiryDays: number;
  overstockCapitalInr: number;
  spikeActive: boolean;
  wapeBaselinePct: number;
  wapeModelPct: number;
  forecastBias?: number;
  modelDemoted: boolean;
  historyChartPoints: HistoricalDayPoint[];
}

export interface ExpiryWatchItem {
  batchId: string;
  batchNo: string;
  facilityId: string;
  medicineId: string;
  quantity: number;
  expiryDaysFromNow: number;
  consumableBeforeExpiry: number;
  atRiskUnits: number;
  atRiskValueInr: number;
  recommendedStep: ExpiryActionStep;
  recommendedStepLabel: string;
  actionLadderDetail: string;
  suggestedTargetFacilityId?: string;
  resolvedAction?: string;
}

export interface DonorImpactPreview {
  donorFacilityId: string;
  donorName: string;
  beforeUnits: number;
  afterUnits: number;
  beforeDaysOfCover: number;
  afterDaysOfCover: number;
  safetyStockUnits: number;
  safetyStockDays: number;
  transitDemandUnits: number;
  hardLockMinUnits: number;
  targetUnits: number;
  targetDays: number;
  meetsTargetCover: boolean;
  spikeDemandDaily: number;
  afterCoverUnderSpikeDays: number;
  safetyLockPassed: boolean;
  creditsEarned: number;
  expiryWasteAvoidedUnits: number;
}

export interface ConstraintCheck {
  label: string;
  passed: boolean;
  detail: string;
}

export interface ProposalItem {
  id: string;
  type: ProposalType;
  medicineId: string;
  targetFacilityId: string;
  donorFacilityId?: string;
  quantity: number;
  packRoundedFrom?: number;
  priorityScore: number;
  tier: CriticalityTier;
  slaHours: number;
  slaRemainingHours: number;
  slaEscalated: boolean;
  slaLabel: string;
  fastTrackEligible: boolean;
  approverName: string;
  approverRole: string;
  status: ProposalStatus;
  dataConfidencePct: number;
  forecastConfidenceLabel: string;
  title: string;
  subtitle: string;
  reasonCodes: string[];
  whySummary: string;
  whoAffected: string;
  recommendedActionText: string;
  noActionOutcome: string;
  constraints: ConstraintCheck[];
  donorPreview?: DonorImpactPreview;
  transferCostInr?: number;
  purchaseCostInr?: number;
  savingsInr: number;
  savingsFormula?: string;
  substitutes?: string[];
  consolidatedFacilityIds?: string[];
  moqApplied?: number;
  supplierName?: string;
  orderWindow?: string;
  batchNo?: string;
  routeWindow?: string;
  dispatchedAt?: string;
  receivedAt?: string;
  discrepancyNote?: string;
  discrepancyType?: 'Damaged' | 'Short Delivery' | 'Rejected at Dock';
  shortfallUnits?: number;
  rejectionReason?: string;
  isFallback?: boolean;
}

export interface CreditLedgerEntry {
  id: string;
  timestamp: string;
  donorFacilityId: string;
  receiverFacilityId: string;
  medicineId: string;
  units: number;
  valueInr: number;
  credits: number;
  status: 'Settled' | 'Credited' | 'Pending Receipt';
}

export interface FeedbackEntry {
  id: string;
  timestamp: string;
  proposalId: string;
  medicineId: string;
  facilityId: string;
  actor: string;
  action: 'wrong_alert' | 'rejected' | 'snoozed' | 'acknowledged' | 'discrepancy' | 'count_verified';
  reasonCode: string;
  note: string;
  tuningEffect: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  entityRef: string;
  detail: string;
  prevHash?: string;
  rowHash?: string;
}

export interface OfflineCountDraft {
  id: string;
  facilityId: string;
  medicineId: string;
  batchNo: string;
  countedQty: number;
  expiryDaysFromNow: number;
  submittedAt: string;
  channel: 'Offline Mobile' | 'Weekly SMS';
  synced: boolean;
  conflictNote?: string;
}

export interface SimulationOverrides {
  medicineYOutbreak: boolean;
  medicineXScenario: 'base' | 'a_high' | 'a_low' | 'b_high' | 'b_low' | 'custom';
  customDemandMultipliers: Record<string, number>;
  extraTransitDays: number;
  medicineXTier: CriticalityTier;
  medicineTierOverrides: Record<string, CriticalityTier>;
  medicineSubstituteOverrides: Record<string, string[]>;
  slaHoursElapsed: number;
  alertWeightMultiplier: number;
}

export interface ProposalStateOverride {
  status: ProposalStatus;
  type?: ProposalType;
  donorFacilityId?: string;
  targetFacilityId?: string;
  medicineId?: string;
  quantity?: number;
  approverActor?: string;
  updatedAt: string;
  dispatchedAt?: string;
  receivedAt?: string;
  rejectionReason?: string;
  discrepancyNote?: string;
  discrepancyType?: 'Damaged' | 'Short Delivery' | 'Rejected at Dock';
  shortfallUnits?: number;
  fallbackTriggered?: boolean;
}

export interface RouteManifest {
  id: string;
  routeWindow: string;
  originFacilityId: string;
  destinationFacilityIds: string[];
  coldChainRequired: boolean;
  controlledEscortRequired: boolean;
  transferIds: string[];
  totalUnits: number;
  estimatedTransportCostInr: number;
  status: 'Ready for Dispatch' | 'In Transit' | 'Delivered';
}

export type AiOutputSource = 'AI-written' | 'template';

export interface WhyBriefingResponse {
  headline: string;
  clinicalSummary: string;
  actionRationale: string;
  donorAssurance: string;
  noActionConsequence: string;
  decisionChecklist: string[];
  source?: AiOutputSource;
  model?: string;
}

export interface WhatIfAdvisoryResponse {
  scenarioAssessment: string;
  recommendedAdjustments: string[];
  clinicalSafetyNote: string;
  procurementTrigger: string;
  confidenceCaveat: string;
  source?: AiOutputSource;
  model?: string;
}

export interface MonthlyReportAIResponse {
  executiveSummary: string;
  keyWins: string[];
  persistentRisks: string[];
  committeeActions: string[];
  source?: AiOutputSource;
  model?: string;
}

export interface SensitivityRow {
  scenarioKey: SimulationOverrides['medicineXScenario'];
  label: string;
  aDemand: number;
  bDemand: number;
  transferBtoA: number;
  bAtRiskAfter: string;
  note: string;
}
