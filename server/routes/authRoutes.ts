import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  type AuthenticatedRequest,
  authenticateRequest,
  type LoginLockoutTracker,
  hashPassword,
  isDemoSwitchEnabled,
  isRoleBlockedFromDemoSwitch,
  signAuthToken,
  verifyPassword,
} from '../auth';
import {
  appendAuditLog,
  findUserByRole,
  findUserByUsername,
  getKvJson,
  revokeToken,
  setKvJson,
} from '../db/database';
import { DemoSwitchSchema, LoginSchema } from './schemas';

const BootstrapAdminSchema = z.object({
  password: z.string().min(12, 'Admin password must be at least 12 characters.').max(128),
});

export interface AuthRouterDeps {
  db: Database.Database;
  loginLockout: LoginLockoutTracker;
  loginLimiter: RequestHandler;
  authLimiter: RequestHandler;
  sharedSecretCheck: RequestHandler;
}

export function createAuthRouter({
  db,
  loginLockout,
  loginLimiter,
  authLimiter,
  sharedSecretCheck,
}: AuthRouterDeps): Router {
  const router = Router();

  const bootstrapLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many bootstrap attempts. Please wait before retrying.' },
  });

  router.post('/login', loginLimiter, (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const username = parsed.data.username.trim();
    const lockState = loginLockout.checkLocked(username);
    if (lockState.locked) {
      res.setHeader('Retry-After', String(lockState.retryAfterSec));
      res.status(429).json({
        error: `Account temporarily locked after repeated failed login attempts. Try again in ${lockState.retryAfterSec}s.`,
        retryAfterSec: lockState.retryAfterSec,
      });
      return;
    }

    const user = findUserByUsername(db, username);
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      const failure = loginLockout.recordFailure(username);
      if (failure.locked) {
        appendAuditLog(db, {
          id: `aud-lock-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString().slice(0, 16).replace('T', ' '),
          actor: username,
          role: user?.role ?? 'unknown',
          action: 'AUTH_ACCOUNT_LOCKED',
          entityRef: username,
          detail: `Account temporarily locked for ${failure.retryAfterSec}s after ${failure.failures} consecutive failed login attempts.`,
        });
        res.setHeader('Retry-After', String(failure.retryAfterSec));
        res.status(429).json({
          error: `Account temporarily locked after ${failure.failures} failed attempts. Try again in ${failure.retryAfterSec}s.`,
          retryAfterSec: failure.retryAfterSec,
        });
        return;
      }
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    loginLockout.reset(username);
    const profile = {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      facilityId: user.facilityId,
    };
    const token = signAuthToken(profile);
    res.json({ token, user: profile });
  });

  router.post('/logout', authLimiter, authenticateRequest, (req: AuthenticatedRequest, res) => {
    if (req.authJti) {
      const expiresAt = req.authExp ?? Math.floor(Date.now() / 1000) + 7200;
      revokeToken(db, req.authJti, expiresAt);
      appendAuditLog(db, {
        id: `aud-logout-${crypto.randomUUID()}`,
        timestamp: new Date().toISOString().slice(0, 16).replace('T', ' '),
        actor: req.user!.displayName,
        role: req.user!.role,
        action: 'AUTH_LOGOUT',
        entityRef: req.user!.username,
        detail: `Session token revoked on sign-out for '${req.user!.username}'.`,
      });
    }
    res.json({ ok: true, revoked: true });
  });

  router.post('/refresh', authLimiter, authenticateRequest, (req: AuthenticatedRequest, res) => {
    if (req.authJti) {
      const expiresAt = req.authExp ?? Math.floor(Date.now() / 1000) + 7200;
      revokeToken(db, req.authJti, expiresAt);
    }
    const token = signAuthToken(req.user!);
    res.json({ token, user: req.user });
  });

  router.post('/bootstrap-admin', bootstrapLimiter, (req, res) => {
    if (process.env.ADMIN_PASSWORD?.trim()) {
      res.status(403).json({ error: 'Admin password is managed by environment configuration.' });
      return;
    }
    const claimed = getKvJson<boolean>(db, 'admin_claimed', false);
    if (claimed) {
      res.status(409).json({ error: 'Initial admin credentials have already been claimed.' });
      return;
    }
    const parsed = BootstrapAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Admin password must be between 12 and 128 characters.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const admin = findUserByUsername(db, 'admin');
    if (!admin) {
      res.status(404).json({ error: 'Admin account not initialized.' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
        hashPassword(parsed.data.password),
        admin.id
      );
      setKvJson(db, 'admin_claimed', true);
      appendAuditLog(db, {
        id: `aud-boot-${crypto.randomUUID()}`,
        timestamp: new Date().toISOString().slice(0, 16).replace('T', ' '),
        actor: admin.displayName,
        role: 'admin',
        action: 'ADMIN_BOOTSTRAP_CLAIMED',
        entityRef: 'usr-admin',
        detail: 'First-run admin password claimed and bootstrap endpoint permanently locked.',
      });
    });
    tx();

    const profile = {
      id: admin.id,
      username: admin.username,
      displayName: admin.displayName,
      role: admin.role,
      facilityId: admin.facilityId,
    };
    const token = signAuthToken(profile);
    res.status(201).json({ token, user: profile });
  });

  router.post('/demo-switch', authLimiter, sharedSecretCheck, (req, res) => {
    if (!isDemoSwitchEnabled()) {
      res.status(403).json({
        error:
          'Demo role switching is disabled. Set DEMO_MODE=true explicitly or sign in via /api/auth/login.',
      });
      return;
    }
    const parsed = DemoSwitchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid demo role requested.' });
      return;
    }
    if (isRoleBlockedFromDemoSwitch(parsed.data.role)) {
      res.status(403).json({
        error: `Role '${parsed.data.role}' is a privileged role and cannot be assumed via demo-switch. Please authenticate via /api/auth/login.`,
      });
      return;
    }
    const user = findUserByRole(db, parsed.data.role);
    if (!user) {
      res.status(404).json({ error: `No demo user found for role '${parsed.data.role}'.` });
      return;
    }

    appendAuditLog(db, {
      id: `aud-demo-${crypto.randomUUID()}`,
      timestamp: new Date().toISOString().slice(0, 16).replace('T', ' '),
      actor: user.displayName,
      role: user.role,
      action: 'DEMO_ROLE_SWITCH',
      entityRef: user.username,
      detail: `Demo session switched to '${user.role}' (${user.displayName}) via /api/auth/demo-switch.`,
    });

    const profile = {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      facilityId: user.facilityId,
    };
    const token = signAuthToken(profile);
    res.json({ token, user: profile });
  });

  router.get('/me', authenticateRequest, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
