import { useMemo, useState } from 'react';
import { ArrowRight, ChevronRight, Search } from 'lucide-react';
import type { EngineResult } from '../engine/supplyEngine';
import type { Facility, ForecastOutput, Medicine, ProposalItem } from '../types/supply';
import { formatInr, formatInrExact } from '../utils/format';

interface OverviewViewProps {
  facilities: Facility[];
  medicines: Medicine[];
  engine: EngineResult;
  onSelectProposal: (proposal: ProposalItem) => void;
  onInspectForecast: (facilityId: string, medicineId: string) => void;
  highlightSection?: 'heatmap' | 'top5' | null;
}

export function OverviewView({
  facilities,
  medicines,
  engine,
  onSelectProposal,
  onInspectForecast,
  highlightSection,
}: OverviewViewProps) {
  const [queueTab, setQueueTab] = useState<'top5' | 'backlog'>('top5');
  const [backlogSearch, setBacklogSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | 1 | 2 | 3>('all');
  const [heatmapSearch, setHeatmapSearch] = useState('');

  const criticalCount = useMemo(
    () => engine.forecasts.filter((f) => f.riskStatus === 'critical').length,
    [engine.forecasts]
  );

  const totalExpiryRiskValue = useMemo(
    () => engine.expiryWatchlist.reduce((sum, item) => sum + item.atRiskValueInr, 0),
    [engine.expiryWatchlist]
  );

  const totalExpiryRiskUnits = useMemo(
    () => engine.expiryWatchlist.reduce((sum, item) => sum + item.atRiskUnits, 0),
    [engine.expiryWatchlist]
  );

  const pendingApprovals = useMemo(
    () => engine.proposals.filter((p) => p.status === 'proposed').length,
    [engine.proposals]
  );

  const activeSavingsPotential = useMemo(
    () =>
      engine.proposals
        .filter((p) => p.status !== 'rejected')
        .reduce((sum, p) => sum + p.savingsInr, 0),
    [engine.proposals]
  );

  const filteredBacklog = useMemo(() => {
    const q = backlogSearch.trim().toLowerCase();
    if (!q) return engine.backlogActions;
    return engine.backlogActions.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q) ||
        p.type.toLowerCase().includes(q)
    );
  }, [engine.backlogActions, backlogSearch]);

  const filteredMedicines = useMemo(() => {
    const q = heatmapSearch.trim().toLowerCase();
    return medicines.filter((m) => {
      if (tierFilter !== 'all' && m.tier !== tierFilter) return false;
      if (q && !m.name.toLowerCase().includes(q) && !m.genericName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [medicines, tierFilter, heatmapSearch]);

  const getCellStyle = (fo: ForecastOutput) => {
    if (fo.riskStatus === 'low_confidence') {
      return {
        bg: 'bg-slate-100 hover:bg-slate-200/80 border-slate-300',
        text: 'text-slate-700',
        label: 'Verify',
      };
    }
    if (fo.riskStatus === 'critical') {
      return {
        bg: 'bg-red-50 hover:bg-red-100 border-red-200',
        text: 'text-red-700',
        label: 'Critical',
      };
    }
    if (fo.expiryRiskUnits > 0) {
      return {
        bg: 'bg-amber-50 hover:bg-amber-100 border-amber-200',
        text: 'text-amber-800',
        label: `${fo.expiryRiskUnits}u Exp`,
      };
    }
    if (fo.riskStatus === 'warning') {
      return {
        bg: 'bg-amber-50/70 hover:bg-amber-100/80 border-amber-200',
        text: 'text-amber-800',
        label: 'Low',
      };
    }
    if (fo.riskStatus === 'overstock') {
      return {
        bg: 'bg-sky-50 hover:bg-sky-100 border-sky-200',
        text: 'text-sky-800',
        label: 'Overstock',
      };
    }
    return {
      bg: 'bg-emerald-50/60 hover:bg-emerald-100/70 border-emerald-200/80',
      text: 'text-emerald-800',
      label: 'Healthy',
    };
  };

  const handleCellClick = (facilityId: string, medicineId: string) => {
    const matchingProp = engine.proposals.find(
      (p) =>
        p.medicineId === medicineId &&
        (p.targetFacilityId === facilityId || p.donorFacilityId === facilityId) &&
        p.status === 'proposed'
    );
    if (matchingProp) {
      onSelectProposal(matchingProp);
    } else {
      onInspectForecast(facilityId, medicineId);
    }
  };

  return (
    <div className="space-y-6">
      {/* Executive Summary Metric Strip (Single-Elevation, Hairline Borders, Tabular Numerals) */}
      <section className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Critical Stockout Alerts</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-red-700">
            {criticalCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Facility-medicine pairs below P90 lead time</p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">FEFO Expiry Value at Risk</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-amber-700">
            {formatInr(totalExpiryRiskValue)}
          </p>
          <p className="mt-1 font-mono text-xs tabular-nums text-slate-500">
            {totalExpiryRiskUnits} units across {engine.expiryWatchlist.length} batches
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Pending Human Approvals</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {pendingApprovals}
          </p>
          <p className="mt-1 text-xs text-slate-500">Capped to Daily Top-5 focus · SLA-governed</p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Active Cycle Savings Potential</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-teal-800">
            {formatInrExact(activeSavingsPotential)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Avoided expiry + off-contract premiums</p>
        </div>
      </section>

      {/* Daily Top-5 Action List (Anti-Alert-Fatigue Priority Queue) */}
      <section
        className={`rounded-lg border bg-white transition-colors ${
          highlightSection === 'top5' ? 'border-teal-600 ring-2 ring-teal-100' : 'border-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Daily Top-5 Action Queue</h2>
            <p className="text-xs text-slate-500">
              Ranked by criticality tier × urgency × clinical impact × data confidence. Remaining
              items sit in searchable backlog.
            </p>
          </div>

          <div
            className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-1"
            role="group"
            aria-label="Action queue view filter"
          >
            <button
              type="button"
              aria-pressed={queueTab === 'top5'}
              onClick={() => setQueueTab('top5')}
              className={`whitespace-nowrap rounded px-3 py-1 text-xs font-medium transition-colors ${
                queueTab === 'top5'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Daily Top-5 ({engine.top5Actions.length})
            </button>
            <button
              type="button"
              aria-pressed={queueTab === 'backlog'}
              onClick={() => setQueueTab('backlog')}
              className={`whitespace-nowrap rounded px-3 py-1 text-xs font-medium transition-colors ${
                queueTab === 'backlog'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Backlog & Processed ({engine.backlogActions.length})
            </button>
          </div>
        </div>

        {queueTab === 'backlog' && (
          <div className="border-b border-slate-200 bg-slate-50/60 px-5 py-2.5">
            <div className="relative max-w-sm">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
              />
              <input
                type="text"
                aria-label="Search backlog by medicine, facility, or type"
                value={backlogSearch}
                onChange={(e) => setBacklogSearch(e.target.value)}
                placeholder="Search backlog by medicine, facility, or type..."
                className="w-full rounded-md border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>
        )}

        <div className="divide-y divide-slate-200">
          {(queueTab === 'top5' ? engine.top5Actions : filteredBacklog).map((prop, index) => {
            const tierText =
              prop.tier === 1
                ? 'text-red-700 font-semibold'
                : prop.tier === 2
                  ? 'text-amber-700 font-medium'
                  : 'text-slate-600';

            const typeLabel =
              prop.type === 'transfer'
                ? 'Redistribution'
                : prop.type === 'procurement'
                  ? 'Residual Purchase'
                  : 'Verify Count';

            return (
              <div
                key={prop.id}
                onClick={() => onSelectProposal(prop)}
                className="group flex cursor-pointer flex-col gap-3 px-5 py-4 hover:bg-slate-50/80 transition-colors lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="flex items-start gap-4 min-w-0">
                  <span className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-600 w-5 shrink-0">
                    {queueTab === 'top5' ? `0${index + 1}` : '—'}
                  </span>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className={tierText}>Tier {prop.tier}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700">{typeLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{prop.slaLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {prop.dataConfidencePct}% confidence
                      </span>
                      {prop.slaEscalated && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-red-700">ESCALATED TO CMO</span>
                        </>
                      )}
                      {prop.status !== 'proposed' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium capitalize text-teal-800">
                            {prop.status}
                          </span>
                        </>
                      )}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 group-hover:text-teal-800 transition-colors">
                      {prop.title}
                    </h3>
                    <p className="text-xs text-slate-600 line-clamp-1">
                      {prop.subtitle} — {prop.whySummary}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-5 pl-9 lg:justify-end lg:pl-0 shrink-0">
                  <div className="text-right">
                    <p className="font-mono text-xs font-semibold tabular-nums text-slate-900">
                      Score {prop.priorityScore}
                    </p>
                    <p className="font-mono text-[11px] tabular-nums text-emerald-700">
                      Saves {formatInrExact(prop.savingsInr)}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Inspect Why for ${prop.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectProposal(prop);
                    }}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 group-hover:border-teal-700 group-hover:bg-teal-700 group-hover:text-white transition-colors"
                  >
                    Inspect Why
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}

          {(queueTab === 'top5' ? engine.top5Actions : filteredBacklog).length === 0 && (
            <div className="px-5 py-10 text-center text-sm text-slate-500">
              {queueTab === 'top5'
                ? 'All Top-5 priority actions have been reviewed for this cycle.'
                : 'No backlog items match your search query.'}
            </div>
          )}
        </div>
      </section>

      {/* Network Heatmap (Facility × Medicine Matrix colored by Days of Cover) */}
      <section
        className={`rounded-lg border bg-white transition-colors ${
          highlightSection === 'heatmap'
            ? 'border-teal-600 ring-2 ring-teal-100'
            : 'border-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Network Coverage Heatmap</h2>
            <p className="text-xs text-slate-500">
              Days of usable cover across all 5 facilities. Click any cell to inspect its proposal
              or 30-day stockout timeline.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                aria-label="Filter medicines in network heatmap"
                value={heatmapSearch}
                onChange={(e) => setHeatmapSearch(e.target.value)}
                placeholder="Filter medicine..."
                className="w-44 rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div
              className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-1"
              role="group"
              aria-label="Filter heatmap by clinical criticality tier"
            >
              {(['all', 1, 2, 3] as const).map((tier) => (
                <button
                  key={String(tier)}
                  type="button"
                  aria-pressed={tierFilter === tier}
                  onClick={() => setTierFilter(tier)}
                  className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    tierFilter === tier
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tier === 'all' ? 'All Tiers' : `Tier ${tier}`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Clean Unboxed Legend */}
        <div className="flex flex-wrap items-center gap-4 border-b border-slate-200 bg-slate-50/50 px-5 py-2 text-[11px] text-slate-600">
          <span className="font-medium text-red-700">Red: Critical (&lt; P90 Lead Time)</span>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-amber-800">Amber: Low Cover or Expiry Risk</span>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-emerald-800">Green: Healthy (17–44d)</span>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-sky-800">Blue: Overstock (≥ 45d)</span>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-slate-700">
            Slate: Low Confidence (&lt; 70% · Verify Count)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-600">
                <th scope="col" className="sticky left-0 z-10 bg-slate-50 px-4 py-3 font-medium">
                  Medicine &amp; Tier
                </th>
                {facilities.map((fac) => (
                  <th scope="col" key={fac.id} className="px-3 py-3 font-medium whitespace-nowrap">
                    <div className="text-slate-900">Facility {fac.code}</div>
                    <div className="text-[11px] font-normal text-slate-600">
                      {fac.shortName.split('·')[1]?.trim()}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredMedicines.map((med) => (
                <tr key={med.id} className="hover:bg-slate-50/40">
                  <td className="sticky left-0 z-10 bg-white px-4 py-2.5 align-middle border-r border-slate-100">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-900 whitespace-nowrap">
                        {med.name}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 whitespace-nowrap">
                      Tier {med.tier} · Pack {med.packSize}
                      {med.coldChain ? ' · Cold-chain' : ''}
                      {med.controlled ? ' · Controlled' : ''}
                      {!med.shareable ? ' · Non-shareable' : ''}
                    </div>
                  </td>

                  {facilities.map((fac) => {
                    const fo = engine.forecastMap[`${fac.id}:${med.id}`];
                    if (!fo) return <td key={fac.id} className="px-3 py-2" />;
                    const st = getCellStyle(fo);

                    return (
                      <td key={fac.id} className="px-2 py-2 align-middle">
                        <button
                          onClick={() => handleCellClick(fac.id, med.id)}
                          className={`flex w-full min-w-[118px] flex-col rounded border px-2.5 py-1.5 text-left transition-colors ${st.bg}`}
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${st.text}`}
                            >
                              {fo.daysOfCover}d
                            </span>
                            <span className={`text-[10px] font-medium ${st.text}`}>{st.label}</span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] tabular-nums text-slate-500">
                            <span>{fo.usableStock}u</span>
                            <span>{fo.expectedDailyDemand}/d</span>
                          </div>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 text-xs text-slate-500">
          <span>
            Showing {filteredMedicines.length} of {medicines.length} medicines across{' '}
            {facilities.length} facilities.
          </span>
          <button
            onClick={() => onInspectForecast('fac-a', 'med-x')}
            className="inline-flex items-center gap-1 font-medium text-teal-700 hover:text-teal-900"
          >
            Inspect Medicine X Timeline & Sensitivity
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>
    </div>
  );
}
