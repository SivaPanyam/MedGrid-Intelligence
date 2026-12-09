import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

export function openDatabase(dbPath?: string): Database.Database {
  const resolvedPath =
    dbPath ||
    process.env.DATABASE_PATH ||
    process.env.SQLITE_DB_PATH ||
    path.join(process.cwd(), 'data', 'medgrid.db');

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

    CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_revoked_tokens_exp ON revoked_tokens (expires_at);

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
