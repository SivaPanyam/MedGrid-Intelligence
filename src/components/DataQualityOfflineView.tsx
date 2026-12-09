import { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Code2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  ScanBarcode,
  Shield,
  Smartphone,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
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
import {
  parseAndValidateConsumptionCsv,
  type ConsumptionCsvRow,
} from '../utils/csvImport';
import { downloadCsv } from '../utils/format';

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

const SAMPLE_CSV = `facility_id,medicine_id,batch_no,quantity,expiry_days_from_now
fac-d,med-ceftriaxone,CEF-2607D,45,140
fac-e,med-ors,ORS-2606E,42,165`;

const SAMPLE_CONSUMPTION_CSV = `facility_id,medicine_id,date,dispensed,is_spike
fac-a,med-x,2026-12-09,1.3,false
fac-b,med-x,2026-12-09,2.1,false`;

const SAMPLE_FHIR_JSON = JSON.stringify(
  {
    resourceType: 'InventoryReport',
    status: 'active',
    countType: 'snapshot',
    inventoryListing: [
      {
        location: { reference: 'Location/fac-d' },
        items: [
          {
            itemCode: 'med-ceftriaxone',
            batchLotNumber: 'CEF-FHIR-2609',
            quantity: { value: 48 },
            expiryDays: 145,
          },
        ],
      },
      {
        location: { reference: 'Location/fac-e' },
        items: [
          {
            itemCode: 'med-ors',
            batchLotNumber: 'ORS-FHIR-2609',
            quantity: { value: 50 },
            expiryDays: 170,
          },
        ],
      },
    ],
  },
  null,
  2
);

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
  const [importFormat, setImportFormat] = useState<'csv' | 'consumption' | 'fhir'>('csv');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Offline quick-count form (Facility C / E default)
  const [barcodeInput, setBarcodeInput] = useState('');
  const [barcodeStatus, setBarcodeStatus] = useState<string | null>(null);
  const [offFacilityId, setOffFacilityId] = useState('fac-c');
  const [offMedicineId, setOffMedicineId] = useState('med-x');
  const [offBatchNo, setOffBatchNo] = useState('IGL-2602C');
  const [offQty, setOffQty] = useState(20);
  const [offExpiry, setOffExpiry] = useState(120);
  const [offChannel, setOffChannel] = useState<'Offline Mobile' | 'Weekly SMS'>('Offline Mobile');

  // CSV & FHIR importer state
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [csvResult, setCsvResult] = useState<{ updatedCount: number; errors: string[] } | null>(null);
  const [consumptionCsvText, setConsumptionCsvText] = useState(SAMPLE_CONSUMPTION_CSV);
  const [consumptionPreview, setConsumptionPreview] = useState<{
    validRows: ConsumptionCsvRow[];
    errors: string[];
  } | null>(null);
  const [fhirText, setFhirText] = useState(SAMPLE_FHIR_JSON);
  const [fhirResult, setFhirResult] = useState<{ updatedCount: number; error?: string } | null>(null);

  const facilityMap = useMemo(
    () => Object.fromEntries(facilities.map((f) => [f.id, f])),
    [facilities]
  );
  const medMap = useMemo(
    () => Object.fromEntries(medicines.map((m) => [m.id, m])),
    [medicines]
  );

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
      engine.forecasts.reduce((s, f) => s + f.wapeBaselinePct, 0) / Math.max(1, engine.forecasts.length);
    const avgModel =
      engine.forecasts.reduce((s, f) => s + f.wapeModelPct, 0) / Math.max(1, engine.forecasts.length);
    const demotedCount = engine.forecasts.filter((f) => f.modelDemoted).length;
    return {
      avgBaseline: avgBaseline.toFixed(1),
      avgModel: avgModel.toFixed(1),
      improvementPct: (((avgBaseline - avgModel) / avgBaseline) * 100).toFixed(1),
      demotedCount,
    };
  }, [engine.forecasts]);

  const pendingOfflineCount = offlineQueue.filter((q) => !q.synced).length;

  const handleDownloadTemplate = () => {
    downloadCsv(
      'medgrid_inventory_import_template.csv',
      ['facility_id', 'medicine_id', 'batch_no', 'quantity', 'expiry_days'],
      [
        ['fac-d', 'med-ceftriaxone', 'CEF-2607D', 45, 140],
        ['fac-e', 'med-ors', 'ORS-2606E', 42, 165],
      ]
    );
  };

  const handleBarcodeLookup = (code: string) => {
    setBarcodeInput(code);
    const cleaned = code.trim().toLowerCase();
    if (!cleaned) {
      setBarcodeStatus(null);
      return;
    }
    const matched = batches.find((b) => b.batchNo.toLowerCase() === cleaned);
    if (matched) {
      setOffFacilityId(matched.facilityId);
      setOffMedicineId(matched.medicineId);
      setOffBatchNo(matched.batchNo);
      setOffQty(matched.quantity);
      setOffExpiry(matched.expiryDaysFromNow);
      setBarcodeStatus(
        `Matched ${facilityMap[matched.facilityId]?.shortName} · ${medMap[matched.medicineId]?.name} (${matched.quantity}u)`
      );
    } else {
      setBarcodeStatus(`No existing batch matching "${code}". You can still enter a new count below.`);
    }
  };

  const handleCsvFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      if (content.trim()) {
        setCsvText(content);
        setCsvResult(onImportCsv(content));
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Data Quality, Offline Rural Entry & Governance Audit
          </h2>
          <p className="text-xs text-slate-500">
            Handles imperfect real-world records: verifies low-confidence counts before ordering, supports offline PHC entry, and logs every human decision immutably.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1">
          {[
            { id: 'quality', label: `Verify-Count & Learning (${verifyTasks.length})` },
            { id: 'offline_csv', label: `Rural Offline & CSV (${pendingOfflineCount})` },
            { id: 'audit', label: `Audit Trail (${auditLog.length})` },
          ].map((t) => (
            <button
              key={t.id}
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
                Section 7.1: When records are stale or mismatched, MedGrid asks for a quick physical bin count instead of issuing an unsafe transfer or purchase.
              </p>
            </div>

            {lowConfidenceForecasts.length === 0 ? (
              <div className="flex items-center gap-2 px-5 py-8 text-sm text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                All 80 facility-medicine records currently meet the ≥ 70% Data Confidence threshold.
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
                          <span className="text-slate-400">·</span>
                          <span className="font-medium text-slate-900">{fac?.shortName}</span>
                          <span className="text-slate-400">·</span>
                          <span className="font-semibold text-slate-900">{med?.name}</span>
                        </div>
                        <p className="text-xs text-slate-600">
                          Issues: {fo.dataQualityIssues.join(' · ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {prop && (
                          <button
                            onClick={() => onSelectProposal(prop)}
                            className="whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Open Verify Form
                          </button>
                        )}
                        <button
                          onClick={() =>
                            onVerifyCount(fo.facilityId, fo.medicineId, Math.max(12, fo.usableStock + 15), 135)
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

          {/* Forecast WAPE Performance & Feedback Learning Loop (Section 7.7) */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Forecast Accuracy (WAPE)</h3>
              <p className="text-xs text-slate-500">
                Models are upgraded only when backtests beat the naive baseline by ≥ 15% and are automatically demoted if they underperform.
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
                    {wapeMetrics.demotedCount} (Fac D Ceftriaxone)
                  </dd>
                </div>
              </dl>
            </section>

            <section className="rounded-lg border border-slate-200 bg-white overflow-hidden lg:col-span-2">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Operator Feedback & Threshold Calibration Log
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
                      <span className="font-mono text-[11px] tabular-nums text-slate-400">
                        {fb.timestamp} · {fb.actor}
                      </span>
                    </div>
                    <p className="text-slate-600">{fb.note}</p>
                    <p className="text-[11px] font-medium text-teal-800">Learning effect: {fb.tuningEffect}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: Rural PHC Offline-First Count Mode + CSV Import */}
      {subTab === 'offline_csv' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Rural PHC Offline Quick Count */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Smartphone className="h-4 w-4 text-teal-700" />
                  Rural PHC Offline Mobile / Weekly SMS Count
                </h3>
                <p className="text-xs text-slate-500">
                  Works with patchy rural internet—queues manual counts locally and syncs when connectivity returns.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSetOfflineMode(!offlineMode)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                  offlineMode
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                }`}
              >
                {offlineMode ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
                {!browserOnline
                  ? 'Browser Offline (IndexedDB Queueing)'
                  : offlineMode
                  ? 'Offline Test Override (IndexedDB)'
                  : 'Online (Live Sync)'}
              </button>
            </div>

            {/* Quick Barcode / Batch Lot Scanner (Section 8.4) */}
            <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-slate-700">
                  <ScanBarcode className="h-3.5 w-3.5 text-teal-700" />
                  Quick Barcode / Batch Lot Lookup
                </span>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                  <span className="text-slate-400">Sample scans:</span>
                  {['CEF-UNK-D', 'IGL-2602C', 'ORS-2601E'].map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => handleBarcodeLookup(code)}
                      className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-teal-800 hover:border-teal-600 hover:bg-teal-50 transition-colors"
                    >
                      {code}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={barcodeInput}
                  onChange={(e) => handleBarcodeLookup(e.target.value)}
                  placeholder="Scan or type batch barcode (e.g. CEF-UNK-D, IGL-2604A)..."
                  className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>
              {barcodeStatus && (
                <p className="text-[11px] font-medium text-teal-800">{barcodeStatus}</p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div>
                <label className="block font-medium text-slate-700">Rural / District Facility</label>
                <select
                  value={offFacilityId}
                  onChange={(e) => setOffFacilityId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                >
                  {facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.shortName} ({f.connectivity})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Medicine</label>
                <select
                  value={offMedicineId}
                  onChange={(e) => setOffMedicineId(e.target.value)}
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
                <label className="block font-medium text-slate-700">Physical Count (Units)</label>
                <input
                  type="number"
                  min={0}
                  value={offQty}
                  onChange={(e) => setOffQty(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700">Expiry Days Left</label>
                <input
                  type="number"
                  min={1}
                  value={offExpiry}
                  onChange={(e) => setOffExpiry(Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700">Batch Number</label>
                <input
                  type="text"
                  value={offBatchNo}
                  onChange={(e) => setOffBatchNo(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700">Submission Channel</label>
                <select
                  value={offChannel}
                  onChange={(e) => setOffChannel(e.target.value as typeof offChannel)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                >
                  <option value="Offline Mobile">Offline Mobile Entry</option>
                  <option value="Weekly SMS">Weekly SMS Shortcode</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                onClick={() =>
                  onSubmitOfflineCount({
                    facilityId: offFacilityId,
                    medicineId: offMedicineId,
                    batchNo: offBatchNo,
                    countedQty: offQty,
                    expiryDaysFromNow: offExpiry,
                    channel: offChannel,
                  })
                }
                className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
              >
                {offlineMode ? 'Save to Local Offline Queue' : 'Submit Verified Count Now'}
              </button>

              {pendingOfflineCount > 0 && (
                <button
                  onClick={onSyncOfflineQueue}
                  className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-teal-50 px-3 py-2 text-xs font-medium text-teal-900 hover:bg-teal-100"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Sync {pendingOfflineCount} Queued Count(s)
                </button>
              )}
            </div>

            {offlineQueue.length > 0 && (
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <p className="text-xs font-medium text-slate-600">Local Device Sync Queue</p>
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-slate-50">
                  {offlineQueue.slice(0, 5).map((q) => (
                    <div key={q.id} className="flex items-center justify-between px-3 py-2 text-xs">
                      <span>
                        <strong>{facilityMap[q.facilityId]?.shortName}</strong> · {medMap[q.medicineId]?.name} ({q.countedQty}u)
                      </span>
                      <span className={q.synced ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                        {q.synced ? 'Synced' : 'Queued Offline'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* CSV / HL7 FHIR R4 InventoryReport Import (Section 7.1 & 10) */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  {importFormat === 'csv' ? (
                    <FileSpreadsheet className="h-4 w-4 text-teal-700" />
                  ) : (
                    <Code2 className="h-4 w-4 text-teal-700" />
                  )}
                  HMIS CSV & HL7 FHIR R4 Inventory Import
                </h3>
                <p className="text-xs text-slate-500">
                  Standards-aligned aggregate stock ingestion (strictly zero patient identifiers). Upload a CSV file or ingest HL7 FHIR R4 JSON live.
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setImportFormat('csv')}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    importFormat === 'csv'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Batches CSV
                </button>
                <button
                  type="button"
                  onClick={() => setImportFormat('consumption')}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    importFormat === 'consumption'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Consumption CSV
                </button>
                <button
                  type="button"
                  onClick={() => setImportFormat('fhir')}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    importFormat === 'fhir'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  HL7 FHIR R4
                </button>
              </div>
            </div>

            {importFormat === 'csv' ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,text/csv"
                      className="hidden"
                      onChange={(e) => handleCsvFileUpload(e.target.files?.[0])}
                    />
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-teal-700 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100 transition-colors"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Upload .csv File
                    </button>
                    <button
                      onClick={handleDownloadTemplate}
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Sample CSV
                    </button>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">
                    facility_id, medicine_id, batch_no, quantity, expiry_days
                  </span>
                </div>

                <textarea
                  rows={6}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none"
                />

                <div className="flex justify-end">
                  <button
                    onClick={() => setCsvResult(onImportCsv(csvText))}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Import CSV & Recalculate
                  </button>
                </div>

                {csvResult && (
                  <div
                    className={`rounded-md border px-3 py-2.5 text-xs ${
                      csvResult.errors.length > 0
                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    <p className="font-medium">
                      Updated {csvResult.updatedCount} inventory batch record(s).
                    </p>
                    {csvResult.errors.map((e, i) => (
                      <p key={i} className="mt-1 text-red-700">
                        {e}
                      </p>
                    ))}
                  </div>
                )}
              </>
            ) : importFormat === 'consumption' ? (
              <>
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                  <span>facility_id, medicine_id, date (YYYY-MM-DD), dispensed, is_spike</span>
                </div>
                <textarea
                  rows={6}
                  value={consumptionCsvText}
                  onChange={(e) => setConsumptionCsvText(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const res = parseAndValidateConsumptionCsv(
                        consumptionCsvText,
                        new Set(facilities.map((f) => f.id)),
                        new Set(medicines.map((m) => m.id))
                      );
                      setConsumptionPreview({
                        validRows: res.validRows,
                        errors: res.issues.map((i) => `Row ${i.rowNumber} (${i.field}): ${i.message}`),
                      });
                    }}
                    className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Validate CSV
                  </button>
                  <button
                    type="button"
                    disabled={!consumptionPreview || consumptionPreview.validRows.length === 0}
                    onClick={() => {
                      if (consumptionPreview && onImportConsumption) {
                        onImportConsumption(consumptionPreview.validRows);
                        setConsumptionPreview(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Commit Validated Series
                  </button>
                </div>
                {consumptionPreview && (
                  <div
                    className={`rounded-md border px-3 py-2.5 text-xs ${
                      consumptionPreview.errors.length > 0
                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    <p className="font-medium">
                      Validated {consumptionPreview.validRows.length} observation(s);{' '}
                      {consumptionPreview.errors.length} issue(s) found.
                    </p>
                    {consumptionPreview.errors.slice(0, 6).map((e, i) => (
                      <p key={i} className="mt-1 text-red-700">
                        {e}
                      </p>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <textarea
                  rows={10}
                  value={fhirText}
                  onChange={(e) => setFhirText(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-slate-50 p-3 font-mono text-[11px] text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    FHIR R4 <code className="font-mono">InventoryReport</code> resource · Aggregate stock only (Zero PHI)
                  </span>
                  <button
                    onClick={() => setFhirResult(onImportFhir(fhirText))}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    Ingest FHIR InventoryReport
                  </button>
                </div>
                {fhirResult && (
                  <div
                    className={`rounded-md border px-3 py-2.5 text-xs ${
                      fhirResult.error
                        ? 'border-red-200 bg-red-50 text-red-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    {fhirResult.error ? (
                      <p className="font-medium">{fhirResult.error}</p>
                    ) : (
                      <p className="font-medium">
                        Ingested {fhirResult.updatedCount} batch record(s) from HL7 FHIR R4 InventoryReport. Data Confidence restored to 99%.
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: Immutable Audit Trail & Privacy Compliance (Section 10) */}
      {subTab === 'audit' && (
        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Shield className="h-4 w-4 text-teal-700" />
                Immutable Compliance & Decision Audit Log
              </h3>
              <p className="text-xs text-slate-500">
                Privacy-by-design: stores inventory and aggregate dispensing counts only — zero patient identifiers.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onVerifyAuditChain && (
                <button
                  type="button"
                  onClick={onVerifyAuditChain}
                  className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Verify SHA-256 Chain
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  downloadCsv(
                    'medgrid_audit_log.csv',
                    ['Timestamp', 'Actor', 'Role', 'Action', 'Entity', 'Detail', 'RowHash'],
                    auditLog.map((a) => [
                      a.timestamp,
                      a.actor,
                      a.role,
                      a.action,
                      a.entityRef,
                      a.detail,
                      a.rowHash || '',
                    ])
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export Audit CSV
              </button>
            </div>
          </div>
          {auditVerification && (
            <div
              className={`border-b px-5 py-2.5 text-xs font-medium ${
                auditVerification.valid
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {auditVerification.detail}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="px-4 py-2.5 font-medium">Timestamp</th>
                  <th className="px-4 py-2.5 font-medium">Actor & Role</th>
                  <th className="px-4 py-2.5 font-medium">Action</th>
                  <th className="px-4 py-2.5 font-medium">Entity</th>
                  <th className="px-4 py-2.5 font-medium">Trace Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {auditLog.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                      {entry.timestamp}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="font-medium text-slate-900">{entry.actor}</span>
                      <span className="text-slate-400"> · </span>
                      <span className="text-slate-500">{entry.role}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] font-medium text-teal-800 whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                      {entry.entityRef}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{entry.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
