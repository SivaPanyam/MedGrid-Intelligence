import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, Flame } from 'lucide-react';
import { buildShortageTrajectory, type EngineResult } from '../engine';
import { useDebouncedCallback } from '../hooks/useDebouncedCallback';
import { fetchWhatIfAdvisory } from '../services/aiService';
import type {
  Facility,
  Medicine,
  ProposalItem,
  SimulationOverrides,
  WhatIfAdvisoryResponse,
} from '../types/supply';
import { ForecastDepletionChart, HistoricalBacktestSection } from './timeline/ForecastChartsPanel';
import { WhatIfScenarioPanel } from './timeline/WhatIfScenarioPanel';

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

  const historyStats = useMemo(() => {
    const historicalData = forecast?.historyChartPoints ?? [];
    const zeroWindows = historicalData.filter((d) => d.dispensed === 0).length;
    const spikeWindows = historicalData.filter((d) => d.isSpike).length;
    const totalDispensed = Math.round(historicalData.reduce((s, d) => s + d.dispensed * 6, 0));
    return { zeroDays: zeroWindows * 6, spikeDays: spikeWindows * 6, totalDispensed };
  }, [forecast]);

  const currentMult =
    overrides.customDemandMultipliers[`${selectedFacilityId}:${selectedMedicineId}`] ?? 1.0;
  const [localMult, setLocalMult] = useState(currentMult);
  useEffect(() => {
    setLocalMult(currentMult);
  }, [currentMult, selectedFacilityId, selectedMedicineId]);
  const debouncedSetMult = useDebouncedCallback(onSetCustomDemandMultiplier, 120);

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
              Shortage Timeline, 80% Prediction Interval &amp; What-If Simulator
            </h2>
            <p className="text-xs text-slate-600">
              Stress-test demand spikes, transit delays, and outbreak scenarios to verify how
              transfers, MOQ procurement, and clinician substitutes react.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={overrides.medicineYOutbreak}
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
              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              {overrides.medicineYOutbreak
                ? 'Medicine Y Outbreak Active (A: 4.0/day) — Click to Reset'
                : 'Trigger Medicine Y Outbreak Stress Test (A → 4.0/day)'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 md:grid-cols-4">
          <div>
            <label
              htmlFor="timeline-facility-select"
              className="block text-xs font-medium text-slate-700"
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
              className="block text-xs font-medium text-slate-700"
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
              <label htmlFor="demand-slider" className="font-medium text-slate-700">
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
              <span id="transit-delay-label" className="font-medium text-slate-700">
                Simulated Transit Delay
              </span>
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                +{overrides.extraTransitDays}d (Total {1 + overrides.extraTransitDays}d)
              </span>
            </div>
            <div
              role="group"
              aria-labelledby="transit-delay-label"
              className="mt-1.5 flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-1"
            >
              {[0, 1, 2].map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={overrides.extraTransitDays === d}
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

      {/* Main Split: 30-Day Chart + Live Proposal / Forecast Specs */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <ForecastDepletionChart
          facility={facility}
          medicine={medicine}
          forecast={forecast}
          trajectory={trajectory}
          incomingQty={incomingQty}
          arrivalDay={arrivalDay}
        />

        <section className="rounded-lg border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Activity className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Live Engine Output ·{' '}
              {medicine.demoCode ? `Med ${medicine.demoCode}` : medicine.genericName}
            </h3>

            <dl className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                <dt className="text-slate-600">Target Cover (14+3d)</dt>
                <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
                  {forecast.targetUnits} units
                </dd>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                <dt className="text-slate-600">P90 Lead Time</dt>
                <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
                  {forecast.leadTimeP90} days
                </dd>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                <dt className="text-slate-600">Data Confidence</dt>
                <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
                  {forecast.dataConfidencePct}%
                </dd>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                <dt className="text-slate-600">Forecast WAPE</dt>
                <dd className="mt-0.5 font-mono font-semibold tabular-nums text-emerald-700">
                  {forecast.wapeModelPct}% (vs {forecast.wapeBaselinePct}%)
                </dd>
              </div>
            </dl>

            <div className="space-y-2 pt-2">
              <p className="text-xs font-medium text-slate-600">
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
                      type="button"
                      onClick={() => onSelectProposal(p)}
                      className="w-full rounded-md border border-slate-200 bg-white p-3 text-left hover:border-teal-600 hover:bg-teal-50/30 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                        <span className="font-semibold text-teal-800 capitalize">
                          {p.type.replace('_', ' ')}
                        </span>
                        <span className="font-mono tabular-nums capitalize">{p.status}</span>
                      </div>
                      <p className="mt-0.5 text-xs font-semibold text-slate-900">{p.title}</p>
                      <p className="mt-0.5 text-[11px] text-slate-600 line-clamp-2">{p.subtitle}</p>
                      {p.substitutes && p.substitutes.length > 0 && (
                        <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-800">
                          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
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

      <HistoricalBacktestSection
        facility={facility}
        medicine={medicine}
        forecast={forecast}
        historyStats={historyStats}
      />

      <WhatIfScenarioPanel
        facility={facility}
        medicine={medicine}
        engine={engine}
        overrides={overrides}
        question={question}
        advisory={advisory}
        advisoryLoading={advisoryLoading}
        advisoryError={advisoryError}
        onChangeQuestion={setQuestion}
        onRunAdvisor={handleRunAdvisor}
        onSelectSensitivityScenario={(scenarioKey) => {
          onUpdateOverrides({
            medicineXScenario: scenarioKey,
            customDemandMultipliers: {},
          });
          onChangeSelection('fac-a', 'med-x');
        }}
      />
    </div>
  );
}
