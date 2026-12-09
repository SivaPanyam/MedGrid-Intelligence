import { Download, TrendingUp } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { downloadCsv, formatInr } from '../../utils/format';
import { AccessibleChartWrapper } from '../AccessibleChartWrapper';

export interface ThreeMonthBaselineInput {
  mode: 'real_3m' | 'illustrative';
  months: Array<{
    label: string;
    expiryWriteoffInr: number;
    emergencySpendInr: number;
    stockoutDays: number;
  }>;
  emergencyPremiumPct: number;
  expectedExpiryReductionPct: number;
  expectedEmergencyReductionPct: number;
  annualSpendCr: number;
  platformCostInr: number;
}

export const DEFAULT_THREE_MONTH_BASELINE: ThreeMonthBaselineInput = {
  mode: 'real_3m',
  months: [
    { label: 'Month -3', expiryWriteoffInr: 165000, emergencySpendInr: 410000, stockoutDays: 14 },
    { label: 'Month -2', expiryWriteoffInr: 172000, emergencySpendInr: 435000, stockoutDays: 16 },
    { label: 'Month -1', expiryWriteoffInr: 163000, emergencySpendInr: 405000, stockoutDays: 12 },
  ],
  emergencyPremiumPct: 10,
  expectedExpiryReductionPct: 40,
  expectedEmergencyReductionPct: 50,
  annualSpendCr: 5.0,
  platformCostInr: 1000000,
};

export interface ComputedRoiMetrics {
  sourceLabel: string;
  expiryBaseline: number;
  expiryAvoided: number;
  emergencyPremiumBaseline: number;
  emergencyPremiumAvoided: number;
  purchasesAvoidedRedist: number;
  totalAnnualBenefit: number;
  platformCost: number;
  netBenefit: number;
  paybackMonths: number;
  baselineStockoutDaysAnnual: number;
}

export function computeRoiFromBaseline(input: ThreeMonthBaselineInput): ComputedRoiMetrics {
  const spendInr = input.annualSpendCr * 10_000_000;
  let expiryBaseline: number;
  let emergencyPremiumBaseline: number;
  let baselineStockoutDaysAnnual: number;
  let sourceLabel: string;

  if (input.mode === 'real_3m') {
    const qExpiry = input.months.reduce((s, m) => s + Math.max(0, m.expiryWriteoffInr), 0);
    const qEmergency = input.months.reduce((s, m) => s + Math.max(0, m.emergencySpendInr), 0);
    const qStockouts = input.months.reduce((s, m) => s + Math.max(0, m.stockoutDays), 0);
    // Annualize 3-month observed baseline (x4)
    expiryBaseline = qExpiry * 4;
    emergencyPremiumBaseline = qEmergency * 4 * (input.emergencyPremiumPct / 100);
    baselineStockoutDaysAnnual = qStockouts * 4;
    sourceLabel = '3-Month Pre-Pilot Baseline (Annualised ×4)';
  } else {
    expiryBaseline = spendInr * 0.04;
    emergencyPremiumBaseline = spendInr * 0.1 * (input.emergencyPremiumPct / 100);
    baselineStockoutDaysAnnual = 168;
    sourceLabel = `Illustrative ₹${input.annualSpendCr.toFixed(1)} Cr Model`;
  }

  const expiryAvoided = expiryBaseline * (input.expectedExpiryReductionPct / 100);
  const emergencyPremiumAvoided =
    emergencyPremiumBaseline * (input.expectedEmergencyReductionPct / 100);
  const purchasesAvoidedRedist = spendInr * 0.01;

  const totalAnnualBenefit = expiryAvoided + emergencyPremiumAvoided + purchasesAvoidedRedist;
  const platformCost = input.platformCostInr;
  const netBenefit = totalAnnualBenefit - platformCost;
  const paybackMonths =
    totalAnnualBenefit > 0 ? Number(((platformCost / totalAnnualBenefit) * 12).toFixed(1)) : 0;

  return {
    sourceLabel,
    expiryBaseline,
    expiryAvoided,
    emergencyPremiumBaseline,
    emergencyPremiumAvoided,
    purchasesAvoidedRedist,
    totalAnnualBenefit,
    platformCost,
    netBenefit,
    paybackMonths,
    baselineStockoutDaysAnnual,
  };
}

interface RoiBaselineTemplateProps {
  baseline: ThreeMonthBaselineInput;
  roi: ComputedRoiMetrics;
  sliderSpendCr: number;
  sliderExpiryPct: number;
  onChangeMode: (mode: 'real_3m' | 'illustrative') => void;
  onUpdateMonth: (
    idx: number,
    field: 'expiryWriteoffInr' | 'emergencySpendInr' | 'stockoutDays',
    value: number
  ) => void;
  onChangeSpendSlider: (val: number) => void;
  onChangeExpirySlider: (val: number) => void;
}

export function RoiBaselineTemplate({
  baseline,
  roi,
  sliderSpendCr,
  sliderExpiryPct,
  onChangeMode,
  onUpdateMonth,
  onChangeSpendSlider,
  onChangeExpirySlider,
}: RoiBaselineTemplateProps) {
  const roiChartData = [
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
  ];

  const handleDownloadTemplate = () => {
    downloadCsv(
      'medgrid_3month_prepilot_baseline_template.csv',
      ['Period', 'Expiry Write-Offs (INR)', 'Emergency Spot Purchases (INR)', 'Stockout Days'],
      baseline.months.map((m) => [
        m.label,
        m.expiryWriteoffInr,
        m.emergencySpendInr,
        m.stockoutDays,
      ])
    );
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <TrendingUp className="h-4 w-4 text-teal-700" aria-hidden="true" />
            ROI Calculator &amp; 3-Month Pre-Pilot Baseline
          </h3>
          <div
            className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5"
            role="group"
            aria-label="ROI baseline calculation mode"
          >
            <button
              type="button"
              aria-pressed={baseline.mode === 'real_3m'}
              onClick={() => onChangeMode('real_3m')}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                baseline.mode === 'real_3m'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              3-Month Baseline
            </button>
            <button
              type="button"
              aria-pressed={baseline.mode === 'illustrative'}
              onClick={() => onChangeMode('illustrative')}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                baseline.mode === 'illustrative'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Illustrative Model
            </button>
          </div>
        </div>

        {baseline.mode === 'real_3m' ? (
          <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-slate-800">
                Enter observed 3-month pre-pilot records (annualised ×4):
              </p>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                Baseline CSV Template
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th scope="col" className="py-1.5 pr-2 font-medium">
                      Period
                    </th>
                    <th scope="col" className="py-1.5 pr-2 font-medium">
                      Expiry Write-Off (₹)
                    </th>
                    <th scope="col" className="py-1.5 pr-2 font-medium">
                      Emergency Spend (₹)
                    </th>
                    <th scope="col" className="py-1.5 font-medium">
                      Stockout Days
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {baseline.months.map((m, idx) => (
                    <tr key={m.label}>
                      <td className="py-1.5 pr-2 font-medium text-slate-800 whitespace-nowrap">
                        {m.label}
                      </td>
                      <td className="py-1.5 pr-2">
                        <input
                          type="number"
                          min={0}
                          step={5000}
                          aria-label={`${m.label} expiry write-off in INR`}
                          value={m.expiryWriteoffInr}
                          onChange={(e) =>
                            onUpdateMonth(idx, 'expiryWriteoffInr', Number(e.target.value))
                          }
                          className="w-24 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-slate-900"
                        />
                      </td>
                      <td className="py-1.5 pr-2">
                        <input
                          type="number"
                          min={0}
                          step={5000}
                          aria-label={`${m.label} emergency spend in INR`}
                          value={m.emergencySpendInr}
                          onChange={(e) =>
                            onUpdateMonth(idx, 'emergencySpendInr', Number(e.target.value))
                          }
                          className="w-24 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-slate-900"
                        />
                      </td>
                      <td className="py-1.5">
                        <input
                          type="number"
                          min={0}
                          max={31}
                          aria-label={`${m.label} stockout days`}
                          value={m.stockoutDays}
                          onChange={(e) =>
                            onUpdateMonth(idx, 'stockoutDays', Number(e.target.value))
                          }
                          className="w-16 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-slate-900"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-slate-600">
              Observed annualised stockout baseline:{' '}
              <strong className="font-mono text-slate-900">
                {roi.baselineStockoutDaysAnnual} days/yr
              </strong>{' '}
              (target -50% pilot reduction).
            </p>
          </div>
        ) : (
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
                onChange={(e) => onChangeSpendSlider(Number(e.target.value))}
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
                onChange={(e) => onChangeExpirySlider(Number(e.target.value))}
                className="mt-2 w-full accent-teal-700"
              />
            </div>
          </div>
        )}

        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-slate-600">
              <th scope="col" className="py-2 font-medium">
                Value Driver
              </th>
              <th scope="col" className="py-2 font-medium">
                Basis
              </th>
              <th scope="col" className="py-2 font-medium text-right">
                Annual Value
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            <tr>
              <td className="py-2 font-medium text-slate-900">Expiry wastage avoided</td>
              <td className="py-2 text-slate-600">
                {baseline.expectedExpiryReductionPct}% of {formatInr(roi.expiryBaseline)}
              </td>
              <td className="py-2 text-right font-mono font-semibold tabular-nums text-emerald-700">
                {formatInr(roi.expiryAvoided)}
              </td>
            </tr>
            <tr>
              <td className="py-2 font-medium text-slate-900">Emergency premium avoided</td>
              <td className="py-2 text-slate-600">
                {baseline.expectedEmergencyReductionPct}% of{' '}
                {formatInr(roi.emergencyPremiumBaseline)}
              </td>
              <td className="py-2 text-right font-mono font-semibold tabular-nums text-emerald-700">
                {formatInr(roi.emergencyPremiumAvoided)}
              </td>
            </tr>
            <tr>
              <td className="py-2 font-medium text-slate-900">Purchases avoided via transfers</td>
              <td className="py-2 text-slate-600">1% of annual spend</td>
              <td className="py-2 text-right font-mono font-semibold tabular-nums text-emerald-700">
                {formatInr(roi.purchasesAvoidedRedist)}
              </td>
            </tr>
            <tr>
              <td className="py-2 font-medium text-slate-700">Platform &amp; support cost</td>
              <td className="py-2 text-slate-600">District deployment budget</td>
              <td className="py-2 text-right font-mono tabular-nums text-slate-700">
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

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Annual Cost Leakage: Baseline vs. MedGrid (₹ Lakhs)
          </h3>
          <p className="text-xs text-slate-600">
            Active basis: <strong>{roi.sourceLabel}</strong>. Non-financial clinical wins tracked
            separately.
          </p>
        </div>
        <AccessibleChartWrapper
          title="Annual Cost Leakage: Baseline vs. MedGrid"
          summary={`Estimated net annual benefit ${formatInr(roi.netBenefit)} (${roi.sourceLabel}) with ~${roi.paybackMonths} months payback.`}
          columns={[
            { header: 'Category', key: 'category' },
            { header: 'Pre-Pilot Baseline (₹L)', key: 'Baseline' },
            { header: 'Post-MedGrid (₹L)', key: 'WithMedGrid' },
          ]}
          rows={roiChartData}
        >
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={roiChartData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis tick={{ fontSize: 11, fill: '#475569' }} unit="L" width={45} />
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
  );
}
