import crypto from 'crypto';
import type Database from 'better-sqlite3';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import {
  type AiGeneratorClient,
  createAiService,
  getConfiguredGeminiModel,
} from './ai/geminiService';
import {
  type AuthenticatedRequest,
  assertJwtSecretReady,
  authenticateRequest,
  hashPassword,
  isDemoSwitchEnabled,
  isRoleBlockedFromDemoSwitch,
  signAuthToken,
  verifyPassword,
} from './auth';
import {
  appendAuditLog,
  findUserByRole,
  findUserByUsername,
  getKvJson,
  openDatabase,
  setKvJson,
} from './db/database';
import { seedDatabase } from './db/seed';
import { createAiRouter } from './routes/aiRoutes';
import { createOpsRouter } from './routes/opsRoutes';
import { DemoSwitchSchema, LoginSchema } from './routes/schemas';

export interface CreateAppOptions {
  db?: Database.Database;
  aiClient?: AiGeneratorClient | null;
  aiTimeoutMs?: number;
  aiRateLimitMax?: number;
  authRateLimitMax?: number;
}

const BootstrapAdminSchema = z.object({
  password: z.string().min(12, 'Admin password must be at least 12 characters.').max(128),
});

function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  if (process.env.NODE_ENV !== 'production') {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
    origins.add('http://localhost:5173');
    origins.add('http://127.0.0.1:5173');
  }
  if (process.env.APP_URL) {
    try {
      origins.add(new URL(process.env.APP_URL).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  if (process.env.CORS_ORIGINS) {
    for (const o of process.env.CORS_ORIGINS.split(',')) {
      const trimmed = o.trim();
      if (trimmed) origins.add(trimmed);
    }
  }
  return origins;
}

export function createApp(options: CreateAppOptions = {}): {
  app: Express;
  db: Database.Database;
} {
  // Fail fast in production if JWT_SECRET is not configured
  assertJwtSecretReady();

  const db = options.db ?? openDatabase();
  seedDatabase(db);

  const aiService = createAiService({
    client: options.aiClient,
    timeoutMs: options.aiTimeoutMs,
  });

  const app = express();
  app.set('trust proxy', 1);

  const isProd = process.env.NODE_ENV === 'production';
  const allowIframePreview = !isProd || process.env.ALLOW_IFRAME_PREVIEW === 'true';

  // Production-grade CSP and frameguard (relaxed only for non-prod / explicit AI Studio iframe preview)
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: isProd ? ["'self'"] : ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          workerSrc: ["'self'", 'blob:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: allowIframePreview
            ? ["'self'", 'https://aistudio.google.com', 'https://*.usercontent.goog']
            : ["'self'"],
        },
      },
      frameguard: allowIframePreview ? false : { action: 'sameorigin' },
      crossOriginEmbedderPolicy: false,
    })
  );

  // Explicit CORS allow-list (zero wildcard '*' or '*.run.app' matching)
  const allowedOrigins = buildAllowedOrigins();
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (allowedOrigins.has(origin)) {
          return callback(null, true);
        }
        return callback(new Error(`Origin '${origin}' not allowed by CORS policy.`));
      },
      credentials: false,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Demo-Secret', 'X-Request-Id'],
    })
  );

  app.use(express.json({ limit: '256kb' }));

  // Attach request ID to every API call
  app.use((req, res, next) => {
    const reqId =
      typeof req.headers['x-request-id'] === 'string'
        ? req.headers['x-request-id'].slice(0, 64)
        : crypto.randomUUID();
    res.setHeader('X-Request-Id', reqId);
    res.locals.requestId = reqId;
    next();
  });

  // Health probe
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'MedGrid Intelligence',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      geminiModel: getConfiguredGeminiModel(),
      database: 'sqlite',
      demoMode: isDemoSwitchEnabled(),
      timestamp: new Date().toISOString(),
    });
  });

  // Rate limiters
  const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.authRateLimitMax ?? 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication requests. Please retry shortly.' },
  });

  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.aiRateLimitMax ?? 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'AI rate limit exceeded. Please wait before requesting another briefing.' },
  });

  // Auth routes
  app.post('/api/auth/login', authLimiter, (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }
    const user = findUserByUsername(db, parsed.data.username);
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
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

  // One-time first-run admin claim route when ADMIN_PASSWORD env var is not configured
  app.post('/api/auth/bootstrap-admin', authLimiter, (req, res) => {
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
        id: `aud-boot-${Date.now()}`,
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

  // Hardened demo role switcher:
  // - Disabled by default in production (requires explicit DEMO_MODE=true opt-in)
  // - Blocks privileged roles ('admin', 'cmo') unconditionally
  // - Audit-logs every role switch to the SHA-256 hash-chained audit ledger
  app.post('/api/auth/demo-switch', authLimiter, (req, res) => {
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
      id: `aud-demo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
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

  app.get('/api/auth/me', authenticateRequest, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  // Optional shared secret gate for AI routes when DEMO_SHARED_SECRET is set
  const aiSharedSecretCheck = (req: Request, res: Response, next: NextFunction): void => {
    const expected = process.env.DEMO_SHARED_SECRET?.trim();
    if (expected && req.headers['x-demo-secret'] !== expected) {
      res.status(401).json({ error: 'Invalid or missing X-Demo-Secret header.' });
      return;
    }
    next();
  };

  app.use('/api/ai', aiLimiter, aiSharedSecretCheck, createAiRouter(db, aiService));
  app.use('/api', createOpsRouter(db));

  // Sanitised JSON error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const requestId = res.locals.requestId as string | undefined;
    if (process.env.NODE_ENV !== 'test') {
      console.error(`[MedGrid Error ${requestId || ''}]`, err.message);
    }
    if (err.message.includes('not allowed by CORS')) {
      res.status(403).json({ error: 'CORS policy blocked this request.', requestId });
      return;
    }
    res.status(500).json({
      error: 'An internal server error occurred.',
      requestId,
    });
  });

  return { app, db };
}
