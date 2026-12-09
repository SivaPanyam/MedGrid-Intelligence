import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Flame, PackageCheck, ShoppingCart } from 'lucide-react';
import type { EngineResult } from '../engine/supplyEngine';
import type {
  BudgetAllocation,
  Facility,
  Medicine,
  ProposalItem,
  SimulationOverrides,
  SupplierContract,
} from '../types/supply';
import { formatInr, formatInrExact } from '../utils/format';

interface ProcurementViewProps {
  facilities: Facility[];
  medicines: Medicine[];
  suppliers: SupplierContract[];
  budgets: BudgetAllocation[];
  engine: EngineResult;
  overrides: SimulationOverrides;
  onToggleYOutbreak: () => void;
  onSelectProposal: (proposal: ProposalItem) => void;
  onApprove: (proposal: ProposalItem, editedQty?: number) => void;
  onReceivePo: (proposal: ProposalItem) => void;
}

export function ProcurementView({
  facilities,
  medicines,
  suppliers,
  budgets,
  engine,
  overrides,
  onToggleYOutbreak,
  onSelectProposal,
  onApprove,
  onReceivePo,
}: ProcurementViewProps) {
  const [qtyEdits, setQtyEdits] = useState<Record<string, number>>({});

  const facilityMap = useMemo(
    () => Object.fromEntries(facilities.map((f) => [f.id, f])),
    [facilities]
  );
  const medMap = useMemo(() => Object.fromEntries(medicines.map((m) => [m.id, m])), [medicines]);
  const supplierMap = useMemo(
    () => Object.fromEntries(suppliers.map((s) => [s.medicineId, s])),
    [suppliers]
  );

  const procurementProposals = useMemo(
    () => engine.proposals.filter((p) => p.type === 'procurement'),
    [engine.proposals]
  );

  const totalProposedSpend = useMemo(
    () =>
      procurementProposals
        .filter((p) => p.status === 'proposed')
        .reduce((sum, p) => {
          const sup = supplierMap[p.medicineId];
          const qty = qtyEdits[p.id] ?? p.quantity;
          return sum + qty * (sup?.rateContractPriceInr || 0);
        }, 0),
    [procurementProposals, supplierMap, qtyEdits]
  );

  const totalEmergencyAvoided = useMemo(
    () =>
      procurementProposals
        .filter((p) => p.status !== 'rejected')
        .reduce((sum, p) => sum + p.savingsInr, 0),
    [procurementProposals]
  );

  return (
    <div className="space-y-6">
      {/* Budget Ceiling Strip */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <ShoppingCart className="h-4 w-4 text-teal-700" />
              Consolidated Residual Procurement Queue
            </h2>
            <p className="text-xs text-slate-500">
              Only gaps that inter-facility redistribution cannot close (or where transfer cost
              exceeds buy cost) enter procurement—using P90 lead times, MOQs, and rate contracts.
            </p>
          </div>
          <button
            type="button"
            aria-pressed={overrides.medicineYOutbreak}
            onClick={onToggleYOutbreak}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              overrides.medicineYOutbreak
                ? 'bg-red-700 text-white hover:bg-red-800'
                : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
            }`}
          >
            <Flame className="h-3.5 w-3.5" aria-hidden="true" />
            {overrides.medicineYOutbreak
              ? 'Medicine Y Outbreak Active (Click to Reset)'
              : 'Simulate Med Y Outbreak Residual PO'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2 lg:grid-cols-4">
          {budgets.map((b) => {
            const pct = Math.min(100, Math.round((b.spentInr / b.ceilingInr) * 100));
            return (
              <div key={b.id} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-800 truncate">{b.scope}</span>
                  <span className="font-mono text-[11px] tabular-nums text-slate-600">{pct}%</span>
                </div>
                <progress
                  value={pct}
                  max={100}
                  aria-label={`${b.scope} budget utilization ${pct}%`}
                  className={`h-2 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-slate-100 [&::-webkit-progress-value]:rounded-full ${
                    pct >= 85
                      ? 'accent-amber-600 [&::-webkit-progress-value]:bg-amber-600 [&::-moz-progress-bar]:bg-amber-600'
                      : 'accent-teal-700 [&::-webkit-progress-value]:bg-teal-700 [&::-moz-progress-bar]:bg-teal-700'
                  }`}
                />
                <p className="font-mono text-[11px] tabular-nums text-slate-600">
                  {formatInr(b.spentInr)} / {formatInr(b.ceilingInr)} ({b.period})
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Queue Summary Metrics */}
      <section className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-3 sm:divide-y-0 sm:divide-x">
        <div className="p-4">
          <p className="text-xs text-slate-500">Open Consolidated Proposals</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
            {procurementProposals.filter((p) => p.status === 'proposed').length}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500">Pending Rate-Contract Value</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
            {formatInrExact(totalProposedSpend)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500">Emergency Premium Avoided</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-emerald-700">
            {formatInrExact(totalEmergencyAvoided)}
          </p>
        </div>
      </section>

      {/* Procurement Proposals Table/List */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="divide-y divide-slate-200">
          {procurementProposals.map((prop) => {
            const med = medMap[prop.medicineId];
            const sup = supplierMap[prop.medicineId];
            const currentQty = qtyEdits[prop.id] ?? prop.quantity;
            const unitRate = sup?.rateContractPriceInr || med?.unitCostInr || 0;
            const totalCost = currentQty * unitRate;
            const emergencyCost = Math.round(
              totalCost * (1 + (sup?.emergencyPremiumPct || 10) / 100)
            );
            const facNames = (prop.consolidatedFacilityIds || [prop.targetFacilityId])
              .map((id) => facilityMap[id]?.shortName || id)
              .join(', ');

            return (
              <div key={prop.id} className="p-5 space-y-3 hover:bg-slate-50/60 transition-colors">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span
                        className={
                          prop.tier === 1
                            ? 'font-semibold text-red-700'
                            : 'font-medium text-slate-700'
                        }
                      >
                        Tier {prop.tier}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        P90 Lead Time {sup?.leadTimeP90Days || 8}d (Mean{' '}
                        {sup?.leadTimeMeanDays || 5}d)
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        MOQ {sup?.moq || med?.packSize}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Window: {sup?.orderWindow || 'Weekly'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium capitalize text-teal-800">{prop.status}</span>
                    </div>

                    <h3 className="text-sm font-semibold text-slate-900">
                      {med?.name} — Consolidated for {facNames}
                    </h3>
                    <p className="text-xs text-slate-600">{prop.whySummary}</p>

                    {prop.substitutes && prop.substitutes.length > 0 && (
                      <div className="mt-2 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                        <span>
                          <strong>Early Doctor Alert:</strong> Order P90 lead time exceeds runway.
                          Clinician-approved substitutes surfaced to treating departments:{' '}
                          {prop.substitutes.join('; ')}.
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Cost Comparison & Approval Controls */}
                  <div className="flex flex-col items-start gap-2.5 lg:items-end shrink-0">
                    <div className="text-left lg:text-right">
                      <p className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                        {formatInrExact(totalCost)}{' '}
                        <span className="text-xs font-normal text-slate-500">
                          (@ ₹{unitRate}/u)
                        </span>
                      </p>
                      <p className="font-mono text-[11px] tabular-nums text-emerald-700">
                        vs. {formatInrExact(emergencyCost)} emergency spot (saves{' '}
                        {formatInrExact(Math.max(0, emergencyCost - totalCost))})
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {prop.status === 'proposed' || prop.status === 'acknowledged' ? (
                        <>
                          <label className="text-[11px] text-slate-500" htmlFor={`qty-${prop.id}`}>
                            Qty:
                          </label>
                          <input
                            id={`qty-${prop.id}`}
                            type="number"
                            min={sup?.moq || med?.packSize || 5}
                            step={med?.packSize || 5}
                            value={currentQty}
                            onChange={(e) =>
                              setQtyEdits((prev) => ({
                                ...prev,
                                [prop.id]: Number(e.target.value),
                              }))
                            }
                            className="w-20 rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none"
                          />
                          <button
                            onClick={() => onSelectProposal(prop)}
                            className="whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Inspect Why
                          </button>
                          <button
                            onClick={() => onApprove(prop, currentQty)}
                            className="whitespace-nowrap rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
                          >
                            Approve PO
                          </button>
                        </>
                      ) : prop.status === 'approved' ? (
                        <>
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            PO Approved (On Order)
                          </span>
                          <button
                            onClick={() => onReceivePo(prop)}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 transition-colors"
                          >
                            <PackageCheck className="h-3.5 w-3.5" />
                            Receive Shipment
                          </button>
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="h-4 w-4" />
                          PO {prop.status}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {procurementProposals.length === 0 && (
            <div className="px-5 py-10 text-center text-sm text-slate-500">
              Redistribution currently covers all network shortages — zero residual procurement
              needed.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
