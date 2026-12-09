import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { AuditLogEntry } from '../../src/types/supply';

export interface AuditChainVerification {
  valid: boolean;
  totalEntries: number;
  brokenAtSeq?: number;
  detail: string;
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
    const last = db.prepare('SELECT row_hash FROM audit ORDER BY seq DESC LIMIT 1').get() as
      { row_hash: string } | undefined;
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
