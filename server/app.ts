import crypto from 'crypto';
import type Database from 'better-sqlite3';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import {
  type AiGeneratorClient,
  createAiService,
  getConfiguredGeminiModel,
} from './ai/geminiService';
import {
  type AuthenticatedRequest,
  authenticateRequest,
  signAuthToken,
  verifyPassword,
} from './auth';
import { findUserByRole, findUserByUsername, openDatabase } from './db/database';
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

function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);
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
  const db = options.db ?? openDatabase();
  seedDatabase(db);

  const aiService = createAiService({
    client: options.aiClient,
    timeoutMs: options.aiTimeoutMs,
  });

  const app = express();
  app.set('trust proxy', 1);

  // Security headers (frameguard & strict CSP disabled only so AI Studio iframe preview & Vite work cleanly)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  // Explicit CORS allow-list (never wildcard '*')
  const allowedOrigins = buildAllowedOrigins();
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (allowedOrigins.has(origin) || origin.endsWith('.run.app')) {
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

  // Interactive demo role switcher (enabled unless DEMO_MODE=false)
  app.post('/api/auth/demo-switch', authLimiter, (req, res) => {
    if (process.env.DEMO_MODE === 'false') {
      res.status(403).json({ error: 'Demo role switching is disabled in this environment.' });
      return;
    }
    const parsed = DemoSwitchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid demo role requested.' });
      return;
    }
    const user = findUserByRole(db, parsed.data.role);
    if (!user) {
      res.status(404).json({ error: `No demo user found for role '${parsed.data.role}'.` });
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
