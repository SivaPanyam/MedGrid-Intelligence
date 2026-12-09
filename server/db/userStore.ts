import type Database from 'better-sqlite3';
import type { RoleId } from '../../src/types/supply';

export interface DbUser {
  id: string;
  username: string;
  displayName: string;
  role: RoleId;
  facilityId: string | null;
  passwordHash: string;
  createdAt: string;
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

export function revokeToken(db: Database.Database, jti: string, expiresAtSec: number): void {
  db.prepare(`INSERT OR REPLACE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)`).run(
    jti,
    expiresAtSec
  );
}

export function isTokenRevoked(db: Database.Database, jti: string): boolean {
  const row = db.prepare('SELECT jti FROM revoked_tokens WHERE jti = ?').get(jti) as
    { jti: string } | undefined;
  return Boolean(row);
}

export function pruneExpiredRevokedTokens(
  db: Database.Database,
  nowSec = Math.floor(Date.now() / 1000)
): void {
  db.prepare('DELETE FROM revoked_tokens WHERE expires_at < ?').run(nowSec);
}
