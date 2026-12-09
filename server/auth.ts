import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { NextFunction, Request, Response } from 'express';
import jwt, { type SignOptions } from 'jsonwebtoken';
import type { RoleId } from '../src/types/supply';
import { isTokenRevoked } from './db/userStore';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: RoleId;
  facilityId: string | null;
}

export interface VerifiedTokenPayload {
  user: AuthUser;
  jti: string | null;
  exp: number | null;
}

export type PermissionAction =
  | 'view'
  | 'acknowledge_or_reject'
  | 'approve_tier1'
  | 'approve_transfer'
  | 'approve_procurement'
  | 'dispatch_transfer'
  | 'receive_transfer'
  | 'verify_count'
  | 'expiry_action'
  | 'clinical_governance'
  | 'data_import'
  | 'reset_simulation';

const PERMISSION_MATRIX: Record<PermissionAction, RoleId[]> = {
  view: [
    'pharmacist',
    'donor_manager',
    'procurement',
    'cmo',
    'logistics',
    'district_official',
    'rural_phc',
    'admin',
  ],
  acknowledge_or_reject: [
    'pharmacist',
    'donor_manager',
    'procurement',
    'cmo',
    'logistics',
    'district_official',
    'rural_phc',
    'admin',
  ],
  approve_tier1: ['donor_manager', 'cmo', 'admin'],
  approve_transfer: ['donor_manager', 'cmo', 'district_official', 'admin'],
  approve_procurement: ['procurement', 'district_official', 'cmo', 'admin'],
  dispatch_transfer: ['logistics', 'donor_manager', 'admin'],
  receive_transfer: ['pharmacist', 'rural_phc', 'logistics', 'donor_manager', 'admin'],
  verify_count: ['pharmacist', 'rural_phc', 'donor_manager', 'district_official', 'admin'],
  expiry_action: ['pharmacist', 'donor_manager', 'procurement', 'cmo', 'rural_phc', 'admin'],
  clinical_governance: ['cmo', 'admin'],
  data_import: ['pharmacist', 'procurement', 'district_official', 'rural_phc', 'admin'],
  reset_simulation: ['donor_manager', 'procurement', 'cmo', 'district_official', 'admin'],
};

/** High-privilege roles that can NEVER be assumed via passwordless demo-switch. */
export const BLOCKED_DEMO_SWITCH_ROLES: ReadonlySet<RoleId> = new Set(['admin', 'cmo']);

const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');
const DEFAULT_JWT_EXPIRES_IN = '2h';

/**
 * Resolves the JWT signing secret.
 * In production, fails fast when JWT_SECRET is absent or shorter than 16 characters.
 * In development/test, falls back to an in-memory 32-byte random secret.
 */
export function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'JWT_SECRET environment variable (>= 16 characters) is required when NODE_ENV=production.'
    );
  }
  return EPHEMERAL_DEV_SECRET;
}

/** Validates JWT secret configuration at server boot so misconfigured production deploys fail fast. */
export function assertJwtSecretReady(): void {
  getJwtSecret();
}

export function getJwtExpiresIn(): SignOptions['expiresIn'] {
  return (process.env.JWT_EXPIRES_IN?.trim() || DEFAULT_JWT_EXPIRES_IN) as SignOptions['expiresIn'];
}

/**
 * Determines whether /api/auth/demo-switch is active.
 * - Production: OFF by default; requires explicit opt-in via DEMO_MODE=true.
 * - Development/test: ON unless explicitly disabled via DEMO_MODE=false.
 */
export function isDemoSwitchEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return process.env.DEMO_MODE === 'true';
  }
  return process.env.DEMO_MODE !== 'false';
}

export function isRoleBlockedFromDemoSwitch(role: RoleId): boolean {
  return BLOCKED_DEMO_SWITCH_ROLES.has(role);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function signAuthToken(
  user: AuthUser,
  expiresIn: SignOptions['expiresIn'] = getJwtExpiresIn()
): string {
  const jti = crypto.randomUUID();
  return jwt.sign(
    {
      sub: user.id,
      jti,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      facilityId: user.facilityId,
    },
    getJwtSecret(),
    { expiresIn }
  );
}

export function verifyAuthTokenWithMeta(token: string): VerifiedTokenPayload | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as {
      sub: string;
      jti?: string;
      exp?: number;
      username: string;
      displayName: string;
      role: RoleId;
      facilityId: string | null;
    };
    return {
      user: {
        id: decoded.sub,
        username: decoded.username,
        displayName: decoded.displayName,
        role: decoded.role,
        facilityId: decoded.facilityId ?? null,
      },
      jti: decoded.jti ?? null,
      exp: typeof decoded.exp === 'number' ? decoded.exp : null,
    };
  } catch {
    return null;
  }
}

export function verifyAuthToken(token: string): AuthUser | null {
  return verifyAuthTokenWithMeta(token)?.user ?? null;
}

export function canPerformAction(role: RoleId, action: PermissionAction): boolean {
  return PERMISSION_MATRIX[action]?.includes(role) ?? false;
}

/**
 * Tracks consecutive failed logins per username and enforces temporary account lockout.
 */
export interface LoginLockoutTracker {
  checkLocked(username: string, nowMs?: number): { locked: boolean; retryAfterSec: number };
  recordFailure(
    username: string,
    nowMs?: number
  ): { locked: boolean; failures: number; retryAfterSec: number };
  reset(username: string): void;
}

export function createLoginLockoutTracker(options?: {
  maxFailures?: number;
  lockoutMs?: number;
  maxEntries?: number;
}): LoginLockoutTracker {
  const maxFailures = options?.maxFailures ?? 5;
  const lockoutMs = options?.lockoutMs ?? 5 * 60 * 1000;
  const maxEntries = options?.maxEntries ?? 10_000;
  const state = new Map<string, { failures: number; lockedUntil: number }>();

  const normalize = (u: string) => u.trim().toLowerCase().slice(0, 128);

  const pruneIfOversized = (nowMs: number) => {
    if (state.size < maxEntries) return;
    for (const [k, v] of state.entries()) {
      if (v.lockedUntil > 0 && v.lockedUntil <= nowMs) {
        state.delete(k);
      }
    }
    while (state.size >= maxEntries) {
      const oldestKey = state.keys().next().value;
      if (oldestKey === undefined) break;
      state.delete(oldestKey);
    }
  };

  return {
    checkLocked(username: string, nowMs = Date.now()) {
      const key = normalize(username);
      const entry = state.get(key);
      if (!entry) return { locked: false, retryAfterSec: 0 };
      if (entry.lockedUntil > nowMs) {
        return {
          locked: true,
          retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntil - nowMs) / 1000)),
        };
      }
      if (entry.lockedUntil > 0 && entry.lockedUntil <= nowMs) {
        state.delete(key);
      }
      return { locked: false, retryAfterSec: 0 };
    },

    recordFailure(username: string, nowMs = Date.now()) {
      const key = normalize(username);
      pruneIfOversized(nowMs);
      const existing = state.get(key);
      const nextFailures = (existing?.failures ?? 0) + 1;
      if (nextFailures >= maxFailures) {
        const lockedUntil = nowMs + lockoutMs;
        state.set(key, { failures: nextFailures, lockedUntil });
        return {
          locked: true,
          failures: nextFailures,
          retryAfterSec: Math.max(1, Math.ceil(lockoutMs / 1000)),
        };
      }
      state.set(key, { failures: nextFailures, lockedUntil: 0 });
      return { locked: false, failures: nextFailures, retryAfterSec: 0 };
    },

    reset(username: string) {
      state.delete(normalize(username));
    },
  };
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  authJti?: string | null;
  authExp?: number | null;
}

export function authenticateRequest(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required (Bearer token missing).' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const verified = verifyAuthTokenWithMeta(token);
  if (!verified) {
    res.status(401).json({ error: 'Invalid or expired session token.' });
    return;
  }
  const db = req.app?.locals?.db as Database.Database | undefined;
  if (db && verified.jti && isTokenRevoked(db, verified.jti)) {
    res.status(401).json({ error: 'Session token has been revoked. Please sign in again.' });
    return;
  }
  req.user = verified.user;
  req.authJti = verified.jti;
  req.authExp = verified.exp;
  next();
}

export function requirePermission(action: PermissionAction) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!canPerformAction(req.user.role, action)) {
      res.status(403).json({
        error: `Role '${req.user.role}' is not authorized to perform '${action}'.`,
        requiredRoles: PERMISSION_MATRIX[action],
      });
      return;
    }
    next();
  };
}
