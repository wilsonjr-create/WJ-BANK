# WJ BANK — Phase 04.01: General homologation

Run from the project root. Close the ordinary frontend and Spring Boot
terminals with Ctrl+C **before** the full check; keep Docker Desktop and
the existing local PostgreSQL container running. Do not run another test,
server or scheduler against the local database at the same time.

```powershell
node .\scripts\wjbank-homologation.cjs full
```

Requires Node 24+, Java 25, Maven, installed web dependencies, Docker,
postgres:17 and the local database with V1–V17 applied. The runner can
find the already-cached Windows Maven wrapper if Maven is not in PATH.
It will not install dependencies, reconfigure credentials, delete local
volumes or start the ordinary servers. Ports 8088 and 3000 must be free.

The manifest verifies the source/test checkpoint. The runner compares
read-only aggregate inventory and row digests for all bank schema tables
before and after the full suite, without printing credentials, digests or
customer details. It launches a new labeled disposable PostgreSQL with
random credentials and a dynamic loopback port, then runs the packaged
Spring Boot and production Next.js against it. Legacy checks direct their
SQL to the explicitly identified disposable target and never fall back to
the local database if that target is invalid. Separate backend suites
continue to use their existing isolated PostgreSQL/Spring Boot setup.
Each disposable resource is cleaned up by its owner; no compose down,
volume prune, or reset of the main database is performed.

The test runs model checks, Java tests, TypeScript and Next production
build, database/accounting invariants, identity, accounts, transfers,
landing + 14 protected routes, module HTTP tests, a cross-module BFF
scenario and isolated feature-specific backend suites. It checks
idempotency, concurrency, access control, ledger reconciliation and
retention of persistent preferences. Reports are generated in reports/
as JSON and Markdown; failed and unexecuted steps never count as passes.
A failed step stops subsequent dependent checks, but cleanup and the
read-only comparison still run if possible.

`node scripts/wjbank-homologation.cjs model` only checks the manifest and
models and reports MODEL_PASS, never a full PASS.

Manual acceptance remains separate: desktop, tablet, mobile browser,
dark/light, all supported locales including RTL, keyboard navigation,
currency board, cards, and actual visual hierarchy. Credit/debit card
models and digital wallets are simulations. The ECB unavailable path and
deterministic exchange fixtures are tested, not live connectivity.
This is local sandbox acceptance, not certification, production load
testing, live financial integrations or a security audit. After the
runner exits, restart your normal backend/frontend using the existing
commands.
