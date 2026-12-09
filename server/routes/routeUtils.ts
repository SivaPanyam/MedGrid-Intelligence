import type Database from 'better-sqlite3';
import { DEFAULT_GOVERNANCE_DIRECTORY } from '../../src/config/constants';
import { SEED_SUPPLIERS, SEED_TRANSPORT_ROUTES } from '../../src/data/seedNetwork';
import { runSupplyIntelligenceEngine } from '../../src/engine';
import type { SimulationOverrides } from '../../src/types/supply';
import { loadPersistedState } from '../db/database';
import { DEFAULT_SIMULATION_OVERRIDES } from '../db/seed';

export function nowStamp(): string {
  return new Date().toISOString().slice(0, 16).replace('T', ' ');
}

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createComputeEngine(db: Database.Database) {
  return (overridePatch?: Partial<SimulationOverrides>) => {
    const persisted = loadPersistedState(db);
    const overrides: SimulationOverrides = {
      ...DEFAULT_SIMULATION_OVERRIDES,
      ...(persisted.overrides ?? {}),
      ...(overridePatch ?? {}),
    };
    const engine = runSupplyIntelligenceEngine({
      facilities: persisted.facilities,
      medicines: persisted.medicines,
      batches: persisted.batches,
      consumptionSeries: persisted.consumptionSeries,
      routes: SEED_TRANSPORT_ROUTES,
      suppliers: SEED_SUPPLIERS,
      budgets: persisted.budgets,
      governance: DEFAULT_GOVERNANCE_DIRECTORY,
      overrides,
      proposalStates: persisted.proposalStates,
      resolvedExpiryBatches: persisted.resolvedExpiryBatches,
      skipSensitivity: true,
    });
    return { persisted, overrides, engine };
  };
}
