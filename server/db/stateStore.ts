import type Database from 'better-sqlite3';
import type {
  AuditLogEntry,
  BudgetAllocation,
  CreditLedgerEntry,
  DailyConsumptionPoint,
  Facility,
  FeedbackEntry,
  InventoryBatch,
  Medicine,
  OfflineCountDraft,
  ProposalStateOverride,
  SimulationOverrides,
} from '../../src/types/supply';

export interface PersistedStateSnapshot {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  consumptionSeries: Record<string, DailyConsumptionPoint[]>;
  proposalStates: Record<string, ProposalStateOverride>;
  credits: CreditLedgerEntry[];
  feedback: FeedbackEntry[];
  auditLog: AuditLogEntry[];
  budgets: BudgetAllocation[];
  resolvedExpiryBatches: Record<string, string>;
  overrides: SimulationOverrides | null;
  offlineDrafts: OfflineCountDraft[];
}

export function getKvJson<T>(db: Database.Database, key: string, fallback: T): T {
  const row = db.prepare('SELECT value_json FROM kv_state WHERE key = ?').get(key) as
    { value_json: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

export function setKvJson(db: Database.Database, key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO kv_state (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
  ).run(key, JSON.stringify(value));
}

export function loadPersistedState(db: Database.Database): PersistedStateSnapshot {
  const facilities = (
    db.prepare('SELECT payload_json FROM facilities ORDER BY id ASC').all() as Array<{
      payload_json: string;
    }>
  ).map((r) => JSON.parse(r.payload_json) as Facility);

  const medicines = (
    db.prepare('SELECT payload_json FROM medicines ORDER BY id ASC').all() as Array<{
      payload_json: string;
    }>
  ).map((r) => JSON.parse(r.payload_json) as Medicine);

  const batches = (
    db.prepare('SELECT payload_json FROM batches ORDER BY id ASC').all() as Array<{
      payload_json: string;
    }>
  ).map((r) => JSON.parse(r.payload_json) as InventoryBatch);

  const consumptionRows = db
    .prepare(
      `SELECT facility_id, medicine_id, date, day_index, dispensed, is_spike
       FROM consumption ORDER BY facility_id ASC, medicine_id ASC, day_index ASC`
    )
    .all() as Array<{
    facility_id: string;
    medicine_id: string;
    date: string;
    day_index: number;
    dispensed: number;
    is_spike: number;
  }>;

  const consumptionSeries: Record<string, DailyConsumptionPoint[]> = {};
  for (const r of consumptionRows) {
    const key = `${r.facility_id}:${r.medicine_id}`;
    if (!consumptionSeries[key]) consumptionSeries[key] = [];
    consumptionSeries[key].push({
      date: r.date,
      dayIndex: r.day_index,
      dispensed: r.dispensed,
      isSpike: r.is_spike === 1,
    });
  }

  const proposalRows = db.prepare('SELECT id, payload_json FROM proposals').all() as Array<{
    id: string;
    payload_json: string;
  }>;
  const proposalStates: Record<string, ProposalStateOverride> = {};
  for (const r of proposalRows) {
    proposalStates[r.id] = JSON.parse(r.payload_json) as ProposalStateOverride;
  }

  const credits = (
    db.prepare('SELECT * FROM credits ORDER BY timestamp DESC, id DESC').all() as Array<{
      id: string;
      timestamp: string;
      donor_facility_id: string;
      receiver_facility_id: string;
      medicine_id: string;
      units: number;
      value_inr: number;
      credits: number;
      status: CreditLedgerEntry['status'];
    }>
  ).map((r) => ({
    id: r.id,
    timestamp: r.timestamp,
    donorFacilityId: r.donor_facility_id,
    receiverFacilityId: r.receiver_facility_id,
    medicineId: r.medicine_id,
    units: r.units,
    valueInr: r.value_inr,
    credits: r.credits,
    status: r.status,
  }));

  const feedback = (
    db.prepare('SELECT * FROM feedback ORDER BY timestamp DESC, id DESC').all() as Array<{
      id: string;
      timestamp: string;
      proposal_id: string;
      medicine_id: string;
      facility_id: string;
      actor: string;
      action: FeedbackEntry['action'];
      reason_code: string;
      note: string;
      tuning_effect: string;
    }>
  ).map((r) => ({
    id: r.id,
    timestamp: r.timestamp,
    proposalId: r.proposal_id,
    medicineId: r.medicine_id,
    facilityId: r.facility_id,
    actor: r.actor,
    action: r.action,
    reasonCode: r.reason_code,
    note: r.note,
    tuningEffect: r.tuning_effect,
  }));

  const auditLog = (
    db
      .prepare(
        `SELECT id, timestamp, actor, role, action, entity_ref, detail, prev_hash, row_hash
         FROM audit ORDER BY seq DESC LIMIT 200`
      )
      .all() as Array<{
      id: string;
      timestamp: string;
      actor: string;
      role: string;
      action: string;
      entity_ref: string;
      detail: string;
      prev_hash: string;
      row_hash: string;
    }>
  ).map((r) => ({
    id: r.id,
    timestamp: r.timestamp,
    actor: r.actor,
    role: r.role,
    action: r.action,
    entityRef: r.entity_ref,
    detail: r.detail,
    prevHash: r.prev_hash,
    rowHash: r.row_hash,
  }));

  return {
    facilities,
    medicines,
    batches,
    consumptionSeries,
    proposalStates,
    credits,
    feedback,
    auditLog,
    budgets: getKvJson<BudgetAllocation[]>(db, 'budgets', []),
    resolvedExpiryBatches: getKvJson<Record<string, string>>(db, 'resolved_expiry', {}),
    overrides: getKvJson<SimulationOverrides | null>(db, 'overrides', null),
    offlineDrafts: getKvJson<OfflineCountDraft[]>(db, 'offline_drafts', []),
  };
}

export function upsertBatch(db: Database.Database, batch: InventoryBatch): void {
  db.prepare(
    `INSERT INTO batches (id, facility_id, medicine_id, batch_no, payload_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       facility_id = excluded.facility_id,
       medicine_id = excluded.medicine_id,
       batch_no = excluded.batch_no,
       payload_json = excluded.payload_json`
  ).run(batch.id, batch.facilityId, batch.medicineId, batch.batchNo, JSON.stringify(batch));
}

export function upsertProposalState(
  db: Database.Database,
  proposalId: string,
  state: ProposalStateOverride
): void {
  db.prepare(
    `INSERT INTO proposals (id, status, payload_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       payload_json = excluded.payload_json,
       updated_at = excluded.updated_at`
  ).run(proposalId, state.status, JSON.stringify(state), state.updatedAt);
}

export function upsertTransferRecord(
  db: Database.Database,
  record: {
    id: string;
    proposalId: string;
    donorFacilityId: string;
    receiverFacilityId: string;
    medicineId: string;
    quantity: number;
    status: string;
    dispatchedAt?: string;
    receivedAt?: string;
    discrepancyNote?: string;
  }
): void {
  db.prepare(
    `INSERT INTO transfers (
       id, proposal_id, donor_facility_id, receiver_facility_id, medicine_id,
       quantity, status, dispatched_at, received_at, discrepancy_note
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       quantity = excluded.quantity,
       status = excluded.status,
       dispatched_at = COALESCE(excluded.dispatched_at, transfers.dispatched_at),
       received_at = COALESCE(excluded.received_at, transfers.received_at),
       discrepancy_note = COALESCE(excluded.discrepancy_note, transfers.discrepancy_note)`
  ).run(
    record.id,
    record.proposalId,
    record.donorFacilityId,
    record.receiverFacilityId,
    record.medicineId,
    record.quantity,
    record.status,
    record.dispatchedAt ?? null,
    record.receivedAt ?? null,
    record.discrepancyNote ?? null
  );
}

export function insertCreditEntry(db: Database.Database, entry: CreditLedgerEntry): void {
  db.prepare(
    `INSERT OR REPLACE INTO credits (
       id, timestamp, donor_facility_id, receiver_facility_id, medicine_id,
       units, value_inr, credits, status
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.timestamp,
    entry.donorFacilityId,
    entry.receiverFacilityId,
    entry.medicineId,
    entry.units,
    entry.valueInr,
    entry.credits,
    entry.status
  );
}

export function insertFeedbackEntry(db: Database.Database, entry: FeedbackEntry): void {
  db.prepare(
    `INSERT OR REPLACE INTO feedback (
       id, timestamp, proposal_id, medicine_id, facility_id,
       actor, action, reason_code, note, tuning_effect
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.id,
    entry.timestamp,
    entry.proposalId,
    entry.medicineId,
    entry.facilityId,
    entry.actor,
    entry.action,
    entry.reasonCode,
    entry.note,
    entry.tuningEffect
  );
}

export function upsertConsumptionPoints(
  db: Database.Database,
  rows: Array<{
    facilityId: string;
    medicineId: string;
    date: string;
    dayIndex: number;
    dispensed: number;
    isSpike: boolean;
  }>
): void {
  const stmt = db.prepare(
    `INSERT INTO consumption (facility_id, medicine_id, date, day_index, dispensed, is_spike)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(facility_id, medicine_id, date) DO UPDATE SET
       day_index = excluded.day_index,
       dispensed = excluded.dispensed,
       is_spike = excluded.is_spike`
  );
  const tx = db.transaction(() => {
    for (const r of rows) {
      stmt.run(r.facilityId, r.medicineId, r.date, r.dayIndex, r.dispensed, r.isSpike ? 1 : 0);
    }
  });
  tx();
}
