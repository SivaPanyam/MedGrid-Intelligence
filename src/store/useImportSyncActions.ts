import { useCallback, useEffect, type Dispatch } from 'react';
import { SEED_FACILITIES, SEED_MEDICINES } from '../data/seedNetwork';
import { apiPost } from '../services/apiClient';
import { saveAllOfflineDraftsToDb, saveOfflineDraftToDb } from '../services/offlineDb';
import type { InventoryBatch, OfflineCountDraft } from '../types/supply';
import { parseAndValidateBatchesCsv, type ConsumptionCsvRow } from '../utils/csvImport';
import { nowTimestamp } from '../utils/format';
import type { RoleDefinition } from './roles';
import type { SupplyAction, SupplyState } from './supplyReducer';

export interface ImportSyncActionsContext {
  state: SupplyState;
  dispatch: Dispatch<SupplyAction>;
  activeRole: RoleDefinition;
  isOffline: boolean;
  refreshFromServer: () => Promise<void>;
  showToast: (message: string, tone?: 'teal' | 'amber' | 'crimson') => void;
  verifyPhysicalCount: (
    facilityId: string,
    medicineId: string,
    countedQty: number,
    expiryDays: number,
    batchNo?: string
  ) => void;
}

export function useImportSyncActions({
  state,
  dispatch,
  activeRole,
  isOffline,
  refreshFromServer,
  showToast,
  verifyPhysicalCount,
}: ImportSyncActionsContext) {
  const syncOfflineQueue = useCallback(async () => {
    const pending = state.offlineQueue.filter((d) => !d.synced);
    if (pending.length === 0) return;

    if (isOffline) {
      showToast('Device is still offline — drafts remain safely stored in IndexedDB.', 'amber');
      return;
    }

    const res = await apiPost<{
      syncedIds: string[];
      conflicts: Array<{ draftId: string; reason: string }>;
    }>('/api/offline/sync', { drafts: pending });

    if (!res.ok) {
      showToast(res.data.error || 'Offline sync failed — drafts retained in IndexedDB.', 'crimson');
      return;
    }

    const syncedSet = new Set(res.data.syncedIds || []);
    const conflictMap = new Map((res.data.conflicts || []).map((c) => [c.draftId, c.reason]));

    const nextQueue = state.offlineQueue.map((d) =>
      syncedSet.has(d.id)
        ? { ...d, synced: true, conflictNote: undefined }
        : conflictMap.has(d.id)
          ? { ...d, synced: true, conflictNote: conflictMap.get(d.id) }
          : d
    );
    dispatch({ type: 'SET_OFFLINE_QUEUE', queue: nextQueue });
    await saveAllOfflineDraftsToDb(nextQueue);
    await refreshFromServer();

    if (conflictMap.size > 0) {
      showToast(
        `Synced ${syncedSet.size} offline draft(s); ${conflictMap.size} resolved via server-wins policy.`,
        'amber'
      );
    } else {
      showToast(`Synced ${syncedSet.size} offline IndexedDB count(s) to server.`, 'teal');
    }
  }, [dispatch, isOffline, refreshFromServer, showToast, state.offlineQueue]);

  useEffect(() => {
    if (!isOffline && state.offlineQueue.some((d) => !d.synced)) {
      void syncOfflineQueue();
    }
  }, [isOffline, state.offlineQueue, syncOfflineQueue]);

  const submitOfflineCount = useCallback(
    (draftInput: Omit<OfflineCountDraft, 'id' | 'submittedAt' | 'synced'>) => {
      const draft: OfflineCountDraft = {
        ...draftInput,
        id: `off-${Date.now()}`,
        submittedAt: nowTimestamp(),
        synced: !isOffline,
      };
      dispatch({ type: 'ENQUEUE_OFFLINE_DRAFT', draft });
      void saveOfflineDraftToDb(draft);

      if (!isOffline) {
        verifyPhysicalCount(
          draftInput.facilityId,
          draftInput.medicineId,
          draftInput.countedQty,
          draftInput.expiryDaysFromNow,
          draftInput.batchNo
        );
      } else {
        showToast(
          `Saved ${draftInput.channel} count to IndexedDB offline queue (auto-syncs on reconnect).`,
          'amber'
        );
      }
    },
    [dispatch, isOffline, showToast, verifyPhysicalCount]
  );

  const importValidatedBatches = useCallback(
    (
      rows: Array<Omit<InventoryBatch, 'id' | 'source'>>,
      source: InventoryBatch['source'] = 'HMIS CSV'
    ) => {
      if (rows.length === 0) return;
      void (async () => {
        if (!isOffline) {
          const res = await apiPost('/api/import/batches', { rows, source });
          if (!res.ok) {
            showToast(res.data.error || 'Batch import rejected by server validation.', 'crimson');
            return;
          }
          await refreshFromServer();
          showToast(`Imported & persisted ${rows.length} validated inventory batch(es).`, 'teal');
          return;
        }
        const merged = [...state.batches];
        for (const r of rows) {
          const idx = merged.findIndex(
            (b) =>
              b.facilityId === r.facilityId &&
              b.medicineId === r.medicineId &&
              b.batchNo === r.batchNo
          );
          const item: InventoryBatch = {
            ...r,
            id:
              idx >= 0
                ? merged[idx].id
                : `bat-imp-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
            source,
          };
          if (idx >= 0) merged[idx] = item;
          else merged.push(item);
        }
        dispatch({ type: 'APPLY_BATCH_UPDATES', batches: merged });
        showToast(`Imported ${rows.length} validated batch(es) locally.`, 'teal');
      })();
    },
    [dispatch, isOffline, refreshFromServer, showToast, state.batches]
  );

  const importValidatedConsumption = useCallback(
    (rows: ConsumptionCsvRow[]) => {
      if (rows.length === 0) return;
      void (async () => {
        if (!isOffline) {
          const res = await apiPost('/api/import/consumption', { rows });
          if (!res.ok) {
            showToast(res.data.error || 'Consumption import rejected.', 'crimson');
            return;
          }
          await refreshFromServer();
          showToast(
            `Imported ${rows.length} daily consumption observations — forecasts recomputed.`,
            'teal'
          );
          return;
        }
        dispatch({
          type: 'MERGE_CONSUMPTION_SERIES',
          rows,
          audit: {
            id: `aud-${Date.now()}`,
            timestamp: nowTimestamp(),
            actor: activeRole.actorName,
            role: activeRole.label,
            action: 'CONSUMPTION_CSV_IMPORT',
            entityRef: `${rows.length} rows`,
            detail: 'Imported daily consumption CSV locally.',
          },
        });
      })();
    },
    [activeRole, dispatch, isOffline, refreshFromServer, showToast]
  );

  const importCsvBatches = useCallback(
    (csvText: string): { updatedCount: number; errors: string[] } => {
      const result = parseAndValidateBatchesCsv(
        csvText,
        new Set(SEED_FACILITIES.map((f) => f.id)),
        new Set(SEED_MEDICINES.map((m) => m.id))
      );
      if (result.validRows.length > 0) {
        importValidatedBatches(result.validRows, 'HMIS CSV');
      }
      return {
        updatedCount: result.validRows.length,
        errors: result.issues
          .filter((i) => i.severity === 'error')
          .map((i) => `Row ${i.rowNumber} (${i.field}): ${i.message}`),
      };
    },
    [importValidatedBatches]
  );

  const importFhirInventoryReport = useCallback(
    (jsonText: string): { updatedCount: number; error?: string } => {
      try {
        const parsed = JSON.parse(jsonText) as {
          inventoryListing?: Array<{
            location?: { reference?: string };
            items?: Array<{
              itemCode?: string;
              batchLotNumber?: string;
              item?: { concept?: { coding?: Array<{ code?: string }> } };
              quantity?: { value?: number };
              lotNumber?: string;
              expiryDays?: number;
            }>;
          }>;
        };
        const extracted: Array<Omit<InventoryBatch, 'id' | 'source'>> = [];
        for (const listing of parsed.inventoryListing || []) {
          const facId = (listing.location?.reference || '').replace(/^Location\//, '');
          for (const it of listing.items || []) {
            const medId = it.itemCode || it.item?.concept?.coding?.[0]?.code || '';
            const qty = Number(it.quantity?.value ?? 0);
            if (facId && medId && Number.isFinite(qty)) {
              extracted.push({
                facilityId: facId,
                medicineId: medId,
                batchNo:
                  it.batchLotNumber || it.lotNumber || `FHIR-${Date.now().toString().slice(-4)}`,
                quantity: Math.round(qty),
                quarantinedQty: 0,
                reservedQty: 0,
                expiryDaysFromNow: it.expiryDays ?? 120,
                shelfLifeTotalDays: 365,
                lastUpdatedDaysAgo: 0,
                recordedVsCountedMismatchPct: 0,
                dispensingLogGapDays: 0,
                shareable: true,
              });
            }
          }
        }
        if (extracted.length === 0) {
          return { updatedCount: 0, error: 'No valid FHIR InventoryReport items found in JSON.' };
        }
        importValidatedBatches(extracted, 'API Sync');
        return { updatedCount: extracted.length };
      } catch {
        return { updatedCount: 0, error: 'Invalid JSON syntax in FHIR InventoryReport.' };
      }
    },
    [importValidatedBatches]
  );

  return {
    syncOfflineQueue,
    submitOfflineCount,
    importValidatedBatches,
    importValidatedConsumption,
    importCsvBatches,
    importFhirInventoryReport,
  };
}
