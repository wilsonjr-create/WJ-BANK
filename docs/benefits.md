# WJ Rewards — simulation contract

Phase 03.17 / migration V16. All offers and their indicative euro values are fictional. No merchant, payment provider, cashback, cash payout or card settlement is connected.

## Program rules

- An open, active EUR primary account and an active owner are required to perform new operations.
- Welcome grant: 1,200 points, once per scope. Monthly grant: 400 points, explicitly claimed in the current UTC calendar month; no backfill.
- Essential: 0 lifetime points; Select: 1,600; Signature: 2,800. Spending points does not downgrade the membership.
- Eight seeded offers, each redeemable once per UTC month. Codes are random, marked WJ-DEMO, valid for 30 days and single-use. Redemptions are not refundable.
- Maximum 1,000 redemptions per scope. The API returns the full computed totals and the latest 24 grants / 50 redemptions. A DEMO scope is temporary; a registered scope survives reauthentication.

## API and persistence

POST /api/v1/benefits/profile, /claim, /redeem and /use require a session, CSRF and scoped BFF forwarding. Claim is naturally idempotent by kind and period; redemption is idempotent by scope and UUID with a fixed payload; use is unique per redemption. Owner locking and database checks prevent negative points and cross-scope operations. The four tables are append-only and unavailable to the runtime role directly, which may execute only the public module functions. The program does not write the cash ledger or bank account balance. The existing local-profile rate limiter remains process-local; a production distributed deployment would need shared rate limiting and external integration/security review.

## Verification

Run wjbank-benefits-check.cjs against a disposable PostgreSQL + Spring Boot instance, then wjbank-benefits-check.cjs local against the existing running local installation (privileges and migration only). Run wjbank-benefits-ui-check.cjs model for the pure model/source contracts, or without arguments for the anonymous HTTP gate as well. The isolated script creates and removes its own database and process, never the main database.
