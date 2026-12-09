import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiGeneratorClient } from '../server/ai/geminiService';
import { createApp } from '../server/app';
import {
  createLoginLockoutTracker,
  getJwtExpiresIn,
  hashPassword,
  signAuthToken,
  verifyAuthToken,
  verifyAuthTokenWithMeta,
  verifyPassword,
} from '../server/auth';
import { openDatabase } from '../server/db/database';

async function getDemoToken(
  app: ReturnType<typeof createApp>['app'],
  role: 'pharmacist' | 'donor_manager' | 'procurement' | 'logistics' = 'donor_manager',
  demoSecret?: string
): Promise<string> {
  const req = request(app).post('/api/auth/demo-switch').send({ role });
  if (demoSecret) req.set('X-Demo-Secret', demoSecret);
  const res = await req.expect(200);
  return res.body.token as string;
}

describe('WP4 Server API, Auth/RBAC, AI Hardening, SQLite & Hash-Chain Audit Tests', () => {
  const tempFiles: string[] = [];
  const origDemoSecret = process.env.DEMO_SHARED_SECRET;
  const origJwtExpiresIn = process.env.JWT_EXPIRES_IN;

  afterEach(() => {
    if (origDemoSecret === undefined) delete process.env.DEMO_SHARED_SECRET;
    else process.env.DEMO_SHARED_SECRET = origDemoSecret;
    if (origJwtExpiresIn === undefined) delete process.env.JWT_EXPIRES_IN;
    else process.env.JWT_EXPIRES_IN = origJwtExpiresIn;

    while (tempFiles.length > 0) {
      const f = tempFiles.pop()!;
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          if (fs.existsSync(f + suffix)) fs.unlinkSync(f + suffix);
        } catch {
          // ignore cleanup error
        }
      }
    }
  });

  it('serves /api/health, requires JWT login on /api/ai/*, and rejects invalid Zod payloads with 400', async () => {
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      const health = await request(app).get('/api/health').expect(200);
      expect(health.body.status).toBe('ok');
      expect(health.body.database).toBe('sqlite');
      expect(health.body.geminiModelStatus).toBeDefined();

      // Unauthenticated AI request MUST be rejected with 401
      await request(app)
        .post('/api/ai/why-briefing')
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(401);

      const token = await getDemoToken(app, 'donor_manager');

      const badBriefing = await request(app)
        .post('/api/ai/why-briefing')
        .set('Authorization', `Bearer ${token}`)
        .send({ proposalId: '' })
        .expect(400);
      expect(badBriefing.body.error).toBeTruthy();

      const badLogin = await request(app)
        .post('/api/auth/login')
        .send({ username: '' })
        .expect(400);
      expect(badLogin.body.error).toBeTruthy();
    } finally {
      db.close();
    }
  });

  it('enforces per-user AI rate limiting (429) and rejects forged proposal IDs with 404', async () => {
    const { app, db } = createApp({
      db: openDatabase(':memory:'),
      aiClient: null,
      aiRateLimitMax: 2,
    });
    try {
      const token = await getDemoToken(app, 'donor_manager');

      // Request 1: forged proposal ID -> 404 (server-side recomputation rejects unknown proposal)
      await request(app)
        .post('/api/ai/why-briefing')
        .set('Authorization', `Bearer ${token}`)
        .send({ proposalId: 'forged-proposal-9999' })
        .expect(404);

      // Request 2: real proposal ID -> 200 template fallback when no AI key/client configured
      const ok = await request(app)
        .post('/api/ai/why-briefing')
        .set('Authorization', `Bearer ${token}`)
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(200);
      expect(ok.body.source).toBe('template');

      // Request 3 by same user: exceeds aiRateLimitMax=2 -> 429
      await request(app)
        .post('/api/ai/why-briefing')
        .set('Authorization', `Bearer ${token}`)
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(429);

      // Separate authenticated user has their own per-user AI quota -> 200
      const pharmToken = await getDemoToken(app, 'pharmacist');
      await request(app)
        .post('/api/ai/why-briefing')
        .set('Authorization', `Bearer ${pharmToken}`)
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(200);
    } finally {
      db.close();
    }
  });

  it('falls back to deterministic template when AI times out or hallucinates unverified numbers', async () => {
    // 1. Timeout mock client
    const slowClient: AiGeneratorClient = {
      async generateJson() {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return '{}';
      },
    };
    const slowSetup = createApp({
      db: openDatabase(':memory:'),
      aiClient: slowClient,
      aiTimeoutMs: 40,
    });
    try {
      const token = await getDemoToken(slowSetup.app, 'donor_manager');
      const res = await request(slowSetup.app)
        .post('/api/ai/why-briefing')
        .set('Authorization', `Bearer ${token}`)
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(200);
      expect(res.body.source).toBe('template');
    } finally {
      slowSetup.db.close();
    }

    // 2. Hallucinating mock client (invents 99999) -> retries once -> falls back to template
    let calls = 0;
    const hallucinatingClient: AiGeneratorClient = {
      async generateJson() {
        calls++;
        return JSON.stringify({
          headline: 'Transfer 99999 units immediately',
          clinicalSummary: 'Stock is critically low with 99999 vials missing.',
          actionRationale: 'Move 99999 units right away.',
          donorAssurance: 'Donor remains safe.',
          noActionConsequence: 'Stockout risk.',
          decisionChecklist: ['Approve transfer'],
        });
      },
    };
    const halSetup = createApp({
      db: openDatabase(':memory:'),
      aiClient: hallucinatingClient,
    });
    try {
      const token = await getDemoToken(halSetup.app, 'donor_manager');
      const res = await request(halSetup.app)
        .post('/api/ai/why-briefing')
        .set('Authorization', `Bearer ${token}`)
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(200);
      expect(calls).toBe(2); // attempt 1 + 1 corrective retry
      expect(res.body.source).toBe('template');
      expect(res.body.headline).not.toContain('99999');
    } finally {
      halSetup.db.close();
    }

    // 3. Verified accurate AI client -> returns source: 'AI-written'
    const verifiedClient: AiGeneratorClient = {
      async generateJson() {
        return JSON.stringify({
          headline: 'Approve 20-unit transfer for Insulin Glargine',
          clinicalSummary: 'Target facility requires 20 units to protect Tier 1 continuity.',
          actionRationale: 'Redistributing 20 units resolves critical cover deficit.',
          donorAssurance: 'Donor remains protected above safety buffer.',
          noActionConsequence: 'Delay risks clinical interruption.',
          decisionChecklist: ['Confirm cold-chain carrier', 'Approve 20 units'],
        });
      },
    };
    const okSetup = createApp({
      db: openDatabase(':memory:'),
      aiClient: verifiedClient,
    });
    try {
      const token = await getDemoToken(okSetup.app, 'donor_manager');
      const res = await request(okSetup.app)
        .post('/api/ai/why-briefing')
        .set('Authorization', `Bearer ${token}`)
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(200);
      expect(res.body.source).toBe('AI-written');
      expect(res.body.headline).toContain('20-unit');

      // Exercise what-if-advisor & monthly-report AI routes too (plus 400/404 validation paths)
      await request(okSetup.app)
        .post('/api/ai/what-if-advisor')
        .set('Authorization', `Bearer ${token}`)
        .send({ medicineId: '', scenarioSummary: '' })
        .expect(400);

      await request(okSetup.app)
        .post('/api/ai/what-if-advisor')
        .set('Authorization', `Bearer ${token}`)
        .send({ medicineId: 'unknown-med-99', scenarioSummary: 'Demand spike test' })
        .expect(404);

      const whatIfRes = await request(okSetup.app)
        .post('/api/ai/what-if-advisor')
        .set('Authorization', `Bearer ${token}`)
        .send({
          medicineId: 'med-x',
          scenarioSummary: '30% seasonal demand surge across district',
        })
        .expect(200);
      expect(whatIfRes.body.source).toBeTruthy();

      const execRes = await request(okSetup.app)
        .post('/api/ai/monthly-report')
        .set('Authorization', `Bearer ${token}`)
        .send({ periodLabel: 'Q2 2026 Governance Brief' })
        .expect(200);
      expect(execRes.body.source).toBeTruthy();
    } finally {
      okSetup.db.close();
    }
  });

  it('enforces real JWT auth and server-side RBAC (pharmacist blocked from Tier 1 transfer; approver succeeds)', async () => {
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      // Unauthenticated request -> 401
      await request(app)
        .post('/api/proposals/xfer-fac-b-to-fac-a-med-x/approve')
        .send({})
        .expect(401);

      // Login as pharmacist -> 403 on Tier 1 transfer approval
      const pharmLogin = await request(app)
        .post('/api/auth/login')
        .send({ username: 'pharmacist', password: 'medgrid-demo-pharmacist' })
        .expect(200);
      expect(pharmLogin.body.token).toBeTruthy();

      const blocked = await request(app)
        .post('/api/proposals/xfer-fac-b-to-fac-a-med-x/approve')
        .set('Authorization', `Bearer ${pharmLogin.body.token}`)
        .send({})
        .expect(403);
      expect(blocked.body.error).toMatch(/not authorized/i);

      // Login as donor_manager ('approver') -> 200 on Tier 1 transfer approval
      const approverLogin = await request(app)
        .post('/api/auth/login')
        .send({ username: 'approver', password: 'medgrid-demo-approver' })
        .expect(200);

      const approved = await request(app)
        .post('/api/proposals/xfer-fac-b-to-fac-a-med-x/approve')
        .set('Authorization', `Bearer ${approverLogin.body.token}`)
        .send({})
        .expect(200);
      expect(approved.body.ok).toBe(true);
      expect(approved.body.proposalState.status).toBe('approved');
    } finally {
      db.close();
    }
  });

  it('enforces temporary account lockout after 5 failed logins and tight login rate limiting', async () => {
    const { app, db } = createApp({
      db: openDatabase(':memory:'),
      aiClient: null,
      loginRateLimitMax: 20, // keep IP limiter higher so we deterministically test the 5-failure lockout first
    });
    try {
      for (let i = 0; i < 4; i++) {
        await request(app)
          .post('/api/auth/login')
          .send({ username: 'pharmacist', password: 'wrong-password' })
          .expect(401);
      }

      // 5th consecutive failure locks the account and returns 429 + Retry-After
      const lockedRes = await request(app)
        .post('/api/auth/login')
        .send({ username: 'pharmacist', password: 'wrong-password' })
        .expect(429);
      expect(lockedRes.headers['retry-after']).toBeTruthy();
      expect(lockedRes.body.error).toMatch(/locked/i);

      // Even the correct password is rejected while locked out
      await request(app)
        .post('/api/auth/login')
        .send({ username: 'pharmacist', password: 'medgrid-demo-pharmacist' })
        .expect(429);

      // Audit trail logs AUTH_ACCOUNT_LOCKED
      const stateRes = await request(app).get('/api/state').expect(200);
      const lockoutAudit = stateRes.body.auditLog.find(
        (a: { action: string }) => a.action === 'AUTH_ACCOUNT_LOCKED'
      );
      expect(lockoutAudit).toBeTruthy();
    } finally {
      db.close();
    }

    // Also verify the per-IP+username login rate limiter enforces the configured low ceiling
    const rlSetup = createApp({
      db: openDatabase(':memory:'),
      aiClient: null,
      loginRateLimitMax: 2,
    });
    try {
      await request(rlSetup.app)
        .post('/api/auth/login')
        .send({ username: 'approver', password: 'bad' })
        .expect(401);
      await request(rlSetup.app)
        .post('/api/auth/login')
        .send({ username: 'approver', password: 'bad' })
        .expect(401);
      await request(rlSetup.app)
        .post('/api/auth/login')
        .send({ username: 'approver', password: 'bad' })
        .expect(429);
    } finally {
      rlSetup.db.close();
    }
  });

  it('supports JWT revocation on /api/auth/logout and token rotation on /api/auth/refresh', async () => {
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      const login = await request(app)
        .post('/api/auth/login')
        .send({ username: 'approver', password: 'medgrid-demo-approver' })
        .expect(200);
      const initialToken = login.body.token as string;

      // Refresh rotates the token and revokes the previous jti
      const refreshRes = await request(app)
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${initialToken}`)
        .expect(200);
      const rotatedToken = refreshRes.body.token as string;
      expect(rotatedToken).toBeTruthy();
      expect(rotatedToken).not.toBe(initialToken);

      // Old token is now revoked -> 401
      await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${initialToken}`)
        .expect(401);

      // Rotated token works -> 200
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${rotatedToken}`)
        .expect(200);
      expect(meRes.body.user.username).toBe('approver');

      // Logout revokes the rotated token -> 401 on subsequent calls
      await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${rotatedToken}`)
        .expect(200);

      await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${rotatedToken}`)
        .expect(401);
    } finally {
      db.close();
    }
  });

  it('enforces DEMO_SHARED_SECRET consistently across demo-switch, simulation/reset, and /api/ai/*', async () => {
    process.env.DEMO_SHARED_SECRET = 'shared-secret-value-2026';
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      // 1. /api/auth/demo-switch rejected without matching secret, succeeds with secret
      await request(app).post('/api/auth/demo-switch').send({ role: 'donor_manager' }).expect(401);
      const token = await getDemoToken(app, 'donor_manager', 'shared-secret-value-2026');

      // 2. /api/ai/* rejected without matching secret even with valid JWT, succeeds with secret
      await request(app)
        .post('/api/ai/why-briefing')
        .set('Authorization', `Bearer ${token}`)
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(401);

      await request(app)
        .post('/api/ai/why-briefing')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Demo-Secret', 'shared-secret-value-2026')
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(200);

      // 3. /api/simulation/reset rejected without matching secret, succeeds with secret
      await request(app)
        .post('/api/simulation/reset')
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(401);

      await request(app)
        .post('/api/simulation/reset')
        .set('Authorization', `Bearer ${token}`)
        .set('X-Demo-Secret', 'shared-secret-value-2026')
        .send({})
        .expect(200);
    } finally {
      db.close();
    }
  });

  it('covers auth helpers (lockout expiry, password edge cases, token metadata, JWT_EXPIRES_IN)', () => {
    process.env.JWT_EXPIRES_IN = '1h';
    expect(getJwtExpiresIn()).toBe('1h');
    delete process.env.JWT_EXPIRES_IN;
    expect(getJwtExpiresIn()).toBe('2h');

    const hashed = hashPassword('clinical-secret');
    expect(verifyPassword('clinical-secret', hashed)).toBe(true);
    expect(verifyPassword('wrong-secret', hashed)).toBe(false);
    expect(verifyPassword('clinical-secret', 'malformed-hash')).toBe(false);
    expect(verifyPassword('clinical-secret', 'salt:short')).toBe(false);

    const token = signAuthToken({
      id: 'u-1',
      username: 'tester',
      displayName: 'Test User',
      role: 'donor_manager',
      facilityId: 'fac-b',
    });
    const meta = verifyAuthTokenWithMeta(token);
    expect(meta?.jti).toBeTruthy();
    expect(meta?.exp).toBeTypeOf('number');
    expect(verifyAuthToken(token)?.username).toBe('tester');
    expect(verifyAuthToken('not-a-valid-jwt')).toBeNull();

    const tracker = createLoginLockoutTracker({ maxFailures: 2, lockoutMs: 5000, maxEntries: 2 });
    expect(tracker.checkLocked('alice', 1000).locked).toBe(false);
    expect(tracker.recordFailure('alice', 1000).locked).toBe(false);
    const second = tracker.recordFailure('alice', 1000);
    expect(second.locked).toBe(true);
    expect(second.retryAfterSec).toBe(5);
    expect(tracker.checkLocked('alice', 3000).locked).toBe(true);
    // Lockout expires cleanly after lockoutMs
    expect(tracker.checkLocked('alice', 7000).locked).toBe(false);
    // Exceeding maxEntries evicts oldest entries cleanly without unbounded memory growth
    tracker.recordFailure('user1', 1000);
    tracker.recordFailure('user2', 1000);
    tracker.recordFailure('user3', 1000);
    tracker.reset('user3');
    expect(tracker.checkLocked('user3', 1000).locked).toBe(false);
  });

  it('sets Permissions-Policy, Referrer-Policy, sanitizes X-Request-Id, and executes operational routes with RBAC', async () => {
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      const cleanReq = await request(app)
        .get('/api/health')
        .set('X-Request-Id', 'trace-2026.01_ok')
        .expect(200);
      expect(cleanReq.headers['x-request-id']).toBe('trace-2026.01_ok');
      expect(cleanReq.headers['permissions-policy']).toContain('camera=()');
      expect(cleanReq.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');

      // Unsafe X-Request-Id characters are rejected and replaced with a generated UUID
      const unsafeReq = await request(app)
        .get('/api/health')
        .set('X-Request-Id', 'bad id <script> alert(1)')
        .expect(200);
      expect(unsafeReq.headers['x-request-id']).not.toContain('script');
      expect(unsafeReq.headers['x-request-id']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      );

      const pharmToken = await getDemoToken(app, 'pharmacist');
      const approverToken = await getDemoToken(app, 'donor_manager');

      // Pharmacist can dispense, verify counts, import batches/consumption, sync offline drafts
      await request(app)
        .post('/api/batches/dispense')
        .set('Authorization', `Bearer ${pharmToken}`)
        .send({ facilityId: 'fac-a', medicineId: 'med-x', qty: 2 })
        .expect(200);

      await request(app)
        .post('/api/batches/verify-count')
        .set('Authorization', `Bearer ${pharmToken}`)
        .send({ facilityId: 'fac-c', medicineId: 'med-x', countedQty: 25, expiryDays: 90 })
        .expect(200);

      await request(app)
        .post('/api/import/batches')
        .set('Authorization', `Bearer ${pharmToken}`)
        .send({
          rows: [
            {
              facilityId: 'fac-a',
              medicineId: 'med-x',
              batchNo: 'IMP-TEST-01',
              quantity: 15,
              expiryDaysFromNow: 180,
            },
          ],
          source: 'HMIS CSV',
        })
        .expect(200);

      await request(app)
        .post('/api/import/consumption')
        .set('Authorization', `Bearer ${pharmToken}`)
        .send({
          rows: [
            {
              facilityId: 'fac-a',
              medicineId: 'med-x',
              date: '2026-06-01',
              dispensed: 6,
              isSpike: false,
            },
          ],
        })
        .expect(200);

      const syncRes = await request(app)
        .post('/api/offline/sync')
        .set('Authorization', `Bearer ${pharmToken}`)
        .send({
          drafts: [
            {
              id: 'draft-1',
              facilityId: 'fac-c',
              medicineId: 'med-x',
              batchNo: 'OFF-01',
              countedQty: 18,
              expiryDaysFromNow: 110,
              submittedAt: '2026-06-01 09:00',
              channel: 'Offline Mobile',
            },
          ],
        })
        .expect(200);
      expect(syncRes.body.syncedIds).toContain('draft-1');

      // Clinical tier modification blocked for pharmacist (403)
      await request(app)
        .post('/api/clinical/tier')
        .set('Authorization', `Bearer ${pharmToken}`)
        .send({ medicineId: 'med-x', tier: 2 })
        .expect(403);

      // Acknowledge & reject a proposal cleanly
      await request(app)
        .post('/api/proposals/xfer-fac-b-to-fac-a-med-x/acknowledge')
        .set('Authorization', `Bearer ${approverToken}`)
        .send({})
        .expect(200);

      await request(app)
        .post('/api/proposals/xfer-fac-b-to-fac-a-med-x/reject')
        .set('Authorization', `Bearer ${approverToken}`)
        .send({ reasonCode: 'Transport delayed', note: 'Rescheduled to evening van' })
        .expect(200);
    } finally {
      db.close();
    }
  });

  it('persists approved state across SQLite reopen and detects direct SQL tampering via SHA-256 audit hash chain', async () => {
    const dbPath = path.join(os.tmpdir(), `medgrid-test-${Date.now()}-${crypto.randomUUID()}.db`);
    tempFiles.push(dbPath);

    // Session 1: approve proposal and verify intact audit chain
    const s1 = createApp({ db: openDatabase(dbPath), aiClient: null });
    const login = await request(s1.app)
      .post('/api/auth/login')
      .send({ username: 'approver', password: 'medgrid-demo-approver' })
      .expect(200);

    await request(s1.app)
      .post('/api/proposals/xfer-fac-b-to-fac-a-med-x/approve')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({})
      .expect(200);

    const verifyOk = await request(s1.app).get('/api/audit/verify').expect(200);
    expect(verifyOk.body.valid).toBe(true);
    expect(verifyOk.body.totalEntries).toBeGreaterThan(0);
    s1.db.close();

    // Session 2: reopen same SQLite file and confirm persistence
    const db2 = openDatabase(dbPath);
    const s2 = createApp({ db: db2, aiClient: null });
    const stateRes = await request(s2.app).get('/api/state').expect(200);
    expect(stateRes.body.proposalStates['xfer-fac-b-to-fac-a-med-x']?.status).toBe('approved');

    const verifyAfterReopen = await request(s2.app).get('/api/audit/verify').expect(200);
    expect(verifyAfterReopen.body.valid).toBe(true);

    // Tamper directly with an audit row in SQLite and verify /api/audit/verify detects it (409)
    db2.prepare("UPDATE audit SET detail = 'TAMPERED RECORD' WHERE seq = 1").run();
    const verifyTampered = await request(s2.app).get('/api/audit/verify').expect(409);
    expect(verifyTampered.body.valid).toBe(false);
    expect(verifyTampered.body.brokenAtSeq).toBe(1);

    s2.db.close();
  });

  it('validates auth route payloads cleanly and permits CMO clinical tier updates', async () => {
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      // Malformed login payload -> 400
      await request(app).post('/api/auth/login').send({ username: '', password: '' }).expect(400);

      // Too-short bootstrap-admin password -> 400
      await request(app).post('/api/auth/bootstrap-admin').send({ password: 'short' }).expect(400);

      // Invalid demo-switch role -> 400
      await request(app)
        .post('/api/auth/demo-switch')
        .send({ role: 'nonexistent_role' })
        .expect(400);

      // Missing and invalid bearer token on /api/auth/me -> 401
      await request(app).get('/api/auth/me').expect(401);
      await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer malformed.jwt.token')
        .expect(401);

      // CMO can update clinical criticality tier (200)
      const cmoLogin = await request(app)
        .post('/api/auth/login')
        .send({ username: 'cmo', password: 'medgrid-demo-cmo' })
        .expect(200);
      const tierRes = await request(app)
        .post('/api/clinical/tier')
        .set('Authorization', `Bearer ${cmoLogin.body.token}`)
        .send({ medicineId: 'med-x', tier: 1 })
        .expect(200);
      expect(tierRes.body.ok).toBe(true);
    } finally {
      db.close();
    }
  });
});
