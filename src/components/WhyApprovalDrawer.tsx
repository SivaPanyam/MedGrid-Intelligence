import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { fetchWhyBriefing } from '../services/aiService';
import type {
  CriticalityTier,
  Facility,
  Medicine,
  ProposalItem,
  SimulationOverrides,
  WhyBriefingResponse,
} from '../types/supply';
import {
  REJECTION_REASON_CODES,
  type RejectMode,
  WhyFooterActions,
  WhyRejectForm,
  WhyVerifyCountForm,
} from './why-drawer/WhyActionControls';
import { WhyBriefingPanel } from './why-drawer/WhyBriefingPanel';
import { WhyEvidencePanel } from './why-drawer/WhyEvidencePanel';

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
    mode: RejectMode,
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
  const [showRejectForm, setShowRejectForm] = useState<RejectMode | null>(null);
  const [reasonCode, setReasonCode] = useState(REJECTION_REASON_CODES[0]);
  const [note, setNote] = useState('');
  const [discrepancyType, setDiscrepancyType] = useState<
    'Short Delivery' | 'Damaged' | 'Rejected at Dock'
  >('Short Delivery');
  const [receivedGoodQty, setReceivedGoodQty] = useState<number>(0);

  const [countedQty, setCountedQty] = useState<number>(20);
  const [expiryDays, setExpiryDays] = useState<number>(120);
  const [batchNo, setBatchNo] = useState<string>('');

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
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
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
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {proposal.slaEscalated && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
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

          {proposal.medicineId === 'med-x' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
              <span className="text-slate-700">
                <strong className="font-semibold text-slate-900">
                  CMO Criticality Tier Control:
                </strong>{' '}
                Switch Medicine X tier to test 4h Fast Track vs. 24h SLA rules.
              </span>
              <div
                className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-0.5"
                role="group"
                aria-label="Medicine X criticality tier"
              >
                {([1, 2] as CriticalityTier[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={medicineXTier === t}
                    onClick={() => onSetMedicineXTier(t)}
                    className={`rounded px-2.5 py-1 font-medium whitespace-nowrap transition-colors ${
                      medicineXTier === t
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    Tier {t} ({t === 1 ? '4h Fast Track' : '24h SLA'})
                  </button>
                ))}
              </div>
            </div>
          )}

          <WhyBriefingPanel
            roleLabel={roleLabel}
            briefing={briefing}
            loading={briefingLoading}
            error={briefingError}
            onGenerate={handleGenerateBriefing}
          />

          <WhyEvidencePanel proposal={proposal} med={med} />

          {proposal.type === 'verify_count' && proposal.status === 'proposed' && (
            <WhyVerifyCountForm
              targetFac={targetFac}
              countedQty={countedQty}
              expiryDays={expiryDays}
              batchNo={batchNo}
              onChangeCountedQty={setCountedQty}
              onChangeExpiryDays={setExpiryDays}
              onChangeBatchNo={setBatchNo}
              onSubmit={() => {
                onVerifyCount(
                  proposal.targetFacilityId,
                  proposal.medicineId,
                  countedQty,
                  expiryDays,
                  batchNo
                );
                onClose();
              }}
            />
          )}

          {showRejectForm && (
            <WhyRejectForm
              mode={showRejectForm}
              proposalQty={proposal.quantity}
              discrepancyType={discrepancyType}
              receivedGoodQty={receivedGoodQty}
              reasonCode={reasonCode}
              note={note}
              onChangeDiscrepancyType={setDiscrepancyType}
              onChangeReceivedGoodQty={setReceivedGoodQty}
              onChangeReasonCode={setReasonCode}
              onChangeNote={setNote}
              onCancel={() => setShowRejectForm(null)}
              onConfirm={handleConfirmReject}
            />
          )}
        </div>

        <WhyFooterActions
          proposal={proposal}
          med={med}
          targetFac={targetFac}
          donorFac={donorFac}
          editedQty={editedQty}
          showRejectForm={showRejectForm}
          onChangeEditedQty={setEditedQty}
          onAcknowledge={onAcknowledge}
          onApprove={onApprove}
          onDispatch={onDispatch}
          onConfirmReceipt={onConfirmReceipt}
          onOpenRejectForm={setShowRejectForm}
          onClose={onClose}
        />
      </div>
    </div>
  );
}
