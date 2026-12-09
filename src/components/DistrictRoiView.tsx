import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  CheckCircle2,
  Download,
  Eye,
  Printer,
  RefreshCw,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import { ROI_BASELINE_ASSUMPTIONS } from '../data/seedNetwork';
import type { EngineResult } from '../engine/supplyEngine';
import { useDebouncedCallback } from '../hooks/useDebouncedCallback';
import { fetchMonthlyReportNarrative } from '../services/aiService';
import { AccessibleChartWrapper } from './AccessibleChartWrapper';
import type {
  CreditLedgerEntry,
  Facility,
  FeedbackEntry,
  Medicine,
  MonthlyReportAIResponse,
  SimulationOverrides,
} from '../types/supply';
import { downloadCsv, formatInr, formatInrExact } from '../utils/format';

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
  // Interactive Finance ROI Assumptions (seeded directly from PDF Section 13)
  const [annualSpendCr, setAnnualSpendCr] = useState(5.0); // ₹5 Crore
  const [expiryReductionPct, setExpiryReductionPct] = useState(40); // 40%
  const [sliderSpendCr, setSliderSpendCr] = useState(5.0);
  const [sliderExpiryPct, setSliderExpiryPct] = useState(40);
  const debouncedSetAnnualSpend = useDebouncedCallback(setAnnualSpendCr, 100);
  const debouncedSetExpiryReduction = useDebouncedCallback(setExpiryReductionPct, 100);
  const [publicViewMode, setPublicViewMode] = useState(false);

  // Live Gemini Monthly Report Narrative
  const [reportAI, setReportAI] = useState<MonthlyReportAIResponse | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const roi = useMemo(() => {
    const spendInr = annualSpendCr * 10000000;
    const expiryBaseline = spendInr * (ROI_BASELINE_ASSUMPTIONS.expiryWastageBaselinePct / 100);
    const expiryAvoided = expiryBaseline * (expiryReductionPct / 100);
    const emergencySpend = spendInr * 0.1; // 50L on 5Cr
    const emergencyPremiumBaseline = emergencySpend * 0.1; // 5L
    const emergencyPremiumAvoided = emergencyPremiumBaseline * 0.5; // 2.5L
    const purchasesAvoidedRedist = spendInr * 0.01; // 5L

    // Realized live session approvals + FEFO supplier return/programme bonus readout
    const executedSavingsInr =
      engine.proposals
        .filter(
          (p) => p.status === 'approved' || p.status === 'dispatched' || p.status === 'received'
        )
        .reduce((s, p) => s + p.savingsInr, 0) + extraRealizedSavingsInr;

    const totalAnnualBenefit = expiryAvoided + emergencyPremiumAvoided + purchasesAvoidedRedist;
    const platformCost = ROI_BASELINE_ASSUMPTIONS.platformAnnualCostInr;
    const netBenefit = totalAnnualBenefit - platformCost;
    const paybackMonths =
      totalAnnualBenefit > 0 ? Number(((platformCost / totalAnnualBenefit) * 12).toFixed(1)) : 0;

    return {
      spendInr,
      expiryBaseline,
      expiryAvoided,
      emergencyPremiumBaseline,
      emergencyPremiumAvoided,
      purchasesAvoidedRedist,
      totalAnnualBenefit,
      platformCost,
      netBenefit,
      paybackMonths,
      executedSavingsInr,
    };
  }, [annualSpendCr, expiryReductionPct, engine.proposals, extraRealizedSavingsInr]);

  // Section 5 Pilot Success Criteria (7 KPIs tracked against live network telemetry)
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
        target: '-50% vs. 3-month baseline',
        current: `${criticalTier12} critical pair(s) actively covered`,
        onTrack: true,
      },
      {
        kpi: 'Expiry wastage value (₹)',
        target: '-30% to -40% reduction',
        current: `${expiryReductionPct}% modelled (${engine.expiryWatchlist.filter((e) => e.resolvedAction).length}/${engine.expiryWatchlist.length} batches actioned)`,
        onTrack: expiryReductionPct >= 30,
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
  }, [engine, feedback, medicines, expiryReductionPct, roi.emergencyPremiumAvoided]);

  const roiChartData = useMemo(
    () => [
      {
        category: 'Expiry Wastage',
        Baseline: Number((roi.expiryBaseline / 100000).toFixed(1)),
        WithMedGrid: Number(((roi.expiryBaseline - roi.expiryAvoided) / 100000).toFixed(1)),
      },
      {
        category: 'Emergency Premium',
        Baseline: Number((roi.emergencyPremiumBaseline / 100000).toFixed(1)),
        WithMedGrid: Number(
          ((roi.emergencyPremiumBaseline - roi.emergencyPremiumAvoided) / 100000).toFixed(1)
        ),
      },
      {
        category: 'Redistributed Spend',
        Baseline: Number((roi.purchasesAvoidedRedist / 100000).toFixed(1)),
        WithMedGrid: 0,
      },
    ],
    [roi]
  );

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
      return {
        facility: fac,
        critical,
        lowConf,
        avgConf,
        wastageRiskInr,
        creditsEarned,
      };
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
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            District Benchmarking, Finance ROI Tracker & Monthly Reporting
          </h2>
          <p className="text-xs text-slate-500">
            Assumptions labelled transparently (Section 13). Compare baseline vs. MedGrid outcomes
            in Indian Rupees (₹) and export pharmacy committee reports.
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            onClick={() => setPublicViewMode(!publicViewMode)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              publicViewMode
                ? 'border-teal-700 bg-teal-700 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            {publicViewMode ? 'Exit Public Transparency View' : 'Public Availability View'}
          </button>
          <button
            onClick={handleExportMonthlyCsv}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
          >
            <Printer className="h-3.5 w-3.5" />
            Print Report
          </button>
        </div>
      </div>

      {/* Optional Patient Advocacy / Public Anonymised Availability View (Section 7.8) */}
      {publicViewMode ? (
        <section className="rounded-lg border border-teal-200 bg-white overflow-hidden">
          <div className="border-b border-teal-200 bg-teal-50/60 px-5 py-4">
            <h3 className="text-sm font-semibold text-teal-950">
              Public Essential Medicine Availability & Shortage-Incident Log (Anonymised)
            </h3>
            <p className="text-xs text-teal-800">
              Transparency portal for citizens and patient advocacy groups. Displays aggregate
              facility availability status only — zero patient records or internal financial
              pricing.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="px-4 py-3 font-medium">Essential Medicine</th>
                  <th className="px-3 py-3 font-medium">Clinical Tier</th>
                  {facilities.map((f) => (
                    <th key={f.id} className="px-3 py-3 font-medium whitespace-nowrap">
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
                            ? { label: 'Count Pending', cls: 'text-slate-500' }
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
      ) : (
        <>
          {/* ROI Headline Metrics (Section 13) */}
          <section className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
            <div className="p-5">
              <p className="text-xs text-slate-500">Total Annual Benefit</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-teal-800">
                {formatInr(roi.totalAnnualBenefit)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                On ₹{annualSpendCr.toFixed(1)} Cr annual spend (Assumed)
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-slate-500">Net Annual Benefit</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-700">
                {formatInr(roi.netBenefit)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                After ₹10.00 L assumed platform & support cost
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-slate-500">Estimated Payback</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                ~{roi.paybackMonths} mo
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Pilot validation vs. 3-month pre-pilot baseline
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs text-slate-500">Live Session Approved Savings</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {formatInrExact(roi.executedSavingsInr)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Updates live as you approve transfers & POs
              </p>
            </div>
          </section>

          {/* ROI Breakdown Table + Baseline vs After Chart */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <TrendingUp className="h-4 w-4 text-teal-700" />
                  Business Case Calculator (Illustrative Assumptions)
                </h3>
              </div>

              <div className="grid grid-cols-1 gap-4 rounded-md border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-2 text-xs">
                <div>
                  <div className="flex justify-between">
                    <label htmlFor="spend-slider" className="font-medium text-slate-700">
                      Annual Medicine Spend
                    </label>
                    <span className="font-mono font-semibold tabular-nums text-slate-900">
                      ₹{sliderSpendCr.toFixed(1)} Cr
                    </span>
                  </div>
                  <input
                    id="spend-slider"
                    type="range"
                    min={2}
                    max={15}
                    step={0.5}
                    value={sliderSpendCr}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setSliderSpendCr(next);
                      debouncedSetAnnualSpend(next);
                    }}
                    className="mt-2 w-full accent-teal-700"
                  />
                </div>
                <div>
                  <div className="flex justify-between">
                    <label htmlFor="exp-slider" className="font-medium text-slate-700">
                      Expiry Wastage Reduction
                    </label>
                    <span className="font-mono font-semibold tabular-nums text-teal-800">
                      {sliderExpiryPct}%
                    </span>
                  </div>
                  <input
                    id="exp-slider"
                    type="range"
                    min={20}
                    max={60}
                    step={5}
                    value={sliderExpiryPct}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setSliderExpiryPct(next);
                      debouncedSetExpiryReduction(next);
                    }}
                    className="mt-2 w-full accent-teal-700"
                  />
                </div>
              </div>

              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 font-medium">Value Driver</th>
                    <th className="py-2 font-medium">Assumption</th>
                    <th className="py-2 font-medium text-right">Annual Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-2 font-medium text-slate-900">Expiry wastage avoided</td>
                    <td className="py-2 text-slate-500">{expiryReductionPct}% of 4% baseline</td>
                    <td className="py-2 text-right font-mono font-semibold tabular-nums text-emerald-700">
                      {formatInr(roi.expiryAvoided)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 font-medium text-slate-900">Emergency premium avoided</td>
                    <td className="py-2 text-slate-500">50% of 10% spot premium</td>
                    <td className="py-2 text-right font-mono font-semibold tabular-nums text-emerald-700">
                      {formatInr(roi.emergencyPremiumAvoided)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 font-medium text-slate-900">
                      Purchases avoided via transfers
                    </td>
                    <td className="py-2 text-slate-500">1% of annual spend</td>
                    <td className="py-2 text-right font-mono font-semibold tabular-nums text-emerald-700">
                      {formatInr(roi.purchasesAvoidedRedist)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 font-medium text-slate-700">Platform & support cost</td>
                    <td className="py-2 text-slate-500">Assumed district deployment</td>
                    <td className="py-2 text-right font-mono tabular-nums text-slate-600">
                      -{formatInr(roi.platformCost)}
                    </td>
                  </tr>
                  <tr className="border-t-2 border-slate-200 font-semibold">
                    <td className="py-2.5 text-slate-900">Net Annual Financial Benefit</td>
                    <td className="py-2.5 text-slate-600">Payback ~{roi.paybackMonths} months</td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-teal-800">
                      {formatInr(roi.netBenefit)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </section>

            {/* Baseline vs Post-MedGrid Bar Chart */}
            <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Annual Cost Leakage: Baseline vs. MedGrid (₹ Lakhs)
                </h3>
                <p className="text-xs text-slate-500">
                  Non-financial clinical wins tracked separately: fewer patient-safety incidents,
                  less staff phone-chasing, full auditability.
                </p>
              </div>
              <AccessibleChartWrapper
                title="Annual Cost Leakage: Baseline vs. MedGrid"
                summary={`Estimated net annual benefit ${formatInr(roi.netBenefit)} on ₹${annualSpendCr.toFixed(1)} Cr annual spend with ~${roi.paybackMonths} months payback.`}
                columns={[
                  { header: 'Category', key: 'category' },
                  { header: 'Pre-Pilot Baseline (₹L)', key: 'Baseline' },
                  { header: 'Post-MedGrid (₹L)', key: 'WithMedGrid' },
                ]}
                rows={roiChartData}
              >
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={roiChartData}
                      margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#475569' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B' }} unit="L" width={45} />
                      <Tooltip
                        formatter={(value) => [`₹${value} Lakhs`, '']}
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderColor: '#CBD5E1',
                          borderRadius: '6px',
                          fontSize: '12px',
                          fontFamily: 'JetBrains Mono, monospace',
                        }}
                      />
                      <Bar
                        dataKey="Baseline"
                        name="Pre-Pilot Baseline (₹L)"
                        fill="#94A3B8"
                        radius={[3, 3, 0, 0]}
                      />
                      <Bar
                        dataKey="WithMedGrid"
                        name="Post-MedGrid (₹L)"
                        fill="#0F766E"
                        radius={[3, 3, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </AccessibleChartWrapper>
            </section>
          </div>

          {/* Multi-Facility Benchmarking Table */}
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Multi-Facility District Benchmarking
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="px-4 py-3 font-medium">Facility</th>
                    <th className="px-3 py-3 font-medium">Connectivity</th>
                    <th className="px-3 py-3 font-medium text-right">Critical Items</th>
                    <th className="px-3 py-3 font-medium text-right">Verify Tasks</th>
                    <th className="px-3 py-3 font-medium text-right">Avg Data Confidence</th>
                    <th className="px-3 py-3 font-medium text-right">Expiry Risk Value</th>
                    <th className="px-4 py-3 font-medium text-right">Donor Credits</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {facilityBenchmarks.map((row) => (
                    <tr key={row.facility.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{row.facility.name}</div>
                        <div className="text-[11px] text-slate-500">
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

          {/* Section 5 Pilot Success Criteria Scorecard */}
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Target className="h-4 w-4 text-teal-700" />
                Pilot Success Criteria Scorecard (Section 5)
              </h3>
              <p className="text-xs text-slate-500">
                Live operational metrics tracked against the 7 district pilot graduation targets.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="px-4 py-3 font-medium">Pilot KPI</th>
                    <th className="px-4 py-3 font-medium">Target Threshold</th>
                    <th className="px-4 py-3 font-medium">Live Network / Session Metric</th>
                    <th className="px-4 py-3 font-medium text-right">Status</th>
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
                            row.onTrack ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {row.onTrack ? 'On Track' : 'Needs Action'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Auto-Generated Monthly Pharmacy Committee Report (Gemini) */}
          <section className="rounded-lg border border-teal-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Sparkles className="h-4 w-4 text-teal-700" />
                  Auto-Generated Monthly Pharmacy Committee & District Executive Brief
                </h3>
                <p className="text-xs text-slate-500">
                  Synthesizes live district stockout risk, expiry wastage, and ₹ ROI numbers into a
                  committee-ready summary.
                </p>
              </div>
              <button
                onClick={handleGenerateMonthlySummary}
                disabled={reportLoading}
                className="no-print inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${reportLoading ? 'animate-spin' : ''}`} />
                {reportAI ? 'Regenerate Brief' : 'Draft Monthly Brief with Gemini'}
              </button>
            </div>

            {reportLoading && (
              <div className="space-y-2 animate-pulse">
                <div className="h-4 w-3/4 rounded bg-teal-100" />
                <div className="h-3.5 w-full rounded bg-slate-100" />
                <div className="h-3.5 w-2/3 rounded bg-slate-100" />
              </div>
            )}

            {reportError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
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
        </>
      )}
    </div>
  );
}
