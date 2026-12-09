import { useState } from 'react';
import { AlertTriangle, Clock, Stethoscope } from 'lucide-react';
import type { CriticalityTier, Medicine, ProposalItem } from '../../types/supply';

interface ClinicalGovernancePanelProps {
  medicines: Medicine[];
  slaHoursElapsed: number;
  escalatedProposals: ProposalItem[];
  activeSubstituteAlerts: ProposalItem[];
  onSetMedicineTier: (medicineId: string, tier: CriticalityTier) => void;
  onUpdateSubstitutes: (medicineId: string, substitutes: string[]) => void;
  onSimulateSlaAdvance: (addHours: number) => void;
  onSelectProposal: (proposal: ProposalItem) => void;
}

export function ClinicalGovernancePanel({
  medicines,
  slaHoursElapsed,
  escalatedProposals,
  activeSubstituteAlerts,
  onSetMedicineTier,
  onUpdateSubstitutes,
  onSimulateSlaAdvance,
  onSelectProposal,
}: ClinicalGovernancePanelProps) {
  const [editingSubMedId, setEditingSubMedId] = useState<string | null>(null);
  const [subDraft, setSubDraft] = useState('');

  return (
    <div className="space-y-6">
      {/* SLA Auto-Escalation Simulator & Early Doctor Alerts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Clock className="h-4 w-4 text-teal-700" aria-hidden="true" />
              Approval SLA Escalation Monitor
            </h3>
            <span className="font-mono text-xs tabular-nums text-slate-600">
              Shift elapsed: {slaHoursElapsed}h · Escalated: {escalatedProposals.length}
            </span>
          </div>
          <p className="text-xs text-slate-600">
            Section 7.4: Unapproved Tier-1 proposals auto-escalate to the Chief Medical Officer
            after 4 hours; Tier-2 after 24 hours. Test SLA progression live:
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onSimulateSlaAdvance(4)}
              className="whitespace-nowrap rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100"
            >
              Advance Clock +4h (Trigger Tier-1 Escalation)
            </button>
            <button
              type="button"
              onClick={() => onSimulateSlaAdvance(24)}
              className="whitespace-nowrap rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100"
            >
              Advance +24h
            </button>
            <button
              type="button"
              onClick={() => onSimulateSlaAdvance(0)}
              className="whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Reset Shift Clock
            </button>
          </div>

          {escalatedProposals.length > 0 && (
            <div className="divide-y divide-red-100 rounded-md border border-red-200 bg-red-50/50">
              {escalatedProposals.slice(0, 4).map((p) => (
                <button
                  key={p.id}
                  type="button"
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
            <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
            Active Early Doctor Alerts (Network Shortage Coverage)
          </h3>
          <p className="text-xs text-slate-600">
            Section 7.3: When no transfer or order can arrive before stockout, MedGrid surfaces
            CMO-approved therapeutic substitutes to treating departments.{' '}
            <strong>Automatic substitution is strictly disabled.</strong>
          </p>

          {activeSubstituteAlerts.length === 0 ? (
            <p className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              No active network-wide stockout substitute alerts right now. Trigger the Medicine Y
              Outbreak Stress Test to preview an outbreak clinician alert.
            </p>
          ) : (
            <div className="divide-y divide-amber-100 rounded-md border border-amber-200 bg-amber-50/40">
              {activeSubstituteAlerts.map((p) => (
                <div key={p.id} className="p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{p.title}</span>
                    <button
                      type="button"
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
            <Stethoscope className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Essential Medicines Criticality Tier &amp; Substitute Registry (CMO Adjustable)
          </h3>
          <p className="text-xs text-slate-600">
            Tier 1: Alert below P90 + 7d (4h SLA, auto-escalate) · Tier 2: Alert below P90 + 3d (24h
            SLA) · Tier 3: Alert below P90 (72h SLA).
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th scope="col" className="px-4 py-3 font-medium">
                  Medicine &amp; Form
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Departments
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Criticality Tier (Click to Adjust)
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Clinician-Approved Substitutes
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {medicines.map((med) => {
                const isEditing = editingSubMedId === med.id;
                return (
                  <tr key={med.id} className="hover:bg-slate-50/50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{med.name}</div>
                      <div className="text-[11px] text-slate-600">
                        {med.strength} · {med.form} · Pack {med.packSize}
                        {med.coldChain ? ' · Cold-chain' : ''}
                        {med.controlled ? ' · Controlled' : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-slate-600">{med.departments.join(', ')}</td>
                    <td className="px-3 py-3">
                      <div
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5"
                        role="group"
                        aria-label={`Criticality tier for ${med.name}`}
                      >
                        {([1, 2, 3] as CriticalityTier[]).map((t) => (
                          <button
                            key={t}
                            type="button"
                            aria-pressed={med.tier === t}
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
                            aria-label={`Approved substitutes for ${med.name}`}
                            value={subDraft}
                            onChange={(e) => setSubDraft(e.target.value)}
                            placeholder="Comma-separated approved substitutes"
                            className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateSubstitutes(med.id, subDraft.split(','));
                              setEditingSubMedId(null);
                            }}
                            className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-teal-800"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSubMedId(null)}
                            className="text-[11px] text-slate-600 hover:text-slate-900"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-slate-700">{med.substitutes.join(' · ')}</span>
                          <button
                            type="button"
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
  );
}
