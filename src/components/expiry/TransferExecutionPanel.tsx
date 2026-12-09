import { ArrowRight, Download, Route, Truck } from 'lucide-react';
import type { EngineResult } from '../../engine/supplyEngine';
import type { Facility, Medicine, ProposalItem } from '../../types/supply';
import { downloadCsv, formatInrExact } from '../../utils/format';

export type TransferStatusFilter = 'all' | 'proposed' | 'in_flight' | 'completed';

interface TransferExecutionPanelProps {
  facilityMap: Record<string, Facility>;
  medMap: Record<string, Medicine>;
  engine: EngineResult;
  transferProposals: ProposalItem[];
  filteredTransfers: ProposalItem[];
  statusFilter: TransferStatusFilter;
  onChangeStatusFilter: (f: TransferStatusFilter) => void;
  onSelectProposal: (p: ProposalItem) => void;
  onDispatch: (p: ProposalItem) => void;
  onDispatchRouteManifest: (manifestId: string, routeWindow: string, transferIds: string[]) => void;
  onConfirmReceipt: (p: ProposalItem) => void;
}

export function TransferExecutionPanel({
  facilityMap,
  medMap,
  engine,
  transferProposals,
  filteredTransfers,
  statusFilter,
  onChangeStatusFilter,
  onSelectProposal,
  onDispatch,
  onDispatchRouteManifest,
  onConfirmReceipt,
}: TransferExecutionPanelProps) {
  return (
    <>
      {/* Transfer Proposals & Execution Tracking */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Truck className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Inter-Facility Transfers &amp; Execution Board
            </h2>
            <p className="text-xs text-slate-600">
              Batched route windows, cold-chain verification, donor impact previews, and discrepancy
              fallback re-matching.
            </p>
          </div>

          <div
            className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-1"
            role="group"
            aria-label="Filter transfers by status"
          >
            {[
              { id: 'all' as const, label: `All (${transferProposals.length})` },
              { id: 'proposed' as const, label: 'Awaiting Approval' },
              { id: 'in_flight' as const, label: 'Approved / In Transit' },
              { id: 'completed' as const, label: 'Received / Declined' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={statusFilter === tab.id}
                onClick={() => onChangeStatusFilter(tab.id)}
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
                      : 'text-amber-800 font-medium';

            return (
              <div
                key={prop.id}
                className="flex flex-col gap-3 px-5 py-4 hover:bg-slate-50/70 transition-colors lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span className={`${statusText} capitalize`}>{prop.status}</span>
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
                    <span className="text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-normal text-slate-700 inline-flex items-center gap-1.5">
                      {donor?.shortName}
                      <ArrowRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      {receiver?.shortName}
                    </span>
                  </div>

                  {prop.donorPreview && (
                    <p className="font-mono text-[11px] tabular-nums text-slate-600">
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
                    type="button"
                    onClick={() => onSelectProposal(prop)}
                    className="whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                  >
                    Donor Preview &amp; Why
                  </button>
                  {prop.status === 'approved' && (
                    <button
                      type="button"
                      onClick={() => onDispatch(prop)}
                      className="whitespace-nowrap rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
                    >
                      Dispatch Van
                    </button>
                  )}
                  {prop.status === 'dispatched' && (
                    <button
                      type="button"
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
            <div className="px-5 py-8 text-center text-sm text-slate-600">
              No transfers in this filter view.
            </div>
          )}
        </div>
      </section>

      {/* Logistics Batched Route Manifests */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Route className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Logistics Batched Route Manifests
            </h2>
            <p className="text-xs text-slate-600">
              Approved transfers from the same donor and route window are consolidated into a single
              district van manifest with cold-chain and controlled-escort verification.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-slate-600">
            {engine.routeManifests.length} active manifest(s)
          </span>
        </div>

        {engine.routeManifests.length === 0 ? (
          <div className="px-5 py-6 text-xs text-slate-600">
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
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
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
                    <p className="font-mono text-[11px] tabular-nums text-slate-600">
                      {manifest.transferIds.length} stop(s) · {manifest.totalUnits} total units ·
                      Est. van cost {formatInrExact(manifest.estimatedTransportCostInr)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleExportManifest}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Manifest CSV
                    </button>
                    {manifest.status === 'Ready for Dispatch' && (
                      <button
                        type="button"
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
    </>
  );
}
