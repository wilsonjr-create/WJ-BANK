# ADR-0001 — Transactional core and isolated simulation
Status: Proposed for implementation. Fase 01.

## Context
WJ BANK is a responsive web-based banking simulation, not a financial institution.
All balances and transactions are virtual and denominated in EUR. Do not collect
identity documents or connect to payment rails. The UI is a single Next.js
application. The visual direction is the approved European bank concept: carbon
navigation, ice-white surface, muted steel blue, no gold.

## Decision
Start with a Java 25/Spring Boot 4 modular monolith. Keep account ownership,
payments, the immutable double-entry ledger and journal posting within one
PostgreSQL transactional boundary. Reserve module boundaries for identity,
accounts, ledger, payments, cards, reporting and risk. A Spring Modulith
verification step is a future change after the modules exist.

Access modes:
- Registered sandbox customer: unique subject and persistent virtual accounts.
- Guest demonstration: isolated sandbox with seeded synthetic data, per-session
  authorization scope, limited operations and automatic expiry. No shared
  mutable demo credentials or accounts.
- No genuine IBAN assigned. Use explicitly synthetic identifiers in the sandbox;
  real IBAN validation can be modeled separately with synthetic fixtures.
- The bootstrap credit is a balanced journal event against a designated
  simulation funding/clearing ledger account; no arbitrary balance edits.

## Financial integrity — implementation gates
- Store EUR amounts in signed exact minor-unit bigint values; positive posting
  amounts, explicit debit/credit direction.
- Accounts have a chart-of-accounts type, currency and owner/workspace scope.
- Journal entries are append-only and balanced. Reversals are compensating
  entries, never editing historical postings.
- Every payment command verifies authorization and available balance inside
  the same transaction, obtaining row locks in deterministic order.
- Store idempotency key, scope, request fingerprint and outcome atomically.
  Reuse with different input must be rejected; duplicate delivery cannot
  create additional journal entries.
- Use foreign keys, unique constraints, transaction isolation and an
  append-only policy. Test concurrent spends and rollback with real Postgres.
- Integrate an outbox for committed domain notifications only after the
  transactional core exists. Kafka and Redis are optional later infrastructure;
  neither is the source of truth for balances.
- Reconcile all customer liabilities against ledger totals. Use no real
  financial or personal data in fixtures.

## Consequences
Easier atomicity and observability than premature microservices, fewer
distributed transaction failures. Independent service extraction is only
justified by operational or scaling evidence. No public money-moving API
is exposed in Phase 01. No authentication, persistence, concurrency controls,
KYC, fraud detection or transfer implementation is claimed at this point.
