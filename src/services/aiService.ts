import type {
  MonthlyReportAIResponse,
  ProposalItem,
  SimulationOverrides,
  WhatIfAdvisoryResponse,
  WhyBriefingResponse,
} from '../types/supply';
import { getAuthToken } from './apiClient';

/**
 * WP5 Hardened AI Client: Sends only IDs and validated scenario overrides with Bearer JWT;
 * the server recomputes every clinical number from persisted state and verifies output fidelity.
 */

function buildAiHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchWhyBriefing(
  proposal: ProposalItem,
  roleLabel: string,
  overrides?: SimulationOverrides
): Promise<{ briefing: WhyBriefingResponse; model: string }> {
  const response = await fetch('/api/ai/why-briefing', {
    method: 'POST',
    headers: buildAiHeaders(),
    body: JSON.stringify({
      proposalId: proposal.id,
      roleName: roleLabel,
      overrides,
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `AI briefing request failed (HTTP ${response.status}).`);
  }
  const briefing = (data.briefing ?? data) as WhyBriefingResponse;
  return {
    briefing,
    model: briefing.model || data.model || 'gemini-2.5-flash',
  };
}

export async function fetchWhatIfAdvisory(
  scenarioContext: {
    medicineId: string;
    scenarioSummary: string;
    overrides?: SimulationOverrides;
  },
  question?: string
): Promise<{ advisory: WhatIfAdvisoryResponse; model: string }> {
  const summary = question
    ? `${scenarioContext.scenarioSummary} — Focus: ${question}`
    : scenarioContext.scenarioSummary;

  const response = await fetch('/api/ai/what-if-advisor', {
    method: 'POST',
    headers: buildAiHeaders(),
    body: JSON.stringify({
      medicineId: scenarioContext.medicineId,
      scenarioSummary: summary.slice(0, 240),
      overrides: scenarioContext.overrides,
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `What-If advisor request failed (HTTP ${response.status}).`);
  }
  const advisory = (data.advisory ?? data) as WhatIfAdvisoryResponse;
  return {
    advisory,
    model: advisory.model || data.model || 'gemini-2.5-flash',
  };
}

export async function fetchMonthlyReportNarrative(
  periodLabel: string,
  overrides?: SimulationOverrides
): Promise<{ report: MonthlyReportAIResponse; model: string }> {
  const response = await fetch('/api/ai/monthly-report', {
    method: 'POST',
    headers: buildAiHeaders(),
    body: JSON.stringify({ periodLabel, overrides }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Monthly report synthesis failed (HTTP ${response.status}).`);
  }
  const report = (data.report ?? data) as MonthlyReportAIResponse;
  return {
    report,
    model: report.model || data.model || 'gemini-2.5-flash',
  };
}
