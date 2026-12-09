# MedGrid Intelligence

**MedGrid Intelligence** is a clinical supply-chain decision-intelligence platform for multi-facility hospital and district pharmacy networks. It combines deterministic FEFO (First-Expired, First-Out) inventory modeling, rolling-origin statistical demand forecasting, cross-facility redistribution optimization, residual procurement planning, and server-verified AI explainability into a crisp, offline-capable web application.

---

## Core Capabilities

1. **Real Time-Series Forecasting & Rolling-Origin Backtesting**: Computes point forecasts, 80% prediction intervals, WAPE, and directional bias directly from daily consumption time series using Simple Exponential Smoothing, Moving Average, Croston / SBA, Seasonal Naive, and Seasonal Regression—with automatic demotion to Naive when backtest accuracy underperforms.
2. **FEFO Expiry Simulation & Redistribution Engine**: Projects batch-level expiry risk across the network, enforces a hard donor safety lock (`safetyStock + transitDemand`), evaluates cold-chain and controlled-drug constraints, and nets out approved transfers before proposing secondary expiry-absorption offers.
3. **Consolidated Residual Procurement**: Aggregates remaining unmet demand after redistribution, rounds quantities to pack sizes and vendor MOQs, checks real facility/district budget ceilings, and selects transfer-vs-buy strictly from computed transport and unit economics.
4. **SQLite Persistence, JWT Auth & Hash-Chained Audit Trail**: Stores facilities, medicines, batches, daily consumption, proposals, transfers, budget credits, feedback, and an append-only SHA-256 hash-chained audit ledger (`GET /api/audit/verify`) with server-side RBAC enforcement.
5. **Verified AI Briefings & Offline-First PWA**: Generates "Why" decision briefings, What-If scenario analyses, and Monthly Governance Reports via Gemini on the server using server-recomputed engine state, verifying every number in the AI text against engine outputs with automatic fallback to deterministic templates. Supports IndexedDB offline queuing, CSV batch/consumption ingestion, and installable PWA caching.

---

## Architecture Overview

```mermaid
flowchart LR
  subgraph Client["React + Vite PWA (Browser)"]
    UI["Clinical Dashboards & Role Switcher"]
    Store["Pure Reducer + Store Hook"]
    IDB["IndexedDB Offline Queue"]
    CSV["CSV Importer (PapaParse)"]
  end

  subgraph Engine["Pure Shared Engine (src/engine/*)"]
    FC["Forecast & Backtest"]
    CL["FEFO & Classification"]
    MT["Redistribution Matcher"]
    PR["Residual Procurement"]
    SN["Sensitivity Runner"]
  end

  subgraph Server["Express + TypeScript API (server/*)"]
    Auth["JWT Auth + RBAC Matrix"]
    Ops["Ops, Import & Sync Routes"]
    AI["AI Routes + Numeric Verifier"]
    DB["SQLite (WAL) + SHA-256 Audit Chain"]
  end

  Gemini["Google Gemini API"]

  UI --> Store
  CSV --> Ops
  Store <--> IDB
  Store <--> Auth
  Store <--> Ops
  Store <--> AI
  Store -.-> Engine
  Ops --> DB
  AI --> Engine
  AI --> Gemini
  Auth --> DB
```

For full mathematical definitions, module boundaries, and design rationale, see:
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/DECISIONS.md`](docs/DECISIONS.md)
- [`docs/DATA.md`](docs/DATA.md)

---

## Quick Start

### Local Development

```bash
# 1. Install dependencies
npm install

# 2. Copy environment template and optionally add GEMINI_API_KEY
cp .env.example .env

# 3. Seed the SQLite database (idempotent)
npm run db:seed

# 4. Start the full-stack development server on http://localhost:3000
npm run dev
```

### Production Build & Run

```bash
npm run build
NODE_ENV=production PORT=3000 node dist-server/server.js
```

### Docker

```bash
docker build -t medgrid-intelligence .
docker run -p 3000:3000 \
  -e GEMINI_API_KEY="your-key-optional" \
  -e JWT_SECRET="replace-with-random-32-byte-secret" \
  medgrid-intelligence
```

---

## Environment Variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | HTTP port for the Express server |
| `NODE_ENV` | No | `development` | Enables production static serving & stricter security headers |
| `DATABASE_PATH` | No | `./data/medgrid.db` | SQLite database file path (`:memory:` supported for tests) |
| `JWT_SECRET` | Recommended in prod | Ephemeral 32-byte random key | Signing key for JWT session tokens |
| `GEMINI_API_KEY` | No | — | Enables live Gemini briefings; falls back to deterministic templates if unset |
| `GEMINI_MODEL` | No | `gemini-2.5-flash` | Gemini model ID used by the server AI layer |
| `AI_TIMEOUT_MS` | No | `15000` | Hard timeout (ms) for upstream Gemini API calls |
| `CORS_ORIGINS` | No | Localhost dev origins | Comma-separated CORS allow-list |
| `DEMO_ACCESS_SECRET` | No | — | Optional `X-Demo-Secret` header gate for sensitive endpoints |
| `APP_URL` | No | `http://localhost:3000` | Public application URL |

---

## Project Structure

```text
├── server/
│   ├── ai/                 # Gemini client, numeric verifier, deterministic templates
│   ├── db/                 # SQLite schema, parameterized repository, idempotent seeder
│   ├── routes/             # Zod schemas, AI routes, RBAC operational & CSV/sync routes
│   ├── app.ts              # Express app factory (exported for supertest)
│   └── auth.ts             # scrypt password hashing, JWT tokens, RBAC policy matrix
├── src/
│   ├── config/constants.ts # Centralized clinical, forecast, and ROI constants
│   ├── data/               # Network seed data, batches, deterministic consumption generator
│   ├── engine/             # Pure deterministic forecasting, FEFO, matching, procurement, sensitivity
│   ├── components/         # Lazy-loaded clinical views, drawer, ErrorBoundary, PWA install button
│   ├── hooks/              # Store hook, online status, PWA install hook
│   ├── services/           # Memory-only JWT API client, AI client, IndexedDB offline store
│   ├── store/              # Role metadata and pure state reducer
│   └── utils/              # PapaParse validated CSV importers & FHIR mapper
├── docs/                   # Architecture, engineering decisions, data specs, sample CSVs
├── tests/                  # Vitest unit, golden, property-based, forecast, CSV, reducer, API tests
├── server.ts               # Production/dev HTTP entry point
└── Dockerfile              # Multi-stage production container
```

---

## Testing, Linting & Quality Checks

```bash
# Run full unit, golden, property, forecast, CSV, reducer, and API test suite
npm test

# Run tests with V8 coverage report (>= 85% lines & branches on src/engine/**)
npm run test:coverage

# TypeScript strict check (client + server)
npm run lint

# ESLint code quality check
npm run lint:eslint

# Build client bundle (dist/) and compiled server (dist-server/)
npm run build
```

---

## 5-Minute Walkthrough Script

1. **Medicine X — Cold-Chain Redistribution (`Overview` → `Shortage & Forecast`)**:
   - Inspect **Facility A** (~4.0 days cover, critical) and **Facility B** (~50 days cover with ~40 units at expiry risk).
   - Open the **Why & Approval** drawer for `xfer-fac-b-to-fac-a-med-x` (20 units) to review the hard donor safety lock, 17-day target cover, cold-chain rule, transparent savings formula, and server-verified briefing badge (`AI-written` or `template`).
   - Switch to **Medicine X `b_high`** in the scenario switcher to verify that post-transfer expiry netting eliminates redundant secondary expiry-absorption offers once Facility B's at-risk stock is absorbed.
2. **Medicine Y — Outbreak Hybrid Response**:
   - Switch to the **Outbreak** scenario to observe the engine combining an immediate inter-facility transfer (10 units) with a consolidated MOQ procurement order (25 units).
3. **RBAC, CSV Ingestion & Audit Verification (`Data Quality & Offline` & `District ROI`)**:
   - Switch the role selector to **Facility Pharmacist** and attempt a Tier 1 transfer approval to verify server-side RBAC enforcement (`403 Forbidden`), then switch back to **Donor Facility Manager** to approve and persist to SQLite.
   - Upload `docs/sample-data/inventory_batches.csv` or `daily_consumption.csv` to validate row-level ingestion, toggle offline mode to queue a transaction in IndexedDB, and click **Verify Audit Chain** to run SHA-256 integrity verification via `GET /api/audit/verify`.

---

## Limitations & Transparency

- **Simulated Seed Network**: The bundled 5-facility, 16-medicine dataset and 365-day daily consumption time series are deterministically synthesized for evaluation and testing (`src/data/generateConsumption.ts`). Real hospital deployments should import live ERP/LMIS batch and dispensing CSVs or connect upstream feeds.
- **Demo Role Switcher & Accounts**: Eight pre-seeded demo accounts are provided with an in-app role switcher to demonstrate server-enforced RBAC across clinical personas. Production deployments must disable the quick demo-switch endpoint, enforce strong user-managed passwords or SSO/OIDC, and supply a persistent `JWT_SECRET`.
- **Single-Node SQLite**: SQLite with WAL mode is ideal for district pilots and single-instance deployments; multi-region high-concurrency networks should migrate the repository layer to PostgreSQL.

---

## License

Released under the [MIT License](LICENSE).
