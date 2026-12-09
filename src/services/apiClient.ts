import type {
  AuditLogEntry,
  BudgetAllocation,
  CreditLedgerEntry,
  DailyConsumptionPoint,
  Facility,
  FeedbackEntry,
  InventoryBatch,
  Medicine,
  OfflineCountDraft,
  ProposalStateOverride,
  RoleId,
  SimulationOverrides,
} from '../types/supply';

// Bearer JWT is held strictly in JS memory — never stored in localStorage or sessionStorage.
let authTokenInMemory: string | null = null;

export function setAuthToken(token: string | null): void {
  authTokenInMemory = token;
}

export function getAuthToken(): string | null {
  return authTokenInMemory;
}

function buildHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authTokenInMemory) {
    headers.Authorization = `Bearer ${authTokenInMemory}`;
  }
  return headers;
}

export interface ServerStatePayload {
  facilities: Facility[];
  medicines: Medicine[];
  batches: InventoryBatch[];
  consumptionSeries: Record<string, DailyConsumptionPoint[]>;
  proposalStates: Record<string, ProposalStateOverride>;
  credits: CreditLedgerEntry[];
  feedback: FeedbackEntry[];
  auditLog: AuditLogEntry[];
  budgets: BudgetAllocation[];
  resolvedExpiryBatches: Record<string, string>;
  overrides: SimulationOverrides;
  offlineDrafts: OfflineCountDraft[];
}

export interface AuditVerifyResult {
  valid: boolean;
  totalEntries: number;
  brokenAtSeq?: number;
  detail: string;
}

export async function switchDemoRole(role: RoleId): Promise<{
  token: string;
  user: {
    id: string;
    username: string;
    displayName: string;
    role: RoleId;
    facilityId: string | null;
  };
}> {
  const res = await fetch('/api/auth/demo-switch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Role switch failed (HTTP ${res.status})`);
  }
  setAuthToken(data.token);
  return data;
}

export async function fetchServerState(): Promise<ServerStatePayload> {
  const res = await fetch('/api/state', { headers: buildHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Failed to load state (HTTP ${res.status})`);
  }
  return data as ServerStatePayload;
}

export async function verifyServerAuditChain(): Promise<AuditVerifyResult> {
  const res = await fetch('/api/audit/verify', { headers: buildHeaders() });
  const data = await res.json().catch(() => ({}));
  return data as AuditVerifyResult;
}

export async function apiPost<T = Record<string, unknown>>(
  path: string,
  body?: unknown
): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const res = await fetch(path, {
    method: 'POST',
    headers: buildHeaders(),
    body: body !== undefined ? JSON.stringify(body) : '{}',
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  return { ok: res.ok, status: res.status, data };
}
