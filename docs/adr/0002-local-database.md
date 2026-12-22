# ADR-0002 — Local PostgreSQL foundation and isolated journal
Status: Implemented in source; PostgreSQL execution must be homologated on the target workstation.
## Scope
PostgreSQL 17 on Docker Compose, dedicated project name, local loopback port 5548,
persistent volume. Spring Boot on port 8088 using the explicit local profile.
Three generated credentials, no committed passwords. The initial schema is empty.
The runtime role initially has CONNECT and schema USAGE only and no direct
table privileges. The migration role owns the bank schema. The administration
role is retained for local initialization and operations only.
In this local development profile, the application process receives Flyway
migration credentials as environment variables; a production deployment must
run migrations separately and never give migration credentials to the runtime.
Local database connections are not claimed to be production TLS.
## Invariants
- Exactly EUR; positive integer amounts for postings.
- Scoped foreign keys prevent cross-scope association.
- Atomic journal insert requires at least two distinct ledger accounts, equal
  debit and credit totals, and positive debit totals.
- A posting belongs to the transaction that creates its journal entry.
- Update/delete/truncate are rejected by database triggers under normal role
  permissions; privileged owners and superusers can still modify the database
  and are not part of this trust boundary.
- Unique (scope, operation key) is a persistence constraint only. Full request
  fingerprinting, authorization, concurrency-safe spend and idempotent command
  handling remain future phases.
- Demo expiry is modeled, but session expiry enforcement and cleanup are not
  implemented yet. No login, real IBAN, real payment rails, or exposed transfer API.
## Revision 02.1-R1
- V3 adds a deferred balance trigger to posting INSERT, including new postings
  after an early constraint check. It rejects pre-existing unbalanced entries
  instead of modifying them. V1 and V2 checksums are unchanged.
- The verification harness sends real SQL line breaks and exercises both the
  early-check regression and empty journals.
- The per-posting check favors correctness for small journals; batch-ledger
  throughput must be measured before any production-oriented optimization.

## Local verification
Start Docker Desktop, then from repository root:
```powershell
node .\scripts\wjbank-db.cjs configure
node .\scripts\wjbank-db.cjs up
node .\scripts\wjbank-db.cjs status
node .\scripts\wjbank-db.cjs test
node .\scripts\wjbank-db.cjs backend
```
In a second terminal at repository root, when backend health is UP:
```powershell
node .\scripts\wjbank-db.cjs verify
```
The endpoint binds to localhost:8088, PostgreSQL to localhost:5548.
Verify exercises role privileges, Flyway V1–V3, balanced journal, rejection
of imbalance, rejection of a cross-scope posting, rejection of journal mutation,
and verifies no fixture data remained. Each fixture transaction is rolled back.
```powershell
node .\scripts\wjbank-db.cjs down
```
The down command does not remove volumes. Initialization scripts apply only on
an empty data directory. Do not delete volumes or change credentials to recover an error.
