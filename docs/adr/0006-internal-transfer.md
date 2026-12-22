# ADR 0006 — Atomic simulated internal transfer

Status: implemented, local acceptance pending.

## Contract

- POST /api/v1/transfers requires a registered authenticated session, CSRF and
  a canonical UUID Idempotency-Key header. Body: recipientRef and amountMinor
  (decimal integer in a string, EUR cents, 1 through 100000000 inclusive).
  An explicit simulation guard caps each operation at EUR 1,000,000.
  The server derives the sender exclusively from its session.
- The recipient must be another active registered primary EUR account with
  a WJ-SIM- public reference. Demo scopes, self-transfers, disabled or frozen
  accounts and insufficient funds are rejected. No external payment rails.
- A completed operation returns 200 and an immutable receipt. A retry with
  the same key, recipient and amount returns the original receipt with
  replayed=true. A completed key cannot be reused for another payload (409).
  Rejections before execution do not reserve a key.
- GET /api/v1/accounts/primary/statement reads up to the latest 50 movements
  from the current user's ledger, signed exact minor-unit strings, with dates
  and transfer references. Demo opening journal is visible to its own session.

## Integrity and concurrency

- Independent double-entry journals for each scope. Sender debits customer
  liability and credits its transfer clearing ledger; recipient debits its
  transfer clearing ledger and credits customer liability. One immutable
  transfer record ties the two journals together. Clearing accounts balance
  globally across simulated transfers, while each scope is balanced by itself.
- Single database statement under READ COMMITTED; acquire scope row locks in
  canonical UUID order, then recheck identity, account status, previous key and
  ledger balance before posting. Other supported debit/credit paths must obey
  the same scope-locking protocol. No balance cache or client-controlled debit.
- V7 adds a distinct clearing kind and immutable transfer records, scoped FKs,
  uniqueness and deferred shape checks on records, journals and postings.
  Additional balanced postings are rejected even after early constraint
  validation. The app role cannot directly write transfer, journal or ledger
  tables. Service routines accept the authenticated UUID; this is a trusted
  service boundary, not tenant RLS against a compromised runtime.
- V1-V6 remain unchanged. V7 refuses pre-existing unlinked INTERNAL_TRANSFER
  journals instead of silently reconciling or rewriting them.

## Verification

Run scripts/wjbank-transfers-check.cjs with Docker Desktop and the local backend
running. It starts a fresh postgres:17 container with a random name, independent
temporary credentials, no network or published ports, and no existing volume
mounted. It runs V1-V7, seeds a synthetic credit using the migrator only in the
disposable database, and performs committed transfers using the app role,
concurrent identical and distinct debits, statement reconciliation, rejection
and integrity checks. It stops its own --rm container afterward. It additionally
exercises the real local HTTP auth/CSRF/validation/zero-balance rejection and
statement endpoints, creating only empty registered account fixtures and
cleaning them with guards. It never funds or deletes journals in the local DB.

The locally installed postgres:17 image is required (normally provided by
the existing compose stack); no image pull or published port is used.
Successful funded HTTP movement awaits a subsequent controlled synthetic
funding workflow or fully isolated HTTP integration environment. Newly registered
accounts still start at zero; no public funding or transfer-to/from-demo route.
No dashboard integration, real currency movement, scheduled transfer,
reversal, pagination beyond latest 50, or production deployment yet.
