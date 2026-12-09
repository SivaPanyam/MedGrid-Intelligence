import { AlertTriangle, CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import type { Medicine, ProposalItem } from '../../types/supply';

interface WhyEvidencePanelProps {
  proposal: ProposalItem;
  med?: Medicine;
}

export function WhyEvidencePanel({ proposal, med }: WhyEvidencePanelProps) {
  return (
    <>
      {/* Deterministic Explainability Grid */}
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-slate-900">
          Deterministic Trace &amp; Reason Codes
        </h3>

        <dl className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white text-sm">
          <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
            <dt className="text-xs font-medium text-slate-600">Why</dt>
            <dd className="sm:col-span-2 text-slate-800">{proposal.whySummary}</dd>
          </div>
          <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
            <dt className="text-xs font-medium text-slate-600">Who is affected</dt>
            <dd className="sm:col-span-2 text-slate-800">{proposal.whoAffected}</dd>
          </div>
          <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
            <dt className="text-xs font-medium text-slate-600">Recommended action</dt>
            <dd className="sm:col-span-2 text-slate-800">{proposal.recommendedActionText}</dd>
          </div>
          <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
            <dt className="text-xs font-medium text-slate-600">Confidence</dt>
            <dd className="sm:col-span-2 font-mono text-xs tabular-nums text-slate-700">
              Data Quality {proposal.dataConfidencePct}% · {proposal.forecastConfidenceLabel}
            </dd>
          </div>
          <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
            <dt className="text-xs font-medium text-red-700">What if no action</dt>
            <dd className="sm:col-span-2 text-red-800">{proposal.noActionOutcome}</dd>
          </div>
          <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
            <dt className="text-xs font-medium text-slate-600">Approver &amp; SLA</dt>
            <dd className="sm:col-span-2 text-xs text-slate-700">
              <span className="font-medium text-slate-900">{proposal.approverName}</span> (
              {proposal.approverRole}) ·{' '}
              <span className="font-mono tabular-nums">{proposal.slaLabel}</span>
            </dd>
          </div>
          <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
            <dt className="text-xs font-medium text-slate-600">Traceable codes</dt>
            <dd className="sm:col-span-2 font-mono text-[11px] text-slate-600">
              {proposal.reasonCodes.join(' · ')}
            </dd>
          </div>
        </dl>
      </section>

      {/* Donor Impact Preview */}
      {proposal.donorPreview && (
        <section className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Donor Protection &amp; Impact Preview ({proposal.donorPreview.donorName})
            </h3>
            <span className="font-mono text-xs font-medium tabular-nums text-emerald-700">
              +{proposal.donorPreview.creditsEarned} Transfer Credits
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-md border border-slate-200 bg-white p-3">
              <p className="text-[11px] text-slate-600">Cover Before</p>
              <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-slate-900">
                {proposal.donorPreview.beforeDaysOfCover}d
              </p>
              <p className="font-mono text-[11px] tabular-nums text-slate-600">
                {proposal.donorPreview.beforeUnits} units
              </p>
            </div>
            <div className="rounded-md border border-slate-200 bg-white p-3">
              <p className="text-[11px] text-slate-600">Cover After</p>
              <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-teal-800">
                {proposal.donorPreview.afterDaysOfCover}d
              </p>
              <p className="font-mono text-[11px] tabular-nums text-slate-600">
                {proposal.donorPreview.afterUnits} units
              </p>
            </div>
            <div className="rounded-md border border-slate-200 bg-white p-3">
              <p className="text-[11px] text-slate-600">If +50% Spike</p>
              <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-slate-900">
                {proposal.donorPreview.afterCoverUnderSpikeDays}d
              </p>
              <p className="font-mono text-[11px] tabular-nums text-slate-600">
                @ {proposal.donorPreview.spikeDemandDaily}/day
              </p>
            </div>
            <div className="rounded-md border border-slate-200 bg-white p-3">
              <p className="text-[11px] text-slate-600">Safety Lock &amp; Target</p>
              <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-emerald-700">
                {proposal.donorPreview.safetyLockPassed ? 'Protected' : 'Check'}
              </p>
              <p className="font-mono text-[11px] tabular-nums text-slate-600">
                Lock {proposal.donorPreview.hardLockMinUnits}u (
                {proposal.donorPreview.safetyStockUnits}u+
                {proposal.donorPreview.transitDemandUnits}u) · Target{' '}
                {proposal.donorPreview.targetUnits}u ({proposal.donorPreview.targetDays}d)
              </p>
            </div>
          </div>
          {proposal.savingsFormula && (
            <p className="text-[11px] font-mono text-slate-600">
              Savings ₹{proposal.savingsInr.toLocaleString('en-IN')} · Formula:{' '}
              {proposal.savingsFormula}
            </p>
          )}
        </section>
      )}

      {proposal.substitutes && proposal.substitutes.length > 0 && (
        <section className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 space-y-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-900">
            <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
            Clinician-Approved Therapeutic Alternatives (Early Doctor Alert)
          </h3>
          <p className="text-xs text-amber-900">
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
            <div key={idx} className="flex items-start justify-between gap-4 px-4 py-2.5 text-xs">
              <div className="flex items-start gap-2">
                {c.passed ? (
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                )}
                <div>
                  <p className="font-medium text-slate-900">{c.label}</p>
                  <p className="text-slate-600">{c.detail}</p>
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
    </>
  );
}
