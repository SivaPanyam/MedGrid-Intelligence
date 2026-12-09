import type Database from 'better-sqlite3';
import { Router } from 'express';
import type { SimulationOverrides } from '../../src/types/supply';
import { type AuthenticatedRequest, authenticateRequest, requirePermission } from '../auth';
import { loadPersistedState, setKvJson, verifyAuditChain } from '../db/database';
import { DEFAULT_SIMULATION_OVERRIDES, seedDatabase } from '../db/seed';
import { createImportSyncRouter } from './importSyncRoutes';
import { createInventoryRouter } from './inventoryRoutes';
import { createProposalRouter } from './proposalRoutes';
import { SimulationOverridesSchema } from './schemas';

export function createOpsRouter(db: Database.Database): Router {
  const router = Router();

  // Public read of state snapshot (demo-friendly initial load; all mutations require JWT + RBAC)
  router.get('/state', (_req, res) => {
    const persisted = loadPersistedState(db);
    res.json({
      ...persisted,
      overrides: persisted.overrides ?? DEFAULT_SIMULATION_OVERRIDES,
    });
  });

  // Audit chain integrity verification endpoint
  router.get('/audit/verify', (_req, res) => {
    const verification = verifyAuditChain(db);
    res.status(verification.valid ? 200 : 409).json(verification);
  });

  // Save simulation overrides
  router.post('/simulation/overrides', authenticateRequest, (req: AuthenticatedRequest, res) => {
    const parsed = SimulationOverridesSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: 'Invalid simulation overrides.', details: parsed.error.flatten() });
      return;
    }
    const persisted = loadPersistedState(db);
    const next: SimulationOverrides = {
      ...DEFAULT_SIMULATION_OVERRIDES,
      ...(persisted.overrides ?? {}),
      ...parsed.data,
    };
    setKvJson(db, 'overrides', next);
    res.json({ overrides: next });
  });

  // Reset demo state (audit chain preserved!)
  router.post(
    '/simulation/reset',
    authenticateRequest,
    requirePermission('reset_simulation'),
    (_req, res) => {
      seedDatabase(db, { forceReset: true });
      const persisted = loadPersistedState(db);
      res.json({ ...persisted, overrides: persisted.overrides ?? DEFAULT_SIMULATION_OVERRIDES });
    }
  );

  // Mount domain sub-routers
  router.use(createProposalRouter(db));
  router.use(createInventoryRouter(db));
  router.use(createImportSyncRouter(db));

  return router;
}
