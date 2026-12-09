import type Database from 'better-sqlite3';
import { Router } from 'express';
import { DEFAULT_GOVERNANCE_DIRECTORY } from '../../src/config/constants';
import { SEED_SUPPLIERS, SEED_TRANSPORT_ROUTES } from '../../src/data/seedNetwork';
import { runSupplyIntelligenceEngine } from '../../src/engine';
import type { SimulationOverrides } from '../../src/types/supply';
import type { AiService } from '../ai/geminiService';
import { loadPersistedState } from '../db/database';
import { DEFAULT_SIMULATION_OVERRIDES } from '../db/seed';
import {
  MonthlyReportRequestSchema,
  WhatIfRequestSchema,
  WhyBriefingRequestSchema,
} from './schemas';

export function createAiRouter(db: Database.Database, aiService: AiService): Router {
  const router = Router();

  const computeServerEngine = (overridePatch?: Partial<SimulationOverrides>) => {
    const persisted = loadPersistedState(db);
    const mergedOverrides: SimulationOverrides = {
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
      overrides: mergedOverrides,
      proposalStates: persisted.proposalStates,
      resolvedExpiryBatches: persisted.resolvedExpiryBatches,
      skipSensitivity: true,
    });
    return { persisted, engine };
  };

  /**
   * WP5 Hardening: Recomputes the requested proposal strictly on the server from persisted state.
   * Rejects forged or non-existent proposal IDs with 404.
   */
  router.post('/why-briefing', async (req, res, next) => {
    try {
      const parsed = WhyBriefingRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid briefing request payload.',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const { proposalId, roleName, overrides } = parsed.data;
      const { persisted, engine } = computeServerEngine(overrides);

      const proposal = engine.proposals.find((p) => p.id === proposalId);
      if (!proposal) {
        res.status(404).json({
          error: `Proposal '${proposalId}' was not found in server-computed supply recommendations.`,
        });
        return;
      }

      const med = persisted.medicines.find((m) => m.id === proposal.medicineId);
      const targetForecast =
        engine.forecastMap[`${proposal.targetFacilityId}:${proposal.medicineId}`];
      const donorForecast = proposal.donorFacilityId
        ? engine.forecastMap[`${proposal.donorFacilityId}:${proposal.medicineId}`]
        : undefined;

      const briefing = await aiService.generateWhyBriefing({
        proposal,
        targetForecast,
        donorForecast,
        medicineName: med?.name || proposal.medicineId,
        roleName: roleName || 'Hospital Supply Manager',
      });

      res.json(briefing);
    } catch (err) {
      next(err);
    }
  });

  /**
   * WP5 Hardening: Recomputes what-if scenario metrics strictly on the server.
   */
  router.post('/what-if-advisor', async (req, res, next) => {
    try {
      const parsed = WhatIfRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid what-if request payload.',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const { medicineId, scenarioSummary, overrides } = parsed.data;
      const { persisted, engine } = computeServerEngine(overrides);

      const med = persisted.medicines.find((m) => m.id === medicineId);
      if (!med) {
        res.status(404).json({ error: `Medicine '${medicineId}' not found.` });
        return;
      }

      const medForecasts = engine.forecasts.filter((f) => f.medicineId === medicineId);
      const medProposals = engine.proposals.filter((p) => p.medicineId === medicineId);
      const facById = Object.fromEntries(persisted.facilities.map((f) => [f.id, f]));

      const criticalCount = medForecasts.filter((f) => f.riskStatus === 'critical').length;
      const proposedTransferUnits = medProposals
        .filter((p) => p.type === 'transfer' && p.status !== 'rejected')
        .reduce((s, p) => s + p.quantity, 0);
      const proposedPurchaseUnits = medProposals
        .filter((p) => p.type === 'procurement' && p.status !== 'rejected')
        .reduce((s, p) => s + p.quantity, 0);
      const expiryRiskUnits = medForecasts.reduce((s, f) => s + f.expiryRiskUnits, 0);

      const advisory = await aiService.generateWhatIfAdvisory({
        scenarioSummary,
        medicineName: med.name,
        criticalCount,
        proposedTransferUnits,
        proposedPurchaseUnits,
        expiryRiskUnits,
        forecastHighlights: medForecasts.map((f) => ({
          facility: facById[f.facilityId]?.shortName || f.facilityId,
          usableStock: f.usableStock,
          dailyDemand: f.expectedDailyDemand,
          daysOfCover: f.daysOfCover,
          expiryRiskUnits: f.expiryRiskUnits,
        })),
      });

      res.json(advisory);
    } catch (err) {
      next(err);
    }
  });

  /**
   * WP5 Hardening: Recomputes district scorecard metrics strictly on the server.
   */
  router.post('/monthly-report', async (req, res, next) => {
    try {
      const parsed = MonthlyReportRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid monthly report request payload.',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const { periodLabel, overrides } = parsed.data;
      const { persisted, engine } = computeServerEngine(overrides);

      const criticalShortages = engine.forecasts.filter((f) => f.riskStatus === 'critical').length;
      const lowConfidenceSites = engine.forecasts.filter(
        (f) => f.riskStatus === 'low_confidence'
      ).length;
      const expiryAtRiskInr = engine.expiryWatchlist.reduce((s, e) => s + e.atRiskValueInr, 0);
      const projectedSavingsInr = engine.proposals
        .filter((p) => p.status !== 'rejected')
        .reduce((s, p) => s + p.savingsInr, 0);
      const overstockCapitalInr = engine.forecasts.reduce((s, f) => s + f.overstockCapitalInr, 0);

      const report = await aiService.generateMonthlyReport({
        periodLabel,
        summaryMetrics: {
          facilitiesMonitored: persisted.facilities.length,
          medicinesTracked: persisted.medicines.length,
          criticalShortages,
          lowConfidenceSites,
          expiryAtRiskInr,
          projectedSavingsInr,
          overstockCapitalInr,
          activeProposals: engine.proposals.length,
        },
      });

      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
