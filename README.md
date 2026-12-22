# WJ BANK

A full-stack digital banking sandbox built around an immutable, double-entry EUR ledger, isolated customer identities and a responsive internet banking experience.

**Java 25 · Spring Boot 4 · PostgreSQL 17 · Next.js 16 · TypeScript · Docker**

> **Simulation only.** WJ BANK is a software engineering portfolio project. It does not hold real funds, provide banking services, issue payment cards, connect to payment networks or execute real financial transactions. Never enter real identity documents, account numbers or payment details.

## Overview

WJ BANK models the engineering challenges behind a digital bank: accounting integrity, concurrent transactions, consistent identity boundaries, financial reconciliation and operational recovery. A modular Spring Boot core owns the financial rules; a Next.js backend-for-frontend (BFF) mediates browser requests. Financial records are persisted in PostgreSQL.

The web application includes a public institutional landing page and 14 dedicated banking workspaces. It supports desktop, tablet and mobile browsers, English by default, nine locale options, light and dark appearance, and right-to-left language presentation.

### Banking capabilities

| Workspace | Implemented behavior |
|---|---|
| Overview and account | EUR balances derived from the ledger, account details, cash flow, transaction history and privacy controls |
| Debit and credit | Interactive card simulations, virtual cards, freeze controls, spending limits, simulated credit statements and installment models |
| Transfers and recipients | Internal EUR transfers, replay-safe submission, recipient directory, favorites, exact lookup and transfer receipts |
| Statement | Ledger-derived movements, filters, pagination and CSV, spreadsheet and PDF export |
| Pockets and goals | Ledger-backed savings reserves, deposits, withdrawals, scheduled contributions, goals and progress |
| Spending | Classification, monthly budgets, alerts, spending analysis and export |
| Exchange | Currency reference board, watchlist and simulated conversion; external reference data is not a trade execution service |
| Investments | Simulated portfolio, asset positions and order workflow |
| Benefits | Simulated rewards and benefits management |
| Settings | Profile and preferences, password changes, session revocation and privacy options |

The debit/credit card experience and wallet illustrations are simulations; they are not integrated with card processors or real wallets. A registered account opens with zero funds and can explicitly claim a one-time synthetic EUR 10,000 grant. The separate demonstration identity receives an isolated synthetic opening balance of EUR 24,850.90.

<!-- WJBANK-SCREENSHOTS-START -->
## Interface preview

Actual local application captures using an isolated synthetic demo. The web application is responsive; no native mobile app is claimed.

![WJ BANK desktop, tablet and mobile browser experience](docs/screenshots/responsive-overview.png)

| Public landing | Exchange presentation |
|---|---|
| ![Business landing](docs/screenshots/landing-business.png) | ![Currency exchange landing](docs/screenshots/landing-exchange.png) |

| Account workspace | Debit card simulator |
|---|---|
| ![Account workspace](docs/screenshots/account.png) | ![Debit cards](docs/screenshots/debit-cards.png) |

| Credit simulator | Ledger statement |
|---|---|
| ![Credit cards](docs/screenshots/credit.png) | ![Statement](docs/screenshots/statement.png) |

| Savings pockets | Investment simulation |
|---|---|
| ![Savings pockets](docs/screenshots/pockets.png) | ![Investments](docs/screenshots/investments.png) |

[Desktop dashboard](docs/screenshots/dashboard-desktop.png) · [Tablet dashboard](docs/screenshots/dashboard-tablet.png) · [Mobile dashboard](docs/screenshots/dashboard-mobile.png)

<!-- WJBANK-SCREENSHOTS-END -->

## Architecture

The application uses a modular banking core and an explicit web/API trust boundary rather than distributing financial writes across unrelated services.

```mermaid
flowchart LR
    U["Browser<br/>Responsive banking UI"] --> W["Next.js<br/>Web application + BFF"]
    W -->|"Allowlisted HTTP API<br/>Session and CSRF context"| C["Spring Boot<br/>Banking core"]
    C -->|"Restricted runtime role<br/>Authorized database functions"| P[("PostgreSQL 17<br/>Private bank schema")]
    M["Flyway<br/>Migration role"] --> P
    C -.->|"Protected metrics in<br/>local monitoring profile"| PR["Prometheus"]
    PR --> G["Grafana"]
    P -.->|"Authenticated<br/>encrypted logical backup"| B["Recovery archive"]
```

### Architectural decisions

- **Backend-for-frontend:** browser requests use same-origin, allowlisted banking routes. The client never receives database credentials; session and response handling are controlled by the BFF.
- **Modular core:** identity, accounts, transfers, funding, recipients, statements, pockets, goals, spending, exchange, investments, benefits and settings have explicit feature boundaries.
- **Database-owned invariants:** the private schema constrains scope ownership, immutability and balanced postings. Application logic and database constraints work together.
- **Controlled infrastructure:** independent migration and runtime roles, persistent local database storage, disposable acceptance environments and isolated release candidates.

[Architecture decision records](docs/adr/) document the design history. The documents retain their original checkpoint context; this README describes the current release.

## Accounting integrity

Balances derive from immutable journal postings, not from an editable balance field. Monetary calculations use integer minor units or exact decimal representations rather than binary floating-point accounting.

An internal transfer creates an immutable transfer record and balanced, scope-isolated journal entries atomically. A replay with the same idempotency key and matching request does not debit the sender twice. Divergent payloads are rejected. Scope locks and transactional checks prevent concurrent overspending; ledger reconciliation verifies conservation of simulated funds.

The acceptance suite checks unbalanced entries, orphan journals, cross-scope writes, immutable financial records, insufficient funds, concurrent debits and duplicate delivery.

## Security model

| Boundary | Control |
|---|---|
| Browser | Opaque HttpOnly, SameSite Strict session cookie; CSRF tokens; per-response CSP nonce; defensive headers; payload limits |
| Authentication | bcrypt password hashing, session rotation, bounded admission, persistent rate state and audit events |
| Authorization | Server-resolved identity scope, ownership checks, optimistic concurrency where applicable and credential/session revocation |
| API | Explicit routes, strict JSON parsing, validated payloads and rejection of unauthorized or ambiguous requests |
| PostgreSQL | Dedicated admin, migration and least-privilege runtime roles; explicit function grants; no direct runtime financial table access |
| Release | Non-root application containers, restricted networks, pinned CI actions, vulnerability and secret scanning before candidate acceptance |
| Recovery | Authenticated AES-256-GCM logical backup, restore into a sealed disposable environment, financial and privilege reconciliation |

The default local profile deliberately binds to loopback and uses HTTP for workstation development. It is **not** a hardened public Internet deployment. The repository includes an opt-in cloud boundary design with HTTPS origin validation and secure cookies, but no cloud provider is deployed or certified. There is no claim of regulatory compliance, PCI DSS certification, external penetration testing or production operational readiness.

See [security engineering](docs/security-04.02.md) and [recovery operations](infra/recovery/README.md).

## Technology

| Layer | Implementation |
|---|---|
| Web | Next.js App Router, React 19, TypeScript 5.9, Tailwind CSS 4, CSS Modules |
| Backend | Java 25, Spring Boot 4.0, Spring Security, JDBC, Maven |
| Database | PostgreSQL 17, Flyway, 18 versioned migrations |
| Observability | Spring Boot Actuator, Micrometer, Prometheus, Grafana |
| Infrastructure | Docker Compose, multi-stage container builds, GitHub Actions |
| Verification | JUnit, model contracts, HTTP acceptance, disposable PostgreSQL, load and recovery drills |

## Repository layout

```text
apps/web/                       Next.js interface and BFF
services/banking-core/          Java banking modules and Flyway migrations
infra/postgres/                Local database initialization
infra/monitoring/              Prometheus, alerts and Grafana dashboard
infra/devops/                  Isolated container release environment
infra/recovery/                Encrypted backup and recovery runbook
infra/cloud/                   Optional, un-deployed cloud configuration
docs/adr/                      Architectural decision records
scripts/                       Operations, verification and release gates
.github/workflows/             Continuous integration
```

## Getting started

### Requirements

- Git, Node.js 24 or newer (the verification suite uses native TypeScript stripping)
- Java 25 and Maven on PATH
- Docker Engine/Desktop with Compose v2
- An available local PostgreSQL port 5548, API port 8088 and web port 3000

All application commands below are executed from the repository root unless a working directory is specified. The examples use Windows PowerShell; on Unix-like systems use `npm` in place of `npm.cmd` and the equivalent shell path syntax.

### 1. Start the local database

```powershell
git clone https://github.com/wilsonjr-create/WJ-BANK.git
cd WJ-BANK

node scripts/wjbank-db.cjs configure
node scripts/wjbank-db.cjs up
node scripts/wjbank-db.cjs status
```

The configuration command generates three separate secrets in the ignored local `infra/.env` file. It preserves existing credentials. Do not commit, print or share that file.

### 2. Start the banking core

Open a second terminal at the repository root:

```powershell
node scripts/wjbank-db.cjs backend
```

Flyway creates the schema and applies migrations V1–V18. Verify the running service:

```powershell
Invoke-RestMethod http://127.0.0.1:8088/actuator/health
```

### 3. Start the web application

Open a third terminal at the repository root:

```powershell
cd apps/web
npm.cmd ci
npm.cmd run typecheck
npm.cmd run dev
```

Open [http://localhost:3000](http://localhost:3000). Select the isolated demo or create a fictional registered identity. No default administrator credential is provided.

To run a production-style local frontend, use `npm.cmd run build` followed by `npm.cmd run start` instead of `dev`.

### 4. Stop the environment

Stop the Next.js and Spring Boot terminals with Ctrl+C. From the repository root, stop the database service without deleting its persistent volume:

```powershell
node scripts/wjbank-db.cjs down
```

Do not remove the database volume unless you intend to destroy its local simulated data.

## Verification and engineering evidence

The 04.07 integrated local acceptance run reported **66 passed, 0 failed, 0 not run**. This is a workstation test outcome, not a public deployment claim. [Validation summary](docs/validation.md).

The runner verifies the source manifest and starts explicitly owned disposable infrastructure for financial acceptance. It fingerprints the existing local database before and after accepted scenarios; its cleanup is scoped to the disposable resources.

| Gate | Command |
|---|---|
| Offline model and manifest checks | `node scripts/wjbank-homologation.cjs model` |
| Integrated functional and security acceptance | `node scripts/wjbank-homologation.cjs full` |
| Bounded concurrent workloads | `node scripts/wjbank-homologation.cjs performance` |
| Monitoring and protected metrics | `node scripts/wjbank-homologation.cjs observability` |
| Image builds, smoke and scan gate | `node scripts/wjbank-homologation.cjs devops` |
| Authenticated backup and recovery drill | `node scripts/wjbank-homologation.cjs recovery` |

For the integrated gates, stop the ordinary web/core servers first, keep Docker and the configured local PostgreSQL service available, and ensure the local database has V1–V18 applied. Install the web dependencies before the run. Raw logs and generated reports stay outside version control.

The performance benchmark is intentionally bounded: up to 16 concurrent requests with explicit p95/p99 limits, replay checks, balance reconciliation and rate-limit enforcement. It does not claim sustained production throughput. The local recovery rehearsal has a 180-second RTO budget, not a measured production SLA.

## Continuous integration and operations

The GitHub Actions workflow validates the dependency lock, models, application images, isolated runtime and scan policy. A manual workflow can produce an immutable candidate archive with checksums. It does not publish images or deploy automatically.

Prometheus collection and Grafana visualization are opt-in local operational tools. The monitoring profile and credentials are intentionally separated from the default application runtime.

- [Performance methodology](docs/PERFORMANCE-04.03.md)
- [Observability runbook](docs/OBSERVABILITY-04.04.md)
- [Container and CI release process](infra/devops/README.md)
- [Recovery runbook](infra/recovery/README.md)

## Scope and status

WJ BANK is designed to demonstrate engineering practices used in financial systems: precise accounting, security boundaries, concurrency, deterministic tests and recovery. The system is a portfolio sandbox, not a licensed bank. Live payments, card networks, identity verification, external compliance certification, service-level guarantees and public financial infrastructure are outside the present scope.

**Repository owner:** [wilsonjr-create](https://github.com/wilsonjr-create)

The repository is provided for portfolio review. Third-party dependencies and bundled assets retain their respective terms; no additional project license is implied.
