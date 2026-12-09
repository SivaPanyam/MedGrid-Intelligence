import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiGeneratorClient } from '../server/ai/geminiService';
import { createApp } from '../server/app';
import { openDatabase } from '../server/db/database';

describe('WP4 Server API, Auth/RBAC, AI Hardening, SQLite & Hash-Chain Audit Tests', () => {
  const tempFiles: string[] = [];

  afterEach(() => {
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

  it('serves /api/health and rejects invalid Zod payloads with 400', async () => {
    const { app, db } = createApp({ db: openDatabase(':memory:'), aiClient: null });
    try {
      const health = await request(app).get('/api/health').expect(200);
      expect(health.body.status).toBe('ok');
      expect(health.body.database).toBe('sqlite');

      const badBriefing = await request(app)
        .post('/api/ai/why-briefing')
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

  it('enforces AI rate limiting (429) and rejects forged proposal IDs with 404', async () => {
    const { app, db } = createApp({
      db: openDatabase(':memory:'),
      aiClient: null,
      aiRateLimitMax: 2,
    });
    try {
      // Request 1: forged proposal ID -> 404 (server-side recomputation rejects unknown proposal)
      await request(app)
        .post('/api/ai/why-briefing')
        .send({ proposalId: 'forged-proposal-9999' })
        .expect(404);

      // Request 2: real proposal ID -> 200 template fallback when no AI key/client configured
      const ok = await request(app)
        .post('/api/ai/why-briefing')
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(200);
      expect(ok.body.source).toBe('template');

      // Request 3: exceeds aiRateLimitMax=2 -> 429
      await request(app)
        .post('/api/ai/why-briefing')
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(429);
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
      const res = await request(slowSetup.app)
        .post('/api/ai/why-briefing')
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
      const res = await request(halSetup.app)
        .post('/api/ai/why-briefing')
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
      const res = await request(okSetup.app)
        .post('/api/ai/why-briefing')
        .send({ proposalId: 'xfer-fac-b-to-fac-a-med-x' })
        .expect(200);
      expect(res.body.source).toBe('AI-written');
      expect(res.body.headline).toContain('20-unit');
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

  it('persists approved state across SQLite reopen and detects direct SQL tampering via SHA-256 audit hash chain', async () => {
    const dbPath = path.join(
      os.tmpdir(),
      `medgrid-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
    );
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
});
