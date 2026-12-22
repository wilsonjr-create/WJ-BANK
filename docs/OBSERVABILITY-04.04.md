# WJ BANK — Observability & monitoring (04.04)

Local simulation only. No cloud or external telemetry, no bank frontend edits and no database migration. The ordinary backend runs exactly the existing local profile; dedicated monitoring is explicitly enabled by the monitoring launcher. The authenticated local Actuator Prometheus endpoint is never forwarded by the BFF. Key access is independent of banking sessions, accepts only loopback GET with exactly one 256-bit secret header, and denies browser origin, cookies, query parameters and absent/incorrect secrets. Keep the normal Spring HTTP/CSRF/authentication/ledger/rate limits active.

## Architecture

Local Spring Boot supplies bounded Micrometer RED metrics by fixed route group, GET/POST/OTHER and bounded status; JVM, CPU, pool metrics use standard binders. No URLs, user IDs, balances, request bodies or passwords become labels. A host Node collector probes local Next HTTP/health, reads protected Spring exposition and reads aggregate PostgreSQL statistics using the existing restricted runtime role in a read-only transaction. It emits structured JSON operational status only, never body data or credentials. The opt-in Spring profile formats existing console log events as ECS JSON; it does not enable request/body or SQL logging. The collector atomically writes an allowlisted snapshot to a dedicated local directory every ~30 seconds; the Node exporter textfile collector imports it into Prometheus. This deliberately avoids Docker-to-host listener exposure or mounting the Docker socket into a container.

Prometheus and node exporter remain exclusively on the internal telemetry network. Grafana also joins a dedicated bridge for Docker Desktop local ingress, with no bank-network attachment. The bridge allows ordinary container egress, so it is not an air-gapped Grafana; analytics/update reporting is disabled and the datasource proxy is restricted to Prometheus. The only published port is Grafana HTTP, explicitly bound to 127.0.0.1:3300 (isolated tests allocate a port within 3310–3399). Actual Docker engine bindings and network membership are checked before readiness tests; empty, wildcard, additional or incorrect bindings fail closed. Grafana requires generated credentials; no sign-up or anonymous access. All three services retain their pinned images and CPU/memory limits. Prometheus retains up to 7 days and roughly 512 MB of TSDB blocks (not a hard total-volume quota). Dashboard contains 16 panels. Nine Prometheus rules cover stale snapshots, unavailable API/DB/web, server error ratio, p95 latency, pool pressure, deadlocks and rate-limit pressure. The alerts are evaluated locally and shown in the dashboard; external paging/email/Alertmanager is not configured.

## Homologation

Stop existing application servers before this command, keep Docker Desktop and the existing local PostgreSQL running:

```powershell
node .\scripts\wjbank-homologation.cjs observability
```

The runner validates the source manifest, tests Java and TypeScript, builds both real applications, fingerprints the existing database read-only before and after, starts a labeled disposable database and local Spring/Next, enables the dedicated metrics key, validates the access boundary, then starts a unique disposable monitoring project with a dynamically allocated loopback Grafana port. First execution downloads pinned Docker images, which can take minutes. Tests Prometheus rule syntax, alert transition, fresh metric ingestion, Grafana authentication/dashboard provisioning and datasource querying. It reruns the original 04.03 performance gate with instrumentation and collector active, and checks that actual transfer metrics reach Prometheus. Only disposable containers/volumes are removed. Expect OBSERVABILITY_PASS only if every planned step passes. Run `full` separately for the previous complete regression with monitoring disabled.

## Persistent local operations

After the isolated check passes, initialize local secrets once and start the monitoring project:

```powershell
node .\scripts\wjbank-monitoring.cjs configure
node .\scripts\wjbank-monitoring.cjs up
```

Start the monitored backend in a new PowerShell terminal:

```powershell
node .\scripts\wjbank-monitoring.cjs backend
```

Start the normal web app in another terminal (from the project root):

```powershell
cd apps/web
npm.cmd run build
npm.cmd run start
```

Start the collector in a third terminal (project root):

```powershell
node .\scripts\wjbank-monitoring.cjs collect
```

Grafana: http://127.0.0.1:3300, user `wjbank-ops`. View the generated password only in your own terminal:

```powershell
Get-Content .\infra\monitoring\.local\grafana-password
```

Never share the password, metrics token, local secret directory or snapshot. Docker administrators and the local machine owner are trusted in this local setup. The local secrets directory is ignored by Git; keep its host OS permissions restricted. Grafana credentials initialize its stored volume; changing the file alone will not reset an existing Grafana password. Use authenticated Grafana password management when rotating it.

```powershell
node .\scripts\wjbank-monitoring.cjs status
node .\scripts\wjbank-monitoring.cjs verify
node .\scripts\wjbank-monitoring.cjs down
```

Stop the collector/backend/web with Ctrl+C when finished; down preserves Grafana/Prometheus volumes. Never use down -v on the persistent project unless intentionally deleting monitoring history. If the collector stops, data can be stale; the freshness panel and alert indicate this rather than assuming healthy. The last HTTP state and other series can remain visible until the next successful scrape. The snapshot can contain only numeric operational metrics and fixed labels; raw actuator response is never persisted.

## Performance and security limits

The banking timer is opt-in, bounded by fixed route/method/status combinations and explicit latency buckets. Snapshot size, label count, scrape time, sample count, CPU/memory caps and retention are bounded. Collection failure is isolated from the request path, but local resource contention is still possible; the live 04.03 gate is the acceptance test, not proof of zero overhead. The SLO/alert thresholds are initial local engineering values, not promises of production capacity. HTTP p95 is a histogram estimate; the original load report provides measured client-side p95/p99. The collector does not perform financial operations. No SQL statement text, identifiers, or request content are collected. No external notifications, distributed tracing, central log store, production TLS or real-money certification are included. Production operations require a separate secure deployment design and dependency scanning.
