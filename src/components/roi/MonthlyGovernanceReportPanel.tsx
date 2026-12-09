import { RefreshCw, Sparkles } from 'lucide-react';
import type { EngineResult } from '../../engine/supplyEngine';
import type { Facility, Medicine, MonthlyReportAIResponse } from '../../types/supply';

interface PublicAvailabilityPortalProps {
  facilities: Facility[];
  medicines: Medicine[];
  engine: EngineResult;
}

export function PublicAvailabilityPortal({
  facilities,
  medicines,
  engine,
}: PublicAvailabilityPortalProps) {
  return (
    <section className="rounded-lg border border-teal-200 bg-white overflow-hidden">
      <div className="border-b border-teal-200 bg-teal-50/60 px-5 py-4">
        <h3 className="text-sm font-semibold text-teal-950">
          Public Essential Medicine Availability &amp; Shortage-Incident Log (Anonymised)
        </h3>
        <p className="text-xs text-teal-800">
          Transparency portal for citizens and patient advocacy groups. Displays aggregate facility
          availability status only — zero patient records or internal financial pricing.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th scope="col" className="px-4 py-3 font-medium">
                Essential Medicine
              </th>
              <th scope="col" className="px-3 py-3 font-medium">
                Clinical Tier
              </th>
              {facilities.map((f) => (
                <th scope="col" key={f.id} className="px-3 py-3 font-medium whitespace-nowrap">
                  {f.shortName}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {medicines
              .filter((m) => m.tier <= 2)
              .map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{m.name}</td>
                  <td className="px-3 py-2.5 text-slate-600">Tier {m.tier}</td>
                  {facilities.map((f) => {
                    const fo = engine.forecastMap[`${f.id}:${m.id}`];
                    const status =
                      !fo || fo.riskStatus === 'low_confidence'
                        ? { label: 'Count Pending', cls: 'text-slate-600' }
                        : fo.riskStatus === 'critical'
                          ? { label: 'Low · Restock Active', cls: 'text-red-700 font-semibold' }
                          : { label: 'Available', cls: 'text-emerald-700 font-medium' };
                    return (
                      <td key={f.id} className={`px-3 py-2.5 whitespace-nowrap ${status.cls}`}>
                        {status.label}
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

interface MonthlyGovernanceReportPanelProps {
  reportAI: MonthlyReportAIResponse | null;
  reportLoading: boolean;
  reportError: string | null;
  onGenerate: () => void;
}

export function MonthlyGovernanceReportPanel({
  reportAI,
  reportLoading,
  reportError,
  onGenerate,
}: MonthlyGovernanceReportPanelProps) {
  return (
    <section className="rounded-lg border border-teal-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Sparkles className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Auto-Generated Monthly Pharmacy Committee &amp; District Executive Brief
          </h3>
          <p className="text-xs text-slate-600">
            Synthesizes live district stockout risk, expiry wastage, and ₹ ROI numbers into a
            committee-ready summary.
          </p>
        </div>
        <button
          type="button"
          onClick={onGenerate}
          disabled={reportLoading}
          className="no-print inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${reportLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {reportAI ? 'Regenerate Brief' : 'Draft Monthly Brief with Gemini'}
        </button>
      </div>

      {reportLoading && (
        <div className="space-y-2 animate-pulse" aria-busy="true">
          <div className="h-4 w-3/4 rounded bg-teal-100" />
          <div className="h-3.5 w-full rounded bg-slate-100" />
          <div className="h-3.5 w-2/3 rounded bg-slate-100" />
        </div>
      )}

      {reportError && (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          <strong>Monthly brief error:</strong> {reportError}
        </div>
      )}

      {reportAI && !reportLoading && (
        <div className="space-y-4 border-t border-slate-200 pt-4 text-sm text-slate-700">
          <div className="text-[11px] font-mono text-teal-800">
            Source: {reportAI.source === 'AI-written' ? 'AI-written (Verified)' : 'Template'}
            {reportAI.model ? ` · ${reportAI.model}` : ''}
          </div>
          <p className="leading-relaxed text-slate-800">{reportAI.executiveSummary}</p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
            <div className="rounded-md border border-emerald-200 bg-emerald-50/40 p-3.5">
              <p className="font-semibold text-emerald-900">Key Wins This Period</p>
              <ul className="mt-2 list-disc pl-4 space-y-1 text-slate-700">
                {reportAI.keyWins.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-md border border-amber-200 bg-amber-50/40 p-3.5">
              <p className="font-semibold text-amber-900">Persistent Risks</p>
              <ul className="mt-2 list-disc pl-4 space-y-1 text-slate-700">
                {reportAI.persistentRisks.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
              <p className="font-semibold text-slate-900">Pharmacy Committee Actions</p>
              <ul className="mt-2 list-disc pl-4 space-y-1 text-slate-700">
                {reportAI.committeeActions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
