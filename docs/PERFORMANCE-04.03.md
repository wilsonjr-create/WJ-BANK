# WJ BANK | Performance engineering — 04.03

## Execution
Stop the normal application servers (ports 8088 and 3000); leave the local PostgreSQL compose service and Docker Desktop running. From the project root:

```powershell
node .\scripts\wjbank-homologation.cjs performance
```

The runner verifies the source manifest, fingerprints the original database in a read-only transaction, compiles the real Spring/Next production artifacts, creates and labels a disposable PostgreSQL 17 container, applies Flyway V1–V18, starts the owned loopback servers, performs bounded workloads, and removes only the owned stack. A repeat of the read-only main database fingerprint is mandatory. No new migration or normal application CSS, JS, API or security policy is changed. The ordinary full functional/security regression remains available with `full`; `model` runs offline contract checks.

## Workload and initial local budgets
| Scenario | Samples | Concurrency | p95 gate |
|---|---:|---:|---:|
| Warmup (not a latency gate) | 16 | 4 | — |
| Landing HTML | 32 | 8 | 2000 ms |
| Spring dashboard | 48 + 96 + 128 | 1, 8, 16 | 1500 ms |
| BFF dashboard | 48 + 96 + 128 | 1, 8, 16 | 2500 ms |
| Concurrent duplicate transfers | 128 | 16 | 5000 ms |
| Insufficient-funds race | 4 | 4 | 5000 ms |
| Mixed dashboard/statement | 192 | 16 | 2500 ms |

All stages require no unexpected HTTP or contract failures; p99 must be within twice the p95 gate. Requests have a bounded 25-second timeout, and there are hard caps of 8 clients, 16 parallel requests and 1400 HTTP calls. Closed-loop scheduling measures completed requests per elapsed wall-clock second; it is not an open-arrival-rate or sustained stress test. Each scope stays below API, statement and transfer rate limits by construction. No controls are disabled, no load-related whitelist is added, no automatic retries hide failures. The separate login probe expects exactly five rejected credentials and one 429 with Retry-After; it is not an unrestricted stress test. No live FX requests are made.

Four clients receive the authorized synthetic EUR 10,000 grant; 64 distinct transfers each get two concurrent deliveries, followed by four distinct debits competing for the same balance (three successes and one 409). Validate the transfer IDs, replay flags, EUR cent arithmetic, exactly 67 transfers/134 transfer journals/268 transfer postings, balanced postings, conservation of total funds, nonnegative balances, statement reconciliation, identity isolation, absent session, missing CSRF, and mismatched scope. No real user data is included in the load.

## Evidence
The main runner writes JSON and Markdown homologation reports; the benchmark writes separate `WJ-BANK-PERFORMANCE-*.json/.md` with stage counts, concurrency, throughput, p50/p95/p99/max, expected and unexpected rejections, status distribution, response bytes, initial/ending process and PostgreSQL resource snapshots, and an EXPLAIN ANALYZE/BUFFERS probe of the recent-journal index. Resource snapshots may be null if OS tooling does not return a measurement; they are not continuous sampling or a peak-CPU/peak-memory measurement. The plan is a small-fixture index probe, not the complete API query plan. No account references, credentials, cookies, CSRF tokens or payloads are written to the reports. Deadlocks during workload fail the gate. The outer `PERFORMANCE_PASS` is authoritative only with successful cleanup and unchanged main DB.

## Tuning policy
Existing journal ordering and posting indexes, consistent read-only dashboard transactions, credential revocation, transaction locking and limiter enforcement are preserved. This is a measurement and regression gate, not speculative query/cache/connection-pool tuning. Compare runs on the same machine after warmup, use actual measured plans and latency before proposing a targeted optimization, and re-run the functional/security checks after such a change. The budgets are conservative initial local engineering gates, not promised production SLOs. A staging environment with representative cardinality, longer endurance and browser/Core Web Vitals instrumentation is the next separate gate. This does not establish production capacity, regulatory compliance or real-money readiness.
