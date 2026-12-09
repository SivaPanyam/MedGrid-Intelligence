import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  Download,
  Lock,
  Route,
  ShieldCheck,
  Truck,
  Unlock,
} from 'lucide-react';
import type { EngineResult } from '../engine/supplyEngine';
import type { CreditLedgerEntry, Facility, Medicine, ProposalItem } from '../types/supply';
import { downloadCsv, formatInrExact } from '../utils/format';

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
  const [statusFilter, setStatusFilter] = useState<'all' | 'proposed' | 'in_flight' | 'completed'>(
    'all'
  );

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

  // Aggregate donor credit balances by facility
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
      {/* Transfer Proposals & Execution Tracking (Section 7.6 & 8.3) */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Truck className="h-4 w-4 text-teal-700" />
              Inter-Facility Transfers & Execution Board
            </h2>
            <p className="text-xs text-slate-500">
              Batched route windows, cold-chain verification, donor impact previews, and discrepancy
              fallback re-matching.
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-1">
            {[
              { id: 'all', label: `All (${transferProposals.length})` },
              { id: 'proposed', label: 'Awaiting Approval' },
              { id: 'in_flight', label: 'Approved / In Transit' },
              { id: 'completed', label: 'Received / Declined' },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id as typeof statusFilter)}
                className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-slate-200">
          {filteredTransfers.map((prop) => {
            const donor = prop.donorFacilityId ? facilityMap[prop.donorFacilityId] : undefined;
            const receiver = facilityMap[prop.targetFacilityId];
            const med = medMap[prop.medicineId];

            const statusText =
              prop.status === 'received'
                ? 'text-emerald-700 font-semibold'
                : prop.status === 'dispatched'
                  ? 'text-teal-700 font-semibold'
                  : prop.status === 'approved'
                    ? 'text-sky-700 font-semibold'
                    : prop.status === 'rejected' || prop.status === 'discrepancy'
                      ? 'text-red-700 font-semibold'
                      : 'text-amber-700 font-medium';

            return (
              <div
                key={prop.id}
                className="flex flex-col gap-3 px-5 py-4 hover:bg-slate-50/70 transition-colors lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className={statusText + ' capitalize'}>{prop.status}</span>
                    <span aria-hidden="true">·</span>
                    <span>Tier {prop.tier}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {prop.routeWindow || 'District Van'}
                    </span>
                    {med?.coldChain && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-sky-800 font-medium">Cold-Chain 2–8°C</span>
                      </>
                    )}
                    {prop.isFallback && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-800 font-semibold">Fallback Re-Match</span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                    <span>{med?.name}</span>
                    <span className="font-mono text-teal-800 tabular-nums">
                      ({prop.quantity} units)
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-normal text-slate-700 inline-flex items-center gap-1.5">
                      {donor?.shortName}
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                      {receiver?.shortName}
                    </span>
                  </div>

                  {prop.donorPreview && (
                    <p className="font-mono text-[11px] tabular-nums text-slate-500">
                      Donor cover: {prop.donorPreview.beforeDaysOfCover}d →{' '}
                      {prop.donorPreview.afterDaysOfCover}d (Spike safe:{' '}
                      {prop.donorPreview.afterCoverUnderSpikeDays}d) · Earns +
                      {prop.donorPreview.creditsEarned} credits · Saves{' '}
                      {formatInrExact(prop.savingsInr)}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    onClick={() => onSelectProposal(prop)}
                    className="whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                  >
                    Donor Preview & Why
                  </button>
                  {prop.status === 'approved' && (
                    <button
                      onClick={() => onDispatch(prop)}
                      className="whitespace-nowrap rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
                    >
                      Dispatch Van
                    </button>
                  )}
                  {prop.status === 'dispatched' && (
                    <button
                      onClick={() => onConfirmReceipt(prop)}
                      className="whitespace-nowrap rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 transition-colors"
                    >
                      Confirm Receipt
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {filteredTransfers.length === 0 && (
            <div className="px-5 py-8 text-center text-sm text-slate-500">
              No transfers in this filter view.
            </div>
          )}
        </div>
      </section>

      {/* Logistics Batched Route Manifests (Section 7.6) */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Route className="h-4 w-4 text-teal-700" />
              Logistics Batched Route Manifests
            </h2>
            <p className="text-xs text-slate-500">
              Approved transfers from the same donor and route window are consolidated into a single
              district van manifest with cold-chain and controlled-escort verification.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {engine.routeManifests.length} active manifest(s)
          </span>
        </div>

        {engine.routeManifests.length === 0 ? (
          <div className="px-5 py-6 text-xs text-slate-500">
            Approve one or more inter-facility transfer proposals above to generate batched district
            route manifests for dispatch and CSV export.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {engine.routeManifests.map((manifest) => {
              const origin = facilityMap[manifest.originFacilityId];
              const destNames = manifest.destinationFacilityIds
                .map((id) => facilityMap[id]?.shortName || id)
                .join(' → ');
              const manifestTransfers = transferProposals.filter((t) =>
                manifest.transferIds.includes(t.id)
              );

              const handleExportManifest = () => {
                downloadCsv(
                  `${manifest.id.toLowerCase()}_manifest.csv`,
                  [
                    'Manifest ID',
                    'Route Window',
                    'Origin',
                    'Destination',
                    'Medicine',
                    'Quantity',
                    'Cold Chain',
                    'Controlled',
                    'Status',
                  ],
                  manifestTransfers.map((t) => {
                    const m = medMap[t.medicineId];
                    return [
                      manifest.id,
                      manifest.routeWindow,
                      origin?.shortName || manifest.originFacilityId,
                      facilityMap[t.targetFacilityId]?.shortName || t.targetFacilityId,
                      m?.name || t.medicineId,
                      t.quantity,
                      m?.coldChain ? '2-8C Gel Pack' : 'Ambient',
                      m?.controlled ? 'Signed Escort' : 'Standard',
                      t.status,
                    ];
                  })
                );
              };

              return (
                <div
                  key={manifest.id}
                  className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-teal-800">{manifest.id}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{manifest.routeWindow}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-medium ${
                          manifest.status === 'In Transit'
                            ? 'text-teal-700'
                            : manifest.status === 'Delivered'
                              ? 'text-emerald-700'
                              : 'text-sky-700'
                        }`}
                      >
                        {manifest.status}
                      </span>
                      {manifest.coldChainRequired && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-sky-800">
                            Cold-Chain 2–8°C Verified
                          </span>
                        </>
                      )}
                      {manifest.controlledEscortRequired && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-amber-800">
                            Controlled Escort Required
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-slate-900">
                      {origin?.shortName} → {destNames}
                    </p>
                    <p className="font-mono text-[11px] tabular-nums text-slate-500">
                      {manifest.transferIds.length} stop(s) · {manifest.totalUnits} total units ·
                      Est. van cost {formatInrExact(manifest.estimatedTransportCostInr)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      onClick={handleExportManifest}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Manifest CSV
                    </button>
                    {manifest.status === 'Ready for Dispatch' && (
                      <button
                        onClick={() =>
                          onDispatchRouteManifest(
                            manifest.id,
                            manifest.routeWindow,
                            manifest.transferIds
                          )
                        }
                        className="whitespace-nowrap rounded-md bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
                      >
                        Batch Dispatch Manifest
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Batch-Level FEFO Expiry Watchlist (Section 8.2) */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Batch-Level FEFO Expiry Watchlist & Action Ladder
          </h2>
          <p className="text-xs text-slate-500">
            Simulated batch-by-batch in First-Expiry-First-Out order. Action ladder: (1) FEFO
            re-sequence → (2) Transfer → (3) Supplier return → (4) Programme use → (5) Documented
            write-off.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="px-4 py-3 font-medium">Facility & Batch</th>
                <th className="px-4 py-3 font-medium">Medicine</th>
                <th className="px-3 py-3 font-medium text-right">Expires In</th>
                <th className="px-3 py-3 font-medium text-right">On Hand</th>
                <th className="px-3 py-3 font-medium text-right">Consumable</th>
                <th className="px-3 py-3 font-medium text-right">At Risk</th>
                <th className="px-3 py-3 font-medium text-right">Value at Risk</th>
                <th className="px-4 py-3 font-medium">FEFO Action Ladder</th>
                <th className="px-4 py-3 font-medium text-right">Execute Step</th>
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
                      <div className="font-mono text-[11px] text-slate-500">{item.batchNo}</div>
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
                      <div className="text-[11px] text-slate-500 max-w-xs">
                        {item.actionLadderDetail}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {item.resolvedAction ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 whitespace-nowrap">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {item.resolvedAction}
                        </span>
                      ) : (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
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
                              onClick={() => onSelectProposal(matchingTransfer)}
                              className="whitespace-nowrap rounded border border-teal-300 bg-teal-50 px-2 py-1 text-[11px] font-medium text-teal-900 hover:bg-teal-100"
                            >
                              Transfer
                            </button>
                          )}
                          <button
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

        {/* Overstock Capital Tied-Up Callout (Section 9.4 Medicine Z at C: 60d cover, 0 expiry risk) */}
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
                    <p className="mt-0.5 text-[11px] text-slate-500">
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
              <Award className="h-4 w-4 text-teal-700" />
              Donor Transfer Credit Ledger (Section 7.5)
            </h3>
            <p className="text-xs text-slate-500">
              Donors earn priority credits for every approved transfer—redeemable during future
              shortages or settled by district funds.
            </p>
          </div>

          <div className="grid grid-cols-5 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/60">
            {facilityCredits.map(({ facility, earned }) => (
              <div key={facility.id} className="p-3 text-center">
                <p className="text-[11px] font-medium text-slate-500">Fac {facility.code}</p>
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
                  <p className="text-[11px] text-slate-500">
                    {medMap[c.medicineId]?.name} · {c.units}u ({formatInrExact(c.valueInr)}) ·{' '}
                    {c.timestamp}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono font-semibold tabular-nums text-emerald-700">
                    +{c.credits} cr
                  </p>
                  <p className="text-[11px] text-slate-500">{c.status}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Donor Shareability / Programme Restrictions */}
        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-teal-700" />
              Shareability & Programme Restriction Locks
            </h3>
            <p className="text-xs text-slate-500">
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
                  <p className="text-[11px] text-slate-500 truncate">
                    {m.shareable
                      ? `Eligible for safety-locked inter-facility transfers (Tier ${m.tier})`
                      : m.nonShareableReason || 'Marked non-shareable by facility manager'}
                  </p>
                </div>
                <button
                  onClick={() => onToggleShareable(m.id, !m.shareable)}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    m.shareable
                      ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  }`}
                >
                  {m.shareable ? (
                    <>
                      <Unlock className="h-3 w-3 text-emerald-600" />
                      Shareable
                    </>
                  ) : (
                    <>
                      <Lock className="h-3 w-3 text-amber-700" />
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
