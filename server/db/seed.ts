import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getSeedConsumptionSeries } from '../../src/data/generateConsumption';
import {
  SEED_AUDIT_LOG,
  SEED_BATCHES,
  SEED_BUDGETS,
  SEED_CREDITS_LEDGER,
  SEED_FACILITIES,
  SEED_FEEDBACK_LOG,
  SEED_MEDICINES,
} from '../../src/data/seedNetwork';
import type { RoleId, SimulationOverrides } from '../../src/types/supply';
import { hashPassword } from '../auth';
import {
  appendAuditLog,
  insertCreditEntry,
  insertFeedbackEntry,
  openDatabase,
  setKvJson,
  upsertBatch,
} from './database';

export interface SeedDemoUserSpec {
  id: string;
  username: string;
  displayName: string;
  role: RoleId;
  facilityId: string | null;
}

export const DEMO_USERS: SeedDemoUserSpec[] = [
  {
    id: 'usr-pharmacist',
    username: 'pharmacist',
    displayName: 'Dr. Kavitha Rao',
    role: 'pharmacist',
    facilityId: 'fac-a',
  },
  {
    id: 'usr-donor',
    username: 'approver',
    displayName: 'Rajeshwar Gowda',
    role: 'donor_manager',
    facilityId: 'fac-b',
  },
  {
    id: 'usr-procurement',
    username: 'procurement',
    displayName: 'Vikramaditya Nair',
    role: 'procurement',
    facilityId: null,
  },
  {
    id: 'usr-cmo',
    username: 'cmo',
    displayName: 'Dr. Sunita Deshmukh',
    role: 'cmo',
    facilityId: null,
  },
  {
    id: 'usr-logistics',
    username: 'logistics',
    displayName: 'Prakash Kulkarni',
    role: 'logistics',
    facilityId: null,
  },
  {
    id: 'usr-district',
    username: 'district',
    displayName: 'Arvind Menon, IAS',
    role: 'district_official',
    facilityId: null,
  },
  {
    id: 'usr-rural',
    username: 'rural_phc',
    displayName: 'Anitha Kumari',
    role: 'rural_phc',
    facilityId: 'fac-c',
  },
  {
    id: 'usr-admin',
    username: 'admin',
    displayName: 'MedGrid Network Admin',
    role: 'admin',
    facilityId: null,
  },
];

/**
 * Resolves initial password for a seeded user strictly from environment variables.
 * - Checks per-user env (`DEMO_PASSWORD_<USERNAME>`), `ADMIN_PASSWORD` (for admin), or `DEMO_SEED_PASSWORD`.
 * - In production without env vars, uses an unguessable random password (admin can be claimed via `/api/auth/bootstrap-admin`).
 * - In non-production dev/test only, falls back to a local dev seed password so automated tests remain deterministic.
 */
export function resolveInitialSeedPassword(username: string): {
  password: string;
  fromEnv: boolean;
} {
  const perUserKey = `DEMO_PASSWORD_${username.toUpperCase()}`;
  const perUser = process.env[perUserKey]?.trim();
  if (perUser) return { password: perUser, fromEnv: true };

  if (username === 'admin') {
    const adminEnv = process.env.ADMIN_PASSWORD?.trim();
    if (adminEnv) return { password: adminEnv, fromEnv: true };
  }

  const sharedDemo = process.env.DEMO_SEED_PASSWORD?.trim();
  if (sharedDemo) return { password: sharedDemo, fromEnv: true };

  if (process.env.NODE_ENV === 'production') {
    return { password: crypto.randomBytes(24).toString('base64url'), fromEnv: false };
  }

  // Local development & automated test fallback ONLY (never active in NODE_ENV=production)
  return { password: `medgrid-demo-${username}`, fromEnv: false };
}

export const DEFAULT_SIMULATION_OVERRIDES: SimulationOverrides = {
  medicineYOutbreak: false,
  medicineXScenario: 'base',
  customDemandMultipliers: {},
  extraTransitDays: 0,
  medicineXTier: 1,
  medicineTierOverrides: {},
  medicineSubstituteOverrides: {},
  slaHoursElapsed: 0,
  alertWeightMultiplier: 1.0,
};

export function seedDatabase(db: Database.Database, options: { forceReset?: boolean } = {}): void {
  const existingUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  const existingFacilities = (
    db.prepare('SELECT COUNT(*) as c FROM facilities').get() as { c: number }
  ).c;

  if (!options.forceReset && existingUsers > 0 && existingFacilities > 0) {
    return;
  }

  const tx = db.transaction(() => {
    if (options.forceReset) {
      db.exec(`
        DELETE FROM facilities;
        DELETE FROM medicines;
        DELETE FROM batches;
        DELETE FROM consumption;
        DELETE FROM proposals;
        DELETE FROM transfers;
        DELETE FROM credits;
        DELETE FROM feedback;
        DELETE FROM kv_state;
      `);
    }

    const userStmt = db.prepare(
      `INSERT OR IGNORE INTO users (id, username, display_name, role, facility_id, password_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const nowIso = '2026-12-08T06:00:00.000Z';
    let adminFromEnv = false;
    for (const u of DEMO_USERS) {
      const resolved = resolveInitialSeedPassword(u.username);
      if (u.username === 'admin' && resolved.fromEnv) adminFromEnv = true;
      userStmt.run(
        u.id,
        u.username,
        u.displayName,
        u.role,
        u.facilityId,
        hashPassword(resolved.password),
        nowIso
      );
    }

    const facStmt = db.prepare(
      'INSERT OR REPLACE INTO facilities (id, payload_json) VALUES (?, ?)'
    );
    for (const f of SEED_FACILITIES) {
      facStmt.run(f.id, JSON.stringify(f));
    }

    const medStmt = db.prepare('INSERT OR REPLACE INTO medicines (id, payload_json) VALUES (?, ?)');
    for (const m of SEED_MEDICINES) {
      medStmt.run(m.id, JSON.stringify(m));
    }

    for (const b of SEED_BATCHES) {
      upsertBatch(db, b);
    }

    const seriesMap = getSeedConsumptionSeries();
    const consStmt = db.prepare(
      `INSERT OR REPLACE INTO consumption (facility_id, medicine_id, date, day_index, dispensed, is_spike)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const [key, points] of Object.entries(seriesMap)) {
      const [facilityId, medicineId] = key.split(':');
      for (const pt of points) {
        consStmt.run(
          facilityId,
          medicineId,
          pt.date,
          pt.dayIndex,
          pt.dispensed,
          pt.isSpike ? 1 : 0
        );
      }
    }

    for (const c of SEED_CREDITS_LEDGER) {
      insertCreditEntry(db, c);
    }

    for (const fb of SEED_FEEDBACK_LOG) {
      insertFeedbackEntry(db, fb);
    }

    setKvJson(db, 'budgets', SEED_BUDGETS);
    setKvJson(db, 'resolved_expiry', {});
    setKvJson(db, 'overrides', DEFAULT_SIMULATION_OVERRIDES);
    setKvJson(db, 'offline_drafts', []);
    setKvJson(db, 'admin_claimed', adminFromEnv);
  });

  tx();

  // Seed initial hash-chained audit entries only if audit table is empty (preserve append-only chain!)
  const auditCount = (db.prepare('SELECT COUNT(*) as c FROM audit').get() as { c: number }).c;
  if (auditCount === 0) {
    for (const entry of SEED_AUDIT_LOG) {
      appendAuditLog(db, entry);
    }
  } else if (options.forceReset) {
    appendAuditLog(db, {
      id: `aud-reset-${Date.now()}`,
      timestamp: new Date().toISOString().slice(0, 16).replace('T', ' '),
      actor: 'System',
      role: 'Simulation Control',
      action: 'DEMO_RESET',
      entityRef: 'Network State',
      detail:
        'Reset operational inventory, consumption, and proposals to golden seed baseline (audit chain preserved).',
    });
  }
}

// Allow direct CLI invocation via `npm run db:seed` / `tsx server/db/seed.ts`
const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('seed.ts') || process.argv[1].endsWith('seed.js'));

if (isDirectExecution) {
  const db = openDatabase();
  seedDatabase(db, { forceReset: process.argv.includes('--reset') });
  console.log('MedGrid SQLite database seeded successfully.');
  db.close();
}
