import type { CriticalityTier, TransportRoute } from '../types/supply';

/** Planning horizon in days used for target stock calculation (14-day review cycle). */
export const TARGET_PLANNING_DAYS = 14;

/** Minimum safety buffer in days required on top of planning cycle and donor transit demand. */
export const TARGET_SAFETY_DAYS = 3;

/** Full target stock cover in days (14 planning + 3 safety = 17 days). */
export const TARGET_COVER_DAYS = TARGET_PLANNING_DAYS + TARGET_SAFETY_DAYS;

/** Data confidence score (0-100) below which automatic transfers/orders are blocked pending verification. */
export const DATA_CONFIDENCE_THRESHOLD = 70;

/** Days-of-cover threshold above which non-expiring inventory is flagged as overstock capital tied up. */
export const OVERSTOCK_DAYS_THRESHOLD = 45;

/** Days remaining before expiry within which FEFO batches enter the active expiry watchlist. */
export const EXPIRY_WATCH_WINDOW_DAYS = 90;

/** Minimum acceptable remaining shelf life in days upon arrival at a receiving facility. */
export const MIN_SHELF_LIFE_ARRIVAL_DAYS = 28;

/** Days remaining below which expiry batches prefer supplier return / programme use over transfer. */
export const EXPIRY_RETURN_WINDOW_DAYS = 20;

/** Days remaining below which an older batch behind newer stock triggers Step 1 FEFO re-sequencing. */
export const EXPIRY_RESEQUENCE_WINDOW_DAYS = 35;

/** Demand spike multiplier used in Donor Impact Preview stress test (+50% sudden surge). */
export const DONOR_SPIKE_MULTIPLIER = 1.5;

/** Minimum relative WAPE improvement (15%) required for a complex model to beat naive baseline without demotion. */
export const WAPE_IMPROVEMENT_MARGIN = 0.15;

/** Default prediction interval confidence level (80% two-sided interval). */
export const DEFAULT_PREDICTION_INTERVAL_LEVEL = 0.8;

/** Rolling-origin backtest forecast horizon in days. */
export const BACKTEST_HORIZON_DAYS = 7;

/** Minimum history days required before graduating from Level 0 peer/moving-average fallback. */
export const MIN_HISTORY_DAYS_FOR_MODEL = 56;

/** Zero-demand fraction threshold above which intermittent demand triggers Level 2 Croston/SBA. */
export const INTERMITTENT_ZERO_RATE_THRESHOLD = 0.4;

/** Autocorrelation/seasonal strength threshold above which Level 3 seasonal regression is tested. */
export const SEASONAL_STRENGTH_THRESHOLD = 0.22;

/** Maximum daily action cards surfaced in the Daily Top-5 queue to prevent alert fatigue. */
export const TOP_N_DAILY_ACTIONS = 5;

/** Tier 1 fast-track runway cutoff in days (triggers 4h fast-track approval flag). */
export const FAST_TRACK_RUNWAY_DAYS = 4.5;

/** Default P90 supplier lead time when a medicine has no supplier contract record. */
export const DEFAULT_SUPPLIER_P90_DAYS = 8;

/**
 * Maximum transport-cost-to-purchase-cost ratio permitted for non-expiring stock transfers.
 * If transport costs exceed 80% of wholesale purchase cost and no expiry is rescued, buy directly.
 */
export const TRANSFER_VS_BUY_COST_RATIO_THRESHOLD = 0.8;

/** Default transport route parameters used when two facilities have no explicit route record. */
export const DEFAULT_FALLBACK_ROUTE: Omit<TransportRoute, 'originId' | 'destinationId'> = {
  travelDays: 1,
  costInr: 490,
  coldChainVehicle: true,
  controlledEscort: false,
  deliveryWindow: 'Next-Day District Shuttle',
};

/** Penalty points applied when deriving Data Confidence (0-100) from batch quality indicators. */
export const DATA_CONFIDENCE_PENALTIES = {
  noBatchScore: 40,
  staleSevereDays: 14,
  staleSeverePenalty: 30,
  staleModerateDays: 7,
  staleModeratePenalty: 15,
  mismatchSeverePct: 20,
  mismatchSeverePenalty: 22,
  mismatchModeratePct: 12,
  mismatchModeratePenalty: 12,
  missingMetadataPenalty: 14,
  dispensingGapDays: 5,
  dispensingGapPenalty: 12,
  minScore: 25,
  maxScore: 99,
} as const;

/** Criticality tier governance parameters (buffer days, SLA window, ranking weight, safety z-score). */
export interface TierConfig {
  label: string;
  shortLabel: string;
  bufferDays: number;
  slaHours: number;
  slaLabel: string;
  weight: number;
  zScore: number;
}

export const TIER_CONFIGS: Record<CriticalityTier, TierConfig> = {
  1: {
    label: 'Tier 1 · Life-Critical',
    shortLabel: 'Tier 1',
    bufferDays: 7,
    slaHours: 4,
    slaLabel: '4h SLA · Auto-escalate',
    weight: 3.0,
    zScore: 1.96, // 97.5% one-sided service level
  },
  2: {
    label: 'Tier 2 · Essential',
    shortLabel: 'Tier 2',
    bufferDays: 3,
    slaHours: 24,
    slaLabel: '24h SLA',
    weight: 2.0,
    zScore: 1.65, // 95% one-sided service level
  },
  3: {
    label: 'Tier 3 · Routine',
    shortLabel: 'Tier 3',
    bufferDays: 0,
    slaHours: 72,
    slaLabel: '72h SLA',
    weight: 1.0,
    zScore: 1.28, // 90% one-sided service level
  },
};

export function getTierConfig(tier: CriticalityTier): TierConfig {
  return TIER_CONFIGS[tier];
}

/**
 * Transparent, documented ROI & savings calculation parameters (WP3 Task 8).
 * Every factor used in transfer/procurement savings and annual ROI is centralized here.
 *
 * Transfer savings formula:
 *   savingsInr = max(0,
 *     expiryAvoidedUnits * unitCostInr
 *     + transferQty * unitCostInr * (emergencyPremiumPct / 100)
 *     - transferCostInr
 *   )
 * Note: The unexplained 0.4 factor from the initial prototype was removed (see docs/DECISIONS.md).
 */
export const ROI_ASSUMPTIONS = {
  /** Default emergency spot-buying premium (%) when supplier contract does not specify one. */
  defaultEmergencyPremiumPct: 10,
  /** Value (₹) per donor transfer credit earned. */
  inrPerTransferCredit: 250,
  /** Bonus credits awarded when a transfer prevents expiry wastage. */
  expiryPreventionCreditBonus: 10,
  /** Minimum credits awarded for any completed inter-facility transfer. */
  minTransferCredits: 5,
  /** Illustrative annual district business-case baseline (Section 13). */
  annualMedicineSpendInr: 50_000_000, // ₹5 Crore
  expiryWastageBaselinePct: 4.0, // 4% = ₹20 Lakh
  expiryWastageAvoidedTargetPct: 40.0, // 40% reduction = ₹8 Lakh
  emergencyPurchaseSharePct: 10.0, // 10% of spend = ₹50 Lakh
  emergencyPremiumBaselinePct: 10.0, // 10% spot premium = ₹5 Lakh
  emergencyPremiumAvoidedTargetPct: 50.0, // 50% avoided = ₹2.5 Lakh
  redistributionAvoidedSpendPct: 1.0, // 1% of annual spend = ₹5 Lakh
  platformAnnualCostInr: 1_000_000, // ₹10 Lakh/year assumed deployment & support
  /** Human-readable transfer savings formula shown in UI tooltips. */
  transferSavingsFormula:
    'max(0, ExpiryAvoidedUnits × UnitCost + TransferQty × UnitCost × EmergencyPremium% − RouteCost)',
  /** Human-readable procurement savings formula shown in UI tooltips. */
  procurementSavingsFormula:
    'max(0, OrderQty × RateContractPrice × EmergencyPremium%)',
} as const;

/** Scenario multiplier presets for Medicine X sensitivity and Medicine Y outbreak stress tests. */
export const SCENARIO_MULTIPLIERS = {
  medicineX: {
    base: { aMult: 1.0, bMult: 1.0 },
    a_high: { aMult: 1.6, bMult: 1.0 }, // ~1.25 -> ~2.0/day
    a_low: { aMult: 0.8, bMult: 1.0 }, // ~1.25 -> ~1.0/day
    b_high: { aMult: 1.0, bMult: 1.5 }, // ~2.0 -> ~3.0/day
    b_low: { aMult: 1.0, bMult: 0.5 }, // ~2.0 -> ~1.0/day
  },
  medicineYOutbreakMultiplier: 2.0, // ~2.0 -> ~4.0/day on primary hub
} as const;

/** Governance contacts directory (data-driven; zero hard-coded names inside engine logic). */
export interface GovernanceDirectory {
  procurementOfficerName: string;
  procurementOfficerRole: string;
  escalationTargetName: string;
  escalationTargetRole: string;
  defaultBudgetPoolId: string;
}

export const DEFAULT_GOVERNANCE_DIRECTORY: GovernanceDirectory = {
  procurementOfficerName: 'Vikramaditya Nair',
  procurementOfficerRole: 'District Procurement Officer',
  escalationTargetName: 'Dr. Sunita Deshmukh (Escalated)',
  escalationTargetRole: 'Chief Medical Officer · Auto-Escalation',
  defaultBudgetPoolId: 'bud-net',
};
