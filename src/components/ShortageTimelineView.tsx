import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  Flame,
  Layers,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { buildShortageTrajectory, type EngineResult } from '../engine';
import { useDebouncedCallback } from '../hooks/useDebouncedCallback';
import { fetchWhatIfAdvisory } from '../services/aiService';
import { AccessibleChartWrapper } from './AccessibleChartWrapper';
import type {
  Facility,
  Medicine,
  ProposalItem,
  SimulationOverrides,
  WhatIfAdvisoryResponse,
} from '../types/supply';

interface ShortageTimelineViewProps {
  facilities: Facility[];
  medicines: Medicine[];
  engine: EngineResult;
  overrides: SimulationOverrides;
  selectedFacilityId: string;
  selectedMedicineId: string;
  onChangeSelection: (facilityId: string, medicineId: string) => void;
  onUpdateOverrides: (patch: Partial<SimulationOverrides>) => void;
  onSetCustomDemandMultiplier: (facilityId: string, medicineId: string, mult: number) => void;
  onSelectProposal: (proposal: ProposalItem) => void;
}

export function ShortageTimelineView({
  facilities,
  medicines,
  engine,
  overrides,
  selectedFacilityId,
  selectedMedicineId,
  onChangeSelection,
  onUpdateOverrides,
  onSetCustomDemandMultiplier,
  onSelectProposal,
}: ShortageTimelineViewProps) {
  const [question, setQuestion] = useState('');
  const [advisory, setAdvisory] = useState<WhatIfAdvisoryResponse | null>(null);
  const [advisoryLoading, setAdvisoryLoading] = useState(false);
  const [advisoryError, setAdvisoryError] = useState<string | null>(null);

  const forecast = engine.forecastMap[`${selectedFacilityId}:${selectedMedicineId}`];
  const facility = facilities.find((f) => f.id === selectedFacilityId) || facilities[0];
  const medicine = medicines.find((m) => m.id === selectedMedicineId) || medicines[0];

  const matchingProposal = useMemo(
    () =>
      engine.proposals.find(
        (p) =>
          p.medicineId === selectedMedicineId &&
          (p.targetFacilityId === selectedFacilityId ||
            p.consolidatedFacilityIds?.includes(selectedFacilityId)) &&
          p.status !== 'rejected'
      ),
    [engine.proposals, selectedFacilityId, selectedMedicineId]
  );

  const incomingQty =
    matchingProposal && matchingProposal.type === 'transfer' ? matchingProposal.quantity : 0;
  const arrivalDay = 1 + overrides.extraTransitDays;

  const trajectory = useMemo(() => {
    if (!forecast) return [];
    return buildShortageTrajectory(forecast, incomingQty, arrivalDay);
  }, [forecast, incomingQty, arrivalDay]);

  const historicalData = useMemo(() => {
    return forecast?.historyChartPoints ?? [];
  }, [forecast]);

  const historyStats = useMemo(() => {
    const zeroWindows = historicalData.filter((d) => d.dispensed === 0).length;
    const spikeWindows = historicalData.filter((d) => d.isSpike).length;
    const totalDispensed = Math.round(historicalData.reduce((s, d) => s + d.dispensed * 6, 0));
    return { zeroDays: zeroWindows * 6, spikeDays: spikeWindows * 6, totalDispensed };
  }, [historicalData]);

  const currentMult =
    overrides.customDemandMultipliers[`${selectedFacilityId}:${selectedMedicineId}`] ?? 1.0;
  const [localMult, setLocalMult] = useState(currentMult);
  useEffect(() => {
    setLocalMult(currentMult);
  }, [currentMult, selectedFacilityId, selectedMedicineId]);
  const debouncedSetMult = useDebouncedCallback(onSetCustomDemandMultiplier, 120);

  // Related proposals for the selected medicine across the whole network
  const medProposals = useMemo(
    () => engine.proposals.filter((p) => p.medicineId === selectedMedicineId),
    [engine.proposals, selectedMedicineId]
  );

  const handleRunAdvisor = async () => {
    if (!forecast) return;
    setAdvisoryLoading(true);
    setAdvisoryError(null);
    try {
      const scenarioSummary = `${facility.shortName} · ${medicine.name} (Scenario: ${overrides.medicineXScenario}, Y Outbreak: ${
        overrides.medicineYOutbreak ? 'Active' : 'Off'
      }, Extra Transit: +${overrides.extraTransitDays}d)`;

      const res = await fetchWhatIfAdvisory(
        {
          medicineId: selectedMedicineId,
          scenarioSummary,
          overrides,
        },
        question
      );
      setAdvisory(res.advisory);
    } catch (err) {
      setAdvisoryError(
        err instanceof Error ? err.message : 'Unable to reach Gemini What-If Advisor.'
      );
    } finally {
      setAdvisoryLoading(false);
    }
  };

  if (!forecast) return null;

  return (
    <div className="space-y-6">
      {/* Top Scenario & Outbreak Stress Test Controls */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Shortage Timeline, 80% Prediction Interval & What-If Simulator
            </h2>
            <p className="text-xs text-slate-500">
              Stress-test demand spikes, transit delays, and outbreak scenarios to verify how
              transfers, MOQ procurement, and clinician substitutes react.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                onUpdateOverrides({ medicineYOutbreak: !overrides.medicineYOutbreak });
                onChangeSelection('fac-b', 'med-y');
              }}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 py-2 text-xs font-medium transition-colors ${
                overrides.medicineYOutbreak
                  ? 'bg-red-700 text-white hover:bg-red-800'
                  : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
              }`}
            >
              <Flame className="h-3.5 w-3.5" />
              {overrides.medicineYOutbreak
                ? 'Medicine Y Outbreak Active (A: 4.0/day) — Click to Reset'
                : 'Trigger Medicine Y Outbreak Stress Test (A → 4.0/day)'}
            </button>
          </div>
        </div>

        {/* Selectors & Live Sliders */}
        <div className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 md:grid-cols-4">
          <div>
            <label
              htmlFor="timeline-facility-select"
              className="block text-xs font-medium text-slate-600"
            >
              Facility
            </label>
            <select
              id="timeline-facility-select"
              value={selectedFacilityId}
              onChange={(e) => onChangeSelection(e.target.value, selectedMedicineId)}
              className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
            >
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.shortName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="timeline-medicine-select"
              className="block text-xs font-medium text-slate-600"
            >
              Medicine
            </label>
            <select
              id="timeline-medicine-select"
              value={selectedMedicineId}
              onChange={(e) => onChangeSelection(selectedFacilityId, e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
            >
              {medicines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} (Tier {m.tier})
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="demand-slider" className="font-medium text-slate-600">
                Demand Spike Multiplier
              </label>
              <span className="font-mono font-semibold tabular-nums text-teal-800">
                {Math.round(localMult * 100)}% ({forecast.expectedDailyDemand}/d)
              </span>
            </div>
            <input
              id="demand-slider"
              type="range"
              min={0.5}
              max={2.5}
              step={0.1}
              value={localMult}
              onChange={(e) => {
                const next = Number(e.target.value);
                setLocalMult(next);
                debouncedSetMult(selectedFacilityId, selectedMedicineId, next);
              }}
              className="mt-2.5 w-full accent-teal-700"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="transit-delay" className="font-medium text-slate-600">
                Simulated Transit Delay
              </label>
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                +{overrides.extraTransitDays}d (Total {1 + overrides.extraTransitDays}d)
              </span>
            </div>
            <div
              id="transit-delay"
              className="mt-1.5 flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-1"
            >
              {[0, 1, 2].map((d) => (
                <button
                  key={d}
                  onClick={() => onUpdateOverrides({ extraTransitDays: d })}
                  className={`flex-1 rounded py-1 font-mono text-xs font-medium transition-colors ${
                    overrides.extraTransitDays === d
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  +{d}d
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Main Split: 30-Day Prediction Interval Chart + Live Proposal / Forecast Specs */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-2 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {facility.shortName} · {medicine.name}
              </h3>
              <p className="font-mono text-xs tabular-nums text-slate-500">
                {forecast.methodLabel} · 80% PI: {forecast.piLowDaily}–{forecast.piHighDaily}/day ·
                Stockout range: Day {forecast.stockoutDayWorst}–{forecast.stockoutDayBest}
              </p>
            </div>
            <div className="text-right">
              <span
                className={`font-mono text-sm font-semibold tabular-nums ${
                  forecast.riskStatus === 'critical'
                    ? 'text-red-700'
                    : forecast.riskStatus === 'warning'
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                }`}
              >
                {forecast.daysOfCover}d cover ({forecast.usableStock} units)
              </span>
            </div>
          </div>

          <AccessibleChartWrapper
            title={`30-Day Depletion Trajectory for ${facility.shortName} ${medicine.name}`}
            summary={`${forecast.daysOfCover} days cover (${forecast.usableStock} units). Expected demand ${forecast.expectedDailyDemand}/day, 80% prediction interval ${forecast.piLowDaily} to ${forecast.piHighDaily}/day, reorder point ${forecast.reorderPointUnits} units.`}
            columns={[
              { header: 'Day', key: 'dayLabel' },
              { header: 'Expected Stock', key: 'expected' },
              { header: '80% PI Low', key: 'pessimistic' },
              { header: '80% PI High', key: 'optimistic' },
              ...(incomingQty > 0 ? [{ header: 'With Transfer', key: 'withTransfer' }] : []),
            ]}
            rows={trajectory.map((pt) => ({
              dayLabel: pt.dayLabel,
              expected: pt.expected,
              pessimistic: pt.pessimistic,
              optimistic: pt.optimistic,
              withTransfer: pt.withTransfer,
            }))}
          >
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={trajectory}
                  margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="dayLabel" tick={{ fontSize: 11, fill: '#64748B' }} interval={4} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} width={42} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#CBD5E1',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="optimistic"
                    name="80% PI Upper (Low Demand)"
                    stroke="none"
                    fill="#CCFBF1"
                    fillOpacity={0.5}
                  />
                  <Area
                    type="monotone"
                    dataKey="pessimistic"
                    name="80% PI Lower (High Demand)"
                    stroke="#94A3B8"
                    strokeDasharray="2 2"
                    fill="#FFFFFF"
                    fillOpacity={0.75}
                  />
                  <ReferenceLine
                    y={forecast.reorderPointUnits}
                    stroke="#D97706"
                    strokeDasharray="4 4"
                    label={{
                      value: `ROP (${forecast.reorderPointUnits}u)`,
                      position: 'insideTopRight',
                      fill: '#B45309',
                      fontSize: 10,
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="expected"
                    name="No-Action Trajectory"
                    stroke={forecast.riskStatus === 'critical' ? '#DC2626' : '#0F172A'}
                    strokeWidth={2.2}
                    dot={false}
                  />
                  {incomingQty > 0 && (
                    <Line
                      type="monotone"
                      dataKey="withTransfer"
                      name={`With +${incomingQty}u Transfer (D+${arrivalDay})`}
                      stroke="#0F766E"
                      strokeWidth={2.2}
                      strokeDasharray="6 3"
                      dot={false}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </AccessibleChartWrapper>

          <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-[11px] text-slate-600">
            <span className="font-medium text-red-700">Solid Line: Expected No-Action Stock</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-teal-800">Shaded Band: 80% Prediction Interval</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-teal-700">Dashed Teal: Post-Transfer Recovery</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-amber-700">
              Dashed Amber: P90 Reorder Point ({forecast.reorderPointUnits}u)
            </span>
          </div>
        </section>

        {/* Active Deterministic Network Recommendations for This Medicine */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Activity className="h-4 w-4 text-teal-700" />
              Live Engine Output ·{' '}
              {medicine.demoCode ? `Med ${medicine.demoCode}` : medicine.genericName}
            </h3>

            <dl className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                <dt className="text-slate-500">Target Cover (14+3d)</dt>
                <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
                  {forecast.targetUnits} units
                </dd>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                <dt className="text-slate-500">P90 Lead Time</dt>
                <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
                  {forecast.leadTimeP90} days
                </dd>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                <dt className="text-slate-500">Data Confidence</dt>
                <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
                  {forecast.dataConfidencePct}%
                </dd>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                <dt className="text-slate-500">Forecast WAPE</dt>
                <dd className="mt-0.5 font-mono font-semibold tabular-nums text-emerald-700">
                  {forecast.wapeModelPct}% (vs {forecast.wapeBaselinePct}%)
                </dd>
              </div>
            </dl>

            <div className="space-y-2 pt-2">
              <p className="text-xs font-medium text-slate-500">
                Network Actions for {medicine.name} ({medProposals.length})
              </p>
              {medProposals.length === 0 ? (
                <p className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                  All facilities are balanced for this medicine under current demand assumptions.
                </p>
              ) : (
                <div className="space-y-2">
                  {medProposals.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => onSelectProposal(p)}
                      className="w-full rounded-md border border-slate-200 bg-white p-3 text-left hover:border-teal-600 hover:bg-teal-50/30 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="font-semibold text-teal-800 capitalize">
                          {p.type.replace('_', ' ')}
                        </span>
                        <span className="font-mono tabular-nums capitalize">{p.status}</span>
                      </div>
                      <p className="mt-0.5 text-xs font-semibold text-slate-900">{p.title}</p>
                      <p className="mt-0.5 text-[11px] text-slate-600 line-clamp-2">{p.subtitle}</p>
                      {p.substitutes && p.substitutes.length > 0 && (
                        <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-800">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          Clinician substitute alert active
                        </p>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* 180-Day Historical Consumption, Croston/Seasonality Backtest & 4-Level Forecast Ladder (Section 7.2) */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Layers className="h-4 w-4 text-teal-700" />
              180-Day Historical Consumption & 4-Level Forecast Ladder Backtest
            </h3>
            <p className="text-xs text-slate-500">
              Rolling 180-day aggregate dispensing vs. Naive Baseline and active MedGrid model
              (models auto-demote unless beating baseline WAPE by ≥ 15%).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums text-slate-600">
            <span>
              Total 180d: <strong className="text-slate-900">{historyStats.totalDispensed}u</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Zero-demand days: <strong className="text-slate-900">{historyStats.zeroDays}d</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Outbreak/spike days:{' '}
              <strong className="text-amber-800">{historyStats.spikeDays}d</strong>
            </span>
          </div>
        </div>

        {/* 4-Level Forecast Method Ladder Indicator */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              level: 0 as const,
              name: 'Level 0 · Peer Facility Avg',
              rule: '< 14 days history or new item',
            },
            {
              level: 1 as const,
              name: 'Level 1 · Exp. Smoothing',
              rule: 'Stable demand · WAPE guardrail',
            },
            {
              level: 2 as const,
              name: 'Level 2 · Croston / SBA',
              rule: 'Intermittent (>40% zero days)',
            },
            {
              level: 3 as const,
              name: 'Level 3 · Gradient Boost',
              rule: 'Seasonal / monsoon + outbreak trend',
            },
          ].map((step) => {
            const isActive = forecast.methodLevel === step.level;
            return (
              <div
                key={step.level}
                className={`rounded-md border px-3 py-2 text-xs transition-colors ${
                  isActive
                    ? 'border-teal-600 bg-teal-50/70 text-teal-950'
                    : 'border-slate-200 bg-slate-50/50 text-slate-500'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-semibold ${isActive ? 'text-teal-900' : 'text-slate-700'}`}
                  >
                    {step.name}
                  </span>
                  {isActive && (
                    <span className="font-mono text-[10px] font-semibold text-teal-700">
                      {forecast.modelDemoted ? 'DEMOTED' : 'ACTIVE'}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px]">{step.rule}</p>
              </div>
            );
          })}
        </div>

        {/* 180-Day History Chart */}
        <AccessibleChartWrapper
          title={`180-Day Historical Consumption & Backtest for ${facility.shortName} ${medicine.name}`}
          summary={`Total 180-day dispensed ${historyStats.totalDispensed} units. Active model ${forecast.methodLabel} achieves ${forecast.wapeModelPct}% WAPE vs naive baseline ${forecast.wapeBaselinePct}% WAPE.`}
          columns={[
            { header: 'Period', key: 'dateLabel' },
            { header: 'Actual Dispensed', key: 'dispensed' },
            { header: 'Naive Baseline', key: 'forecastBaseline' },
            { header: 'Active Model', key: 'forecastModel' },
          ]}
          rows={historicalData.map((pt) => ({
            dateLabel: pt.dateLabel,
            dispensed: pt.dispensed,
            forecastBaseline: pt.forecastBaseline,
            forecastModel: pt.forecastModel,
          }))}
        >
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={historicalData}
                margin={{ top: 8, right: 16, left: 0, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="dateLabel" tick={{ fontSize: 10, fill: '#64748B' }} interval={4} />
                <YAxis tick={{ fontSize: 10, fill: '#64748B' }} width={36} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#CBD5E1',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                />
                <Bar
                  dataKey="dispensed"
                  name="Actual Dispensed (units)"
                  fill="#CBD5E1"
                  radius={[2, 2, 0, 0]}
                />
                <Line
                  type="monotone"
                  dataKey="forecastBaseline"
                  name={`Naive Baseline (WAPE ${forecast.wapeBaselinePct}%)`}
                  stroke="#64748B"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="forecastModel"
                  name={`${forecast.methodLabel} (WAPE ${forecast.wapeModelPct}%)`}
                  stroke="#0F766E"
                  strokeWidth={2}
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </AccessibleChartWrapper>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium text-slate-700">Bars: Daily Aggregate Dispensing</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-slate-500">
              Dashed Slate: Naive 7-Day Moving Avg ({forecast.wapeBaselinePct}% WAPE)
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-teal-800">
              Solid Teal: Active Model ({forecast.wapeModelPct}% WAPE)
            </span>
          </div>
          {forecast.modelDemoted && (
            <span className="font-medium text-amber-800">
              Auto-demoted to Level 1 until data quality stabilizes
            </span>
          )}
        </div>
      </section>

      {/* Section 9.2 Interactive Medicine X Sensitivity Matrix + Gemini What-If Advisor */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <SlidersHorizontal className="h-4 w-4 text-teal-700" />
                Medicine X Sensitivity Scenarios (Section 9.2)
              </h3>
              <p className="text-xs text-slate-500">
                Click any scenario row to apply it live. The B → A transfer holds in every scenario;
                size and second action adapt.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="px-4 py-2.5 font-medium">Scenario</th>
                  <th className="px-3 py-2.5 font-medium text-right">A /day</th>
                  <th className="px-3 py-2.5 font-medium text-right">B /day</th>
                  <th className="px-3 py-2.5 font-medium text-right">B → A</th>
                  <th className="px-3 py-2.5 font-medium">B At Risk After</th>
                  <th className="px-4 py-2.5 font-medium">Operational Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {engine.medicineXSensitivity.map((row) => {
                  const isSelected = overrides.medicineXScenario === row.scenarioKey;
                  return (
                    <tr
                      key={row.scenarioKey}
                      onClick={() => {
                        onUpdateOverrides({
                          medicineXScenario: row.scenarioKey,
                          customDemandMultipliers: {},
                        });
                        onChangeSelection('fac-a', 'med-x');
                      }}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-teal-50/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                        {row.label}
                        {isSelected && (
                          <span className="ml-1.5 text-teal-700 font-semibold">(Active)</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {row.aDemand.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {row.bDemand.toFixed(1)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-teal-800">
                        {row.transferBtoA}u
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {row.bAtRiskAfter}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{row.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Live Gemini What-If Scenario Advisor */}
        <section className="rounded-lg border border-teal-200 bg-white p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Sparkles className="h-4 w-4 text-teal-700" />
                  Live Gemini What-If Scenario Advisor
                </h3>
                <p className="text-xs text-slate-500">
                  Ask how this demand spike, outbreak, or transit delay alters transfers, MOQs, and
                  clinical safety.
                </p>
              </div>
              <button
                onClick={handleRunAdvisor}
                disabled={advisoryLoading}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${advisoryLoading ? 'animate-spin' : ''}`} />
                Analyze Scenario
              </button>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleRunAdvisor();
                }}
                placeholder="e.g. What should clinicians and procurement do if transit slips by 2 days?"
                className="flex-1 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
              />
              <button
                onClick={handleRunAdvisor}
                disabled={advisoryLoading}
                aria-label="Send scenario question"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                Ask
              </button>
            </div>

            {advisoryLoading && (
              <div className="space-y-2.5 pt-2 animate-pulse">
                <div className="h-4 w-4/5 rounded bg-teal-100" />
                <div className="h-3.5 w-full rounded bg-slate-100" />
                <div className="h-3.5 w-5/6 rounded bg-slate-100" />
              </div>
            )}

            {advisoryError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
                <strong>Advisor error:</strong> {advisoryError}
              </div>
            )}

            {advisory && !advisoryLoading && (
              <div className="space-y-3 border-t border-slate-200 pt-3 text-xs text-slate-700">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="font-mono">
                    Source:{' '}
                    {advisory.source === 'AI-written' ? 'AI-written (Verified)' : 'Template'}
                    {advisory.model ? ` · ${advisory.model}` : ''}
                  </span>
                </div>
                <p className="text-sm font-medium text-slate-900">{advisory.scenarioAssessment}</p>
                <ul className="space-y-1.5 list-disc pl-4 text-slate-700">
                  {advisory.recommendedAdjustments.map((adj, idx) => (
                    <li key={idx}>{adj}</li>
                  ))}
                </ul>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="rounded-md border border-amber-200 bg-amber-50/50 p-2.5">
                    <p className="font-semibold text-amber-900">Clinical Safety & SLA</p>
                    <p className="mt-0.5 text-amber-900/90">{advisory.clinicalSafetyNote}</p>
                  </div>
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                    <p className="font-semibold text-slate-900">Procurement Trigger</p>
                    <p className="mt-0.5 text-slate-600">{advisory.procurementTrigger}</p>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  <strong>Confidence caveat:</strong> {advisory.confidenceCaveat}
                </p>
              </div>
            )}

            {!advisory && !advisoryLoading && !advisoryError && (
              <div className="rounded-md border border-slate-200 bg-slate-50/60 p-4 text-xs text-slate-600">
                Click <strong>Analyze Scenario</strong> or ask a custom question to run the live
                Gemini What-If Advisor against the current deterministic forecast for{' '}
                <strong>{facility.shortName}</strong> ({medicine.name}).
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
