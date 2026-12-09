import { useMemo, useState } from 'react';
import { Layers, Pill, Search } from 'lucide-react';
import type { EngineResult } from '../engine/supplyEngine';
import type {
  CriticalityTier,
  Facility,
  InventoryBatch,
  Medicine,
  ProposalItem,
} from '../types/supply';
import { ClinicalGovernancePanel } from './inventory/ClinicalGovernancePanel';

interface InventoryClinicalViewProps {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  engine: EngineResult;
  slaHoursElapsed: number;
  onSetMedicineTier: (medicineId: string, tier: CriticalityTier) => void;
  onUpdateSubstitutes: (medicineId: string, substitutes: string[]) => void;
  onRecordDispensing: (facilityId: string, medicineId: string, units: number) => void;
  onUpdateBatchHolds: (batchId: string, quarantinedQty: number, reservedQty: number) => void;
  onSimulateSlaAdvance: (addHours: number) => void;
  onSelectProposal: (proposal: ProposalItem) => void;
}

export function InventoryClinicalView({
  facilities,
  medicines,
  batches,
  engine,
  slaHoursElapsed,
  onSetMedicineTier,
  onUpdateSubstitutes,
  onRecordDispensing,
  onUpdateBatchHolds,
  onSimulateSlaAdvance,
  onSelectProposal,
}: InventoryClinicalViewProps) {
  const [subTab, setSubTab] = useState<'cmo' | 'batches'>('cmo');
  const [facFilter, setFacFilter] = useState<string>('all');
  const [batchSearch, setBatchSearch] = useState('');
  const [dispFacId, setDispFacId] = useState('fac-a');
  const [dispMedId, setDispMedId] = useState('med-x');
  const [dispUnits, setDispUnits] = useState(2);

  const [editHoldBatchId, setEditHoldBatchId] = useState<string | null>(null);
  const [holdQuarantine, setHoldQuarantine] = useState(0);
  const [holdReserve, setHoldReserve] = useState(0);

  const facilityMap = useMemo(
    () => Object.fromEntries(facilities.map((f) => [f.id, f])),
    [facilities]
  );
  const medMap = useMemo(() => Object.fromEntries(medicines.map((m) => [m.id, m])), [medicines]);

  const activeSubstituteAlerts = useMemo(
    () =>
      engine.proposals.filter(
        (p) => p.substitutes && p.substitutes.length > 0 && p.status !== 'received'
      ),
    [engine.proposals]
  );

  const escalatedProposals = useMemo(
    () => engine.proposals.filter((p) => p.slaEscalated),
    [engine.proposals]
  );

  const filteredBatches = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    return batches
      .filter((b) => {
        if (facFilter !== 'all' && b.facilityId !== facFilter) return false;
        if (!q) return true;
        const med = medMap[b.medicineId];
        return (
          b.batchNo.toLowerCase().includes(q) ||
          (med?.name || '').toLowerCase().includes(q) ||
          (med?.genericName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.expiryDaysFromNow - b.expiryDaysFromNow);
  }, [batches, facFilter, batchSearch, medMap]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Clinical Safety Governance, Criticality Tiers &amp; Batch Inventory
          </h2>
          <p className="text-xs text-slate-600">
            CMO controls for essential medicine tiering, clinician-approved therapeutic
            alternatives, SLA escalations, and batch-level FEFO stock holds.
          </p>
        </div>

        <div
          className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1"
          role="group"
          aria-label="Clinical view mode"
        >
          <button
            type="button"
            aria-pressed={subTab === 'cmo'}
            onClick={() => setSubTab('cmo')}
            className={`whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              subTab === 'cmo'
                ? 'bg-teal-700 text-white'
                : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            CMO Tiers &amp; Substitutes ({medicines.length})
          </button>
          <button
            type="button"
            aria-pressed={subTab === 'batches'}
            onClick={() => setSubTab('batches')}
            className={`whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              subTab === 'batches'
                ? 'bg-teal-700 text-white'
                : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            Batch Explorer &amp; FEFO Dispensing ({batches.length})
          </button>
        </div>
      </div>

      {subTab === 'cmo' && (
        <ClinicalGovernancePanel
          medicines={medicines}
          slaHoursElapsed={slaHoursElapsed}
          escalatedProposals={escalatedProposals}
          activeSubstituteAlerts={activeSubstituteAlerts}
          onSetMedicineTier={onSetMedicineTier}
          onUpdateSubstitutes={onUpdateSubstitutes}
          onSimulateSlaAdvance={onSimulateSlaAdvance}
          onSelectProposal={onSelectProposal}
        />
      )}

      {subTab === 'batches' && (
        <div className="space-y-6">
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Pill className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Record Aggregate Daily Dispensing (FEFO Auto-Deduction)
            </h3>
            <p className="text-xs text-slate-600">
              Deducts usable stock starting from the earliest-expiring batch first and recalculates
              Days of Cover across the network (zero patient identifiers stored).
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 items-end text-xs">
              <div>
                <label htmlFor="disp-fac-select" className="block font-medium text-slate-700">
                  Facility
                </label>
                <select
                  id="disp-fac-select"
                  value={dispFacId}
                  onChange={(e) => setDispFacId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                >
                  {facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.shortName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="disp-med-select" className="block font-medium text-slate-700">
                  Medicine
                </label>
                <select
                  id="disp-med-select"
                  value={dispMedId}
                  onChange={(e) => setDispMedId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                >
                  {medicines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="disp-units-input" className="block font-medium text-slate-700">
                  Units Dispensed
                </label>
                <input
                  id="disp-units-input"
                  type="number"
                  min={1}
                  value={dispUnits}
                  onChange={(e) => setDispUnits(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </div>
              <button
                type="button"
                onClick={() => onRecordDispensing(dispFacId, dispMedId, dispUnits)}
                className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
              >
                Log FEFO Dispensing
              </button>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Layers className="h-4 w-4 text-teal-700" aria-hidden="true" />
                Batch Inventory Ledger (Usable = On-Hand − Expired − Quarantined − Reserved)
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    aria-label="Search batch or medicine"
                    value={batchSearch}
                    onChange={(e) => setBatchSearch(e.target.value)}
                    placeholder="Search batch or medicine..."
                    className="w-48 rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <select
                  aria-label="Filter batches by facility"
                  value={facFilter}
                  onChange={(e) => setFacFilter(e.target.value)}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  <option value="all">All Facilities</option>
                  {facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.shortName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th scope="col" className="px-4 py-2.5 font-medium">
                      Facility &amp; Batch
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      Medicine
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium text-right">
                      On-Hand
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium text-right">
                      Quarantined
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium text-right">
                      Reserved
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium text-right">
                      Usable
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium text-right">
                      Expiry
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      Source &amp; Age
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-medium text-right">
                      Holds
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredBatches.map((b) => {
                    const fac = facilityMap[b.facilityId];
                    const med = medMap[b.medicineId];
                    const usable = Math.max(0, b.quantity - b.quarantinedQty - b.reservedQty);
                    const isEditing = editHoldBatchId === b.id;

                    return (
                      <tr key={b.id} className="hover:bg-slate-50/50">
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900">{fac?.shortName}</div>
                          <div className="font-mono text-[11px] text-slate-600">{b.batchNo}</div>
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-800">{med?.name}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {b.quantity}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-800">
                          {isEditing ? (
                            <input
                              type="number"
                              aria-label={`Quarantined quantity for ${b.batchNo}`}
                              min={0}
                              max={b.quantity}
                              value={holdQuarantine}
                              onChange={(e) => setHoldQuarantine(Number(e.target.value))}
                              className="w-14 rounded border border-slate-300 px-1.5 py-0.5 text-right font-mono text-xs"
                            />
                          ) : (
                            b.quarantinedQty
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {isEditing ? (
                            <input
                              type="number"
                              aria-label={`Reserved quantity for ${b.batchNo}`}
                              min={0}
                              max={b.quantity}
                              value={holdReserve}
                              onChange={(e) => setHoldReserve(Number(e.target.value))}
                              className="w-14 rounded border border-slate-300 px-1.5 py-0.5 text-right font-mono text-xs"
                            />
                          ) : (
                            b.reservedQty
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-teal-800">
                          {usable}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                            b.expiryDaysFromNow <= 35
                              ? 'font-semibold text-red-700'
                              : 'text-slate-700'
                          }`}
                        >
                          {b.expiryDaysFromNow}d
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                          {b.source} ·{' '}
                          {b.lastUpdatedDaysAgo === 0 ? 'Today' : `${b.lastUpdatedDaysAgo}d ago`}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateBatchHolds(b.id, holdQuarantine, holdReserve);
                                  setEditHoldBatchId(null);
                                }}
                                className="rounded bg-teal-700 px-2 py-0.5 text-[11px] font-medium text-white"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditHoldBatchId(null)}
                                className="text-[11px] text-slate-600 hover:text-slate-900"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditHoldBatchId(b.id);
                                setHoldQuarantine(b.quarantinedQty);
                                setHoldReserve(b.reservedQty);
                              }}
                              className="text-[11px] font-medium text-teal-700 hover:underline"
                            >
                              Adjust Hold
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
