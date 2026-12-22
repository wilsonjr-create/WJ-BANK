# ADR 0005 — Primary account provisioning

Status: implemented; local acceptance pending.

## Decision

- Explicit CSRF-protected POST /api/v1/accounts/primary opens or returns the
  authenticated identity's primary EUR simulated current account. GET on the
  same path is read-only; 404 means not opened, 401 means inactive identity.
  POST always returns 200 for a successfully opened or existing account.
- A unique primary-account mapping leaves room for future product accounts.
  Scope row locking serializes concurrent provisioning. Account, liability
  ledger, mapping and demo opening journal are atomic.
- Registered accounts start at zero. A demo scope receives a fixed simulated
  EUR 24,850.90 opening balance once, with one debit to clearing and one credit
  to customer liability. Never a real deposit.
- Balance is derived from immutable journal postings, with exact minor units
  returned as a decimal integer string (e.g. "2485090"). No stored mutable
  balance or client-specified amount. All references begin WJ-SIM-, not IBANs.
- The API obtains scope from the authenticated principal; it does not accept
  an arbitrary target scope or amount. Database routines validate scope expiry
  and identity status, and accept a scope UUID only from the trusted runtime.
  The runtime retains no direct financial table privileges: this is a service
  trust boundary, not row-level security against a compromised runtime.
- V6 only adds objects and adjusts the existing deferred validation routines
  to read with the migration owner's rights even at commit. V1–V5 remain
  unchanged. All new privileged functions have fixed search paths.
- Prior acceptance scripts remain relevant. The new script exercises the
  database demo funding with rollback and registered HTTP openings including
  concurrent requests. Cleanup is limited to the freshly registered test
  scopes with no journals/postings; on unexpected data it refuses, rather than
  weakening ledger immutability. Run in an otherwise idle local environment.

## Boundaries

No transfers, real funds, available-balance reservations, cards, credit,
savings, international identifiers, live integration, production auth or web
binding yet. Demo scope expiration blocks access; the immutable demo ledger
remains persisted for any demo opened outside a rollback test. Account lifecycle
and ledger retention policies require a future explicit design. Sessions and
rate limiting are still local and loopback-only.
