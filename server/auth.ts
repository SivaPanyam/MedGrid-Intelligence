import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { RoleId } from '../src/types/supply';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: RoleId;
  facilityId: string | null;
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
  reset_simulation: ['pharmacist', 'donor_manager', 'procurement', 'cmo', 'logistics', 'district_official', 'rural_phc', 'admin'],
};

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_FALLBACK_SECRET;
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

export function signAuthToken(user: AuthUser): string {
  return jwt.sign(
    {
      sub: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      facilityId: user.facilityId,
    },
    getJwtSecret(),
    { expiresIn: '12h' }
  );
}

export function verifyAuthToken(token: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as {
      sub: string;
      username: string;
      displayName: string;
      role: RoleId;
      facilityId: string | null;
    };
    return {
      id: decoded.sub,
      username: decoded.username,
      displayName: decoded.displayName,
      role: decoded.role,
      facilityId: decoded.facilityId ?? null,
    };
  } catch {
    return null;
  }
}

export function canPerformAction(role: RoleId, action: PermissionAction): boolean {
  return PERMISSION_MATRIX[action]?.includes(role) ?? false;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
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
  const user = verifyAuthToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session token.' });
    return;
  }
  req.user = user;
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
