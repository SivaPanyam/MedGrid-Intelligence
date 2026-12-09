import { RefreshCw, Send, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { EngineResult } from '../../engine';
import type {
  Facility,
  Medicine,
  SimulationOverrides,
  WhatIfAdvisoryResponse,
} from '../../types/supply';

interface WhatIfScenarioPanelProps {
  facility: Facility;
  medicine: Medicine;
  engine: EngineResult;
  overrides: SimulationOverrides;
  question: string;
  advisory: WhatIfAdvisoryResponse | null;
  advisoryLoading: boolean;
  advisoryError: string | null;
  onChangeQuestion: (q: string) => void;
  onRunAdvisor: () => void;
  onSelectSensitivityScenario: (scenarioKey: SimulationOverrides['medicineXScenario']) => void;
}

export function WhatIfScenarioPanel({
  facility,
  medicine,
  engine,
  overrides,
  question,
  advisory,
  advisoryLoading,
  advisoryError,
  onChangeQuestion,
  onRunAdvisor,
  onSelectSensitivityScenario,
}: WhatIfScenarioPanelProps) {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <SlidersHorizontal className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Medicine X Sensitivity Scenarios (Section 9.2)
            </h3>
            <p className="text-xs text-slate-600">
              Select any scenario row to apply it live. The B → A transfer holds in every scenario;
              size and second action adapt.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Scenario
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium text-right">
                  A /day
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium text-right">
                  B /day
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium text-right">
                  B → A
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  B At Risk After
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Operational Note
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {engine.medicineXSensitivity.map((row) => {
                const isSelected = overrides.medicineXScenario === row.scenarioKey;
                return (
                  <tr
                    key={row.scenarioKey}
                    className={`transition-colors ${
                      isSelected ? 'bg-teal-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => onSelectSensitivityScenario(row.scenarioKey)}
                        className="text-left font-medium text-slate-900 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700"
                      >
                        {row.label}
                        {isSelected && (
                          <span className="ml-1.5 text-teal-800 font-semibold">(Active)</span>
                        )}
                      </button>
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

      <section className="rounded-lg border border-teal-200 bg-white p-5 flex flex-col justify-between space-y-4">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Sparkles className="h-4 w-4 text-teal-700" aria-hidden="true" />
                Live Gemini What-If Scenario Advisor
              </h3>
              <p className="text-xs text-slate-600">
                Ask how this demand spike, outbreak, or transit delay alters transfers, MOQs, and
                clinical safety.
              </p>
            </div>
            <button
              type="button"
              onClick={onRunAdvisor}
              disabled={advisoryLoading}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${advisoryLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Analyze Scenario
            </button>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Ask a What-If scenario question"
              value={question}
              onChange={(e) => onChangeQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onRunAdvisor();
              }}
              placeholder="e.g. What should clinicians and procurement do if transit slips by 2 days?"
              className="flex-1 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              onClick={onRunAdvisor}
              disabled={advisoryLoading}
              aria-label="Send scenario question"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Ask
            </button>
          </div>

          {advisoryLoading && (
            <div className="space-y-2.5 pt-2 animate-pulse" aria-busy="true">
              <div className="h-4 w-4/5 rounded bg-teal-100" />
              <div className="h-3.5 w-full rounded bg-slate-100" />
              <div className="h-3.5 w-5/6 rounded bg-slate-100" />
            </div>
          )}

          {advisoryError && (
            <div
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
            >
              <strong>Advisor error:</strong> {advisoryError}
            </div>
          )}

          {advisory && !advisoryLoading && (
            <div className="space-y-3 border-t border-slate-200 pt-3 text-xs text-slate-700">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                <span className="font-mono">
                  Source: {advisory.source === 'AI-written' ? 'AI-written (Verified)' : 'Template'}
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
                  <p className="font-semibold text-amber-900">Clinical Safety &amp; SLA</p>
                  <p className="mt-0.5 text-amber-900/90">{advisory.clinicalSafetyNote}</p>
                </div>
                <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                  <p className="font-semibold text-slate-900">Procurement Trigger</p>
                  <p className="mt-0.5 text-slate-600">{advisory.procurementTrigger}</p>
                </div>
              </div>
              <p className="text-[11px] text-slate-600">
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
  );
}
