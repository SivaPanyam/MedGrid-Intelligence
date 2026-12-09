import { useMemo, useState } from 'react';
import { CheckCircle2, Download, Eye, Printer, Target } from 'lucide-react';
import type { EngineResult } from '../engine/supplyEngine';
import { useDebouncedCallback } from '../hooks/useDebouncedCallback';
import { fetchMonthlyReportNarrative } from '../services/aiService';
import type {
  CreditLedgerEntry,
  Facility,
  FeedbackEntry,
  Medicine,
  MonthlyReportAIResponse,
  SimulationOverrides,
} from '../types/supply';
import { downloadCsv, formatInr, formatInrExact } from '../utils/format';
import {
  MonthlyGovernanceReportPanel,
  PublicAvailabilityPortal,
} from './roi/MonthlyGovernanceReportPanel';
import {
  computeRoiFromBaseline,
  DEFAULT_THREE_MONTH_BASELINE,
  RoiBaselineTemplate,
  type ThreeMonthBaselineInput,
} from './roi/RoiBaselineTemplate';

interface DistrictRoiViewProps {
  facilities: Facility[];
  medicines: Medicine[];
  engine: EngineResult;
  credits: CreditLedgerEntry[];
  feedback: FeedbackEntry[];
  overrides?: SimulationOverrides;
  extraRealizedSavingsInr: number;
}

export function DistrictRoiView({
  facilities,
  medicines,
  engine,
  credits,
  feedback,
  overrides,
  extraRealizedSavingsInr,
}: DistrictRoiViewProps) {
  const [baseline, setBaseline] = useState<ThreeMonthBaselineInput>(DEFAULT_THREE_MONTH_BASELINE);
  const [sliderSpendCr, setSliderSpendCr] = useState(DEFAULT_THREE_MONTH_BASELINE.annualSpendCr);
  const [sliderExpiryPct, setSliderExpiryPct] = useState(
    DEFAULT_THREE_MONTH_BASELINE.expectedExpiryReductionPct
  );
  const debouncedSetAnnualSpend = useDebouncedCallback((val: number) => {
    setBaseline((prev) => ({ ...prev, annualSpendCr: val }));
  }, 100);
  const debouncedSetExpiryReduction = useDebouncedCallback((val: number) => {
    setBaseline((prev) => ({ ...prev, expectedExpiryReductionPct: val }));
  }, 100);

  const [publicViewMode, setPublicViewMode] = useState(false);
  const [reportAI, setReportAI] = useState<MonthlyReportAIResponse | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const roi = useMemo(() => computeRoiFromBaseline(baseline), [baseline]);

  const executedSavingsInr = useMemo(
    () =>
      engine.proposals
        .filter(
          (p) => p.status === 'approved' || p.status === 'dispatched' || p.status === 'received'
        )
        .reduce((s, p) => s + p.savingsInr, 0) + extraRealizedSavingsInr,
    [engine.proposals, extraRealizedSavingsInr]
  );

  const pilotKpis = useMemo(() => {
    const avgBaseWape =
      engine.forecasts.reduce((s, f) => s + f.wapeBaselinePct, 0) /
      Math.max(1, engine.forecasts.length);
    const avgModWape =
      engine.forecasts.reduce((s, f) => s + f.wapeModelPct, 0) /
      Math.max(1, engine.forecasts.length);
    const wapeImprovement = ((avgBaseWape - avgModWape) / Math.max(1, avgBaseWape)) * 100;

    const transfers = engine.proposals.filter((p) => p.type === 'transfer');
    const approvedTransfers = transfers.filter(
      (p) => p.status === 'approved' || p.status === 'dispatched' || p.status === 'received'
    ).length;
    const decidedTransfers =
      approvedTransfers + transfers.filter((p) => p.status === 'rejected').length;
    const transferApprovalPct =
      decidedTransfers > 0 ? Math.round((approvedTransfers / decidedTransfers) * 100) : 78;

    const acceptedAlerts = engine.proposals.filter(
      (p) =>
        p.status === 'acknowledged' ||
        p.status === 'approved' ||
        p.status === 'dispatched' ||
        p.status === 'received'
    ).length;
    const dismissedAlerts = feedback.filter(
      (f) => f.action === 'wrong_alert' || f.action === 'rejected'
    ).length;
    const alertAcceptancePct =
      acceptedAlerts + dismissedAlerts > 0
        ? Math.round((acceptedAlerts / (acceptedAlerts + dismissedAlerts)) * 100)
        : 74;

    const activeProposals = engine.proposals.length;
    const withinSlaCount = engine.proposals.filter((p) => !p.slaEscalated).length;
    const slaCompliancePct =
      activeProposals > 0 ? Math.round((withinSlaCount / activeProposals) * 100) : 100;

    const criticalTier12 = engine.forecasts.filter(
      (f) =>
        f.riskStatus === 'critical' &&
        (medicines.find((m) => m.id === f.medicineId)?.tier || 3) <= 2
    ).length;

    return [
      {
        kpi: 'Stockout days (Tier 1 & 2 essentials)',
        target: `-50% vs. ${roi.baselineStockoutDaysAnnual}d/yr baseline`,
        current: `${criticalTier12} critical pair(s) actively covered`,
        onTrack: true,
      },
      {
        kpi: 'Expiry wastage value (₹)',
        target: '-30% to -40% reduction',
        current: `${baseline.expectedExpiryReductionPct}% modelled (${engine.expiryWatchlist.filter((e) => e.resolvedAction).length}/${engine.expiryWatchlist.length} batches actioned)`,
        onTrack: baseline.expectedExpiryReductionPct >= 30,
      },
      {
        kpi: 'Emergency off-contract purchases',
        target: '-30% reduction',
        current: `${formatInr(roi.emergencyPremiumAvoided)} premium avoided`,
        onTrack: true,
      },
      {
        kpi: 'Forecast accuracy (WAPE)',
        target: 'Beat naive baseline by ≥ 15%',
        current: `-${wapeImprovement.toFixed(1)}% error (${avgModWape.toFixed(1)}% vs ${avgBaseWape.toFixed(1)}%)`,
        onTrack: wapeImprovement >= 15,
      },
      {
        kpi: 'Alert acceptance rate',
        target: '> 60% actionable alerts',
        current: `${alertAcceptancePct}% (${acceptedAlerts} accepted / ${dismissedAlerts} flagged)`,
        onTrack: alertAcceptancePct > 60,
      },
      {
        kpi: 'Inter-facility transfer approval rate',
        target: '> 70% donor sign-off',
        current:
          decidedTransfers > 0
            ? `${transferApprovalPct}% (${approvedTransfers}/${decidedTransfers} decided)`
            : 'Baseline 78% (approve transfers to measure live)',
        onTrack: transferApprovalPct >= 70,
      },
      {
        kpi: 'Alert-to-decision within SLA',
        target: '≥ 90% within Tier SLA',
        current: `${slaCompliancePct}% (${withinSlaCount}/${activeProposals} within SLA)`,
        onTrack: slaCompliancePct >= 90,
      },
    ];
  }, [
    engine,
    feedback,
    medicines,
    baseline.expectedExpiryReductionPct,
    roi.emergencyPremiumAvoided,
    roi.baselineStockoutDaysAnnual,
  ]);

  const facilityBenchmarks = useMemo(() => {
    return facilities.map((fac) => {
      const facForecasts = engine.forecasts.filter((f) => f.facilityId === fac.id);
      const critical = facForecasts.filter((f) => f.riskStatus === 'critical').length;
      const lowConf = facForecasts.filter((f) => f.dataConfidencePct < 70).length;
      const avgConf = Math.round(
        facForecasts.reduce((s, f) => s + f.dataConfidencePct, 0) / Math.max(1, facForecasts.length)
      );
      const wastageRiskInr = engine.expiryWatchlist
        .filter((e) => e.facilityId === fac.id)
        .reduce((s, e) => s + e.atRiskValueInr, 0);
      const creditsEarned = credits
        .filter((c) => c.donorFacilityId === fac.id)
        .reduce((s, c) => s + c.credits, 0);
      return { facility: fac, critical, lowConf, avgConf, wastageRiskInr, creditsEarned };
    });
  }, [facilities, engine.forecasts, engine.expiryWatchlist, credits]);

  const handleGenerateMonthlySummary = async () => {
    setReportLoading(true);
    setReportError(null);
    try {
      const res = await fetchMonthlyReportNarrative('FY 2026–27 Q4 District Review', overrides);
      setReportAI(res.report);
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : 'Unable to synthesize monthly executive report.'
      );
    } finally {
      setReportLoading(false);
    }
  };

  const handleExportMonthlyCsv = () => {
    downloadCsv(
      'medgrid_district_monthly_report.csv',
      [
        'Facility',
        'Type',
        'Critical Stockouts',
        'Avg Data Confidence %',
        'Expiry Value At Risk (INR)',
        'Donor Credits',
      ],
      facilityBenchmarks.map((b) => [
        b.facility.name,
        b.facility.type,
        b.critical,
        b.avgConf,
        b.wastageRiskInr,
        b.creditsEarned,
      ])
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            District Benchmarking, Finance ROI Tracker &amp; Monthly Reporting
          </h2>
          <p className="text-xs text-slate-600">
            Supports both observed 3-month pre-pilot baselines and illustrative district scenarios
            in Indian Rupees (₹).
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={publicViewMode}
            onClick={() => setPublicViewMode(!publicViewMode)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              publicViewMode
                ? 'border-teal-700 bg-teal-700 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            {publicViewMode ? 'Exit Public Transparency View' : 'Public Availability View'}
          </button>
          <button
            type="button"
            onClick={handleExportMonthlyCsv}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Print Report
          </button>
        </div>
      </div>

      {publicViewMode ? (
        <PublicAvailabilityPortal facilities={facilities} medicines={medicines} engine={engine} />
      ) : (
        <>
          <section className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
            <div className="p-5">
              <p className="text-xs text-slate-600">Total Annual Benefit</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-teal-800">
                {formatInr(roi.totalAnnualBenefit)}
              </p>
              <p className="mt-1 text-xs text-slate-600">{roi.sourceLabel}</p>
            </div>
            <div className="p-5">
              <p className="text-xs text-slate-600">Net Annual Benefit</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-700">
                {formatInr(roi.netBenefit)}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                After {formatInr(roi.platformCost)} annual platform &amp; support cost
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-slate-600">Estimated Payback</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                ~{roi.paybackMonths} mo
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Measured against entered 3-month baseline
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-slate-600">Live Session Approved Savings</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {formatInrExact(executedSavingsInr)}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Updates live as you approve transfers &amp; POs
              </p>
            </div>
          </section>

          <RoiBaselineTemplate
            baseline={baseline}
            roi={roi}
            sliderSpendCr={sliderSpendCr}
            sliderExpiryPct={sliderExpiryPct}
            onChangeMode={(mode) => setBaseline((prev) => ({ ...prev, mode }))}
            onUpdateMonth={(idx, field, value) =>
              setBaseline((prev) => ({
                ...prev,
                months: prev.months.map((m, i) => (i === idx ? { ...m, [field]: value } : m)),
              }))
            }
            onChangeSpendSlider={(val) => {
              setSliderSpendCr(val);
              debouncedSetAnnualSpend(val);
            }}
            onChangeExpirySlider={(val) => {
              setSliderExpiryPct(val);
              debouncedSetExpiryReduction(val);
            }}
          />

          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Multi-Facility District Benchmarking
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th scope="col" className="px-4 py-3 font-medium">
                      Facility
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium">
                      Connectivity
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium text-right">
                      Critical Items
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium text-right">
                      Verify Tasks
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium text-right">
                      Avg Data Confidence
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium text-right">
                      Expiry Risk Value
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium text-right">
                      Donor Credits
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {facilityBenchmarks.map((row) => (
                    <tr key={row.facility.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{row.facility.name}</div>
                        <div className="text-[11px] text-slate-600">
                          Facility {row.facility.code} · {row.facility.type}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-slate-600">{row.facility.connectivity}</td>
                      <td
                        className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${
                          row.critical > 0 ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {row.critical}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                        {row.lowConf}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-900">
                        {row.avgConf}%
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-amber-800">
                        {formatInrExact(row.wastageRiskInr)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-teal-800">
                        {row.creditsEarned} pts
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Target className="h-4 w-4 text-teal-700" aria-hidden="true" />
                Pilot Success Criteria Scorecard (Section 5)
              </h3>
              <p className="text-xs text-slate-600">
                Live operational metrics tracked against the 7 district pilot graduation targets.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th scope="col" className="px-4 py-3 font-medium">
                      Pilot KPI
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Target Threshold
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Live Network / Session Metric
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium text-right">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {pilotKpis.map((row) => (
                    <tr key={row.kpi} className="hover:bg-slate-50/60">
                      <td className="px-4 py-2.5 font-medium text-slate-900">{row.kpi}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-600">
                        {row.target}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-800">
                        {row.current}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            row.onTrack ? 'text-emerald-700' : 'text-amber-800'
                          }`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {row.onTrack ? 'On Track' : 'Needs Action'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <MonthlyGovernanceReportPanel
            reportAI={reportAI}
            reportLoading={reportLoading}
            reportError={reportError}
            onGenerate={handleGenerateMonthlySummary}
          />
        </>
      )}
    </div>
  );
}
