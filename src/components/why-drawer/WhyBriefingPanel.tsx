import { Check, RefreshCw, Sparkles } from 'lucide-react';
import type { WhyBriefingResponse } from '../../types/supply';

interface WhyBriefingPanelProps {
  roleLabel: string;
  briefing: WhyBriefingResponse | null;
  loading: boolean;
  error: string | null;
  onGenerate: () => void;
}

export function WhyBriefingPanel({
  roleLabel,
  briefing,
  loading,
  error,
  onGenerate,
}: WhyBriefingPanelProps) {
  return (
    <section className="rounded-lg border border-teal-200 bg-teal-50/40 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Sparkles className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Plain-Language Decision Briefing
          </h3>
          <p className="text-xs text-slate-600">
            Translates deterministic reason codes for {roleLabel} without modifying calculated
            quantities.
          </p>
        </div>
        <button
          type="button"
          onClick={onGenerate}
          disabled={loading}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {briefing ? 'Refresh Briefing' : 'Generate AI Briefing'}
        </button>
      </div>

      {loading && (
        <div className="space-y-2 pt-1 animate-pulse" aria-busy="true">
          <div className="h-4 w-3/4 rounded bg-teal-100" />
          <div className="h-3.5 w-full rounded bg-teal-100/70" />
          <div className="h-3.5 w-5/6 rounded bg-teal-100/70" />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          <span className="font-semibold">AI Briefing unavailable:</span> {error} Deterministic
          calculations below remain fully auditable.
        </div>
      )}

      {briefing && !loading && (
        <div className="space-y-3 border-t border-teal-200/70 pt-3 text-sm text-slate-700">
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-teal-800">
            <span>
              Source: {briefing.source === 'AI-written' ? 'AI-written (Verified)' : 'Template'}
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
                    <Check
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
