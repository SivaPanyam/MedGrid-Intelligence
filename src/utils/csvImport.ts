import Papa from 'papaparse';
import type { InventoryBatch } from '../types/supply';

export interface CsvRowIssue {
  rowNumber: number;
  severity: 'error' | 'warning';
  field: string;
  message: string;
}

export interface BatchCsvValidationResult {
  validRows: Array<Omit<InventoryBatch, 'id' | 'source'>>;
  issues: CsvRowIssue[];
  totalRows: number;
  errorCount: number;
  warningCount: number;
}

export interface ConsumptionCsvRow {
  facilityId: string;
  medicineId: string;
  date: string;
  dispensed: number;
  isSpike: boolean;
}

export interface ConsumptionCsvValidationResult {
  validRows: ConsumptionCsvRow[];
  issues: CsvRowIssue[];
  derivedDispensingGapByPair: Record<string, number>;
  totalRows: number;
  errorCount: number;
  warningCount: number;
}

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function parseBool(raw: unknown, defaultVal: boolean): boolean {
  if (raw === undefined || raw === null || String(raw).trim() === '') return defaultVal;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes' || s === 'y') return true;
  if (s === 'false' || s === '0' || s === 'no' || s === 'n') return false;
  return defaultVal;
}

/**
 * Parses and validates an HMIS / facility inventory batches CSV using PapaParse (WP6).
 * Reports row-level errors & warnings and derives quality metadata from actual imported fields.
 */
export function parseAndValidateBatchesCsv(
  csvText: string,
  knownFacilityIds: Set<string>,
  knownMedicineIds: Set<string>
): BatchCsvValidationResult {
  const parsed = Papa.parse<Record<string, string>>(csvText.trim(), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: normalizeHeader,
  });

  const issues: CsvRowIssue[] = [];
  const validRows: Array<Omit<InventoryBatch, 'id' | 'source'>> = [];
  const seenKeys = new Set<string>();

  for (const err of parsed.errors) {
    issues.push({
      rowNumber: (err.row ?? 0) + 2,
      severity: 'error',
      field: 'csv',
      message: err.message,
    });
  }

  parsed.data.forEach((raw, idx) => {
    const rowNumber = idx + 2; // 1-indexed + header row
    const facilityId = (raw.facility_id || raw.facilityid || '').trim();
    const medicineId = (raw.medicine_id || raw.medicineid || '').trim();
    const batchNo = (raw.batch_no || raw.batchno || raw.batch || '').trim();
    const qtyNum = Number(raw.quantity ?? raw.qty);
    const expiryNum = Number(raw.expiry_days_from_now ?? raw.expiry_days ?? raw.expirydays);

    let rowHasError = false;
    const pushErr = (field: string, message: string) => {
      rowHasError = true;
      issues.push({ rowNumber, severity: 'error', field, message });
    };

    if (!facilityId) pushErr('facility_id', 'Missing facility_id');
    else if (!knownFacilityIds.has(facilityId))
      pushErr('facility_id', `Unknown facility_id '${facilityId}'`);

    if (!medicineId) pushErr('medicine_id', 'Missing medicine_id');
    else if (!knownMedicineIds.has(medicineId))
      pushErr('medicine_id', `Unknown medicine_id '${medicineId}'`);

    if (!batchNo) {
      issues.push({
        rowNumber,
        severity: 'warning',
        field: 'batch_no',
        message: 'Missing batch_no — flagged as missingBatchMetadata (reduces data confidence).',
      });
    }

    if (!Number.isFinite(qtyNum) || qtyNum < 0 || !Number.isInteger(qtyNum)) {
      pushErr('quantity', `Quantity must be a non-negative integer (got '${raw.quantity ?? ''}').`);
    }

    if (!Number.isFinite(expiryNum) || !Number.isInteger(expiryNum)) {
      pushErr(
        'expiry_days_from_now',
        `expiry_days_from_now must be an integer (got '${raw.expiry_days_from_now ?? ''}').`
      );
    } else if (expiryNum <= 0) {
      issues.push({
        rowNumber,
        severity: 'warning',
        field: 'expiry_days_from_now',
        message: `Batch expires in ${expiryNum}d (already expired; excluded from usable stock).`,
      });
    }

    const quarantinedQty = Math.max(0, Math.round(Number(raw.quarantined_qty || 0) || 0));
    const reservedQty = Math.max(0, Math.round(Number(raw.reserved_qty || 0) || 0));
    const shelfLifeTotalDays = Math.max(
      1,
      Math.round(Number(raw.shelf_life_total_days || 365) || 365)
    );
    const lastUpdatedDaysAgo = Math.max(0, Math.round(Number(raw.last_updated_days_ago || 0) || 0));
    const recordedVsCountedMismatchPct = Math.max(
      0,
      Math.min(100, Number(raw.mismatch_pct || raw.recorded_vs_counted_mismatch_pct || 0) || 0)
    );
    const dispensingLogGapDays = Math.max(
      0,
      Math.round(Number(raw.dispensing_gap_days || raw.dispensing_log_gap_days || 0) || 0)
    );
    const shareable = parseBool(raw.shareable, true);

    if (Number.isFinite(qtyNum) && quarantinedQty + reservedQty > qtyNum) {
      pushErr(
        'quarantined_qty',
        `quarantined_qty (${quarantinedQty}) + reserved_qty (${reservedQty}) exceeds quantity (${qtyNum}).`
      );
    }

    const resolvedBatchNo = batchNo || `UNK-${facilityId}-${rowNumber}`;
    const dupKey = `${facilityId}::${medicineId}::${resolvedBatchNo}`;
    if (seenKeys.has(dupKey)) {
      pushErr('batch_no', `Duplicate batch key '${dupKey}' inside CSV.`);
    } else {
      seenKeys.add(dupKey);
    }

    if (!rowHasError) {
      validRows.push({
        facilityId,
        medicineId,
        batchNo: resolvedBatchNo,
        quantity: qtyNum,
        quarantinedQty,
        reservedQty,
        expiryDaysFromNow: expiryNum,
        shelfLifeTotalDays,
        lastUpdatedDaysAgo,
        recordedVsCountedMismatchPct,
        missingBatchMetadata: !batchNo,
        dispensingLogGapDays,
        shareable,
      });
    }
  });

  return {
    validRows,
    issues,
    totalRows: parsed.data.length,
    errorCount: issues.filter((i) => i.severity === 'error').length,
    warningCount: issues.filter((i) => i.severity === 'warning').length,
  };
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parses and validates daily consumption CSV (`facility_id,medicine_id,date,dispensed,is_spike`)
 * and computes derived dispensing-log gap days per (facility, medicine) pair.
 */
export function parseAndValidateConsumptionCsv(
  csvText: string,
  knownFacilityIds: Set<string>,
  knownMedicineIds: Set<string>
): ConsumptionCsvValidationResult {
  const parsed = Papa.parse<Record<string, string>>(csvText.trim(), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: normalizeHeader,
  });

  const issues: CsvRowIssue[] = [];
  const validRows: ConsumptionCsvRow[] = [];
  const seenKeys = new Set<string>();

  for (const err of parsed.errors) {
    issues.push({
      rowNumber: (err.row ?? 0) + 2,
      severity: 'error',
      field: 'csv',
      message: err.message,
    });
  }

  parsed.data.forEach((raw, idx) => {
    const rowNumber = idx + 2;
    const facilityId = (raw.facility_id || raw.facilityid || '').trim();
    const medicineId = (raw.medicine_id || raw.medicineid || '').trim();
    const date = (raw.date || '').trim();
    const dispensed = Number(raw.dispensed ?? raw.units ?? raw.qty);
    const isSpike = parseBool(raw.is_spike ?? raw.spike, false);

    let rowHasError = false;
    const pushErr = (field: string, message: string) => {
      rowHasError = true;
      issues.push({ rowNumber, severity: 'error', field, message });
    };

    if (!facilityId || !knownFacilityIds.has(facilityId)) {
      pushErr('facility_id', `Unknown or missing facility_id '${facilityId}'`);
    }
    if (!medicineId || !knownMedicineIds.has(medicineId)) {
      pushErr('medicine_id', `Unknown or missing medicine_id '${medicineId}'`);
    }
    if (!ISO_DATE_RE.test(date) || Number.isNaN(Date.parse(date))) {
      pushErr('date', `Invalid ISO date '${date}' (expected YYYY-MM-DD)`);
    }
    if (!Number.isFinite(dispensed) || dispensed < 0) {
      pushErr(
        'dispensed',
        `Dispensed must be a non-negative number (got '${raw.dispensed ?? ''}')`
      );
    }

    const dupKey = `${facilityId}::${medicineId}::${date}`;
    if (seenKeys.has(dupKey)) {
      pushErr('date', `Duplicate observation for ${dupKey}`);
    } else {
      seenKeys.add(dupKey);
    }

    if (!rowHasError) {
      validRows.push({
        facilityId,
        medicineId,
        date,
        dispensed: Number(dispensed.toFixed(2)),
        isSpike,
      });
    }
  });

  // Derive max consecutive missing-day gap per (facility, medicine) pair
  const datesByPair = new Map<string, number[]>();
  for (const r of validRows) {
    const key = `${r.facilityId}:${r.medicineId}`;
    const list = datesByPair.get(key) || [];
    list.push(Date.parse(r.date));
    datesByPair.set(key, list);
  }
  const derivedDispensingGapByPair: Record<string, number> = {};
  for (const [key, timestamps] of datesByPair.entries()) {
    const sorted = [...timestamps].sort((a, b) => a - b);
    let maxGap = 0;
    for (let i = 1; i < sorted.length; i++) {
      const diffDays = Math.round((sorted[i] - sorted[i - 1]) / 86_400_000) - 1;
      if (diffDays > maxGap) maxGap = diffDays;
    }
    derivedDispensingGapByPair[key] = maxGap;
  }

  return {
    validRows,
    issues,
    derivedDispensingGapByPair,
    totalRows: parsed.data.length,
    errorCount: issues.filter((i) => i.severity === 'error').length,
    warningCount: issues.filter((i) => i.severity === 'warning').length,
  };
}
