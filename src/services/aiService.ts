import type {
  MonthlyReportAIResponse,
  ProposalItem,
  WhatIfAdvisoryResponse,
  WhyBriefingResponse,
} from '../types/supply';

export async function fetchWhyBriefing(
  proposal: ProposalItem,
  roleLabel: string
): Promise<{ briefing: WhyBriefingResponse; model: string }> {
  const response = await fetch('/api/ai/why-briefing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proposal, roleLabel }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `AI briefing request failed (HTTP ${response.status}).`);
  }
  return data;
}

export async function fetchWhatIfAdvisory(
  scenarioContext: Record<string, unknown>,
  question?: string
): Promise<{ advisory: WhatIfAdvisoryResponse; model: string }> {
  const response = await fetch('/api/ai/what-if-advisor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scenarioContext, question }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `What-If advisor request failed (HTTP ${response.status}).`);
  }
  return data;
}

export async function fetchMonthlyReportNarrative(
  reportSnapshot: Record<string, unknown>
): Promise<{ report: MonthlyReportAIResponse; model: string }> {
  const response = await fetch('/api/ai/monthly-report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reportSnapshot }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Monthly report synthesis failed (HTTP ${response.status}).`);
  }
  return data;
}
