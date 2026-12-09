import { useMemo, useState } from 'react';
import { AlertTriangle, Clock, Layers, Pill, Search, Stethoscope } from 'lucide-react';
import type { EngineResult } from '../engine/supplyEngine';
import type {
  CriticalityTier,
  Facility,
  InventoryBatch,
  Medicine,
  ProposalItem,
} from '../types/supply';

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
  const [editingSubMedId, setEditingSubMedId] = useState<string | null>(null);
  const [subDraft, setSubDraft] = useState('');

  // Batch Explorer filters & quick dispensing state
  const [facFilter, setFacFilter] = useState<string>('all');
  const [batchSearch, setBatchSearch] = useState('');
  const [dispFacId, setDispFacId] = useState('fac-a');
  const [dispMedId, setDispMedId] = useState('med-x');
  const [dispUnits, setDispUnits] = useState(2);

  // Inline hold editing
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
      {/* Header & Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Clinical Safety Governance, Criticality Tiers & Batch Inventory
          </h2>
          <p className="text-xs text-slate-500">
            CMO controls for essential medicine tiering, clinician-approved therapeutic
            alternatives, SLA escalations, and batch-level FEFO stock holds.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1">
          <button
            onClick={() => setSubTab('cmo')}
            className={`whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              subTab === 'cmo'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            CMO Tiers & Substitutes ({medicines.length})
          </button>
          <button
            onClick={() => setSubTab('batches')}
            className={`whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              subTab === 'batches'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            Batch Explorer & FEFO Dispensing ({batches.length})
          </button>
        </div>
      </div>

      {/* TAB 1: CMO Clinical Governance */}
      {subTab === 'cmo' && (
        <div className="space-y-6">
          {/* SLA Auto-Escalation Simulator & Early Doctor Alerts */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Clock className="h-4 w-4 text-teal-700" />
                  Approval SLA Escalation Monitor
                </h3>
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  Shift elapsed: {slaHoursElapsed}h · Escalated: {escalatedProposals.length}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Section 7.4: Unapproved Tier-1 proposals auto-escalate to the Chief Medical Officer
                after 4 hours; Tier-2 after 24 hours. Test SLA progression live:
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => onSimulateSlaAdvance(4)}
                  className="whitespace-nowrap rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
                >
                  Advance Clock +4h (Trigger Tier-1 Escalation)
                </button>
                <button
                  onClick={() => onSimulateSlaAdvance(24)}
                  className="whitespace-nowrap rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100"
                >
                  Advance +24h
                </button>
                <button
                  onClick={() => onSimulateSlaAdvance(0)}
                  className="whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Reset Shift Clock
                </button>
              </div>

              {escalatedProposals.length > 0 && (
                <div className="divide-y divide-red-100 rounded-md border border-red-200 bg-red-50/50">
                  {escalatedProposals.slice(0, 4).map((p) => (
                    <button
                      key={p.id}
                      onClick={() => onSelectProposal(p)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-red-50"
                    >
                      <span className="font-medium text-red-900 truncate pr-2">{p.title}</span>
                      <span className="font-mono text-[11px] font-semibold text-red-700 whitespace-nowrap">
                        Escalated → CMO
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Active Early Doctor Substitute Alerts */}
            <section className="rounded-lg border border-amber-200 bg-white p-5 space-y-3">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <AlertTriangle className="h-4 w-4 text-amber-700" />
                Active Early Doctor Alerts (Network Shortage Coverage)
              </h3>
              <p className="text-xs text-slate-600">
                Section 7.3: When no transfer or order can arrive before stockout, MedGrid surfaces
                CMO-approved therapeutic substitutes to treating departments.{' '}
                <strong>Automatic substitution is strictly disabled.</strong>
              </p>

              {activeSubstituteAlerts.length === 0 ? (
                <p className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                  No active network-wide stockout substitute alerts right now. Trigger the Medicine
                  Y Outbreak Stress Test to preview an outbreak clinician alert.
                </p>
              ) : (
                <div className="divide-y divide-amber-100 rounded-md border border-amber-200 bg-amber-50/40">
                  {activeSubstituteAlerts.map((p) => (
                    <div key={p.id} className="p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{p.title}</span>
                        <button
                          onClick={() => onSelectProposal(p)}
                          className="text-teal-700 font-medium hover:underline whitespace-nowrap"
                        >
                          Inspect Proposal
                        </button>
                      </div>
                      <p className="text-slate-600">Departments notified: {p.whoAffected}</p>
                      <p className="font-medium text-amber-900">
                        Approved alternatives: {p.substitutes?.join(' · ')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* CMO Essential Medicines Tiering & Substitute Registry */}
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Stethoscope className="h-4 w-4 text-teal-700" />
                Essential Medicines Criticality Tier & Substitute Registry (CMO Adjustable)
              </h3>
              <p className="text-xs text-slate-500">
                Tier 1: Alert below P90 + 7d (4h SLA, auto-escalate) · Tier 2: Alert below P90 + 3d
                (24h SLA) · Tier 3: Alert below P90 (72h SLA).
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="px-4 py-3 font-medium">Medicine & Form</th>
                    <th className="px-3 py-3 font-medium">Departments</th>
                    <th className="px-3 py-3 font-medium">Criticality Tier (Click to Adjust)</th>
                    <th className="px-4 py-3 font-medium">Clinician-Approved Substitutes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {medicines.map((med) => {
                    const isEditing = editingSubMedId === med.id;
                    return (
                      <tr key={med.id} className="hover:bg-slate-50/50">
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{med.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {med.strength} · {med.form} · Pack {med.packSize}
                            {med.coldChain ? ' · Cold-chain' : ''}
                            {med.controlled ? ' · Controlled' : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-slate-600">{med.departments.join(', ')}</td>
                        <td className="px-3 py-3">
                          <div className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5">
                            {([1, 2, 3] as CriticalityTier[]).map((t) => (
                              <button
                                key={t}
                                onClick={() => onSetMedicineTier(med.id, t)}
                                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                                  med.tier === t
                                    ? t === 1
                                      ? 'bg-red-700 text-white'
                                      : t === 2
                                        ? 'bg-amber-600 text-white'
                                        : 'bg-slate-700 text-white'
                                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                                }`}
                              >
                                T{t} ({t === 1 ? '4h' : t === 2 ? '24h' : '72h'})
                              </button>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {isEditing ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={subDraft}
                                onChange={(e) => setSubDraft(e.target.value)}
                                placeholder="Comma-separated approved substitutes"
                                className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                              />
                              <button
                                onClick={() => {
                                  onUpdateSubstitutes(med.id, subDraft.split(','));
                                  setEditingSubMedId(null);
                                }}
                                className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-teal-800"
                              >
                                Save
                              </button>
                              <button
                                onClick={() => setEditingSubMedId(null)}
                                className="text-[11px] text-slate-500 hover:text-slate-800"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-slate-700">{med.substitutes.join(' · ')}</span>
                              <button
                                onClick={() => {
                                  setEditingSubMedId(med.id);
                                  setSubDraft(med.substitutes.join(', '));
                                }}
                                className="text-[11px] font-medium text-teal-700 hover:underline whitespace-nowrap"
                              >
                                Edit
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
          </section>
        </div>
      )}

      {/* TAB 2: Batch-Level Inventory Explorer & Live FEFO Dispensing */}
      {subTab === 'batches' && (
        <div className="space-y-6">
          {/* Quick Aggregate FEFO Dispensing Bar */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Pill className="h-4 w-4 text-teal-700" />
              Record Aggregate Daily Dispensing (FEFO Auto-Deduction)
            </h3>
            <p className="text-xs text-slate-500">
              Deducts usable stock starting from the earliest-expiring batch first and recalculates
              Days of Cover across the network (zero patient identifiers stored).
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 items-end text-xs">
              <div>
                <label className="block font-medium text-slate-700">Facility</label>
                <select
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
                <label className="block font-medium text-slate-700">Medicine</label>
                <select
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
                <label className="block font-medium text-slate-700">Units Dispensed</label>
                <input
                  type="number"
                  min={1}
                  value={dispUnits}
                  onChange={(e) => setDispUnits(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </div>
              <button
                onClick={() => onRecordDispensing(dispFacId, dispMedId, dispUnits)}
                className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
              >
                Log FEFO Dispensing
              </button>
            </div>
          </section>

          {/* Batch Explorer Table */}
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Layers className="h-4 w-4 text-teal-700" />
                Batch Inventory Ledger (Usable = On-Hand − Expired − Quarantined − Reserved)
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={batchSearch}
                    onChange={(e) => setBatchSearch(e.target.value)}
                    placeholder="Search batch or medicine..."
                    className="w-48 rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs focus:border-teal-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <select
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
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="px-4 py-2.5 font-medium">Facility & Batch</th>
                    <th className="px-3 py-2.5 font-medium">Medicine</th>
                    <th className="px-3 py-2.5 font-medium text-right">On-Hand</th>
                    <th className="px-3 py-2.5 font-medium text-right">Quarantined</th>
                    <th className="px-3 py-2.5 font-medium text-right">Reserved</th>
                    <th className="px-3 py-2.5 font-medium text-right">Usable</th>
                    <th className="px-3 py-2.5 font-medium text-right">Expiry</th>
                    <th className="px-3 py-2.5 font-medium">Source & Age</th>
                    <th className="px-4 py-2.5 font-medium text-right">Holds</th>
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
                          <div className="font-mono text-[11px] text-slate-500">{b.batchNo}</div>
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-800">{med?.name}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {b.quantity}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-800">
                          {isEditing ? (
                            <input
                              type="number"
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
                        <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">
                          {b.source} ·{' '}
                          {b.lastUpdatedDaysAgo === 0 ? 'Today' : `${b.lastUpdatedDaysAgo}d ago`}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                onClick={() => {
                                  onUpdateBatchHolds(b.id, holdQuarantine, holdReserve);
                                  setEditHoldBatchId(null);
                                }}
                                className="rounded bg-teal-700 px-2 py-0.5 text-[11px] font-medium text-white"
                              >
                                Save
                              </button>
                              <button
                                onClick={() => setEditHoldBatchId(null)}
                                className="text-[11px] text-slate-500"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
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
