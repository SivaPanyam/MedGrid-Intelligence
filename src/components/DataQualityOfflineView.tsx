import { useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck } from 'lucide-react';
import type { EngineResult } from '../engine';
import type { AuditVerifyResult } from '../services/apiClient';
import type {
  AuditLogEntry,
  Facility,
  FeedbackEntry,
  InventoryBatch,
  Medicine,
  OfflineCountDraft,
  ProposalItem,
} from '../types/supply';
import type { ConsumptionCsvRow } from '../utils/csvImport';
import { AuditIntegrityPanel } from './data-quality/AuditIntegrityPanel';
import { CsvIngestionPanel } from './data-quality/CsvIngestionPanel';
import { OfflineQueuePanel } from './data-quality/OfflineQueuePanel';

interface DataQualityOfflineViewProps {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  engine: EngineResult;
  feedback: FeedbackEntry[];
  auditLog: AuditLogEntry[];
  auditVerification?: AuditVerifyResult | null;
  offlineQueue: OfflineCountDraft[];
  offlineMode: boolean;
  browserOnline?: boolean;
  onSetOfflineMode: (offline: boolean) => void;
  onVerifyCount: (
    facilityId: string,
    medicineId: string,
    countedQty: number,
    expiryDays: number,
    batchNo?: string
  ) => void;
  onSubmitOfflineCount: (draft: Omit<OfflineCountDraft, 'id' | 'submittedAt' | 'synced'>) => void;
  onSyncOfflineQueue: () => void;
  onImportCsv: (csvText: string) => { updatedCount: number; errors: string[] };
  onImportConsumption?: (rows: ConsumptionCsvRow[]) => void;
  onImportFhir: (jsonText: string) => { updatedCount: number; error?: string };
  onVerifyAuditChain?: () => void;
  onSelectProposal: (proposal: ProposalItem) => void;
}

export function DataQualityOfflineView({
  facilities,
  medicines,
  batches,
  engine,
  feedback,
  auditLog,
  auditVerification,
  offlineQueue,
  offlineMode,
  browserOnline = true,
  onSetOfflineMode,
  onVerifyCount,
  onSubmitOfflineCount,
  onSyncOfflineQueue,
  onImportCsv,
  onImportConsumption,
  onImportFhir,
  onVerifyAuditChain,
  onSelectProposal,
}: DataQualityOfflineViewProps) {
  const [subTab, setSubTab] = useState<'quality' | 'offline_csv' | 'audit'>('quality');

  const facilityMap = useMemo(
    () => Object.fromEntries(facilities.map((f) => [f.id, f])),
    [facilities]
  );
  const medMap = useMemo(() => Object.fromEntries(medicines.map((m) => [m.id, m])), [medicines]);

  const verifyTasks = useMemo(
    () => engine.proposals.filter((p) => p.type === 'verify_count'),
    [engine.proposals]
  );

  const lowConfidenceForecasts = useMemo(
    () => engine.forecasts.filter((f) => f.dataConfidencePct < 70),
    [engine.forecasts]
  );

  const wapeMetrics = useMemo(() => {
    const avgBaseline =
      engine.forecasts.reduce((s, f) => s + f.wapeBaselinePct, 0) /
      Math.max(1, engine.forecasts.length);
    const avgModel =
      engine.forecasts.reduce((s, f) => s + f.wapeModelPct, 0) /
      Math.max(1, engine.forecasts.length);
    const demotedCount = engine.forecasts.filter((f) => f.modelDemoted).length;
    return {
      avgBaseline: avgBaseline.toFixed(1),
      avgModel: avgModel.toFixed(1),
      improvementPct: (((avgBaseline - avgModel) / Math.max(0.1, avgBaseline)) * 100).toFixed(1),
      demotedCount,
    };
  }, [engine.forecasts]);

  const pendingOfflineCount = offlineQueue.filter((q) => !q.synced).length;

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Data Quality, Offline Rural Entry &amp; Governance Audit
          </h2>
          <p className="text-xs text-slate-500">
            Handles imperfect real-world records: verifies low-confidence counts before ordering,
            supports offline PHC entry, and logs every human decision immutably.
          </p>
        </div>

        <div
          className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1"
          role="tablist"
        >
          {[
            { id: 'quality', label: `Verify-Count & Learning (${verifyTasks.length})` },
            { id: 'offline_csv', label: `Rural Offline & CSV (${pendingOfflineCount})` },
            { id: 'audit', label: `Audit Trail (${auditLog.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={subTab === t.id}
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                subTab === t.id
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: Verify-Count Tasks + Forecast WAPE Calibration & Feedback Learning */}
      {subTab === 'quality' && (
        <div className="space-y-6">
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <ClipboardCheck className="h-4 w-4 text-teal-700" />
                Low-Confidence Records Holding Recommendations (Confidence &lt; 70%)
              </h3>
              <p className="text-xs text-slate-500">
                Section 7.1: When records are stale or mismatched, MedGrid asks for a quick physical
                bin count instead of issuing an unsafe transfer or purchase.
              </p>
            </div>

            {lowConfidenceForecasts.length === 0 ? (
              <div className="flex items-center gap-2 px-5 py-8 text-sm text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                All facility-medicine records currently meet the ≥ 70% Data Confidence threshold.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {lowConfidenceForecasts.map((fo) => {
                  const fac = facilityMap[fo.facilityId];
                  const med = medMap[fo.medicineId];
                  const prop = verifyTasks.find(
                    (p) => p.targetFacilityId === fo.facilityId && p.medicineId === fo.medicineId
                  );
                  return (
                    <div
                      key={`${fo.facilityId}:${fo.medicineId}`}
                      className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-semibold tabular-nums text-red-700">
                            {fo.dataConfidencePct}% Confidence
                          </span>
                          <span className="text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-medium text-slate-900">{fac?.shortName}</span>
                          <span className="text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-semibold text-slate-900">{med?.name}</span>
                        </div>
                        <p className="text-xs text-slate-600">
                          Issues: {fo.dataQualityIssues.join(' · ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {prop && (
                          <button
                            type="button"
                            onClick={() => onSelectProposal(prop)}
                            className="whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Open Verify Form
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onVerifyCount(
                              fo.facilityId,
                              fo.medicineId,
                              Math.max(12, fo.usableStock + 15),
                              135
                            )
                          }
                          className="whitespace-nowrap rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
                        >
                          Quick Verify Count
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Forecast Accuracy (WAPE)</h3>
              <p className="text-xs text-slate-500">
                Models are upgraded only when backtests beat the naive baseline by ≥ 15% and are
                automatically demoted if they underperform.
              </p>
              <dl className="space-y-2.5 border-t border-slate-100 pt-3 text-xs">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Naive Baseline WAPE</dt>
                  <dd className="font-mono font-semibold tabular-nums text-slate-700">
                    {wapeMetrics.avgBaseline}%
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">MedGrid Ladder WAPE</dt>
                  <dd className="font-mono font-semibold tabular-nums text-emerald-700">
                    {wapeMetrics.avgModel}%
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Relative Error Reduction</dt>
                  <dd className="font-mono font-semibold tabular-nums text-teal-800">
                    -{wapeMetrics.improvementPct}% (Target ≥ 15%)
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Auto-Demoted Series</dt>
                  <dd className="font-mono font-semibold tabular-nums text-amber-700">
                    {wapeMetrics.demotedCount}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="rounded-lg border border-slate-200 bg-white overflow-hidden lg:col-span-2">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Operator Feedback &amp; Threshold Calibration Log
                </h3>
              </div>
              <div className="divide-y divide-slate-200 max-h-64 overflow-y-auto">
                {feedback.map((fb) => (
                  <div key={fb.id} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {fb.reasonCode} ·{' '}
                        <span className="font-normal text-slate-600">
                          {medMap[fb.medicineId]?.name} ({facilityMap[fb.facilityId]?.shortName})
                        </span>
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-600">
                        {fb.timestamp} · {fb.actor}
                      </span>
                    </div>
                    <p className="text-slate-600">{fb.note}</p>
                    <p className="text-[11px] font-medium text-teal-800">
                      Learning effect: {fb.tuningEffect}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: Rural PHC Offline-First Count Mode + CSV/FHIR Import */}
      {subTab === 'offline_csv' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <OfflineQueuePanel
            facilities={facilities}
            medicines={medicines}
            batches={batches}
            facilityMap={facilityMap}
            medMap={medMap}
            offlineQueue={offlineQueue}
            offlineMode={offlineMode}
            browserOnline={browserOnline}
            pendingOfflineCount={pendingOfflineCount}
            onSetOfflineMode={onSetOfflineMode}
            onSubmitOfflineCount={onSubmitOfflineCount}
            onSyncOfflineQueue={onSyncOfflineQueue}
          />
          <CsvIngestionPanel
            facilities={facilities}
            medicines={medicines}
            onImportCsv={onImportCsv}
            onImportConsumption={onImportConsumption}
            onImportFhir={onImportFhir}
          />
        </div>
      )}

      {/* TAB 3: Immutable Audit Trail & Privacy Compliance */}
      {subTab === 'audit' && (
        <AuditIntegrityPanel
          auditLog={auditLog}
          auditVerification={auditVerification}
          onVerifyAuditChain={onVerifyAuditChain}
        />
      )}
    </div>
  );
}
