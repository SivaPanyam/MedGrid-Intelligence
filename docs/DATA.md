# Data Model, Synthetic Series & Ingestion Formats

## 1. SQLite Relational Schema (`server/db/database.ts`)

MedGrid Intelligence persists state in SQLite (`WAL` journal mode, `foreign_keys = ON`) across 10 core tables plus an operational state table:

| Table | Purpose | Key Columns |
| --- | --- | --- |
| `users` | Authenticated accounts & roles | `id`, `username`, `password_hash`, `display_name`, `role`, `facility_id` |
| `facilities` | Network hospitals, CHCs, PHCs & hubs | `id`, `name`, `code`, `type`, `district`, `cold_chain_capable`, `budget_inr`, `metadata_json` |
| `medicines` | Formulary & clinical constraints | `id`, `name`, `generic_name`, `tier`, `unit_cost`, `pack_size`, `moq`, `cold_chain_required`, `controlled_drug`, `is_shareable`, `metadata_json` |
| `batches` | Lot-level inventory batches | `id`, `facility_id`, `medicine_id`, `batch_number`, `quantity`, `expiry_date`, `received_date`, `unit_cost`, `status` |
| `consumption` | Daily historical dispensing observations | `facility_id`, `medicine_id`, `date`, `quantity` (composite PK) |
| `proposals` | Persisted workflow overrides & approvals | `id`, `type`, `status`, `payload_json`, `updated_by`, `updated_at` |
| `transfers` | Approved inter-facility transfer orders | `id`, `proposal_id`, `from_facility_id`, `to_facility_id`, `medicine_id`, `quantity`, `status`, `manifest_json`, `updated_at` |
| `credits` | Inter-facility accounting credit ledger | `id`, `transfer_id`, `from_facility_id`, `to_facility_id`, `amount_inr`, `status`, `created_at` |
| `feedback` | Post-decision clinical/planner feedback | `id`, `proposal_id`, `rating`, `comment`, `actor`, `created_at` |
| `audit` | Append-only SHA-256 hash-chained log | `seq`, `id`, `timestamp`, `actor`, `role`, `action`, `entity_id`, `detail`, `prev_hash`, `row_hash` |
| `kv_state` | Operational configuration snapshots | `key`, `value_json`, `updated_at` |

---

## 2. Deterministic Synthetic Consumption Generator

`src/data/generateConsumption.ts` produces 365 days of daily dispensing observations for all 80 `(facility, medicine)` pairs using a seeded `mulberry32` PRNG keyed by a deterministic FNV-1a hash of `(facilityId, medicineId)`.

- **Reproducibility**: Given the same `referenceDate`, the generator produces bit-for-bit identical daily observations across client, server, and CI test environments.
- **Demand Archetypes**: Models smooth baseline hospital dispensing, weekly weekday/weekend periodicity, seasonal monsoon/respiratory curves, and intermittent/lumpy demand patterns (e.g., antivenom, specialty biologics) so all forecasting algorithms in `src/engine/forecast/` are exercised realistically.

---

## 3. CSV Ingestion Specifications

CSV files are parsed with **PapaParse** (`src/utils/csvImport.ts`) and validated row-by-row on both client preview and server import (`POST /api/import/batches`, `POST /api/import/consumption`).

### 3.1 Inventory Batches CSV (`docs/sample-data/inventory_batches.csv`)

Supported headers:
`facility_id,medicine_id,batch_no,quantity,expiry_days_from_now,quarantined_qty,reserved_qty,shelf_life_total_days,shareable,last_updated_days_ago,mismatch_pct,dispensing_gap_days`

Validation rules:
- `facility_id` and `medicine_id` must match known network records (unknown IDs are rejected with row-level errors).
- `quantity` must be a non-negative integer; `expiry_days_from_now` must be an integer (expired batches `<= 0` produce a warning and are excluded from usable stock).
- `quarantined_qty + reserved_qty` must not exceed `quantity`.
- Missing `batch_no` emits a warning and flags `missingBatchMetadata: true`, lowering data confidence.
- Duplicate `(facility_id, medicine_id, batch_no)` keys inside the CSV are flagged and rejected cleanly.

### 3.2 Daily Consumption CSV (`docs/sample-data/daily_consumption.csv`)

Supported headers:
`facility_id,medicine_id,date,dispensed,is_spike`

Validation rules:
- `facility_id` and `medicine_id` must exist in the network catalog.
- `date` must be valid ISO-8601 `YYYY-MM-DD`.
- `dispensed` must be a non-negative finite number.
- Duplicate `(facility_id, medicine_id, date)` rows are rejected cleanly.
- Importing derives consecutive missing-day dispensing gaps per series and triggers fresh rolling-origin backtesting and inventory classification in the engine.

---

## 4. FHIR R4 Interoperability

`src/utils/fhirMapper.ts` exports network batch inventory into HL7 FHIR R4 `InventoryReport` / `MedicationKnowledge` JSON bundles for interoperability with district health information exchanges.
