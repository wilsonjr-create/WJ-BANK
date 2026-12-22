# ADR 0007 — One-time simulation funding and isolated full-stack acceptance

Status: implemented; local acceptance pending.

## Contract

- Registered customers still open their primary EUR account at zero. An
  authenticated, CSRF-protected POST to
  /api/v1/accounts/primary/simulation-funding explicitly claims one grant of
  EUR 10,000 in synthetic funds. The request has no body or query parameters.
  It never accepts a customer-chosen amount or scope and never integrates
  with a payment provider. The demo identity is excluded.
- GET on the same resource is read-only. It returns AVAILABLE with the fixed
  amount, or CLAIMED with the persistent grant receipt. Before account
  opening, GET returns 404 and POST returns 409; a frozen account cannot
  claim a fresh grant. Disabled identities lose access.
- Both successful new claims and replays return 200. The receipt includes
  fundingId, amountMinor (exact integer string), currency, recordedAt,
  status, replayed and simulated. Repeating after spending does not refill
  the balance. This is a grant per registered scope, not a deposit account
  or a real payment. Registered aliases are synthetic; do not use live
  banking details.
- V8 adds SIMULATION_FUNDING to journal operation types and a single
  immutable funding record per scope. The record uniquely references a
  same-scope journal for exactly the fixed clearing debit and customer
  liability credit. Deferred checks on records, journals and postings
  reject orphan grants and extra postings even after early validation.
- Claim locks the same scope row as V7 and uses READ COMMITTED. The
  restricted runtime has EXECUTE on two functions, no financial table
  writes. The caller identity comes solely from the authenticated session.
  All V1–V7 scripts remain unchanged. Ledger-derived balance and V7
  statement expose the new movement without changing existing transfer
  accounting or the demo opening credit.

## Verification

Stop the normal Spring Boot process before the isolated check (leave Docker
Desktop running). Run the existing Maven unit tests, then:

```powershell
node .\scripts\wjbank-funding-check.cjs
```

The script packages the Java application, starts a fresh postgres:17
container with random temporary credentials and an automatically assigned
loopback port, provisions the usual restricted roles and starts a separate
Spring Boot JVM on another automatically assigned loopback port. Flyway
applies V1–V8 through that JVM. It runs real HTTP requests for auth, account
opening, concurrent funding, idempotent funded transfer, balance and
statement reconciliation, and database integrity failures. No accounts or
journals are created in the main database. Both the temporary JVM and the
test container are cleaned up. The Docker image must already exist locally.

After acceptance, start the ordinary backend; from another terminal check
the installed local migration and permissions without writing data:

```powershell
node .\scripts\wjbank-funding-check.cjs local
```

The normal application remains loopback-only and uses its existing
persistent database. No frontend, real payments, credit product, savings
product, multi-currency funds or public deployment are activated by V8.
