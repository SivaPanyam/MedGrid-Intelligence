import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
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
  RoleId,
  SimulationOverrides,
} from '../../src/types/supply';

export interface DbUser {
  id: string;
  username: string;
  displayName: string;
  role: RoleId;
  facilityId: string | null;
  passwordHash: string;
  createdAt: string;
}

export interface AuditChainVerification {
  valid: boolean;
  totalEntries: number;
  brokenAtSeq?: number;
  detail: string;
}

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

export function openDatabase(dbPath?: string): Database.Database {
  const resolvedPath =
    dbPath || process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'medgrid.db');

  if (resolvedPath !== ':memory:') {
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(resolvedPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  initializeSchema(db);
  return db;
}

export function initializeSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL,
      facility_id TEXT,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS facilities (
      id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS medicines (
      id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      facility_id TEXT NOT NULL,
      medicine_id TEXT NOT NULL,
      batch_no TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_batches_fac_med ON batches (facility_id, medicine_id);

    CREATE TABLE IF NOT EXISTS consumption (
      facility_id TEXT NOT NULL,
      medicine_id TEXT NOT NULL,
      date TEXT NOT NULL,
      day_index INTEGER NOT NULL,
      dispensed REAL NOT NULL,
      is_spike INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (facility_id, medicine_id, date)
    );

    CREATE TABLE IF NOT EXISTS proposals (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transfers (
      id TEXT PRIMARY KEY,
      proposal_id TEXT NOT NULL,
      donor_facility_id TEXT NOT NULL,
      receiver_facility_id TEXT NOT NULL,
      medicine_id TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      status TEXT NOT NULL,
      dispatched_at TEXT,
      received_at TEXT,
      discrepancy_note TEXT
    );

    CREATE TABLE IF NOT EXISTS credits (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      donor_facility_id TEXT NOT NULL,
      receiver_facility_id TEXT NOT NULL,
      medicine_id TEXT NOT NULL,
      units INTEGER NOT NULL,
      value_inr REAL NOT NULL,
      credits INTEGER NOT NULL,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS feedback (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      proposal_id TEXT NOT NULL,
      medicine_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      reason_code TEXT NOT NULL,
      note TEXT NOT NULL,
      tuning_effect TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT UNIQUE NOT NULL,
      timestamp TEXT NOT NULL,
      actor TEXT NOT NULL,
      role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_ref TEXT NOT NULL,
      detail TEXT NOT NULL,
      prev_hash TEXT NOT NULL,
      row_hash TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS kv_state (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );
  `);
}

export function computeAuditHash(params: {
  prevHash: string;
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  entityRef: string;
  detail: string;
}): string {
  const payload = [
    params.prevHash,
    params.id,
    params.timestamp,
    params.actor,
    params.role,
    params.action,
    params.entityRef,
    params.detail,
  ].join('|');
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Append-only audit writer. There is intentionally no UPDATE or DELETE helper for the audit table.
 */
export function appendAuditLog(
  db: Database.Database,
  entry: Omit<AuditLogEntry, 'prevHash' | 'rowHash'>
): AuditLogEntry {
  const tx = db.transaction(() => {
    const last = db
      .prepare('SELECT row_hash FROM audit ORDER BY seq DESC LIMIT 1')
      .get() as { row_hash: string } | undefined;
    const prevHash = last ? last.row_hash : 'GENESIS';
    const rowHash = computeAuditHash({
      prevHash,
      id: entry.id,
      timestamp: entry.timestamp,
      actor: entry.actor,
      role: entry.role,
      action: entry.action,
      entityRef: entry.entityRef,
      detail: entry.detail,
    });

    db.prepare(
      `INSERT INTO audit (id, timestamp, actor, role, action, entity_ref, detail, prev_hash, row_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      entry.id,
      entry.timestamp,
      entry.actor,
      entry.role,
      entry.action,
      entry.entityRef,
      entry.detail,
      prevHash,
      rowHash
    );

    return { ...entry, prevHash, rowHash };
  });

  return tx();
}

/**
 * Verifies the integrity of the entire SHA-256 hash-chained audit table.
 * Detects any out-of-band modification, deletion, or reordering of audit rows.
 */
export function verifyAuditChain(db: Database.Database): AuditChainVerification {
  const rows = db
    .prepare(
      `SELECT seq, id, timestamp, actor, role, action, entity_ref, detail, prev_hash, row_hash
       FROM audit ORDER BY seq ASC`
    )
    .all() as Array<{
    seq: number;
    id: string;
    timestamp: string;
    actor: string;
    role: string;
    action: string;
    entity_ref: string;
    detail: string;
    prev_hash: string;
    row_hash: string;
  }>;

  let expectedPrev = 'GENESIS';
  for (const row of rows) {
    if (row.prev_hash !== expectedPrev) {
      return {
        valid: false,
        totalEntries: rows.length,
        brokenAtSeq: row.seq,
        detail: `Hash chain broken at seq ${row.seq} (${row.id}): prev_hash mismatch`,
      };
    }
    const recomputed = computeAuditHash({
      prevHash: row.prev_hash,
      id: row.id,
      timestamp: row.timestamp,
      actor: row.actor,
      role: row.role,
      action: row.action,
      entityRef: row.entity_ref,
      detail: row.detail,
    });
    if (recomputed !== row.row_hash) {
      return {
        valid: false,
        totalEntries: rows.length,
        brokenAtSeq: row.seq,
        detail: `Tampering detected at seq ${row.seq} (${row.id}): row_hash mismatch`,
      };
    }
    expectedPrev = row.row_hash;
  }

  return {
    valid: true,
    totalEntries: rows.length,
    detail: `Verified ${rows.length} append-only audit entries with intact SHA-256 chain.`,
  };
}

export function getKvJson<T>(db: Database.Database, key: string, fallback: T): T {
  const row = db
    .prepare('SELECT value_json FROM kv_state WHERE key = ?')
    .get(key) as { value_json: string } | undefined;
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

  const proposalRows = db
    .prepare('SELECT id, payload_json FROM proposals')
    .all() as Array<{ id: string; payload_json: string }>;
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

export function findUserByUsername(db: Database.Database, username: string): DbUser | null {
  const row = db
    .prepare(
      `SELECT id, username, display_name, role, facility_id, password_hash, created_at
       FROM users WHERE username = ?`
    )
    .get(username) as
    | {
        id: string;
        username: string;
        display_name: string;
        role: RoleId;
        facility_id: string | null;
        password_hash: string;
        created_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    facilityId: row.facility_id,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
  };
}

export function findUserByRole(db: Database.Database, role: RoleId): DbUser | null {
  const row = db
    .prepare(
      `SELECT id, username, display_name, role, facility_id, password_hash, created_at
       FROM users WHERE role = ? LIMIT 1`
    )
    .get(role) as
    | {
        id: string;
        username: string;
        display_name: string;
        role: RoleId;
        facility_id: string | null;
        password_hash: string;
        created_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    facilityId: row.facility_id,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
  };
}
