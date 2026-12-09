import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { getSeedConsumptionSeries } from '../src/data/generateConsumption';
import {
  SEED_BUDGETS,
  SEED_FACILITIES,
  SEED_MEDICINES,
  SEED_SUPPLIERS,
  SEED_TRANSPORT_ROUTES,
} from '../src/data/seedNetwork';
import { runSupplyIntelligenceEngine } from '../src/engine';
import { DEFAULT_OVERRIDES } from '../src/store/roles';
import type { InventoryBatch } from '../src/types/supply';
import { parseAndValidateBatchesCsv, parseAndValidateConsumptionCsv } from '../src/utils/csvImport';

describe('WP4 CSV Ingestion & Validation Suite', () => {
  const knownFacilities = new Set(SEED_FACILITIES.map((f) => f.id));
  const knownMedicines = new Set(SEED_MEDICINES.map((m) => m.id));

  it('parses docs/sample-data/inventory_batches.csv cleanly and runs engine unchanged', () => {
    const csvPath = path.resolve(process.cwd(), 'docs/sample-data/inventory_batches.csv');
    const csvText = fs.readFileSync(csvPath, 'utf-8');

    const res = parseAndValidateBatchesCsv(csvText, knownFacilities, knownMedicines);
    expect(res.errorCount).toBe(0);
    expect(res.validRows.length).toBeGreaterThanOrEqual(8);

    const importedBatches: InventoryBatch[] = res.validRows.map((r, i) => ({
      ...r,
      id: `imp-b-${i}`,
      source: 'HMIS CSV',
    }));

    const engineOut = runSupplyIntelligenceEngine({
      facilities: SEED_FACILITIES,
      medicines: SEED_MEDICINES,
      batches: importedBatches,
      consumptionSeries: getSeedConsumptionSeries(),
      routes: SEED_TRANSPORT_ROUTES,
      suppliers: SEED_SUPPLIERS,
      budgets: SEED_BUDGETS,
      overrides: DEFAULT_OVERRIDES,
      proposalStates: {},
      skipSensitivity: true,
    });

    expect(engineOut.forecasts.length).toBe(SEED_FACILITIES.length * SEED_MEDICINES.length);
    // Verified rows in sample CSV raise fac-d Ceftriaxone & fac-e ORS confidence to >= 70%
    expect(engineOut.forecastMap['fac-d:med-ceftriaxone'].dataConfidencePct).toBeGreaterThanOrEqual(
      70
    );
    expect(engineOut.forecastMap['fac-e:med-ors'].dataConfidencePct).toBeGreaterThanOrEqual(70);
  });

  it('parses docs/sample-data/daily_consumption.csv cleanly with zero errors', () => {
    const csvPath = path.resolve(process.cwd(), 'docs/sample-data/daily_consumption.csv');
    const csvText = fs.readFileSync(csvPath, 'utf-8');

    const res = parseAndValidateConsumptionCsv(csvText, knownFacilities, knownMedicines);
    expect(res.errorCount).toBe(0);
    expect(res.validRows.length).toBeGreaterThanOrEqual(16);
    expect(res.derivedDispensingGapByPair['fac-a:med-x']).toBe(0);
  });

  it('rejects unknown facility/medicine IDs, negative quantities, bad dates, and duplicate keys', () => {
    const badBatchCsv = [
      'facility_id,medicine_id,batch_no,quantity,expiry_days_from_now,quarantined_qty,reserved_qty',
      'fac-unknown,med-x,B1,10,90,0,0',
      'fac-a,med-unknown,B2,10,90,0,0',
      'fac-a,med-x,B3,-5,90,0,0',
      'fac-a,med-x,B4,10,90,8,5',
      'fac-a,med-x,DUP1,10,90,0,0',
      'fac-a,med-x,DUP1,15,100,0,0',
      'fac-a,med-x,,12,-3,0,0',
    ].join('\n');

    const batchRes = parseAndValidateBatchesCsv(badBatchCsv, knownFacilities, knownMedicines);
    expect(batchRes.errorCount).toBeGreaterThanOrEqual(5);
    expect(batchRes.warningCount).toBeGreaterThanOrEqual(2); // missing batch_no + expired batch
    expect(batchRes.validRows.length).toBe(2); // DUP1 first occurrence + warning-only row

    const badConsCsv = [
      'facility_id,medicine_id,date,dispensed,is_spike',
      'fac-unknown,med-x,2026-12-01,2,false',
      'fac-a,med-x,12/01/2026,2,false',
      'fac-a,med-x,2026-12-01,-4,false',
      'fac-a,med-x,2026-12-02,3,false',
      'fac-a,med-x,2026-12-02,4,false',
      'fac-a,med-x,2026-12-06,3,false',
    ].join('\n');

    const consRes = parseAndValidateConsumptionCsv(badConsCsv, knownFacilities, knownMedicines);
    expect(consRes.errorCount).toBeGreaterThanOrEqual(4);
    expect(consRes.validRows.length).toBe(2); // 2026-12-02 and 2026-12-06
    expect(consRes.derivedDispensingGapByPair['fac-a:med-x']).toBe(3); // Dec 3, 4, 5 missing
  });
});
