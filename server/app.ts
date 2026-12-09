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
  getGeminiModelCheckStatus,
} from './ai/geminiService';
import {
  type AuthenticatedRequest,
  assertJwtSecretReady,
  authenticateRequest,
  createLoginLockoutTracker,
  isDemoSwitchEnabled,
} from './auth';
import { openDatabase, pruneExpiredRevokedTokens } from './db/database';
import { seedDatabase } from './db/seed';
import { createAiRouter } from './routes/aiRoutes';
import { createAuthRouter } from './routes/authRoutes';
import { createOpsRouter } from './routes/opsRoutes';

export interface CreateAppOptions {
  db?: Database.Database;
  aiClient?: AiGeneratorClient | null;
  aiTimeoutMs?: number;
  aiRateLimitMax?: number;
  authRateLimitMax?: number;
  loginRateLimitMax?: number;
  apiRateLimitMax?: number;
  lockoutMaxFailures?: number;
  lockoutMs?: number;
}

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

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
  pruneExpiredRevokedTokens(db);

  const aiService = createAiService({
    client: options.aiClient,
    timeoutMs: options.aiTimeoutMs,
  });

  const loginLockout = createLoginLockoutTracker({
    maxFailures: options.lockoutMaxFailures ?? 5,
    lockoutMs: options.lockoutMs ?? 5 * 60 * 1000,
  });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.locals.db = db;

  const isProd = process.env.NODE_ENV === 'production';
  const allowIframePreview = !isProd || process.env.ALLOW_IFRAME_PREVIEW === 'true';

  // Production-grade CSP, frameguard, HSTS, and Referrer-Policy:
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: isProd ? ["'self'"] : ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
          styleSrc: isProd
            ? ["'self'", 'https://fonts.googleapis.com']
            : ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          styleSrcElem: isProd
            ? ["'self'", 'https://fonts.googleapis.com']
            : ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          styleSrcAttr: ["'unsafe-inline'"],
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
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginEmbedderPolicy: false,
    })
  );

  // Restrict sensitive browser hardware/sensor features via Permissions-Policy
  app.use((_req, res, next) => {
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
    );
    next();
  });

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

  // Attach sanitized request ID to every API call (rejects unsafe header characters)
  app.use((req, res, next) => {
    const rawId = req.headers['x-request-id'];
    const reqId =
      typeof rawId === 'string' && SAFE_REQUEST_ID_RE.test(rawId) ? rawId : crypto.randomUUID();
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
      geminiModelStatus: getGeminiModelCheckStatus(),
      database: 'sqlite',
      demoMode: isDemoSwitchEnabled(),
      timestamp: new Date().toISOString(),
    });
  });

  // Tight login rate limiter: 8 attempts/minute per IP + username
  const envLoginLimit = Number(process.env.LOGIN_RATE_LIMIT_MAX);
  const loginLimiter = rateLimit({
    windowMs: 60 * 1000,
    max:
      options.loginRateLimitMax ??
      (Number.isFinite(envLoginLimit) && envLoginLimit > 0 ? envLoginLimit : 8),
    keyGenerator: (req) => {
      const uname =
        typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : 'anon';
      return `${req.ip || 'unknown'}:${uname}`;
    },
    validate: { keyGeneratorIpFallback: false },
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts. Please wait one minute before retrying.' },
  });

  // General auth endpoints limiter (demo-switch, logout, refresh)
  const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.authRateLimitMax ?? 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication requests. Please retry shortly.' },
  });

  // General API rate limiter across operational read/write routes
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.apiRateLimitMax ?? 240,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'API rate limit exceeded. Please retry shortly.' },
  });

  // Per-user AI rate limiter (runs AFTER authenticateRequest)
  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: options.aiRateLimitMax ?? 20,
    keyGenerator: (req) => (req as AuthenticatedRequest).user?.id || req.ip || 'unknown',
    validate: { keyGeneratorIpFallback: false },
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error:
        'AI rate limit exceeded for your account. Please wait before requesting another briefing.',
    },
  });

  // Optional shared secret gate when DEMO_SHARED_SECRET is set
  // Consistently protects /api/auth/demo-switch, /api/simulation/reset, and /api/ai/*
  const sharedSecretCheck = (req: Request, res: Response, next: NextFunction): void => {
    const expected = process.env.DEMO_SHARED_SECRET?.trim();
    if (expected) {
      const provided =
        typeof req.headers['x-demo-secret'] === 'string' ? req.headers['x-demo-secret'] : '';
      const a = Buffer.from(provided);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ error: 'Invalid or missing X-Demo-Secret header.' });
        return;
      }
    }
    next();
  };

  app.use(
    '/api/auth',
    createAuthRouter({
      db,
      loginLockout,
      loginLimiter,
      authLimiter,
      sharedSecretCheck,
    })
  );

  // Require JWT authentication + per-user rate limit + optional shared secret on all /api/ai/* routes
  app.use(
    '/api/ai',
    authenticateRequest,
    aiLimiter,
    sharedSecretCheck,
    createAiRouter(db, aiService)
  );

  // Protect /api/simulation/reset with DEMO_SHARED_SECRET when configured (in addition to JWT + RBAC)
  app.use('/api/simulation/reset', sharedSecretCheck);

  app.use('/api', apiLimiter, createOpsRouter(db));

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
