import { useRef, useState } from 'react';
import { Code2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import type { Facility, Medicine } from '../../types/supply';
import { parseAndValidateConsumptionCsv, type ConsumptionCsvRow } from '../../utils/csvImport';
import { downloadCsv } from '../../utils/format';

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

interface CsvIngestionPanelProps {
  facilities: Facility[];
  medicines: Medicine[];
  onImportCsv: (csvText: string) => { updatedCount: number; errors: string[] };
  onImportConsumption?: (rows: ConsumptionCsvRow[]) => void;
  onImportFhir: (jsonText: string) => { updatedCount: number; error?: string };
}

export function CsvIngestionPanel({
  facilities,
  medicines,
  onImportCsv,
  onImportConsumption,
  onImportFhir,
}: CsvIngestionPanelProps) {
  const [importFormat, setImportFormat] = useState<'csv' | 'consumption' | 'fhir'>('csv');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [csvResult, setCsvResult] = useState<{ updatedCount: number; errors: string[] } | null>(
    null
  );
  const [consumptionCsvText, setConsumptionCsvText] = useState(SAMPLE_CONSUMPTION_CSV);
  const [consumptionPreview, setConsumptionPreview] = useState<{
    validRows: ConsumptionCsvRow[];
    errors: string[];
  } | null>(null);
  const [fhirText, setFhirText] = useState(SAMPLE_FHIR_JSON);
  const [fhirResult, setFhirResult] = useState<{ updatedCount: number; error?: string } | null>(
    null
  );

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
    <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            {importFormat === 'csv' ? (
              <FileSpreadsheet className="h-4 w-4 text-teal-700" />
            ) : (
              <Code2 className="h-4 w-4 text-teal-700" />
            )}
            HMIS CSV &amp; HL7 FHIR R4 Inventory Import
          </h3>
          <p className="text-xs text-slate-500">
            Standards-aligned aggregate stock ingestion (strictly zero patient identifiers). Upload
            a CSV file or ingest HL7 FHIR R4 JSON live.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5">
          {(
            [
              { id: 'csv', label: 'Batches CSV' },
              { id: 'consumption', label: 'Consumption CSV' },
              { id: 'fhir', label: 'HL7 FHIR R4' },
            ] as const
          ).map((fmt) => (
            <button
              key={fmt.id}
              type="button"
              onClick={() => setImportFormat(fmt.id)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                importFormat === fmt.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {fmt.label}
            </button>
          ))}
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
                aria-label="Upload inventory CSV file"
                onChange={(e) => handleCsvFileUpload(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-teal-700 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100 transition-colors"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload .csv File
              </button>
              <button
                type="button"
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
            aria-label="Batches CSV content"
            rows={6}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none"
          />

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setCsvResult(onImportCsv(csvText))}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
            >
              <Upload className="h-3.5 w-3.5" />
              Import CSV &amp; Recalculate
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
            aria-label="Daily consumption CSV content"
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
            aria-label="HL7 FHIR R4 InventoryReport JSON"
            rows={10}
            value={fhirText}
            onChange={(e) => setFhirText(e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-slate-50 p-3 font-mono text-[11px] text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              FHIR R4 <code className="font-mono">InventoryReport</code> resource · Aggregate stock
              only (Zero PHI)
            </span>
            <button
              type="button"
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
                  Ingested {fhirResult.updatedCount} batch record(s) from HL7 FHIR R4
                  InventoryReport. Data Confidence restored to 99%.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
