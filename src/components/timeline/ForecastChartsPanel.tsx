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
import { Layers } from 'lucide-react';
import type { Facility, ForecastOutput, Medicine } from '../../types/supply';
import { AccessibleChartWrapper } from '../AccessibleChartWrapper';

interface TrajectoryPoint {
  dayLabel: string;
  expected: number;
  pessimistic: number;
  optimistic: number;
  withTransfer?: number;
}

interface ForecastDepletionChartProps {
  facility: Facility;
  medicine: Medicine;
  forecast: ForecastOutput;
  trajectory: TrajectoryPoint[];
  incomingQty: number;
  arrivalDay: number;
}

export function ForecastDepletionChart({
  facility,
  medicine,
  forecast,
  trajectory,
  incomingQty,
  arrivalDay,
}: ForecastDepletionChartProps) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-2 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            {facility.shortName} · {medicine.name}
          </h3>
          <p className="font-mono text-xs tabular-nums text-slate-600">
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
            <ComposedChart data={trajectory} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="dayLabel" tick={{ fontSize: 11, fill: '#475569' }} interval={4} />
              <YAxis tick={{ fontSize: 11, fill: '#475569' }} width={42} />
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
        <span className="font-medium text-amber-800">
          Dashed Amber: P90 Reorder Point ({forecast.reorderPointUnits}u)
        </span>
      </div>
    </section>
  );
}

interface HistoricalBacktestSectionProps {
  facility: Facility;
  medicine: Medicine;
  forecast: ForecastOutput;
  historyStats: { zeroDays: number; spikeDays: number; totalDispensed: number };
}

export function HistoricalBacktestSection({
  facility,
  medicine,
  forecast,
  historyStats,
}: HistoricalBacktestSectionProps) {
  const historicalData = forecast.historyChartPoints ?? [];

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Layers className="h-4 w-4 text-teal-700" aria-hidden="true" />
            180-Day Historical Consumption &amp; 4-Level Forecast Ladder Backtest
          </h3>
          <p className="text-xs text-slate-600">
            Rolling 180-day aggregate dispensing vs. Naive Baseline and active MedGrid model (models
            auto-demote unless beating baseline WAPE by ≥ 15%).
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
                  : 'border-slate-200 bg-slate-50/50 text-slate-600'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`font-semibold ${isActive ? 'text-teal-900' : 'text-slate-700'}`}>
                  {step.name}
                </span>
                {isActive && (
                  <span className="font-mono text-[10px] font-semibold text-teal-800">
                    {forecast.modelDemoted ? 'DEMOTED' : 'ACTIVE'}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px]">{step.rule}</p>
            </div>
          );
        })}
      </div>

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
            <ComposedChart data={historicalData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="dateLabel" tick={{ fontSize: 10, fill: '#475569' }} interval={4} />
              <YAxis tick={{ fontSize: 10, fill: '#475569' }} width={36} />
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
          <span className="font-medium text-slate-600">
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
  );
}
