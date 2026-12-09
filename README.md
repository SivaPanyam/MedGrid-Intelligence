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

## Live Demo & Judge / Reviewer Guide

- **Live Preview URL**: [https://ais-pre-ablxqbiirgyjo47wexrbtt-618199246005.asia-southeast1.run.app](https://ais-pre-ablxqbiirgyjo47wexrbtt-618199246005.asia-southeast1.run.app)
- **What to inspect in 3 minutes**:
  1. Click **5-Min Demo Guide** in the top header to step through the Network Heatmap, Top-5 Actions, Medicine X 30-day shortage timeline + 80% prediction interval, Why/Approval drawer (with donor safety lock and verified AI briefing badge), Medicine Y outbreak hybrid response, and District ₹ ROI scorecard.
  2. Switch the sidebar role to **Facility Pharmacist** and attempt to approve the Tier 1 Medicine X transfer (`403 Forbidden` enforced server-side), then switch to **Donor Facility Manager** to approve and persist to SQLite. Note that privileged roles (`admin`, `cmo`) are blocked from passwordless demo-switching and require credential login via `/api/auth/login`.
  3. Open **Data Quality & Offline** to upload `docs/sample-data/inventory_batches.csv`, test offline IndexedDB queueing, and click **Verify SHA-256 Chain** (`GET /api/audit/verify`).

---

## Quick Start

### Local Development

```bash
# 1. Install dependencies from the committed lockfile
npm ci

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
NODE_ENV=production \
  JWT_SECRET="replace-with-at-least-32-random-characters" \
  ADMIN_PASSWORD="replace-with-strong-admin-password" \
  PORT=3000 \
  node dist-server/server.js
```

> **Note:** In production (`NODE_ENV=production`), startup **fails fast** if `JWT_SECRET` is missing or shorter than 16 characters, `/api/auth/demo-switch` is **disabled by default** (opt-in only via `DEMO_MODE=true`), and privileged roles (`admin`, `cmo`) can never be assumed without password authentication. If `ADMIN_PASSWORD` is omitted on first boot, claim the admin account once via `POST /api/auth/bootstrap-admin`.

### Docker (Non-Root `USER node`)

```bash
docker build -t medgrid-intelligence .
docker run -p 3000:3000 \
  -e JWT_SECRET="replace-with-at-least-32-random-characters" \
  -e ADMIN_PASSWORD="replace-with-strong-admin-password" \
  -e GEMINI_API_KEY="your-key-optional" \
  medgrid-intelligence
```

---

## Environment Variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | HTTP port for the Express server |
| `NODE_ENV` | No | `development` | Enables production static serving, strict CSP/frameguard, and fail-fast secret checks |
| `DATABASE_PATH` | No | `./data/medgrid.db` | SQLite database file path (`:memory:` supported for tests; also accepts `SQLITE_DB_PATH`) |
| `JWT_SECRET` | **Yes in prod** | Ephemeral dev key (dev/test only) | Signing key for JWT session tokens (minimum 16 chars; fails fast in production if missing) |
| `ADMIN_PASSWORD` | Recommended in prod | Random 24-byte secret in prod | Initial password for seeded `admin` account (or claim once via `/api/auth/bootstrap-admin`) |
| `DEMO_MODE` | No | `false` in prod, `true` in dev | Explicit opt-in to enable non-privileged `/api/auth/demo-switch` in demo deployments |
| `DEMO_SEED_PASSWORD` | No | Dev-only seed / random in prod | Optional shared password for demo accounts during evaluation |
| `DEMO_SHARED_SECRET` | No | — | Optional `X-Demo-Secret` header gate for `/api/auth/demo-switch` and `/api/simulation/reset` |
| `GEMINI_API_KEY` | No | — | Enables live Gemini briefings; falls back to deterministic templates if unset |
| `GEMINI_MODEL` | No | `gemini-2.5-flash` | Gemini model ID used by the server AI layer |
| `AI_TIMEOUT_MS` | No | `15000` | Hard timeout (ms) for upstream Gemini API calls |
| `CORS_ORIGINS` | No | Localhost dev origins | Strict comma-separated CORS allow-list (wildcards are rejected) |
| `ALLOW_IFRAME_PREVIEW` | No | `false` | Set `true` only when embedding inside a trusted preview iframe (e.g. AI Studio preview) |
| `APP_URL` | No | `http://localhost:3000` | Public application URL |

---

## Project Structure

```text
├── server/
│   ├── ai/                 # Gemini client, numeric verifier, deterministic templates
│   ├── db/                 # SQLite schema, parameterized repository, idempotent seeder
│   ├── routes/             # Focused sub-routers (proposals, inventory, import/sync, AI, schemas)
│   ├── app.ts              # Express app factory (exported for supertest)
│   └── auth.ts             # scrypt password hashing, JWT tokens, RBAC policy matrix
├── src/
│   ├── config/constants.ts # Centralized clinical, forecast, and ROI constants
│   ├── data/               # Network seed data, batches, deterministic consumption generator
│   ├── engine/             # Pure deterministic forecasting (with LRU cache), FEFO, matching, worker
│   ├── components/         # Lazy-loaded clinical views, accessible chart wrapper, drawer, sub-panels
│   ├── hooks/              # Modular store hook, Web Worker runner, debounced callbacks, PWA install
│   ├── services/           # Memory-only JWT API client, AI client, IndexedDB offline store
│   ├── store/              # Role metadata, pure state reducer, proposal & inventory action hooks
│   └── utils/              # PapaParse validated CSV importers & FHIR mapper
├── docs/                   # Architecture, engineering decisions, data specs, sample CSVs
├── tests/                  # Vitest unit, golden, 5-property fast-check, RTL component, axe a11y, E2E tests
├── server.ts               # Production/dev HTTP entry point
└── Dockerfile              # 3-stage non-root production container
```

---

## Testing, Linting & Quality Checks

```bash
# Run full unit, golden, property, forecast, CSV, reducer, component, axe a11y, and E2E API suite
npm test

# Run tests with V8 coverage (>= 85% lines & branches on engine, reducer, auth, and numericVerifier)
npm run test:coverage

# TypeScript strict check (client + server)
npm run lint

# ESLint code quality check
npm run lint:eslint

# Prettier formatting check
npm run format:check

# Build client PWA bundle (dist/) and compiled server (dist-server/)
npm run build
```

---

## 5-Minute Walkthrough Script

1. **Medicine X — Cold-Chain Redistribution (`Overview` → `Shortage & Forecast`)**:
   - Inspect **Facility A** (~4.0 days cover, critical) and **Facility B** (~50 days cover with ~40 units at expiry risk).
   - Open the **Why & Approval** drawer for `xfer-fac-b-to-fac-a-med-x` (20 units) to review the hard donor safety lock, 17-day target cover, cold-chain rule, transparent savings formula, and server-verified briefing badge (`AI-written` or `Template`).
   - Switch to **Medicine X `b_high`** in the scenario switcher to verify that post-transfer expiry netting eliminates redundant secondary expiry-absorption offers once Facility B's at-risk stock is absorbed.
2. **Medicine Y — Outbreak Hybrid Response**:
   - Switch to the **Outbreak** scenario to observe the engine combining an immediate inter-facility transfer (10 units) with a consolidated MOQ procurement order (25 units).
3. **RBAC, CSV Ingestion & Audit Verification (`Data Quality & Offline` & `District ROI`)**:
   - Switch the role selector to **Facility Pharmacist** and attempt a Tier 1 transfer approval to verify server-side RBAC enforcement (`403 Forbidden`), then switch back to **Donor Facility Manager** to approve and persist to SQLite.
   - Upload `docs/sample-data/inventory_batches.csv` or `daily_consumption.csv` to validate row-level ingestion, toggle offline mode to queue a transaction in IndexedDB, and click **Verify SHA-256 Chain** to run cryptographic integrity verification via `GET /api/audit/verify`.

---

## Limitations & Demo-Only Safeguards

- **Demo-Only Seed Data & Synthetic Consumption Series**: The bundled 5-facility, 16-medicine dataset and 365-day daily consumption time series (`src/data/generateConsumption.ts`) are deterministically synthesized strictly for demonstration, benchmarking, and automated testing. Clinical deployments must ingest real ERP/LMIS batch and dispensing records.
- **Demo Role Switcher & Seeded Accounts Are Strictly for Evaluation**: Seeded personas and the non-privileged role switcher exist solely so reviewers can evaluate RBAC workflows without configuring an external identity provider. In production (`NODE_ENV=production`), `/api/auth/demo-switch` is **off by default**, `admin` and `cmo` are unconditionally blocked from demo-switching, no default passwords are hardcoded in production, and deployments should integrate hospital SSO/OIDC alongside a secret-managed `JWT_SECRET`.
- **Single-Node SQLite**: SQLite with WAL mode is well-suited for district pilots and single-instance deployments; multi-region high-concurrency hospital networks should migrate the repository layer to a managed relational database (e.g., PostgreSQL).

---

## License

Released under the [MIT License](LICENSE).
