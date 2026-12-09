import { useState } from 'react';
import { RefreshCw, ScanBarcode, Smartphone, Wifi, WifiOff } from 'lucide-react';
import type { Facility, InventoryBatch, Medicine, OfflineCountDraft } from '../../types/supply';

interface OfflineQueuePanelProps {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  facilityMap: Record<string, Facility>;
  medMap: Record<string, Medicine>;
  offlineQueue: OfflineCountDraft[];
  offlineMode: boolean;
  browserOnline: boolean;
  pendingOfflineCount: number;
  onSetOfflineMode: (offline: boolean) => void;
  onSubmitOfflineCount: (draft: Omit<OfflineCountDraft, 'id' | 'submittedAt' | 'synced'>) => void;
  onSyncOfflineQueue: () => void;
}

export function OfflineQueuePanel({
  facilities,
  medicines,
  batches,
  facilityMap,
  medMap,
  offlineQueue,
  offlineMode,
  browserOnline,
  pendingOfflineCount,
  onSetOfflineMode,
  onSubmitOfflineCount,
  onSyncOfflineQueue,
}: OfflineQueuePanelProps) {
  const [barcodeInput, setBarcodeInput] = useState('');
  const [barcodeStatus, setBarcodeStatus] = useState<string | null>(null);
  const [offFacilityId, setOffFacilityId] = useState('fac-c');
  const [offMedicineId, setOffMedicineId] = useState('med-x');
  const [offBatchNo, setOffBatchNo] = useState('IGL-2602C');
  const [offQty, setOffQty] = useState(20);
  const [offExpiry, setOffExpiry] = useState(120);
  const [offChannel, setOffChannel] = useState<'Offline Mobile' | 'Weekly SMS'>('Offline Mobile');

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
      setBarcodeStatus(
        `No existing batch matching "${code}". You can still enter a new count below.`
      );
    }
  };

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Smartphone className="h-4 w-4 text-teal-700" />
            Rural PHC Offline Mobile / Weekly SMS Count
          </h3>
          <p className="text-xs text-slate-500">
            Works with patchy rural internet—queues manual counts locally and syncs when
            connectivity returns.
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

      {/* Quick Barcode / Batch Lot Scanner */}
      <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label
            htmlFor="offline-barcode-input"
            className="flex items-center gap-1.5 font-medium text-slate-700"
          >
            <ScanBarcode className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
            Quick Barcode / Batch Lot Lookup
          </label>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            <span className="text-slate-600">Sample scans:</span>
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
            id="offline-barcode-input"
            type="text"
            value={barcodeInput}
            onChange={(e) => handleBarcodeLookup(e.target.value)}
            placeholder="Scan or type batch barcode (e.g. CEF-UNK-D, IGL-2604A)..."
            className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </div>
        {barcodeStatus && <p className="text-[11px] font-medium text-teal-800">{barcodeStatus}</p>}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
        <div>
          <label htmlFor="offline-facility-select" className="block font-medium text-slate-700">
            Rural / District Facility
          </label>
          <select
            id="offline-facility-select"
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
          <label htmlFor="offline-medicine-select" className="block font-medium text-slate-700">
            Medicine
          </label>
          <select
            id="offline-medicine-select"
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
          <label htmlFor="offline-qty-input" className="block font-medium text-slate-700">
            Physical Count (Units)
          </label>
          <input
            id="offline-qty-input"
            type="number"
            min={0}
            value={offQty}
            onChange={(e) => setOffQty(Number(e.target.value))}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
          />
        </div>
        <div>
          <label htmlFor="offline-expiry-input" className="block font-medium text-slate-700">
            Expiry Days Left
          </label>
          <input
            id="offline-expiry-input"
            type="number"
            min={1}
            value={offExpiry}
            onChange={(e) => setOffExpiry(Number(e.target.value))}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
          />
        </div>
        <div>
          <label htmlFor="offline-batch-input" className="block font-medium text-slate-700">
            Batch Number
          </label>
          <input
            id="offline-batch-input"
            type="text"
            value={offBatchNo}
            onChange={(e) => setOffBatchNo(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
          />
        </div>
        <div>
          <label htmlFor="offline-channel-select" className="block font-medium text-slate-700">
            Submission Channel
          </label>
          <select
            id="offline-channel-select"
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
          type="button"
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
            type="button"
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
                  <strong>{facilityMap[q.facilityId]?.shortName}</strong> ·{' '}
                  {medMap[q.medicineId]?.name} ({q.countedQty}u)
                </span>
                <span
                  className={
                    q.synced ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'
                  }
                >
                  {q.synced ? 'Synced' : 'Queued Offline'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
