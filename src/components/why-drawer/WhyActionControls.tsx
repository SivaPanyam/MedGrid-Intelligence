import { Clock } from 'lucide-react';
import type { Facility, Medicine, ProposalItem } from '../../types/supply';
import { formatInrExact } from '../../utils/format';

export type RejectMode = 'rejected' | 'wrong_alert' | 'snoozed' | 'discrepancy';

export const REJECTION_REASON_CODES = [
  'Donor holding stock for upcoming clinical camp',
  'Physical stock lower than ledger record',
  'Cold-chain transport unavailable today',
  'Emergency local order already arriving',
  'Alert was wrong — demand spike already resolved',
  'Shipment damaged or short on arrival',
];

interface WhyVerifyCountFormProps {
  targetFac?: Facility;
  countedQty: number;
  expiryDays: number;
  batchNo: string;
  onChangeCountedQty: (v: number) => void;
  onChangeExpiryDays: (v: number) => void;
  onChangeBatchNo: (v: string) => void;
  onSubmit: () => void;
}

export function WhyVerifyCountForm({
  targetFac,
  countedQty,
  expiryDays,
  batchNo,
  onChangeCountedQty,
  onChangeExpiryDays,
  onChangeBatchNo,
  onSubmit,
}: WhyVerifyCountFormProps) {
  return (
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
      <h3 className="text-sm font-semibold text-slate-900">Submit Verified Physical Bin Count</h3>
      <p className="text-xs text-slate-600">
        Confirming actual stock at {targetFac?.shortName} raises Data Confidence to 99% and
        immediately unlocks safe redistribution or procurement matching.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="verify-counted-qty" className="block text-xs font-medium text-slate-700">
            Counted Units
          </label>
          <input
            id="verify-counted-qty"
            type="number"
            min={0}
            value={countedQty}
            onChange={(e) => onChangeCountedQty(Number(e.target.value))}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="verify-expiry-days" className="block text-xs font-medium text-slate-700">
            Expiry (Days Left)
          </label>
          <input
            id="verify-expiry-days"
            type="number"
            min={1}
            value={expiryDays}
            onChange={(e) => onChangeExpiryDays(Number(e.target.value))}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="verify-batch-no" className="block text-xs font-medium text-slate-700">
            Batch Number
          </label>
          <input
            id="verify-batch-no"
            type="text"
            value={batchNo}
            placeholder="e.g. CEF-2606D"
            onChange={(e) => onChangeBatchNo(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </div>
      </div>
      <button
        type="button"
        onClick={onSubmit}
        className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
      >
        Verify Count &amp; Unlock Recommendations
      </button>
    </section>
  );
}

interface WhyRejectFormProps {
  mode: RejectMode;
  proposalQty: number;
  discrepancyType: 'Short Delivery' | 'Damaged' | 'Rejected at Dock';
  receivedGoodQty: number;
  reasonCode: string;
  note: string;
  onChangeDiscrepancyType: (v: 'Short Delivery' | 'Damaged' | 'Rejected at Dock') => void;
  onChangeReceivedGoodQty: (v: number) => void;
  onChangeReasonCode: (v: string) => void;
  onChangeNote: (v: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function WhyRejectForm({
  mode,
  proposalQty,
  discrepancyType,
  receivedGoodQty,
  reasonCode,
  note,
  onChangeDiscrepancyType,
  onChangeReceivedGoodQty,
  onChangeReasonCode,
  onChangeNote,
  onCancel,
  onConfirm,
}: WhyRejectFormProps) {
  return (
    <section className="rounded-lg border border-red-200 bg-red-50/50 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-red-900">
          {mode === 'wrong_alert'
            ? 'Mark Alert Wrong (Feeds Calibration Learning)'
            : mode === 'discrepancy'
              ? 'Report Delivery Discrepancy (Triggers Failure Fallback)'
              : mode === 'snoozed'
                ? 'Snooze Recommendation'
                : 'Decline Proposal (Triggers Failure Fallback)'}
        </h3>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs text-slate-600 hover:text-slate-900"
        >
          Cancel
        </button>
      </div>
      {mode === 'discrepancy' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="discrepancy-type" className="block text-xs font-medium text-slate-700">
              Discrepancy Type
            </label>
            <select
              id="discrepancy-type"
              value={discrepancyType}
              onChange={(e) => {
                const t = e.target.value as 'Short Delivery' | 'Damaged' | 'Rejected at Dock';
                onChangeDiscrepancyType(t);
                if (t === 'Rejected at Dock') onChangeReceivedGoodQty(0);
              }}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              <option value="Short Delivery">Short Delivery (Partial Good Units)</option>
              <option value="Damaged">Damaged / Cold-Chain Excursions</option>
              <option value="Rejected at Dock">Rejected at Dock (0 Good Units)</option>
            </select>
          </div>
          <div>
            <label htmlFor="received-good-qty" className="block text-xs font-medium text-slate-700">
              Undamaged Units Received (of {proposalQty}u)
            </label>
            <input
              id="received-good-qty"
              type="number"
              min={0}
              max={proposalQty}
              value={receivedGoodQty}
              onChange={(e) =>
                onChangeReceivedGoodQty(Math.max(0, Math.min(proposalQty, Number(e.target.value))))
              }
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            <p className="mt-1 font-mono text-[11px] tabular-nums text-red-700">
              Shortfall triggering fallback: {Math.max(0, proposalQty - receivedGoodQty)} units
            </p>
          </div>
        </div>
      )}
      <div>
        <label htmlFor="reject-reason-code" className="block text-xs font-medium text-slate-700">
          Reason Code
        </label>
        <select
          id="reject-reason-code"
          value={reasonCode}
          onChange={(e) => onChangeReasonCode(e.target.value)}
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
        <label htmlFor="reject-operator-note" className="block text-xs font-medium text-slate-700">
          Optional Operator Note
        </label>
        <input
          id="reject-operator-note"
          type="text"
          value={note}
          onChange={(e) => onChangeNote(e.target.value)}
          placeholder="Context for audit log & pharmacy committee..."
          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
        />
      </div>
      <button
        type="button"
        onClick={onConfirm}
        className="rounded-md bg-red-700 px-4 py-2 text-xs font-medium text-white hover:bg-red-800 transition-colors"
      >
        Confirm &amp; Record Feedback
      </button>
    </section>
  );
}

interface WhyFooterActionsProps {
  proposal: ProposalItem;
  med?: Medicine;
  targetFac?: Facility;
  donorFac?: Facility;
  editedQty: number;
  showRejectForm: RejectMode | null;
  onChangeEditedQty: (v: number) => void;
  onAcknowledge: (proposal: ProposalItem) => void;
  onApprove: (proposal: ProposalItem, editedQty?: number, fastTrack?: boolean) => void;
  onDispatch: (proposal: ProposalItem) => void;
  onConfirmReceipt: (proposal: ProposalItem) => void;
  onOpenRejectForm: (mode: RejectMode) => void;
  onClose: () => void;
}

export function WhyFooterActions({
  proposal,
  med,
  targetFac,
  donorFac,
  editedQty,
  showRejectForm,
  onChangeEditedQty,
  onAcknowledge,
  onApprove,
  onDispatch,
  onConfirmReceipt,
  onOpenRejectForm,
  onClose,
}: WhyFooterActionsProps) {
  return (
    <div className="border-t border-slate-200 bg-slate-50 px-6 py-4">
      {proposal.type !== 'verify_count' &&
        (proposal.status === 'proposed' || proposal.status === 'acknowledged') && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="edit-qty" className="text-xs font-medium text-slate-700">
                Qty (Pack {med?.packSize || 1}):
              </label>
              <input
                id="edit-qty"
                type="number"
                min={med?.packSize || 1}
                step={med?.packSize || 1}
                value={editedQty}
                onChange={(e) => onChangeEditedQty(Number(e.target.value))}
                className="w-20 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <span className="font-mono text-xs tabular-nums text-emerald-700">
                Est. saving {formatInrExact(proposal.savingsInr)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {proposal.status === 'proposed' && (
                <button
                  type="button"
                  onClick={() => onAcknowledge(proposal)}
                  className="whitespace-nowrap rounded-md border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-medium text-teal-900 hover:bg-teal-100 transition-colors"
                >
                  Acknowledge
                </button>
              )}
              <button
                type="button"
                aria-expanded={showRejectForm === 'wrong_alert'}
                onClick={() => onOpenRejectForm('wrong_alert')}
                className="whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
              >
                Wrong Alert
              </button>
              <button
                type="button"
                aria-expanded={showRejectForm === 'snoozed'}
                onClick={() => onOpenRejectForm('snoozed')}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                Snooze
              </button>
              <button
                type="button"
                aria-expanded={showRejectForm === 'rejected'}
                onClick={() => onOpenRejectForm('rejected')}
                className="whitespace-nowrap rounded-md border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 transition-colors"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={() => onApprove(proposal, editedQty, proposal.fastTrackEligible)}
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
            type="button"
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
            In transit ({proposal.routeWindow}). Confirm receipt at {targetFac?.shortName} or report
            discrepancy.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-expanded={showRejectForm === 'discrepancy'}
              onClick={() => onOpenRejectForm('discrepancy')}
              className="whitespace-nowrap rounded-md border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 transition-colors"
            >
              Report Discrepancy
            </button>
            <button
              type="button"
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
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}
