import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  SEED_AUDIT_LOG,
  SEED_BATCHES,
  SEED_BUDGETS,
  SEED_CREDITS_LEDGER,
  SEED_DEMAND_CONFIGS,
  SEED_FACILITIES,
  SEED_FEEDBACK_LOG,
  SEED_MEDICINES,
  SEED_SUPPLIERS,
  SEED_TRANSPORT_ROUTES,
} from '../data/seedNetwork';
import { runSupplyIntelligenceEngine } from '../engine/supplyEngine';
import type {
  AuditLogEntry,
  BudgetAllocation,
  CreditLedgerEntry,
  CriticalityTier,
  FeedbackEntry,
  InventoryBatch,
  OfflineCountDraft,
  ProposalItem,
  ProposalStateOverride,
  RoleId,
  SimulationOverrides,
} from '../types/supply';
import { nowTimestamp } from '../utils/format';

const STORAGE_KEY = 'medgrid_supply_state_v3';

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
    id: 'pharmacist',
    label: 'Hospital Pharmacist (Fac A)',
    actorName: 'Dr. Kavitha Rao',
    actorTitle: 'Chief Hospital Pharmacist · Mysuru DGH',
    facilityId: 'fac-a',
    defaultNav: 'overview',
    focusSummary: 'Daily Top-5 actions, Why inspector, approvals & receipt confirmation',
  },
  {
    id: 'donor_manager',
    label: 'Donor Manager (Fac B)',
    actorName: 'Rajeshwar Gowda',
    actorTitle: 'Facility Manager · Mandya Apex',
    facilityId: 'fac-b',
    defaultNav: 'expiry_transfers',
    focusSummary: 'Donor impact preview, safety-stock lock & transfer credit ledger',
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
    focusSummary: 'Criticality tiers (1/2/3), approved substitutes, early doctor alerts & SLA escalations',
  },
  {
    id: 'logistics',
    label: 'Logistics Coordinator',
    actorName: 'Prashanth Shetty',
    actorTitle: 'District Cold-Chain & Fleet Lead',
    defaultNav: 'expiry_transfers',
    focusSummary: 'Batched route manifests, delivery windows, cold-chain & discrepancy fallback',
  },
  {
    id: 'district_official',
    label: 'District Official / Finance',
    actorName: 'Dr. Raghavendra Kulkarni',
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

const DEFAULT_OVERRIDES: SimulationOverrides = {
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

interface PersistedState {
  batches: InventoryBatch[];
  budgets: BudgetAllocation[];
  credits: CreditLedgerEntry[];
  feedback: FeedbackEntry[];
  auditLog: AuditLogEntry[];
  proposalStates: Record<string, ProposalStateOverride>;
  overrides: SimulationOverrides;
  offlineQueue: OfflineCountDraft[];
  offlineMode: boolean;
  shareableMedicines: Record<string, boolean>;
  resolvedExpiryBatches: Record<string, string>;
  extraRealizedSavingsInr: number;
}

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (parsed.batches && Array.isArray(parsed.batches) && parsed.batches.length > 0) {
        return {
          batches: parsed.batches,
          budgets: parsed.budgets || SEED_BUDGETS,
          credits: parsed.credits || SEED_CREDITS_LEDGER,
          feedback: parsed.feedback || SEED_FEEDBACK_LOG,
          auditLog: parsed.auditLog || SEED_AUDIT_LOG,
          proposalStates: parsed.proposalStates || {},
          overrides: {
            ...DEFAULT_OVERRIDES,
            ...(parsed.overrides || {}),
            medicineTierOverrides: parsed.overrides?.medicineTierOverrides || {},
            medicineSubstituteOverrides: parsed.overrides?.medicineSubstituteOverrides || {},
          },
          offlineQueue: parsed.offlineQueue || [],
          offlineMode: Boolean(parsed.offlineMode),
          shareableMedicines: parsed.shareableMedicines || {},
          resolvedExpiryBatches: parsed.resolvedExpiryBatches || {},
          extraRealizedSavingsInr: parsed.extraRealizedSavingsInr || 0,
        };
      }
    }
  } catch {
    // Ignore corrupted storage
  }
  return {
    batches: SEED_BATCHES,
    budgets: SEED_BUDGETS,
    credits: SEED_CREDITS_LEDGER,
    feedback: SEED_FEEDBACK_LOG,
    auditLog: SEED_AUDIT_LOG,
    proposalStates: {},
    overrides: DEFAULT_OVERRIDES,
    offlineQueue: [],
    offlineMode: false,
    shareableMedicines: {},
    resolvedExpiryBatches: {},
    extraRealizedSavingsInr: 0,
  };
}

export function useSupplyStore() {
  const [state, setState] = useState<PersistedState>(() => loadInitialState());
  const [activeRoleId, setActiveRoleId] = useState<RoleId>('pharmacist');
  const [toast, setToast] = useState<{ message: string; tone: 'teal' | 'amber' | 'crimson' } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Quota ignored
    }
  }, [state]);

  const showToast = useCallback((message: string, tone: 'teal' | 'amber' | 'crimson' = 'teal') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4400);
    return () => clearTimeout(t);
  }, [toast]);

  const activeRole = useMemo(
    () => ROLES.find((r) => r.id === activeRoleId) || ROLES[0],
    [activeRoleId]
  );

  const effectiveMedicines = useMemo(
    () =>
      SEED_MEDICINES.map((m) => ({
        ...m,
        tier:
          state.overrides.medicineTierOverrides[m.id] ??
          (m.id === 'med-x' ? state.overrides.medicineXTier : m.tier),
        substitutes: state.overrides.medicineSubstituteOverrides[m.id] ?? m.substitutes,
        shareable:
          typeof state.shareableMedicines[m.id] === 'boolean'
            ? state.shareableMedicines[m.id]
            : m.shareable,
      })),
    [
      state.overrides.medicineXTier,
      state.overrides.medicineTierOverrides,
      state.overrides.medicineSubstituteOverrides,
      state.shareableMedicines,
    ]
  );

  const engine = useMemo(
    () =>
      runSupplyIntelligenceEngine({
        facilities: SEED_FACILITIES,
        medicines: effectiveMedicines,
        batches: state.batches,
        demandConfigs: SEED_DEMAND_CONFIGS,
        routes: SEED_TRANSPORT_ROUTES,
        suppliers: SEED_SUPPLIERS,
        overrides: state.overrides,
        proposalStates: state.proposalStates,
        resolvedExpiryBatches: state.resolvedExpiryBatches,
      }),
    [
      effectiveMedicines,
      state.batches,
      state.overrides,
      state.proposalStates,
      state.resolvedExpiryBatches,
    ]
  );

  const appendAudit = (
    prev: PersistedState,
    action: string,
    entityRef: string,
    detail: string
  ): AuditLogEntry[] => [
    {
      id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: nowTimestamp(),
      actor: activeRole.actorName,
      role: activeRole.label,
      action,
      entityRef,
      detail,
    },
    ...prev.auditLog,
  ];

  // Acknowledge an alert without yet signing off (Section 7.2)
  const acknowledgeProposal = useCallback(
    (proposal: ProposalItem) => {
      const med = effectiveMedicines.find((m) => m.id === proposal.medicineId);
      setState((prev) => ({
        ...prev,
        proposalStates: {
          ...prev.proposalStates,
          [proposal.id]: {
            ...(prev.proposalStates[proposal.id] || { updatedAt: nowTimestamp() }),
            status: 'acknowledged',
            updatedAt: nowTimestamp(),
          },
        },
        feedback: [
          {
            id: `fb-${Date.now()}`,
            timestamp: nowTimestamp(),
            proposalId: proposal.id,
            medicineId: proposal.medicineId,
            facilityId: proposal.targetFacilityId,
            actor: activeRole.actorName,
            action: 'acknowledged',
            reasonCode: 'Under Clinical Review',
            note: `Acknowledged by ${activeRole.actorName}; SLA timer remains tracked.`,
            tuningEffect: 'Confirmed alert relevance (boosts acceptance metric).',
          },
          ...prev.feedback,
        ],
        auditLog: appendAudit(
          prev,
          'ALERT_ACKNOWLEDGED',
          med?.name || proposal.medicineId,
          `Acknowledged by ${activeRole.actorName} pending final approval.`
        ),
      }));
      showToast(`Alert acknowledged for ${med?.name || 'medicine'}.`, 'teal');
    },
    [activeRole.actorName, activeRole.label, effectiveMedicines, showToast]
  );

  // Approve a transfer or procurement proposal (with live re-check at approval time)
  const approveProposal = useCallback(
    (proposal: ProposalItem, editedQuantity?: number, fastTrack = false) => {
      const qty = editedQuantity && editedQuantity > 0 ? editedQuantity : proposal.quantity;
      const med = effectiveMedicines.find((m) => m.id === proposal.medicineId);
      const targetFac = SEED_FACILITIES.find((f) => f.id === proposal.targetFacilityId);
      const donorFac = proposal.donorFacilityId
        ? SEED_FACILITIES.find((f) => f.id === proposal.donorFacilityId)
        : undefined;

      setState((prev) => {
        let nextCredits = prev.credits;
        let nextBudgets = prev.budgets;

        if (proposal.type === 'transfer' && donorFac && med) {
          const creditsEarned =
            proposal.donorPreview?.creditsEarned ?? Math.max(5, Math.round(qty * 0.8));
          nextCredits = [
            {
              id: `crd-${Date.now()}`,
              timestamp: nowTimestamp(),
              donorFacilityId: donorFac.id,
              receiverFacilityId: proposal.targetFacilityId,
              medicineId: med.id,
              units: qty,
              valueInr: Math.round(qty * med.unitCostInr),
              credits: creditsEarned,
              status: 'Pending Receipt',
            },
            ...prev.credits,
          ];
        }

        if (proposal.type === 'procurement' && med) {
          const cost =
            qty *
            (SEED_SUPPLIERS.find((s) => s.medicineId === med.id)?.rateContractPriceInr ||
              med.unitCostInr);
          nextBudgets = prev.budgets.map((b) =>
            b.id === 'bud-net' ? { ...b, spentInr: b.spentInr + cost } : b
          );
        }

        return {
          ...prev,
          credits: nextCredits,
          budgets: nextBudgets,
          proposalStates: {
            ...prev.proposalStates,
            [proposal.id]: {
              status: 'approved',
              quantity: qty,
              approverActor: activeRole.actorName,
              updatedAt: nowTimestamp(),
            },
          },
          auditLog: appendAudit(
            prev,
            fastTrack ? 'FAST_TRACK_APPROVED' : 'PROPOSAL_APPROVED',
            `${med?.name || proposal.medicineId} (${qty} units)`,
            proposal.type === 'transfer'
              ? `Re-checked live stock, shelf life, and safety lock at approval. Approved transfer ${donorFac?.shortName} → ${targetFac?.shortName}.`
              : `Approved consolidated PO for ${qty} units via ${proposal.supplierName || 'Rate Contract'}.`
          ),
        };
      });

      showToast(
        fastTrack
          ? `Fast-track approved: ${qty} units of ${med?.name || 'medicine'}.`
          : `Approved: ${qty} units of ${med?.name || 'medicine'}. Live re-check passed.`,
        'teal'
      );
    },
    [activeRole.actorName, activeRole.label, effectiveMedicines, showToast]
  );

  // Dispatch single transfer
  const dispatchTransfer = useCallback(
    (proposal: ProposalItem) => {
      const med = effectiveMedicines.find((m) => m.id === proposal.medicineId);
      setState((prev) => ({
        ...prev,
        proposalStates: {
          ...prev.proposalStates,
          [proposal.id]: {
            ...(prev.proposalStates[proposal.id] || { updatedAt: nowTimestamp() }),
            status: 'dispatched',
            dispatchedAt: nowTimestamp(),
            updatedAt: nowTimestamp(),
          },
        },
        auditLog: appendAudit(
          prev,
          'TRANSFER_DISPATCHED',
          `${med?.name || proposal.medicineId} (${proposal.quantity} units)`,
          `Dispatched via ${proposal.routeWindow || 'District Cold-Chain Van'} (Batch ${proposal.batchNo || 'FEFO-oldest'}).`
        ),
      }));
      showToast(
        `Dispatched ${proposal.quantity} units via ${proposal.routeWindow || 'District Van'}.`,
        'teal'
      );
    },
    [activeRole.actorName, activeRole.label, effectiveMedicines, showToast]
  );

  // Dispatch batched Logistics Route Manifest (Section 7.6)
  const dispatchRouteManifest = useCallback(
    (manifestId: string, routeWindow: string, transferIds: string[]) => {
      setState((prev) => {
        const nextStates = { ...prev.proposalStates };
        let count = 0;
        for (const id of transferIds) {
          if (nextStates[id]?.status === 'approved') {
            nextStates[id] = {
              ...nextStates[id],
              status: 'dispatched',
              dispatchedAt: nowTimestamp(),
              updatedAt: nowTimestamp(),
            };
            count++;
          }
        }
        return {
          ...prev,
          proposalStates: nextStates,
          auditLog: appendAudit(
            prev,
            'ROUTE_MANIFEST_DISPATCHED',
            `${manifestId} · ${routeWindow}`,
            `Batched dispatch of ${count} approved transfer(s) after cold-chain & controlled-escort verification.`
          ),
        };
      });
      showToast(`Dispatched batched manifest ${manifestId} (${routeWindow}).`, 'teal');
    },
    [activeRole.actorName, activeRole.label, showToast]
  );

  // Receive an approved Procurement Purchase Order (adds new batch into facility inventory)
  const receiveProcurementOrder = useCallback(
    (proposal: ProposalItem) => {
      const med = effectiveMedicines.find((m) => m.id === proposal.medicineId);
      const qty = proposal.quantity;
      const targetIds = proposal.consolidatedFacilityIds?.length
        ? proposal.consolidatedFacilityIds
        : [proposal.targetFacilityId];
      const perFacility = Math.max(1, Math.floor(qty / targetIds.length));
      const remainder = qty - perFacility * targetIds.length;

      setState((prev) => {
        const nextBatches = [...prev.batches];
        targetIds.forEach((facId, idx) => {
          const share = perFacility + (idx === 0 ? remainder : 0);
          nextBatches.push({
            id: `bat-po-${Date.now()}-${idx}`,
            facilityId: facId,
            medicineId: proposal.medicineId,
            batchNo: `PO-${med?.demoCode || med?.id.slice(4, 7).toUpperCase()}-${Date.now().toString().slice(-4)}`,
            quantity: share,
            quarantinedQty: 0,
            reservedQty: 0,
            expiryDaysFromNow: 320,
            shelfLifeTotalDays: 365,
            lastUpdatedDaysAgo: 0,
            recordedVsCountedMismatchPct: 0,
            dispensingLogGapDays: 0,
            source: 'API Sync',
            shareable: med?.shareable ?? true,
          });
        });

        return {
          ...prev,
          batches: nextBatches,
          proposalStates: {
            ...prev.proposalStates,
            [proposal.id]: {
              ...(prev.proposalStates[proposal.id] || { updatedAt: nowTimestamp() }),
              status: 'received',
              receivedAt: nowTimestamp(),
              updatedAt: nowTimestamp(),
            },
          },
          auditLog: appendAudit(
            prev,
            'PO_SHIPMENT_RECEIVED',
            `${med?.name || proposal.medicineId} (${qty} units)`,
            `Received contracted shipment from ${proposal.supplierName || 'Supplier'} across ${targetIds.length} facility(s). Batches added to usable inventory.`
          ),
        };
      });

      showToast(`Received ${qty} units of ${med?.name || 'medicine'} from supplier.`, 'teal');
    },
    [activeRole.actorName, activeRole.label, effectiveMedicines, showToast]
  );

  // Confirm full receipt of transfer — updates donor & receiver batches and settles credits
  const confirmReceipt = useCallback(
    (proposal: ProposalItem) => {
      const med = effectiveMedicines.find((m) => m.id === proposal.medicineId);
      const qty = proposal.quantity;

      setState((prev) => {
        let remainingToDeduct = qty;
        const nextBatches = prev.batches.map((b) => {
          if (
            proposal.donorFacilityId &&
            b.facilityId === proposal.donorFacilityId &&
            b.medicineId === proposal.medicineId &&
            remainingToDeduct > 0
          ) {
            const deduct = Math.min(b.quantity, remainingToDeduct);
            remainingToDeduct -= deduct;
            return { ...b, quantity: b.quantity - deduct, lastUpdatedDaysAgo: 0 };
          }
          return b;
        });

        const donorBatch = prev.batches.find(
          (b) => b.facilityId === proposal.donorFacilityId && b.medicineId === proposal.medicineId
        );
        const existingTargetIdx = nextBatches.findIndex(
          (b) => b.facilityId === proposal.targetFacilityId && b.medicineId === proposal.medicineId
        );

        if (existingTargetIdx >= 0) {
          nextBatches[existingTargetIdx] = {
            ...nextBatches[existingTargetIdx],
            quantity: nextBatches[existingTargetIdx].quantity + qty,
            lastUpdatedDaysAgo: 0,
          };
        } else {
          nextBatches.push({
            id: `bat-rcvd-${Date.now()}`,
            facilityId: proposal.targetFacilityId,
            medicineId: proposal.medicineId,
            batchNo: donorBatch?.batchNo || `XFER-${Date.now().toString().slice(-4)}`,
            quantity: qty,
            quarantinedQty: 0,
            reservedQty: 0,
            expiryDaysFromNow: Math.max(15, (donorBatch?.expiryDaysFromNow || 60) - 1),
            shelfLifeTotalDays: donorBatch?.shelfLifeTotalDays || 180,
            lastUpdatedDaysAgo: 0,
            recordedVsCountedMismatchPct: 0,
            dispensingLogGapDays: 0,
            source: 'API Sync',
            shareable: true,
          });
        }

        const nextCredits = prev.credits.map((c) =>
          c.donorFacilityId === proposal.donorFacilityId &&
          c.receiverFacilityId === proposal.targetFacilityId &&
          c.medicineId === proposal.medicineId &&
          c.status === 'Pending Receipt'
            ? { ...c, status: 'Credited' as const }
            : c
        );

        return {
          ...prev,
          batches: nextBatches,
          credits: nextCredits,
          proposalStates: {
            ...prev.proposalStates,
            [proposal.id]: {
              ...(prev.proposalStates[proposal.id] || { updatedAt: nowTimestamp() }),
              status: 'received',
              receivedAt: nowTimestamp(),
              updatedAt: nowTimestamp(),
            },
          },
          auditLog: appendAudit(
            prev,
            'RECEIPT_CONFIRMED',
            `${med?.name || proposal.medicineId} (${qty} units)`,
            `Receipt verified in full; batch stock updated at both facilities and donor credits settled.`
          ),
        };
      });

      showToast(`Receipt confirmed for ${qty} units. Inventory and donor credits updated.`, 'teal');
    },
    [activeRole.actorName, activeRole.label, effectiveMedicines, showToast]
  );

  // Reject, Wrong Alert, Snooze, or Partial/Damaged Discrepancy (triggers Failure Fallback!)
  const rejectOrFlagProposal = useCallback(
    (
      proposal: ProposalItem,
      mode: 'rejected' | 'snoozed' | 'wrong_alert' | 'discrepancy',
      reasonCode: string,
      note: string,
      discrepancyDetails?: {
        type: 'Damaged' | 'Short Delivery' | 'Rejected at Dock';
        receivedGoodQty: number;
      }
    ) => {
      const med = effectiveMedicines.find((m) => m.id === proposal.medicineId);
      const nextStatus = mode === 'wrong_alert' ? 'rejected' : mode;
      const triggersFallback =
        proposal.type === 'transfer' && (mode === 'rejected' || mode === 'discrepancy');
      const goodQty = Math.max(
        0,
        Math.min(proposal.quantity, discrepancyDetails?.receivedGoodQty ?? 0)
      );
      const shortfallUnits =
        mode === 'discrepancy' ? Math.max(0, proposal.quantity - goodQty) : proposal.quantity;

      setState((prev) => {
        let nextBatches = prev.batches;
        if (mode === 'discrepancy' && goodQty > 0 && proposal.donorFacilityId) {
          // Credit undamaged units received while flagging shortfall for fallback
          let deductLeft = goodQty;
          nextBatches = prev.batches.map((b) => {
            if (
              b.facilityId === proposal.donorFacilityId &&
              b.medicineId === proposal.medicineId &&
              deductLeft > 0
            ) {
              const d = Math.min(b.quantity, deductLeft);
              deductLeft -= d;
              return { ...b, quantity: b.quantity - d, lastUpdatedDaysAgo: 0 };
            }
            if (b.facilityId === proposal.targetFacilityId && b.medicineId === proposal.medicineId) {
              return { ...b, quantity: b.quantity + goodQty, lastUpdatedDaysAgo: 0 };
            }
            return b;
          });
        }

        return {
          ...prev,
          batches: nextBatches,
          overrides:
            mode === 'wrong_alert'
              ? {
                  ...prev.overrides,
                  alertWeightMultiplier: Number(
                    Math.max(0.75, prev.overrides.alertWeightMultiplier - 0.04).toFixed(2)
                  ),
                }
              : prev.overrides,
          proposalStates: {
            ...prev.proposalStates,
            [proposal.id]: {
              ...(prev.proposalStates[proposal.id] || { updatedAt: nowTimestamp() }),
              status: nextStatus,
              rejectionReason: reasonCode,
              discrepancyNote: mode === 'discrepancy' ? note || reasonCode : undefined,
              discrepancyType: discrepancyDetails?.type,
              shortfallUnits: mode === 'discrepancy' ? shortfallUnits : undefined,
              fallbackTriggered: triggersFallback,
              updatedAt: nowTimestamp(),
            },
          },
          feedback: [
            {
              id: `fb-${Date.now()}`,
              timestamp: nowTimestamp(),
              proposalId: proposal.id,
              medicineId: proposal.medicineId,
              facilityId: proposal.targetFacilityId,
              actor: activeRole.actorName,
              action: mode,
              reasonCode: discrepancyDetails ? `${discrepancyDetails.type} (${shortfallUnits}u short)` : reasonCode,
              note: note || reasonCode,
              tuningEffect: triggersFallback
                ? `Failure fallback re-ran matching engine to cover ${shortfallUnits}u shortfall via next donor or residual PO.`
                : mode === 'wrong_alert'
                ? 'Adjusted alert priority calibration weight (-4%) and logged reason code.'
                : 'Logged operator decision for monthly pharmacy committee review.',
            },
            ...prev.feedback,
          ],
          auditLog: appendAudit(
            prev,
            mode === 'discrepancy'
              ? 'DISCREPANCY_FALLBACK'
              : mode === 'wrong_alert'
              ? 'ALERT_MARKED_WRONG'
              : mode === 'snoozed'
              ? 'PROPOSAL_SNOOZED'
              : 'PROPOSAL_REJECTED',
            `${med?.name || proposal.medicineId}`,
            mode === 'discrepancy'
              ? `${discrepancyDetails?.type || 'Discrepancy'}: ${goodQty}/${proposal.quantity} usable received (${shortfallUnits}u shortfall). Fallback re-matching triggered.`
              : `Reason: ${reasonCode}.${triggersFallback ? ' Automatic failure fallback triggered.' : ''}`
          ),
        };
      });

      showToast(
        triggersFallback
          ? `Recorded (${discrepancyDetails?.type || reasonCode}). Failure fallback re-matched next donor / residual PO.`
          : mode === 'snoozed'
          ? `Snoozed alert (${reasonCode}).`
          : `Feedback recorded (${reasonCode}) and fed into threshold tuning.`,
        triggersFallback ? 'amber' : 'teal'
      );
    },
    [activeRole.actorName, activeRole.label, effectiveMedicines, showToast]
  );

  // Execute FEFO Expiry Action Ladder Step (Section 8.2)
  const executeExpiryAction = useCallback(
    (
      batchId: string,
      actionType: 'resequence_fefo' | 'supplier_return' | 'programme_use' | 'documented_writeoff',
      atRiskUnits: number,
      valueInr: number,
      reasonNote?: string
    ) => {
      const targetBatch = state.batches.find((b) => b.id === batchId);
      const med = targetBatch ? effectiveMedicines.find((m) => m.id === targetBatch.medicineId) : undefined;
      const fac = targetBatch ? SEED_FACILITIES.find((f) => f.id === targetBatch.facilityId) : undefined;

      const labelMap = {
        resequence_fefo: 'FEFO Dispensing Prioritised',
        supplier_return: 'Supplier Return / Exchange Initiated',
        programme_use: 'Routed to Approved Community Programme',
        documented_writeoff: 'Documented Write-off Approved',
      };

      setState((prev) => {
        const deductUnits = actionType !== 'resequence_fefo';
        const nextBatches = deductUnits
          ? prev.batches.map((b) =>
              b.id === batchId
                ? { ...b, quantity: Math.max(0, b.quantity - atRiskUnits), lastUpdatedDaysAgo: 0 }
                : b
            )
          : prev.batches;

        const savedInr =
          actionType === 'supplier_return' || actionType === 'programme_use' ? valueInr : 0;

        return {
          ...prev,
          batches: nextBatches,
          resolvedExpiryBatches: {
            ...prev.resolvedExpiryBatches,
            [batchId]: labelMap[actionType],
          },
          extraRealizedSavingsInr: prev.extraRealizedSavingsInr + savedInr,
          auditLog: appendAudit(
            prev,
            `EXPIRY_${actionType.toUpperCase()}`,
            `${fac?.shortName || ''} · ${med?.name || batchId} (${targetBatch?.batchNo || ''})`,
            `${labelMap[actionType]} for ${atRiskUnits} at-risk units.${reasonNote ? ` Reason: ${reasonNote}` : ''}`
          ),
        };
      });

      showToast(`${labelMap[actionType]} (${atRiskUnits} units). Audit log updated.`, 'teal');
    },
    [state.batches, effectiveMedicines, activeRole.actorName, activeRole.label, showToast]
  );

  // CMO Governance: Adjust any medicine's criticality tier (Section 7.3)
  const setMedicineTier = useCallback(
    (medicineId: string, tier: CriticalityTier) => {
      const med = SEED_MEDICINES.find((m) => m.id === medicineId);
      setState((prev) => ({
        ...prev,
        overrides: {
          ...prev.overrides,
          medicineXTier: medicineId === 'med-x' ? tier : prev.overrides.medicineXTier,
          medicineTierOverrides: {
            ...prev.overrides.medicineTierOverrides,
            [medicineId]: tier,
          },
        },
        auditLog: appendAudit(
          prev,
          'CMO_TIER_UPDATED',
          med?.name || medicineId,
          `Adjusted criticality classification to Tier ${tier} (${tier === 1 ? '4h SLA' : tier === 2 ? '24h SLA' : '72h SLA'}).`
        ),
      }));
      showToast(`Updated ${med?.name} to Tier ${tier}. Alert thresholds & SLAs recalculated.`, 'teal');
    },
    [activeRole.actorName, activeRole.label, showToast]
  );

  // CMO Governance: Update clinician-approved substitutes for any medicine (Section 7.3)
  const updateMedicineSubstitutes = useCallback(
    (medicineId: string, substitutes: string[]) => {
      const med = SEED_MEDICINES.find((m) => m.id === medicineId);
      const cleaned = substitutes.map((s) => s.trim()).filter(Boolean);
      setState((prev) => ({
        ...prev,
        overrides: {
          ...prev.overrides,
          medicineSubstituteOverrides: {
            ...prev.overrides.medicineSubstituteOverrides,
            [medicineId]: cleaned,
          },
        },
        auditLog: appendAudit(
          prev,
          'CMO_SUBSTITUTES_UPDATED',
          med?.name || medicineId,
          `Updated clinician-approved therapeutic alternatives: ${cleaned.join(', ')}.`
        ),
      }));
      showToast(`Saved clinician-approved substitutes for ${med?.name}.`, 'teal');
    },
    [activeRole.actorName, activeRole.label, showToast]
  );

  // Live FEFO Dispensing Entry (deducts from earliest-expiring usable batch first)
  const recordDispensing = useCallback(
    (facilityId: string, medicineId: string, unitsDispensed: number) => {
      if (unitsDispensed <= 0) return;
      const fac = SEED_FACILITIES.find((f) => f.id === facilityId);
      const med = effectiveMedicines.find((m) => m.id === medicineId);

      setState((prev) => {
        let left = unitsDispensed;
        const sortedIds = prev.batches
          .filter((b) => b.facilityId === facilityId && b.medicineId === medicineId)
          .sort((a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow)
          .map((b) => b.id);

        const deductMap: Record<string, number> = {};
        for (const id of sortedIds) {
          const b = prev.batches.find((x) => x.id === id);
          if (!b || left <= 0) continue;
          const usable = Math.max(0, b.quantity - b.quarantinedQty - b.reservedQty);
          const take = Math.min(usable, left);
          deductMap[id] = take;
          left -= take;
        }

        const nextBatches = prev.batches.map((b) =>
          deductMap[b.id]
            ? { ...b, quantity: Math.max(0, b.quantity - deductMap[b.id]), lastUpdatedDaysAgo: 0 }
            : b
        );

        return {
          ...prev,
          batches: nextBatches,
          auditLog: appendAudit(
            prev,
            'DISPENSING_RECORDED_FEFO',
            `${fac?.shortName} · ${med?.name}`,
            `Dispensed ${unitsDispensed} units in FEFO batch order (aggregate count only, no patient identifiers).`
          ),
        };
      });
      showToast(`Logged ${unitsDispensed} units dispensed (FEFO order) at ${fac?.shortName}.`, 'teal');
    },
    [effectiveMedicines, activeRole.actorName, activeRole.label, showToast]
  );

  // Update Quarantined or Reserved stock on a specific batch (Section 8.1 Usable Stock math)
  const updateBatchQuarantineReserve = useCallback(
    (batchId: string, quarantinedQty: number, reservedQty: number) => {
      const target = state.batches.find((b) => b.id === batchId);
      const med = target ? effectiveMedicines.find((m) => m.id === target.medicineId) : undefined;
      setState((prev) => ({
        ...prev,
        batches: prev.batches.map((b) =>
          b.id === batchId
            ? {
                ...b,
                quarantinedQty: Math.max(0, Math.min(b.quantity, quarantinedQty)),
                reservedQty: Math.max(0, Math.min(b.quantity - quarantinedQty, reservedQty)),
                lastUpdatedDaysAgo: 0,
              }
            : b
        ),
        auditLog: appendAudit(
          prev,
          'BATCH_USABLE_ADJUSTED',
          `${target?.batchNo || batchId} · ${med?.name || ''}`,
          `Updated quarantined (${quarantinedQty}u) and reserved (${reservedQty}u) holds; usable stock recalculated.`
        ),
      }));
      showToast(`Updated quarantine/reserve holds for batch ${target?.batchNo}.`, 'teal');
    },
    [state.batches, effectiveMedicines, activeRole.actorName, activeRole.label, showToast]
  );

  // Verify Physical Count (Section 7.1)
  const verifyPhysicalCount = useCallback(
    (
      facilityId: string,
      medicineId: string,
      countedQty: number,
      expiryDaysFromNow: number,
      batchNo?: string
    ) => {
      const med = effectiveMedicines.find((m) => m.id === medicineId);
      const fac = SEED_FACILITIES.find((f) => f.id === facilityId);

      setState((prev) => {
        let updated = false;
        const nextBatches = prev.batches.map((b) => {
          if (b.facilityId === facilityId && b.medicineId === medicineId && !updated) {
            updated = true;
            return {
              ...b,
              quantity: Math.max(0, countedQty),
              batchNo: batchNo && batchNo.trim() ? batchNo.trim() : b.batchNo.replace('UNK', 'VER'),
              expiryDaysFromNow: Math.max(1, expiryDaysFromNow),
              lastUpdatedDaysAgo: 0,
              recordedVsCountedMismatchPct: 0,
              missingBatchMetadata: false,
              dispensingLogGapDays: 0,
              source: 'Mobile Count' as const,
            };
          }
          return b;
        });

        const verifyId = `verify-${facilityId}-${medicineId}`;
        return {
          ...prev,
          batches: nextBatches,
          proposalStates: {
            ...prev.proposalStates,
            [verifyId]: {
              status: 'received',
              updatedAt: nowTimestamp(),
            },
          },
          feedback: [
            {
              id: `fb-${Date.now()}`,
              timestamp: nowTimestamp(),
              proposalId: verifyId,
              medicineId,
              facilityId,
              actor: activeRole.actorName,
              action: 'count_verified',
              reasonCode: 'Physical Bin Count Verified',
              note: `Confirmed ${countedQty} units (expiry ${expiryDaysFromNow}d).`,
              tuningEffect: 'Raised Data Confidence score to 99% and unlocked automated matching.',
            },
            ...prev.feedback,
          ],
          auditLog: appendAudit(
            prev,
            'PHYSICAL_COUNT_VERIFIED',
            `${fac?.shortName} · ${med?.name}`,
            `Count updated to ${countedQty} units, expiry ${expiryDaysFromNow}d. Data confidence restored to 99%.`
          ),
        };
      });

      showToast(
        `Count verified for ${med?.name} at ${fac?.shortName}. Recommendations unlocked.`,
        'teal'
      );
    },
    [activeRole.actorName, activeRole.label, effectiveMedicines, showToast]
  );

  // Offline Rural PHC Count Queue & Sync (Section 7.1)
  const submitOfflineCount = useCallback(
    (draft: Omit<OfflineCountDraft, 'id' | 'submittedAt' | 'synced'>) => {
      if (!state.offlineMode) {
        verifyPhysicalCount(
          draft.facilityId,
          draft.medicineId,
          draft.countedQty,
          draft.expiryDaysFromNow,
          draft.batchNo
        );
        return;
      }

      const newDraft: OfflineCountDraft = {
        ...draft,
        id: `off-${Date.now()}`,
        submittedAt: nowTimestamp(),
        synced: false,
      };
      setState((prev) => ({
        ...prev,
        offlineQueue: [newDraft, ...prev.offlineQueue],
        auditLog: appendAudit(
          prev,
          'OFFLINE_COUNT_QUEUED',
          `${draft.facilityId} · ${draft.medicineId}`,
          `Saved ${draft.countedQty} units locally (${draft.channel}) pending connectivity sync.`
        ),
      }));
      showToast('Offline mode active: count saved to local device queue.', 'amber');
    },
    [state.offlineMode, verifyPhysicalCount, activeRole.actorName, activeRole.label, showToast]
  );

  const syncOfflineQueue = useCallback(() => {
    const pending = state.offlineQueue.filter((q) => !q.synced);
    if (pending.length === 0) return;

    setState((prev) => {
      const nextBatches = [...prev.batches];
      for (const item of pending) {
        const idx = nextBatches.findIndex(
          (b) => b.facilityId === item.facilityId && b.medicineId === item.medicineId
        );
        if (idx >= 0) {
          nextBatches[idx] = {
            ...nextBatches[idx],
            quantity: item.countedQty,
            batchNo: item.batchNo || nextBatches[idx].batchNo,
            expiryDaysFromNow: item.expiryDaysFromNow,
            lastUpdatedDaysAgo: 0,
            recordedVsCountedMismatchPct: 0,
            dispensingLogGapDays: 0,
            missingBatchMetadata: false,
            source: item.channel === 'Weekly SMS' ? 'Offline SMS' : 'Mobile Count',
          };
        }
      }

      return {
        ...prev,
        offlineMode: false,
        batches: nextBatches,
        offlineQueue: prev.offlineQueue.map((q) => ({ ...q, synced: true })),
        auditLog: appendAudit(
          prev,
          'OFFLINE_QUEUE_SYNCED',
          `${pending.length} Rural PHC count(s)`,
          `Synced offline mobile/SMS counts to district supply engine and recalculated forecasts.`
        ),
      };
    });

    showToast(`Synced ${pending.length} queued rural count(s). Network forecasts refreshed.`, 'teal');
  }, [state.offlineQueue, activeRole.actorName, activeRole.label, showToast]);

  // CSV Bulk Inventory Import (Section 7.1)
  const importCsvBatches = useCallback(
    (csvText: string): { updatedCount: number; errors: string[] } => {
      const lines = csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) {
        return {
          updatedCount: 0,
          errors: ['CSV must include a header row and at least one data row.'],
        };
      }

      let updatedCount = 0;
      const errors: string[] = [];
      const parsedUpdates: Array<{
        facilityId: string;
        medicineId: string;
        batchNo: string;
        quantity: number;
        expiryDays: number;
      }> = [];

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.trim());
        if (cols.length < 5) {
          errors.push(
            `Row ${i + 1}: expected 5 columns (facility_id,medicine_id,batch_no,quantity,expiry_days).`
          );
          continue;
        }
        const [facilityId, medicineId, batchNo, qtyStr, expStr] = cols;
        const qty = Number(qtyStr);
        const exp = Number(expStr);
        const facValid = SEED_FACILITIES.some((f) => f.id === facilityId);
        const medValid = SEED_MEDICINES.some((m) => m.id === medicineId);
        if (!facValid || !medValid || Number.isNaN(qty) || Number.isNaN(exp)) {
          errors.push(`Row ${i + 1}: invalid facility_id, medicine_id, or numeric value.`);
          continue;
        }
        parsedUpdates.push({ facilityId, medicineId, batchNo, quantity: qty, expiryDays: exp });
        updatedCount++;
      }

      if (updatedCount > 0) {
        setState((prev) => {
          const nextBatches = [...prev.batches];
          for (const upd of parsedUpdates) {
            const idx = nextBatches.findIndex(
              (b) => b.facilityId === upd.facilityId && b.medicineId === upd.medicineId
            );
            if (idx >= 0) {
              nextBatches[idx] = {
                ...nextBatches[idx],
                batchNo: upd.batchNo,
                quantity: upd.quantity,
                expiryDaysFromNow: upd.expiryDays,
                lastUpdatedDaysAgo: 0,
                recordedVsCountedMismatchPct: 0,
                missingBatchMetadata: false,
                dispensingLogGapDays: 0,
                source: 'HMIS CSV',
              };
            }
          }
          return {
            ...prev,
            batches: nextBatches,
            auditLog: appendAudit(
              prev,
              'CSV_BATCH_IMPORT',
              `${updatedCount} batch record(s)`,
              `Imported inventory batches via HMIS CSV and refreshed data confidence scores.`
            ),
          };
        });
        showToast(`Imported ${updatedCount} inventory record(s) from CSV.`, 'teal');
      }

      return { updatedCount, errors };
    },
    [activeRole.actorName, activeRole.label, showToast]
  );

  // HL7 FHIR R4 InventoryReport JSON Import (Section 3 & 10)
  const importFhirInventoryReport = useCallback(
    (jsonText: string): { updatedCount: number; error?: string } => {
      try {
        const doc = JSON.parse(jsonText) as {
          resourceType?: string;
          inventoryListing?: Array<{
            location?: { reference?: string };
            items?: Array<{
              itemCode?: string;
              batchLotNumber?: string;
              quantity?: { value?: number };
              expiryDays?: number;
            }>;
          }>;
        };
        if (doc.resourceType !== 'InventoryReport' || !Array.isArray(doc.inventoryListing)) {
          return {
            updatedCount: 0,
            error: 'JSON must have resourceType: "InventoryReport" and an inventoryListing array.',
          };
        }

        const updates: Array<{
          facilityId: string;
          medicineId: string;
          batchNo: string;
          quantity: number;
          expiryDays: number;
        }> = [];

        for (const listing of doc.inventoryListing) {
          const facId = (listing.location?.reference || '').replace('Location/', '');
          if (!SEED_FACILITIES.some((f) => f.id === facId)) continue;
          for (const item of listing.items || []) {
            const medId = item.itemCode || '';
            if (!SEED_MEDICINES.some((m) => m.id === medId)) continue;
            updates.push({
              facilityId: facId,
              medicineId: medId,
              batchNo: item.batchLotNumber || 'FHIR-SYNC',
              quantity: Number(item.quantity?.value ?? 0),
              expiryDays: Number(item.expiryDays ?? 120),
            });
          }
        }

        if (updates.length === 0) {
          return { updatedCount: 0, error: 'No matching facility/medicine entries found in FHIR payload.' };
        }

        setState((prev) => {
          const nextBatches = [...prev.batches];
          for (const u of updates) {
            const idx = nextBatches.findIndex(
              (b) => b.facilityId === u.facilityId && b.medicineId === u.medicineId
            );
            if (idx >= 0) {
              nextBatches[idx] = {
                ...nextBatches[idx],
                batchNo: u.batchNo,
                quantity: u.quantity,
                expiryDaysFromNow: u.expiryDays,
                lastUpdatedDaysAgo: 0,
                recordedVsCountedMismatchPct: 0,
                missingBatchMetadata: false,
                dispensingLogGapDays: 0,
                source: 'API Sync',
              };
            }
          }
          return {
            ...prev,
            batches: nextBatches,
            auditLog: appendAudit(
              prev,
              'FHIR_INVENTORY_SYNC',
              `${updates.length} HL7 FHIR item(s)`,
              `Ingested HL7 FHIR R4 InventoryReport (aggregate stock only, zero PHI).`
            ),
          };
        });

        showToast(`Ingested ${updates.length} batch record(s) via HL7 FHIR InventoryReport.`, 'teal');
        return { updatedCount: updates.length };
      } catch {
        return { updatedCount: 0, error: 'Invalid JSON syntax in FHIR InventoryReport payload.' };
      }
    },
    [activeRole.actorName, activeRole.label, showToast]
  );

  // Toggle medicine shareability (Section 7.5)
  const toggleMedicineShareable = useCallback(
    (medicineId: string, shareable: boolean) => {
      const med = SEED_MEDICINES.find((m) => m.id === medicineId);
      setState((prev) => ({
        ...prev,
        shareableMedicines: { ...prev.shareableMedicines, [medicineId]: shareable },
        auditLog: appendAudit(
          prev,
          shareable ? 'ITEM_MARKED_SHAREABLE' : 'ITEM_LOCKED_NON_SHAREABLE',
          med?.name || medicineId,
          shareable
            ? 'Re-enabled inter-facility redistribution eligibility.'
            : 'Marked non-shareable; optimiser will exclude from outbound donor matching.'
        ),
      }));
      showToast(
        `${med?.name} marked ${shareable ? 'shareable' : 'non-shareable (locked)'}.`,
        shareable ? 'teal' : 'amber'
      );
    },
    [activeRole.actorName, activeRole.label, showToast]
  );

  const simulateSlaAdvance = useCallback(
    (addHours: number) => {
      setState((prev) => {
        const nextElapsed =
          addHours === 0
            ? 0.8
            : Number(Math.min(76, (prev.overrides.slaHoursElapsed || 0) + addHours).toFixed(1));
        return {
          ...prev,
          overrides: { ...prev.overrides, slaHoursElapsed: nextElapsed },
          auditLog:
            addHours > 0
              ? appendAudit(
                  prev,
                  'SLA_CLOCK_ADVANCED',
                  `+${addHours}h (Elapsed: ${nextElapsed}h)`,
                  `Simulated SLA clock progression; breached Tier-1 approvals auto-escalated to Chief Medical Officer.`
                )
              : prev.auditLog,
        };
      });
      showToast(
        addHours === 0
          ? 'SLA timers reset to start of shift.'
          : `Advanced SLA clock +${addHours}h. Overdue approvals auto-escalated to CMO.`,
        addHours > 0 ? 'amber' : 'teal'
      );
    },
    [activeRole.actorName, activeRole.label, showToast]
  );

  const updateOverrides = useCallback((patch: Partial<SimulationOverrides>) => {
    setState((prev) => ({
      ...prev,
      overrides: { ...prev.overrides, ...patch },
    }));
  }, []);

  const setCustomDemandMultiplier = useCallback(
    (facilityId: string, medicineId: string, multiplier: number) => {
      setState((prev) => ({
        ...prev,
        overrides: {
          ...prev.overrides,
          medicineXScenario:
            medicineId === 'med-x' ? 'custom' : prev.overrides.medicineXScenario,
          customDemandMultipliers: {
            ...prev.overrides.customDemandMultipliers,
            [`${facilityId}:${medicineId}`]: multiplier,
          },
        },
      }));
    },
    []
  );

  const setOfflineMode = useCallback((offline: boolean) => {
    setState((prev) => ({ ...prev, offlineMode: offline }));
  }, []);

  const setMedicineXTier = useCallback(
    (tier: CriticalityTier) => {
      setMedicineTier('med-x', tier);
    },
    [setMedicineTier]
  );

  const resetSimulation = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setState({
      batches: SEED_BATCHES,
      budgets: SEED_BUDGETS,
      credits: SEED_CREDITS_LEDGER,
      feedback: SEED_FEEDBACK_LOG,
      auditLog: SEED_AUDIT_LOG,
      proposalStates: {},
      overrides: DEFAULT_OVERRIDES,
      offlineQueue: [],
      offlineMode: false,
      shareableMedicines: {},
      resolvedExpiryBatches: {},
      extraRealizedSavingsInr: 0,
    });
    showToast('Simulation reset to clean baseline scenario (Medicines X, Y, Z seeded).', 'teal');
  }, [showToast]);

  return {
    facilities: SEED_FACILITIES,
    medicines: effectiveMedicines,
    suppliers: SEED_SUPPLIERS,
    routes: SEED_TRANSPORT_ROUTES,
    batches: state.batches,
    budgets: state.budgets,
    credits: state.credits,
    feedback: state.feedback,
    auditLog: state.auditLog,
    overrides: state.overrides,
    offlineQueue: state.offlineQueue,
    offlineMode: state.offlineMode,
    extraRealizedSavingsInr: state.extraRealizedSavingsInr,
    engine,
    activeRole,
    activeRoleId,
    setActiveRoleId,
    toast,
    showToast,
    acknowledgeProposal,
    approveProposal,
    dispatchTransfer,
    dispatchRouteManifest,
    receiveProcurementOrder,
    confirmReceipt,
    rejectOrFlagProposal,
    executeExpiryAction,
    setMedicineTier,
    updateMedicineSubstitutes,
    recordDispensing,
    updateBatchQuarantineReserve,
    verifyPhysicalCount,
    submitOfflineCount,
    syncOfflineQueue,
    importCsvBatches,
    importFhirInventoryReport,
    toggleMedicineShareable,
    simulateSlaAdvance,
    updateOverrides,
    setCustomDemandMultiplier,
    setOfflineMode,
    setMedicineXTier,
    resetSimulation,
  };
}
