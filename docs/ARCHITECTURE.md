# Architecture & Mathematical Reference

## 1. Module Boundaries

MedGrid Intelligence enforces strict separation between **pure deterministic computation**, **state management**, **HTTP/security persistence**, and **presentation**:

- **`src/config/constants.ts`**: Single source of truth for clinical service-level tiers, forecast thresholds, data confidence penalties, SLA windows, governance directory defaults, and ROI assumptions.
- **`src/engine/**` (Pure Domain Core)**: Zero I/O, zero `Date.now()`, zero `Math.random()`, and zero React/Express imports. Every function takes explicit inputs (including `referenceDate`) and returns deterministic outputs:
  - `forecast/methods.ts` — Statistical estimators (`naive`, `seasonalNaive`, `movingAverage`, `simpleExponentialSmoothing`, `croston`, `crostonSBA`, `seasonalRegression`).
  - `forecast/backtest.ts` — Rolling-origin cross-validation, WAPE, directional bias, and 80% prediction interval bounds.
  - `forecast/index.ts` — Demand pattern classification (`smooth`, `erratic`, `intermittent`, `lumpy`, `insufficient`), automatic method selection, accuracy demotion guard, and chart series assembly.
  - `expiry.ts` — Batch-level FEFO consumption simulation and post-transfer residual expiry-risk netting.
  - `classify.ts` — Data confidence scoring, scenario demand multiplier resolution, usable stock, days of cover, ROP, target stock, and facility-medicine classification.
  - `matching.ts` — Cross-facility redistribution solver, hard donor safety lock, transfer-vs-buy economics check, cold-chain/controlled-drug gates, and secondary expiry-absorption offers.
  - `procurement.ts` — Consolidated residual procurement planner, MOQ/pack rounding, and real budget-ceiling enforcement.
  - `prioritise.ts` — Verify-count gating for low-confidence pairs, SLA deadlines, escalation paths, and priority scoring.
  - `manifests.ts` — Route manifest bundling for approved transfers.
  - `sensitivity.ts` — Live multi-scenario execution for Medicine X sensitivity comparison.
- **`src/store/`**: Pure reducer (`supplyReducer.ts`) and persona metadata (`roles.ts`), consumed by the slim React hook `src/hooks/useSupplyStore.ts`.
- **`server/`**: Express application factory (`app.ts`), JWT + `scrypt` authentication & RBAC policy (`auth.ts`), SQLite WAL persistence & SHA-256 hash-chained audit ledger (`db/`), Zod-validated operational routes (`routes/opsRoutes.ts`), and server-recomputed AI routes with numeric verification (`routes/aiRoutes.ts`, `ai/`).

---

## 2. Core Mathematical Formulas

### 2.1 Forecast Evaluation (Rolling-Origin Backtest)

For a daily series $y_1, \dots, y_T$ and forecast horizon $h$:

$$\text{WAPE} = \frac{\sum_{t} |y_t - \hat{y}_t|}{\sum_{t} y_t}$$

$$\text{Bias} = \frac{\sum_{t} (\hat{y}_t - y_t)}{\sum_{t} y_t}$$

If the selected candidate method's rolling-origin WAPE exceeds the Naive benchmark WAPE by more than `FORECAST_DEGRADATION_TOLERANCE` (0.05), the engine automatically demotes the forecast to `naive` and surfaces the demotion in forecast diagnostics.

### 2.2 Inventory Position & Days of Cover

Given non-expired batches sorted in ascending expiry order (FEFO):

- $\text{usableStock} = \sum_{b \in \text{non-expired}} q_b$
- $\text{daysOfCover} = \begin{cases} \frac{\text{usableStock}}{\hat{d}} & \text{if } \hat{d} > 0 \\ 999 & \text{otherwise} \end{cases}$
- $\text{safetyStock} = \text{safetyStockDays}(\text{tier}) \times \hat{d}$
- $\text{ROP} = (\text{leadTimeDays} + \text{safetyStockDays}(\text{tier})) \times \hat{d}$
- $\text{targetStock} = \text{targetCoverDays}(\text{tier}) \times \hat{d}$

### 2.3 Hard Donor Safety Lock & Surplus Calculation

A donor facility $i$ may only donate stock above its **hard donor safety lock** and operational target threshold:

$$\text{hardSafetyFloor}_i = \text{safetyStock}_i + \hat{d}_i \times \text{transitDays}_{i \to j}$$

$$\text{targetFloor}_i = \max\left(\text{targetCoverDays}(\text{tier}) \times \hat{d}_i,\ \text{hardSafetyFloor}_i\right)$$

- Standard surplus available for shortage relief: $\max(0,\ \text{usableStock}_i - \text{targetFloor}_i)$ (or expiry-at-risk units provided post-transfer stock never drops below $\text{hardSafetyFloor}_i$).
- All transfer quantities are rounded to valid multiples of `packSize` without ever breaching $\text{hardSafetyFloor}_i$.

### 2.4 Post-Transfer Expiry-Risk Netting

After primary shortage-driven transfers are allocated out of a donor facility, the engine simulates removing the transferred units in **FEFO order** (earliest-expiring batches first) and re-runs `simulateBatchFefoExpiry` on the remaining batches. Secondary expiry-absorption offers are only generated if residual units still face expiry within the expiry window.

### 2.5 Transparent Transfer Savings Formula

$$\text{netSavings} = \max\Big(0,\ \text{round}\big(\text{expiryAvoidedUnits} \times \text{unitCost} + q \times \text{unitCost} \times \frac{\text{emergencyPremiumPct}}{100} - \text{route.costInr}\big)\Big)$$

- $\text{expiryAvoidedUnits} \times \text{unitCost}$: direct inventory write-off prevented on expiring donor stock.
- $q \times \text{unitCost} \times \frac{\text{emergencyPremiumPct}}{100}$: avoided emergency off-contract procurement surcharge.
- $\text{route.costInr}$: transport and cold-chain logistics cost for the matched route.

No opaque multiplier or arbitrary `0.4` discounting constant is applied; every component is surfaced in `savingsFormula` and in the **Why & Approval** drawer.

### 2.6 Residual Procurement & Budget Ceiling

For unmet shortage quantities after redistribution:

$$q_{\text{order}} = \max\left(\text{MOQ},\ \left\lceil \frac{q_{\text{need}}}{\text{packSize}} \right\rceil \times \text{packSize}\right)$$

Every procurement proposal evaluates its estimated order cost against the live remaining facility or district budget ceiling; if `orderCost > remainingBudget`, the `Budget Ceiling` rule evaluates to `passed: false` and escalates the proposal for budget-override governance review.

### 2.7 Hash-Chained Audit Ledger

Every operational mutation appends an immutable row to the SQLite `audit` table:

$$\text{rowHash}_n = \text{SHA-256}\big(\text{prevHash}_{n-1} \mathbin{\|} \text{id}_n \mathbin{\|} \text{timestamp}_n \mathbin{\|} \text{actor}_n \mathbin{\|} \text{role}_n \mathbin{\|} \text{action}_n \mathbin{\|} \text{entityId}_n \mathbin{\|} \text{detail}_n\big)$$

`GET /api/audit/verify` recomputes the entire chain from the genesis hash (`GENESIS`) and returns `409 Conflict` immediately if any record has been modified, inserted out of order, or deleted.
