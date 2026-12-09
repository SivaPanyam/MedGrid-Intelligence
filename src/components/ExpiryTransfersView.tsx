import { useMemo, useState } from 'react';
import { Award, CheckCircle2, Lock, ShieldCheck, Unlock } from 'lucide-react';
import type { EngineResult } from '../engine/supplyEngine';
import type { CreditLedgerEntry, Facility, Medicine, ProposalItem } from '../types/supply';
import { formatInrExact } from '../utils/format';
import { TransferExecutionPanel, type TransferStatusFilter } from './expiry/TransferExecutionPanel';

interface ExpiryTransfersViewProps {
  facilities: Facility[];
  medicines: Medicine[];
  engine: EngineResult;
  credits: CreditLedgerEntry[];
  onSelectProposal: (proposal: ProposalItem) => void;
  onDispatch: (proposal: ProposalItem) => void;
  onDispatchRouteManifest: (manifestId: string, routeWindow: string, transferIds: string[]) => void;
  onConfirmReceipt: (proposal: ProposalItem) => void;
  onToggleShareable: (medicineId: string, shareable: boolean) => void;
  onExecuteExpiryAction: (
    batchId: string,
    actionType: 'resequence_fefo' | 'supplier_return' | 'programme_use' | 'documented_writeoff',
    atRiskUnits: number,
    valueInr: number,
    reasonNote?: string
  ) => void;
}

export function ExpiryTransfersView({
  facilities,
  medicines,
  engine,
  credits,
  onSelectProposal,
  onDispatch,
  onDispatchRouteManifest,
  onConfirmReceipt,
  onToggleShareable,
  onExecuteExpiryAction,
}: ExpiryTransfersViewProps) {
  const [statusFilter, setStatusFilter] = useState<TransferStatusFilter>('all');

  const facilityMap = useMemo(
    () => Object.fromEntries(facilities.map((f) => [f.id, f])),
    [facilities]
  );
  const medMap = useMemo(() => Object.fromEntries(medicines.map((m) => [m.id, m])), [medicines]);

  const transferProposals = useMemo(
    () => engine.proposals.filter((p) => p.type === 'transfer'),
    [engine.proposals]
  );

  const filteredTransfers = useMemo(() => {
    return transferProposals.filter((t) => {
      if (statusFilter === 'proposed')
        return t.status === 'proposed' || t.status === 'acknowledged';
      if (statusFilter === 'in_flight') return t.status === 'approved' || t.status === 'dispatched';
      if (statusFilter === 'completed')
        return t.status === 'received' || t.status === 'rejected' || t.status === 'discrepancy';
      return true;
    });
  }, [transferProposals, statusFilter]);

  const facilityCredits = useMemo(() => {
    return facilities.map((f) => {
      const earned = credits
        .filter((c) => c.donorFacilityId === f.id)
        .reduce((s, c) => s + c.credits, 0);
      const valueShared = credits
        .filter((c) => c.donorFacilityId === f.id)
        .reduce((s, c) => s + c.valueInr, 0);
      return { facility: f, earned, valueShared };
    });
  }, [facilities, credits]);

  const overstockItems = useMemo(
    () =>
      engine.forecasts
        .filter((f) => f.riskStatus === 'overstock' && f.overstockCapitalInr > 0)
        .sort((a, b) => b.overstockCapitalInr - a.overstockCapitalInr),
    [engine.forecasts]
  );

  return (
    <div className="space-y-6">
      <TransferExecutionPanel
        facilityMap={facilityMap}
        medMap={medMap}
        engine={engine}
        transferProposals={transferProposals}
        filteredTransfers={filteredTransfers}
        statusFilter={statusFilter}
        onChangeStatusFilter={setStatusFilter}
        onSelectProposal={onSelectProposal}
        onDispatch={onDispatch}
        onDispatchRouteManifest={onDispatchRouteManifest}
        onConfirmReceipt={onConfirmReceipt}
      />

      {/* Batch-Level FEFO Expiry Watchlist */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Batch-Level FEFO Expiry Watchlist &amp; Action Ladder
          </h2>
          <p className="text-xs text-slate-600">
            Simulated batch-by-batch in First-Expiry-First-Out order. Action ladder: (1) FEFO
            re-sequence → (2) Transfer → (3) Supplier return → (4) Programme use → (5) Documented
            write-off.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th scope="col" className="px-4 py-3 font-medium">
                  Facility &amp; Batch
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Medicine
                </th>
                <th scope="col" className="px-3 py-3 font-medium text-right">
                  Expires In
                </th>
                <th scope="col" className="px-3 py-3 font-medium text-right">
                  On Hand
                </th>
                <th scope="col" className="px-3 py-3 font-medium text-right">
                  Consumable
                </th>
                <th scope="col" className="px-3 py-3 font-medium text-right">
                  At Risk
                </th>
                <th scope="col" className="px-3 py-3 font-medium text-right">
                  Value at Risk
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  FEFO Action Ladder
                </th>
                <th scope="col" className="px-4 py-3 font-medium text-right">
                  Execute Step
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {engine.expiryWatchlist.map((item) => {
                const fac = facilityMap[item.facilityId];
                const med = medMap[item.medicineId];
                const matchingTransfer = transferProposals.find(
                  (t) =>
                    t.donorFacilityId === item.facilityId &&
                    t.medicineId === item.medicineId &&
                    t.status !== 'rejected'
                );

                return (
                  <tr key={item.batchId} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{fac?.shortName}</div>
                      <div className="font-mono text-[11px] text-slate-600">{item.batchNo}</div>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">{med?.name}</td>
                    <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-red-700">
                      {item.expiryDaysFromNow}d
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                      {item.quantity}u
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600">
                      {item.consumableBeforeExpiry}u
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-amber-800">
                      {item.atRiskUnits}u
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {formatInrExact(item.atRiskValueInr)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-teal-800">{item.recommendedStepLabel}</div>
                      <div className="text-[11px] text-slate-600 max-w-xs">
                        {item.actionLadderDetail}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {item.resolvedAction ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 whitespace-nowrap">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {item.resolvedAction}
                        </span>
                      ) : (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onExecuteExpiryAction(
                                item.batchId,
                                'resequence_fefo',
                                item.atRiskUnits,
                                item.atRiskValueInr
                              )
                            }
                            className="whitespace-nowrap rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Enforce FEFO
                          </button>
                          {matchingTransfer && (
                            <button
                              type="button"
                              onClick={() => onSelectProposal(matchingTransfer)}
                              className="whitespace-nowrap rounded border border-teal-300 bg-teal-50 px-2 py-1 text-[11px] font-medium text-teal-900 hover:bg-teal-100"
                            >
                              Transfer
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              onExecuteExpiryAction(
                                item.batchId,
                                'supplier_return',
                                item.atRiskUnits,
                                item.atRiskValueInr
                              )
                            }
                            className="whitespace-nowrap rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Supplier Return
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onExecuteExpiryAction(
                                item.batchId,
                                item.expiryDaysFromNow <= 14
                                  ? 'documented_writeoff'
                                  : 'programme_use',
                                item.atRiskUnits,
                                item.atRiskValueInr
                              )
                            }
                            className="whitespace-nowrap rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {item.expiryDaysFromNow <= 14 ? 'Write-off' : 'Programme'}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {overstockItems.length > 0 && (
          <div className="border-t border-slate-200 bg-sky-50/40 px-5 py-3.5 space-y-2">
            <p className="text-xs font-semibold text-sky-900">
              Overstock Capital Watch (No Expiry Risk, Advise Next-Order Reduction)
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {overstockItems.slice(0, 3).map((ov) => {
                const fac = facilityMap[ov.facilityId];
                const med = medMap[ov.medicineId];
                return (
                  <div
                    key={`${ov.facilityId}:${ov.medicineId}`}
                    className="rounded-md border border-sky-200 bg-white px-3 py-2 text-xs"
                  >
                    <p className="font-medium text-slate-900">
                      {fac?.shortName} · {med?.name}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-sky-800">
                      {ov.daysOfCover}d cover ({ov.usableStock}u) · Capital tied up:{' '}
                      {formatInrExact(ov.overstockCapitalInr)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      Expires in {ov.earliestExpiryDays}d (0 expiry risk) — reduce next cycle
                      indent.
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Split: Donor Transfer Credit Ledger + Non-Shareable Governance Controls */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Award className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Donor Transfer Credit Ledger (Section 7.5)
            </h3>
            <p className="text-xs text-slate-600">
              Donors earn priority credits for every approved transfer—redeemable during future
              shortages or settled by district funds.
            </p>
          </div>

          <div className="grid grid-cols-5 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/60">
            {facilityCredits.map(({ facility, earned }) => (
              <div key={facility.id} className="p-3 text-center">
                <p className="text-[11px] font-medium text-slate-600">Fac {facility.code}</p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-teal-800">
                  {earned} pts
                </p>
              </div>
            ))}
          </div>

          <div className="divide-y divide-slate-200 max-h-64 overflow-y-auto">
            {credits.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs"
              >
                <div>
                  <p className="font-medium text-slate-900">
                    {facilityMap[c.donorFacilityId]?.shortName} →{' '}
                    {facilityMap[c.receiverFacilityId]?.shortName}
                  </p>
                  <p className="text-[11px] text-slate-600">
                    {medMap[c.medicineId]?.name} · {c.units}u ({formatInrExact(c.valueInr)}) ·{' '}
                    {c.timestamp}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono font-semibold tabular-nums text-emerald-700">
                    +{c.credits} cr
                  </p>
                  <p className="text-[11px] text-slate-600">{c.status}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Shareability &amp; Programme Restriction Locks
            </h3>
            <p className="text-xs text-slate-600">
              Facilities can lock restricted programme items (e.g., NTEP Anti-TB) so the optimiser
              never proposes outbound transfers.
            </p>
          </div>
          <div className="divide-y divide-slate-200 max-h-80 overflow-y-auto">
            {medicines.slice(0, 9).map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 truncate">{m.name}</p>
                  <p className="text-[11px] text-slate-600 truncate">
                    {m.shareable
                      ? `Eligible for safety-locked inter-facility transfers (Tier ${m.tier})`
                      : m.nonShareableReason || 'Marked non-shareable by facility manager'}
                  </p>
                </div>
                <button
                  type="button"
                  aria-pressed={!m.shareable}
                  onClick={() => onToggleShareable(m.id, !m.shareable)}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    m.shareable
                      ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  }`}
                >
                  {m.shareable ? (
                    <>
                      <Unlock className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                      Shareable
                    </>
                  ) : (
                    <>
                      <Lock className="h-3 w-3 text-amber-700" aria-hidden="true" />
                      Locked
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
