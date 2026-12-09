# Engineering Decision Log

This log documents the key architectural and algorithmic decisions made during the remediation and hardening of MedGrid Intelligence.

---

## ADR-001: Post-Transfer Expiry-Risk Netting (`b_high` Fix)

- **Context**: In the legacy prototype, secondary expiry-absorption offers used pre-transfer `expiryRiskQty`. Under the `Medicine X b_high` scenario, Facility B's heightened local demand plus the 20-unit primary transfer to Facility A completely consumed its expiring batch—yet the legacy engine still proposed an extra expiry-absorption transfer.
- **Decision**: Added `computeRemainingAtRiskAfterTransfers()` in `src/engine/expiry.ts` to deduct primary transfer quantities in strict FEFO order and re-run the FEFO expiry simulation before generating expiry-absorption offers.
- **Consequence**: Under `b_high`, Facility B's post-transfer remaining expiry risk is accurately computed as `0`, eliminating phantom secondary offers while preserving valid offers under `base` and `a_high`.

## ADR-002: Removal of Opaque `0.4` Savings Multiplier

- **Context**: The legacy redistribution engine multiplied part of transfer savings by an undocumented `0.4` constant.
- **Decision**: Removed the unexplained `0.4` factor completely and standardized the formula to `(avoidedProcurementCost + expiryValueSaved) - transferCost` with every term explicitly itemized in proposal metadata and UI drawers.
- **Consequence**: Financial ROI metrics are auditable, reproducible by hand, and directly verified by automated unit tests.

## ADR-003: Elimination of Hard-Coded Entity IDs and `passed: true` Literals

- **Context**: Legacy procurement and matching rules contained hard-coded checks for specific demo IDs (`med-paracetamol`, `'Facility E'`, `'₹520'`) and static `passed: true` rule objects that never actually evaluated constraints.
- **Decision**: Replaced all ID checks with generic economic and policy evaluations (unit-cost vs. transfer-cost threshold, `isShareable`, `coldChainRequired`, `controlledDrug`, live `budgets` ceiling check, and `governanceDirectory` lookup). Enforced a zero-tolerance invariant for `passed: true` literals across `src/engine/**`.
- **Consequence**: Adding arbitrary new facilities or medicines (e.g., via CSV import or tests with `fac-z99`) works identically without code changes.

## ADR-004: Real Time-Series Forecasting & Rolling-Origin Backtesting

- **Context**: Earlier prototypes read pre-baked mean/SD values from `SEED_DEMAND_CONFIGS` and synthesized historical chart points on the fly.
- **Decision**: Removed `SEED_DEMAND_CONFIGS` and `buildHistoricalConsumption`. Generated deterministic 365-day daily consumption time series (`src/data/generateConsumption.ts`) and built real statistical estimators (`naive`, `seasonalNaive`, `movingAverage`, `simpleExponentialSmoothing`, `croston`, `crostonSBA`, `seasonalRegression`) evaluated via rolling-origin WAPE/bias backtesting with automatic demotion to `naive`.
- **Consequence**: Forecast numbers, WAPE/bias badges, and 80% prediction intervals displayed in the UI are computed directly from observed daily consumption data.

## ADR-005: SQLite (WAL) Persistence & Append-Only SHA-256 Audit Chain

- **Context**: Browser `localStorage` alone cannot enforce multi-user RBAC, protect audit integrity, or survive server restarts.
- **Decision**: Adopted `better-sqlite3` in WAL mode with foreign keys enabled, parameterized prepared statements, 10 normalized tables, and an append-only SHA-256 hash-chained `audit` table verified via `GET /api/audit/verify`.
- **Consequence**: Zero external database dependencies for local/Docker deployment while guaranteeing tamper-evident auditability and transactional persistence.

## ADR-006: Server-Recomputed AI Context & Numeric Verification

- **Context**: Allowing clients to submit arbitrary proposal JSON to an LLM endpoint creates prompt-injection and hallucination risks (e.g., forged savings or fabricated stock levels).
- **Decision**: All `/api/ai/*` routes accept only minimal identifiers (`proposalId`, `scenario`, `medicineId`, `overrideAction`), recompute the authoritative engine state server-side from SQLite, reject unknown/forged IDs with `404`, call Gemini with a hard 15-second timeout and prompt-injection hygiene, and run `numericVerifier.ts` on every number in the AI output (1 retry on mismatch, then deterministic template fallback). Every response is explicitly labeled `source: 'AI-written' | 'template'`.
- **Consequence**: Clinical decision makers never see unverified numbers or silently mocked AI responses.

## ADR-007: Memory-Only JWT Tokens & Server-Side RBAC

- **Context**: Storing bearer tokens in `localStorage` exposes credentials to XSS, and client-only role gating is trivially bypassed.
- **Decision**: Stored JWT session tokens exclusively in JavaScript module memory (`src/services/apiClient.ts`), hashed passwords using `crypto.scryptSync` + `timingSafeEqual`, and enforced role permissions in Express middleware (`server/auth.ts`).
- **Consequence**: Sensitive actions (such as Tier 1 transfer approvals or clinical governance overrides) are strictly rejected with `403 Forbidden` when invoked by unauthorized roles (e.g., `pharmacist`).

## ADR-008: Real Offline-First PWA & IndexedDB Queue

- **Context**: Simulated offline toggles without real browser network detection or persistent client queues break in rural PHC connectivity drops.
- **Decision**: Integrated `vite-plugin-pwa` (Workbox precaching + runtime strategies), `idb` IndexedDB mutation queueing (`src/services/offlineDb.ts`), real `navigator.onLine` event tracking (`src/hooks/useOnlineStatus.ts`), and server-wins conflict reconciliation on `POST /api/offline/sync`.
- **Consequence**: Rural clinic staff can record counts and approvals offline and synchronize safely upon reconnection.
