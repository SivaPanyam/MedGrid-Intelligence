import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import { isDemoSwitchEnabled } from '../server/auth';
import { openDatabase } from '../server/db/database';
import { verifyOutputNumbers } from '../server/ai/numericVerifier';

describe('End-to-End Medicine X Workflow & Security Hardening Verification', () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origJwtSecret = process.env.JWT_SECRET;
  const origDemoMode = process.env.DEMO_MODE;
  const origAdminPassword = process.env.ADMIN_PASSWORD;

  afterEach(() => {
    process.env.NODE_ENV = origNodeEnv;
    if (origJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = origJwtSecret;
    if (origDemoMode === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = origDemoMode;
    if (origAdminPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = origAdminPassword;
  });

  it('executes full Medicine X transfer lifecycle (RBAC block -> approve -> dispatch -> receive -> credit settled -> audit verified)', async () => {
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      // 1. Pharmacist cannot approve Tier 1 Medicine X transfer
      const pharmRes = await request(app)
        .post('/api/auth/demo-switch')
        .send({ role: 'pharmacist' })
        .expect(200);
      await request(app)
        .post('/api/proposals/xfer-fac-b-to-fac-a-med-x/approve')
        .set('Authorization', `Bearer ${pharmRes.body.token}`)
        .send({})
        .expect(403);

      // 2. Donor manager approves Medicine X transfer
      const approverRes = await request(app)
        .post('/api/auth/demo-switch')
        .send({ role: 'donor_manager' })
        .expect(200);
      await request(app)
        .post('/api/proposals/xfer-fac-b-to-fac-a-med-x/approve')
        .set('Authorization', `Bearer ${approverRes.body.token}`)
        .send({})
        .expect(200);

      // 3. Logistics dispatches transfer (FEFO deducted from Facility B)
      const logRes = await request(app)
        .post('/api/auth/demo-switch')
        .send({ role: 'logistics' })
        .expect(200);
      await request(app)
        .post('/api/proposals/xfer-fac-b-to-fac-a-med-x/dispatch')
        .set('Authorization', `Bearer ${logRes.body.token}`)
        .send({})
        .expect(200);

      // 4. Pharmacist confirms full receipt at Facility A
      await request(app)
        .post('/api/proposals/xfer-fac-b-to-fac-a-med-x/receive')
        .set('Authorization', `Bearer ${pharmRes.body.token}`)
        .send({ receivedQty: 20 })
        .expect(200);

      // 5. Verify final persisted state: proposal received, credit settled, audit includes DEMO_ROLE_SWITCH & lifecycle events
      const stateRes = await request(app).get('/api/state').expect(200);
      expect(stateRes.body.proposalStates['xfer-fac-b-to-fac-a-med-x']?.status).toBe('received');
      const settledCredit = stateRes.body.credits.find(
        (c: {
          donorFacilityId: string;
          receiverFacilityId: string;
          medicineId: string;
          status: string;
        }) =>
          c.donorFacilityId === 'fac-b' &&
          c.receiverFacilityId === 'fac-a' &&
          c.medicineId === 'med-x' &&
          c.status === 'Credited'
      );
      expect(settledCredit).toBeTruthy();

      const demoSwitchAudit = stateRes.body.auditLog.find(
        (a: { action: string }) => a.action === 'DEMO_ROLE_SWITCH'
      );
      expect(demoSwitchAudit).toBeTruthy();

      const verifyRes = await request(app).get('/api/audit/verify').expect(200);
      expect(verifyRes.body.valid).toBe(true);
    } finally {
      db.close();
    }
  });

  it('blocks admin and cmo on /api/auth/demo-switch unconditionally and disables demo-switch by default in production', async () => {
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      const adminBlock = await request(app)
        .post('/api/auth/demo-switch')
        .send({ role: 'admin' })
        .expect(403);
      expect(adminBlock.body.error).toMatch(/privileged/i);

      const cmoBlock = await request(app)
        .post('/api/auth/demo-switch')
        .send({ role: 'cmo' })
        .expect(403);
      expect(cmoBlock.body.error).toMatch(/privileged/i);

      // Simulate production with DEMO_MODE unset -> demo-switch is OFF by default
      process.env.NODE_ENV = 'production';
      delete process.env.DEMO_MODE;
      expect(isDemoSwitchEnabled()).toBe(false);

      await request(app).post('/api/auth/demo-switch').send({ role: 'pharmacist' }).expect(403);
    } finally {
      db.close();
    }
  });

  it('fails fast on startup in production when JWT_SECRET is missing or too short', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    expect(() => createApp({ db: openDatabase(':memory:'), aiClient: null })).toThrow(
      /JWT_SECRET/i
    );

    process.env.JWT_SECRET = 'short';
    expect(() => createApp({ db: openDatabase(':memory:'), aiClient: null })).toThrow(
      /JWT_SECRET/i
    );
  });

  it('allows one-time /api/auth/bootstrap-admin claim and rejects second claim with 409', async () => {
    delete process.env.ADMIN_PASSWORD;
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      await request(app)
        .post('/api/auth/bootstrap-admin')
        .send({ password: 'SuperSecureAdminPassword2026!' })
        .expect(201);

      // Login with claimed password succeeds
      const login = await request(app)
        .post('/api/auth/login')
        .send({ username: 'admin', password: 'SuperSecureAdminPassword2026!' })
        .expect(200);
      expect(login.body.user.role).toBe('admin');

      // Second bootstrap attempt is rejected (409 Conflict)
      await request(app)
        .post('/api/auth/bootstrap-admin')
        .send({ password: 'AnotherPasswordAttempt123!' })
        .expect(409);
    } finally {
      db.close();
    }
  });

  it('blocks unauthorized *.run.app CORS origins and verifies numericVerifier rejects hallucinated figures', async () => {
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      await request(app)
        .get('/api/health')
        .set('Origin', 'https://untrusted-app.asia-southeast1.run.app')
        .expect(403);
    } finally {
      db.close();
    }

    const okCheck = verifyOutputNumbers('Transfer 20 units (Tier 1, 4h SLA).', {
      quantity: 20,
      tier: 1,
      slaHours: 4,
    });
    expect(okCheck.passed).toBe(true);

    const badCheck = verifyOutputNumbers('Transfer 999 units immediately.', {
      quantity: 20,
      tier: 1,
    });
    expect(badCheck.passed).toBe(false);
    expect(badCheck.unverifiedNumbers.map((u) => u.value)).toContain(999);
  });
});
