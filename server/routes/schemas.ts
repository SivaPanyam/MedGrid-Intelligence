import { z } from 'zod';

export const RoleIdSchema = z.enum([
  'pharmacist',
  'donor_manager',
  'procurement',
  'cmo',
  'logistics',
  'district_official',
  'rural_phc',
  'admin',
]);

export const SimulationOverridesSchema = z
  .object({
    medicineYOutbreak: z.boolean().default(false),
    medicineXScenario: z
      .enum(['base', 'a_high', 'a_low', 'b_high', 'b_low', 'custom'])
      .default('base'),
    customDemandMultipliers: z.record(z.string(), z.number().min(0.1).max(10)).default({}),
    extraTransitDays: z.number().int().min(0).max(30).default(0),
    medicineXTier: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
    medicineTierOverrides: z
      .record(z.string(), z.union([z.literal(1), z.literal(2), z.literal(3)]))
      .default({}),
    medicineSubstituteOverrides: z
      .record(z.string(), z.array(z.string().max(120)).max(10))
      .default({}),
    slaHoursElapsed: z.number().min(0).max(168).default(0),
    alertWeightMultiplier: z.number().min(0.5).max(2.0).default(1.0),
  })
  .partial();

export const LoginSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
});

export const DemoSwitchSchema = z.object({
  role: RoleIdSchema,
});

export const WhyBriefingRequestSchema = z.object({
  proposalId: z.string().min(1).max(128),
  roleName: z.string().min(1).max(80).optional(),
  overrides: SimulationOverridesSchema.optional(),
});

export const WhatIfRequestSchema = z.object({
  medicineId: z.string().min(1).max(64),
  scenarioSummary: z.string().min(1).max(240),
  overrides: SimulationOverridesSchema.optional(),
});

export const MonthlyReportRequestSchema = z.object({
  periodLabel: z.string().min(1).max(100).default('Current District Review Cycle'),
  overrides: SimulationOverridesSchema.optional(),
});

export const ApproveProposalSchema = z.object({
  quantity: z.number().int().positive().max(100000).optional(),
  overrides: SimulationOverridesSchema.optional(),
});

export const RejectProposalSchema = z.object({
  reasonCode: z.string().min(1).max(120),
  note: z.string().max(400).default(''),
  snooze: z.boolean().optional(),
  overrides: SimulationOverridesSchema.optional(),
});

export const ReceiveProposalSchema = z.object({
  receivedQty: z.number().int().min(0).max(100000).optional(),
  discrepancyNote: z.string().max(400).optional(),
  discrepancyType: z.enum(['Damaged', 'Short Delivery', 'Rejected at Dock']).optional(),
  overrides: SimulationOverridesSchema.optional(),
});

export const ExpiryActionSchema = z.object({
  actionLabel: z.string().min(1).max(160),
});

export const ClinicalTierSchema = z.object({
  medicineId: z.string().min(1).max(64),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});

export const ClinicalSubstitutesSchema = z.object({
  medicineId: z.string().min(1).max(64),
  substitutes: z.array(z.string().min(1).max(140)).max(12),
});

export const BatchHoldsSchema = z.object({
  quarantinedQty: z.number().int().min(0).max(100000),
  reservedQty: z.number().int().min(0).max(100000),
  shareable: z.boolean(),
});

export const DispenseSchema = z.object({
  facilityId: z.string().min(1).max(64),
  medicineId: z.string().min(1).max(64),
  qty: z.number().int().positive().max(10000),
});

export const VerifyCountSchema = z.object({
  facilityId: z.string().min(1).max(64),
  medicineId: z.string().min(1).max(64),
  countedQty: z.number().int().min(0).max(100000),
  expiryDays: z.number().int().min(1).max(3650),
  batchNo: z.string().min(1).max(64).optional(),
  channel: z.enum(['Offline Mobile', 'Weekly SMS', 'API Sync', 'Mobile Count']).optional(),
});

export const BatchImportItemSchema = z.object({
  facilityId: z.string().min(1).max(64),
  medicineId: z.string().min(1).max(64),
  batchNo: z.string().min(1).max(64),
  quantity: z.number().int().min(0).max(500000),
  expiryDaysFromNow: z.number().int().min(-365).max(3650),
  quarantinedQty: z.number().int().min(0).max(500000).default(0),
  reservedQty: z.number().int().min(0).max(500000).default(0),
  shelfLifeTotalDays: z.number().int().min(1).max(3650).default(365),
  shareable: z.boolean().default(true),
  lastUpdatedDaysAgo: z.number().int().min(0).max(365).default(0),
  recordedVsCountedMismatchPct: z.number().min(0).max(100).default(0),
  dispensingLogGapDays: z.number().int().min(0).max(365).default(0),
  missingBatchMetadata: z.boolean().optional(),
});

export const ImportBatchesSchema = z.object({
  rows: z.array(BatchImportItemSchema).min(1).max(1000),
  source: z.enum(['HMIS CSV', 'Mobile Count', 'Offline SMS', 'API Sync']).default('HMIS CSV'),
});

export const ConsumptionImportItemSchema = z.object({
  facilityId: z.string().min(1).max(64),
  medicineId: z.string().min(1).max(64),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dispensed: z.number().min(0).max(100000),
  isSpike: z.boolean().default(false),
});

export const ImportConsumptionSchema = z.object({
  rows: z.array(ConsumptionImportItemSchema).min(1).max(10000),
});

export const OfflineSyncSchema = z.object({
  drafts: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        facilityId: z.string().min(1).max(64),
        medicineId: z.string().min(1).max(64),
        batchNo: z.string().min(1).max(64),
        countedQty: z.number().int().min(0).max(100000),
        expiryDaysFromNow: z.number().int().min(1).max(3650),
        submittedAt: z.string().min(1).max(64),
        channel: z.enum(['Offline Mobile', 'Weekly SMS']),
      })
    )
    .max(200),
});
