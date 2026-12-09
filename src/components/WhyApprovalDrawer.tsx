import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { fetchWhyBriefing } from '../services/aiService';
import type {
  CriticalityTier,
  Facility,
  Medicine,
  ProposalItem,
  SimulationOverrides,
  WhyBriefingResponse,
} from '../types/supply';
import { formatInrExact } from '../utils/format';

interface WhyApprovalDrawerProps {
  proposal: ProposalItem | null;
  facilities: Facility[];
  medicines: Medicine[];
  roleLabel: string;
  overrides?: SimulationOverrides;
  medicineXTier: CriticalityTier;
  onSetMedicineXTier: (tier: CriticalityTier) => void;
  onClose: () => void;
  onAcknowledge: (proposal: ProposalItem) => void;
  onApprove: (proposal: ProposalItem, editedQty?: number, fastTrack?: boolean) => void;
  onDispatch: (proposal: ProposalItem) => void;
  onConfirmReceipt: (proposal: ProposalItem) => void;
  onRejectOrFlag: (
    proposal: ProposalItem,
    mode: 'rejected' | 'snoozed' | 'wrong_alert' | 'discrepancy',
    reasonCode: string,
    note: string,
    discrepancyDetails?: {
      type: 'Damaged' | 'Short Delivery' | 'Rejected at Dock';
      receivedGoodQty: number;
    }
  ) => void;
  onVerifyCount: (
    facilityId: string,
    medicineId: string,
    countedQty: number,
    expiryDays: number,
    batchNo?: string
  ) => void;
}

const REJECTION_REASON_CODES = [
  'Donor holding stock for upcoming clinical camp',
  'Physical stock lower than ledger record',
  'Cold-chain transport unavailable today',
  'Emergency local order already arriving',
  'Alert was wrong — demand spike already resolved',
  'Shipment damaged or short on arrival',
];

export function WhyApprovalDrawer({
  proposal,
  facilities,
  medicines,
  roleLabel,
  overrides,
  medicineXTier,
  onSetMedicineXTier,
  onClose,
  onAcknowledge,
  onApprove,
  onDispatch,
  onConfirmReceipt,
  onRejectOrFlag,
  onVerifyCount,
}: WhyApprovalDrawerProps) {
  const [editedQty, setEditedQty] = useState<number>(0);
  const [showRejectForm, setShowRejectForm] = useState<
    'rejected' | 'wrong_alert' | 'snoozed' | 'discrepancy' | null
  >(null);
  const [reasonCode, setReasonCode] = useState(REJECTION_REASON_CODES[0]);
  const [note, setNote] = useState('');
  const [discrepancyType, setDiscrepancyType] = useState<
    'Short Delivery' | 'Damaged' | 'Rejected at Dock'
  >('Short Delivery');
  const [receivedGoodQty, setReceivedGoodQty] = useState<number>(0);

  // Verify count inline form state
  const [countedQty, setCountedQty] = useState<number>(20);
  const [expiryDays, setExpiryDays] = useState<number>(120);
  const [batchNo, setBatchNo] = useState<string>('');

  // Live Gemini briefing state
  const [briefing, setBriefing] = useState<WhyBriefingResponse | null>(null);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefingError, setBriefingError] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!proposal) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    setEditedQty(proposal.quantity);
    setShowRejectForm(null);
    setNote('');
    setDiscrepancyType('Short Delivery');
    setReceivedGoodQty(Math.max(0, Math.floor(proposal.quantity / 2)));
    setBriefing(null);
    setBriefingError(null);
    setCountedQty(proposal.quantity);
    setExpiryDays(120);
    setBatchNo(proposal.batchNo || '');
    closeBtnRef.current?.focus();
    return () => {
      openerRef.current?.focus?.();
    };
  }, [proposal?.id, proposal?.quantity]);

  // Keyboard shortcuts + WCAG focus trap: Tab cycles inside drawer, Escape closes, 'a' approves, 'r' declines
  useEffect(() => {
    if (!proposal) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab' && drawerRef.current) {
        const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length > 0) {
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
            return;
          }
          if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
            return;
          }
        }
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (inInput || e.metaKey || e.ctrlKey || e.altKey) return;
      const canAct =
        (proposal.status === 'proposed' || proposal.status === 'acknowledged') &&
        proposal.type !== 'verify_count';
      if (e.key.toLowerCase() === 'a' && canAct) {
        e.preventDefault();
        onApprove(proposal, editedQty || proposal.quantity, proposal.fastTrackEligible);
      } else if (e.key.toLowerCase() === 'r' && canAct) {
        e.preventDefault();
        setShowRejectForm('rejected');
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [editedQty, onApprove, onClose, proposal]);

  if (!proposal) return null;

  const med = medicines.find((m) => m.id === proposal.medicineId);
  const targetFac = facilities.find((f) => f.id === proposal.targetFacilityId);
  const donorFac = proposal.donorFacilityId
    ? facilities.find((f) => f.id === proposal.donorFacilityId)
    : undefined;

  const handleGenerateBriefing = async () => {
    setBriefingLoading(true);
    setBriefingError(null);
    try {
      const res = await fetchWhyBriefing(proposal, roleLabel, overrides);
      setBriefing(res.briefing);
    } catch (err) {
      setBriefingError(err instanceof Error ? err.message : 'Unable to generate Gemini briefing.');
    } finally {
      setBriefingLoading(false);
    }
  };

  const handleConfirmReject = () => {
    if (!showRejectForm) return;
    onRejectOrFlag(
      proposal,
      showRejectForm,
      reasonCode,
      note,
      showRejectForm === 'discrepancy' ? { type: discrepancyType, receivedGoodQty } : undefined
    );
    setShowRejectForm(null);
  };

  const tierColor =
    proposal.tier === 1
      ? 'text-red-700'
      : proposal.tier === 2
        ? 'text-amber-700'
        : 'text-slate-600';

  const statusColor =
    proposal.status === 'approved' || proposal.status === 'received'
      ? 'text-emerald-700'
      : proposal.status === 'dispatched'
        ? 'text-teal-700'
        : proposal.status === 'rejected' || proposal.status === 'discrepancy'
          ? 'text-red-700'
          : 'text-amber-700';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="why-drawer-title"
    >
      <div
        ref={drawerRef}
        className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-xl"
      >
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className={`font-semibold ${tierColor}`}>Tier {proposal.tier}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{proposal.slaLabel}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-medium capitalize ${statusColor}`}>
                {proposal.status.replace('_', ' ')}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">Priority {proposal.priorityScore}</span>
            </div>
            <h2 id="why-drawer-title" className="mt-1 text-lg font-semibold text-slate-900">
              {proposal.title}
            </h2>
            <p className="text-sm text-slate-600">{proposal.subtitle}</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* SLA Auto-Escalation Banner */}
          {proposal.slaEscalated && (
            <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
              <div>
                <p className="font-semibold">
                  SLA Breached — Auto-Escalated to {proposal.approverName} ({proposal.approverRole})
                </p>
                <p className="mt-0.5 text-red-800">
                  Response window ({proposal.slaHours}h) elapsed without decision. Immediate
                  approval or escalation disposition required.
                </p>
              </div>
            </div>
          )}

          {/* Optional Medicine X Tier Toggle (Demonstrates Section 9.1 Tier 1 4h Fast Track vs Tier 2 24h SLA) */}
          {proposal.medicineId === 'med-x' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
              <span className="text-slate-600">
                <strong className="font-semibold text-slate-900">
                  CMO Criticality Tier Control:
                </strong>{' '}
                Switch Medicine X tier to test 4h Fast Track vs. 24h SLA rules.
              </span>
              <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-0.5">
                {([1, 2] as CriticalityTier[]).map((t) => (
                  <button
                    key={t}
                    onClick={() => onSetMedicineXTier(t)}
                    className={`rounded px-2.5 py-1 font-medium whitespace-nowrap transition-colors ${
                      medicineXTier === t
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Tier {t} ({t === 1 ? '4h Fast Track' : '24h SLA'})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Live Gemini Plain-Language Briefing Section (Section 8.5) */}
          <section className="rounded-lg border border-teal-200 bg-teal-50/40 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Sparkles className="h-4 w-4 text-teal-700" />
                  Plain-Language Decision Briefing
                </h3>
                <p className="text-xs text-slate-500">
                  Translates deterministic reason codes for {roleLabel} without modifying calculated
                  quantities.
                </p>
              </div>
              <button
                onClick={handleGenerateBriefing}
                disabled={briefingLoading}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${briefingLoading ? 'animate-spin' : ''}`} />
                {briefing ? 'Refresh Briefing' : 'Generate AI Briefing'}
              </button>
            </div>

            {briefingLoading && (
              <div className="space-y-2 pt-1 animate-pulse">
                <div className="h-4 w-3/4 rounded bg-teal-100" />
                <div className="h-3.5 w-full rounded bg-teal-100/70" />
                <div className="h-3.5 w-5/6 rounded bg-teal-100/70" />
              </div>
            )}

            {briefingError && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
              >
                <span className="font-semibold">AI Briefing unavailable:</span> {briefingError}{' '}
                Deterministic calculations below remain fully auditable.
              </div>
            )}

            {briefing && !briefingLoading && (
              <div className="space-y-3 border-t border-teal-200/70 pt-3 text-sm text-slate-700">
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-teal-800">
                  <span>
                    Source:{' '}
                    {briefing.source === 'AI-written' ? 'AI-written (Verified)' : 'Template'}
                    {briefing.model ? ` · ${briefing.model}` : ''}
                  </span>
                </div>
                <p className="font-semibold text-slate-900">{briefing.headline}</p>
                <p>{briefing.clinicalSummary}</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  <div className="rounded-md border border-slate-200 bg-white p-3">
                    <p className="font-semibold text-slate-900">Action Rationale</p>
                    <p className="mt-1 text-slate-600">{briefing.actionRationale}</p>
                  </div>
                  <div className="rounded-md border border-slate-200 bg-white p-3">
                    <p className="font-semibold text-slate-900">Donor / Supply Assurance</p>
                    <p className="mt-1 text-slate-600">{briefing.donorAssurance}</p>
                  </div>
                </div>
                <p className="text-xs text-red-700">
                  <strong className="font-semibold">If no action taken:</strong>{' '}
                  {briefing.noActionConsequence}
                </p>
                {briefing.decisionChecklist.length > 0 && (
                  <div className="border-t border-teal-200/70 pt-2">
                    <p className="text-xs font-semibold text-slate-800">
                      Approver Verification Checklist
                    </p>
                    <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
                      {briefing.decisionChecklist.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Deterministic Explainability Grid (Section 8.5) */}
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Deterministic Trace & Reason Codes
            </h3>

            <dl className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white text-sm">
              <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
                <dt className="text-xs font-medium text-slate-500">Why</dt>
                <dd className="sm:col-span-2 text-slate-800">{proposal.whySummary}</dd>
              </div>
              <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
                <dt className="text-xs font-medium text-slate-500">Who is affected</dt>
                <dd className="sm:col-span-2 text-slate-800">{proposal.whoAffected}</dd>
              </div>
              <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
                <dt className="text-xs font-medium text-slate-500">Recommended action</dt>
                <dd className="sm:col-span-2 text-slate-800">{proposal.recommendedActionText}</dd>
              </div>
              <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
                <dt className="text-xs font-medium text-slate-500">Confidence</dt>
                <dd className="sm:col-span-2 font-mono text-xs tabular-nums text-slate-700">
                  Data Quality {proposal.dataConfidencePct}% · {proposal.forecastConfidenceLabel}
                </dd>
              </div>
              <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
                <dt className="text-xs font-medium text-red-700">What if no action</dt>
                <dd className="sm:col-span-2 text-red-800">{proposal.noActionOutcome}</dd>
              </div>
              <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
                <dt className="text-xs font-medium text-slate-500">Approver & SLA</dt>
                <dd className="sm:col-span-2 text-xs text-slate-700">
                  <span className="font-medium text-slate-900">{proposal.approverName}</span> (
                  {proposal.approverRole}) ·{' '}
                  <span className="font-mono tabular-nums">{proposal.slaLabel}</span>
                </dd>
              </div>
              <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
                <dt className="text-xs font-medium text-slate-500">Traceable codes</dt>
                <dd className="sm:col-span-2 font-mono text-[11px] text-slate-500">
                  {proposal.reasonCodes.join(' · ')}
                </dd>
              </div>
            </dl>
          </section>

          {/* Donor Impact Preview (Section 7.5) */}
          {proposal.donorPreview && (
            <section className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-teal-700" />
                  Donor Protection & Impact Preview ({proposal.donorPreview.donorName})
                </h3>
                <span className="font-mono text-xs font-medium tabular-nums text-emerald-700">
                  +{proposal.donorPreview.creditsEarned} Transfer Credits
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-md border border-slate-200 bg-white p-3">
                  <p className="text-[11px] text-slate-500">Cover Before</p>
                  <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-slate-900">
                    {proposal.donorPreview.beforeDaysOfCover}d
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-slate-500">
                    {proposal.donorPreview.beforeUnits} units
                  </p>
                </div>
                <div className="rounded-md border border-slate-200 bg-white p-3">
                  <p className="text-[11px] text-slate-500">Cover After</p>
                  <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-teal-800">
                    {proposal.donorPreview.afterDaysOfCover}d
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-slate-500">
                    {proposal.donorPreview.afterUnits} units
                  </p>
                </div>
                <div className="rounded-md border border-slate-200 bg-white p-3">
                  <p className="text-[11px] text-slate-500">If +50% Spike</p>
                  <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-slate-900">
                    {proposal.donorPreview.afterCoverUnderSpikeDays}d
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-slate-500">
                    @ {proposal.donorPreview.spikeDemandDaily}/day
                  </p>
                </div>
                <div className="rounded-md border border-slate-200 bg-white p-3">
                  <p className="text-[11px] text-slate-500">Safety Lock &amp; Target</p>
                  <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-emerald-700">
                    {proposal.donorPreview.safetyLockPassed ? 'Protected' : 'Check'}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-slate-500">
                    Lock {proposal.donorPreview.hardLockMinUnits}u (
                    {proposal.donorPreview.safetyStockUnits}u+
                    {proposal.donorPreview.transitDemandUnits}u) · Target{' '}
                    {proposal.donorPreview.targetUnits}u ({proposal.donorPreview.targetDays}d)
                  </p>
                </div>
              </div>
              {proposal.savingsFormula && (
                <p className="text-[11px] font-mono text-slate-500">
                  Savings ₹{proposal.savingsInr.toLocaleString('en-IN')} · Formula:{' '}
                  {proposal.savingsFormula}
                </p>
              )}
            </section>
          )}

          {/* Clinician-Approved Substitutes (Section 7.3 — Never auto-substituted) */}
          {proposal.substitutes && proposal.substitutes.length > 0 && (
            <section className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 space-y-2">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-900">
                <AlertTriangle className="h-4 w-4 text-amber-700" />
                Clinician-Approved Therapeutic Alternatives (Early Doctor Alert)
              </h3>
              <p className="text-xs text-amber-800">
                Replenishment lead time exceeds current runway. Treating departments (
                {med?.departments.join(', ')}) are notified of CMO-approved alternatives.{' '}
                <strong>MedGrid never substitutes automatically.</strong>
              </p>
              <ul className="list-disc pl-5 text-xs font-medium text-slate-800 space-y-1">
                {proposal.substitutes.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </section>
          )}

          {/* Hard Constraints Passed Checklist */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">Constraint Verification</h3>
            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
              {proposal.constraints.map((c, idx) => (
                <div
                  key={idx}
                  className="flex items-start justify-between gap-4 px-4 py-2.5 text-xs"
                >
                  <div className="flex items-start gap-2">
                    {c.passed ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    )}
                    <div>
                      <p className="font-medium text-slate-900">{c.label}</p>
                      <p className="text-slate-500">{c.detail}</p>
                    </div>
                  </div>
                  <span
                    className={`font-medium shrink-0 ${c.passed ? 'text-emerald-700' : 'text-red-700'}`}
                  >
                    {c.passed ? 'Passed' : 'Attention'}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Verify Physical Count Inline Form */}
          {proposal.type === 'verify_count' && proposal.status === 'proposed' && (
            <section className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Submit Verified Physical Bin Count
              </h3>
              <p className="text-xs text-slate-600">
                Confirming actual stock at {targetFac?.shortName} raises Data Confidence to 99% and
                immediately unlocks safe redistribution or procurement matching.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Counted Units</label>
                  <input
                    type="number"
                    min={0}
                    value={countedQty}
                    onChange={(e) => setCountedQty(Number(e.target.value))}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Expiry (Days Left)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={expiryDays}
                    onChange={(e) => setExpiryDays(Number(e.target.value))}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Batch Number</label>
                  <input
                    type="text"
                    value={batchNo}
                    placeholder="e.g. CEF-2606D"
                    onChange={(e) => setBatchNo(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>
              <button
                onClick={() => {
                  onVerifyCount(
                    proposal.targetFacilityId,
                    proposal.medicineId,
                    countedQty,
                    expiryDays,
                    batchNo
                  );
                  onClose();
                }}
                className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
              >
                Verify Count & Unlock Recommendations
              </button>
            </section>
          )}

          {/* Rejection / Wrong Alert / Discrepancy Reason Code Form */}
          {showRejectForm && (
            <section className="rounded-lg border border-red-200 bg-red-50/50 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-red-900">
                  {showRejectForm === 'wrong_alert'
                    ? 'Mark Alert Wrong (Feeds Calibration Learning)'
                    : showRejectForm === 'discrepancy'
                      ? 'Report Delivery Discrepancy (Triggers Failure Fallback)'
                      : showRejectForm === 'snoozed'
                        ? 'Snooze Recommendation'
                        : 'Decline Proposal (Triggers Failure Fallback)'}
                </h3>
                <button
                  onClick={() => setShowRejectForm(null)}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
              </div>
              {showRejectForm === 'discrepancy' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Discrepancy Type
                    </label>
                    <select
                      value={discrepancyType}
                      onChange={(e) => {
                        const t = e.target.value as
                          'Short Delivery' | 'Damaged' | 'Rejected at Dock';
                        setDiscrepancyType(t);
                        if (t === 'Rejected at Dock') setReceivedGoodQty(0);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    >
                      <option value="Short Delivery">Short Delivery (Partial Good Units)</option>
                      <option value="Damaged">Damaged / Cold-Chain Excursions</option>
                      <option value="Rejected at Dock">Rejected at Dock (0 Good Units)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Undamaged Units Received (of {proposal.quantity}u)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={proposal.quantity}
                      value={receivedGoodQty}
                      onChange={(e) =>
                        setReceivedGoodQty(
                          Math.max(0, Math.min(proposal.quantity, Number(e.target.value)))
                        )
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                    <p className="mt-1 font-mono text-[11px] tabular-nums text-red-700">
                      Shortfall triggering fallback:{' '}
                      {Math.max(0, proposal.quantity - receivedGoodQty)} units
                    </p>
                  </div>
                </div>
              )}
              <div>
                <label
                  htmlFor="reject-reason-code"
                  className="block text-xs font-medium text-slate-700"
                >
                  Reason Code
                </label>
                <select
                  id="reject-reason-code"
                  value={reasonCode}
                  onChange={(e) => setReasonCode(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  {REJECTION_REASON_CODES.map((rc) => (
                    <option key={rc} value={rc}>
                      {rc}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="reject-operator-note"
                  className="block text-xs font-medium text-slate-700"
                >
                  Optional Operator Note
                </label>
                <input
                  id="reject-operator-note"
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Context for audit log & pharmacy committee..."
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>
              <button
                onClick={handleConfirmReject}
                className="rounded-md bg-red-700 px-4 py-2 text-xs font-medium text-white hover:bg-red-800 transition-colors"
              >
                Confirm & Record Feedback
              </button>
            </section>
          )}
        </div>

        {/* Sticky Approval Footer */}
        <div className="border-t border-slate-200 bg-slate-50 px-6 py-4">
          {proposal.type !== 'verify_count' &&
            (proposal.status === 'proposed' || proposal.status === 'acknowledged') && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <label htmlFor="edit-qty" className="text-xs font-medium text-slate-600">
                    Qty (Pack {med?.packSize || 1}):
                  </label>
                  <input
                    id="edit-qty"
                    type="number"
                    min={med?.packSize || 1}
                    step={med?.packSize || 1}
                    value={editedQty}
                    onChange={(e) => setEditedQty(Number(e.target.value))}
                    className="w-20 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                  <span className="font-mono text-xs tabular-nums text-emerald-700">
                    Est. saving {formatInrExact(proposal.savingsInr)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {proposal.status === 'proposed' && (
                    <button
                      onClick={() => onAcknowledge(proposal)}
                      className="whitespace-nowrap rounded-md border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-medium text-teal-900 hover:bg-teal-100 transition-colors"
                    >
                      Acknowledge
                    </button>
                  )}
                  <button
                    onClick={() => setShowRejectForm('wrong_alert')}
                    className="whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                  >
                    Wrong Alert
                  </button>
                  <button
                    onClick={() => setShowRejectForm('snoozed')}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    Snooze
                  </button>
                  <button
                    onClick={() => setShowRejectForm('rejected')}
                    className="whitespace-nowrap rounded-md border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 transition-colors"
                  >
                    Decline
                  </button>
                  <button
                    onClick={() => {
                      onApprove(proposal, editedQty, proposal.fastTrackEligible);
                    }}
                    className="whitespace-nowrap rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
                  >
                    {proposal.fastTrackEligible ? 'Fast-Track Approve (4h)' : 'Approve Proposal'}
                  </button>
                </div>
              </div>
            )}

          {proposal.type === 'transfer' && proposal.status === 'approved' && (
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-slate-600">
                Approved by {proposal.approverName}. Ready for dispatch via {proposal.routeWindow}.
              </p>
              <button
                onClick={() => onDispatch(proposal)}
                className="whitespace-nowrap rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
              >
                Mark Dispatched
              </button>
            </div>
          )}

          {proposal.type === 'transfer' && proposal.status === 'dispatched' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-600">
                In transit ({proposal.routeWindow}). Confirm receipt at {targetFac?.shortName} or
                report discrepancy.
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowRejectForm('discrepancy')}
                  className="whitespace-nowrap rounded-md border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 transition-colors"
                >
                  Report Discrepancy
                </button>
                <button
                  onClick={() => onConfirmReceipt(proposal)}
                  className="whitespace-nowrap rounded-md bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 transition-colors"
                >
                  Confirm Full Receipt
                </button>
              </div>
            </div>
          )}

          {(proposal.status === 'received' ||
            proposal.status === 'rejected' ||
            proposal.status === 'snoozed' ||
            proposal.status === 'discrepancy' ||
            (proposal.type === 'procurement' && proposal.status === 'approved')) && (
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>
                Status: <strong className="capitalize text-slate-900">{proposal.status}</strong>
                {proposal.discrepancyType ? ` (${proposal.discrepancyType})` : ''}
                {proposal.rejectionReason ? ` · ${proposal.rejectionReason}` : ''}
                {donorFac && proposal.status === 'received'
                  ? ` · Donor credits settled for ${donorFac.shortName}`
                  : ''}
              </span>
              <button
                onClick={onClose}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
              >
                Done
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
