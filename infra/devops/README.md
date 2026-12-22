# WJ BANK — CI/CD and repeatable infrastructure (04.05-R2)

This is an isolated **simulation** release-candidate environment, not a public
banking deployment. No dashboard, user flow, currency or financial migration was
changed. The original local development infrastructure remains available.

## Pipeline
* GitHub Actions validates pull requests and pushes to main; manual execution
  creates candidate archives (no registry publication or automatic deployment).
  Actions are pinned to commit SHA, checkout credentials are not persisted, and
  the job has read-only repository permissions.
* The existing npm lockfile must be committed; npm ci refuses mismatches.
  CI additionally runs npm audit with a HIGH threshold (including dev dependencies).
* Multi-stage builds execute Maven verify and Next typecheck/build. Runtime
  images contain only the application output and runtime dependencies.
* After passing the image scans, the gate runs a fresh PostgreSQL instance, applies V1–V18 with a dedicated
  migration job, verifies minimum privileges, and makes actual HTTP requests
  to the BFF, exercises concurrent idempotent transfer and reconciles the ledger.
* Before starting candidates, Trivy downloads its advisory database and scans all three exact image archives (core, frontend, PostgreSQL) for
  vulnerabilities and secrets without access to the Docker socket. Any detected
  secret, CRITICAL vulnerability, or HIGH issue with an available fix blocks
  the candidate. Unfixed HIGH issues stay visible in the sanitized report;
  no approval for a public deployment is implied. Scanner failures block release.
* Manual candidates retain exact image tar files (including PostgreSQL) and a manifest with source commit,
  image IDs, npm-lock digest, SHA-256 checksums and scan summary. No raw findings
  with secret values or fake-user credentials are uploaded. Version, advisory ID,
  scanner target and secret rule ID/path metadata aid remediation; matched secret
  values and code are never printed or stored in summary reports. Artifact expiration:
  seven days (test reports: fourteen). This is not signing or provenance attestation.

## Local validation
Keep Docker Desktop and the existing main local PostgreSQL running; stop local
Next and Java processes. Run from project root:
```powershell
node .\scripts\wjbank-homologation.cjs devops
```
The integrated runner checks existing model contracts, fingerprints the main DB,
builds the isolated images, scans them before runtime, runs the container smoke, then reruns the
unchanged phase 04.03 bounded performance gate in the original isolated environment.
No main database writes are permitted. The container smoke also measures 32 calls
at concurrency eight with a 2500 ms p95 budget. Local and container benchmarks
are not a production service-level guarantee.

For CI or an independent isolated environment (no main DB needed):
```sh
node scripts/wjbank-devops.cjs verify
```
First run needs network downloads (base images, Maven/npm dependencies, scanner DB),
Docker Compose v2 and sufficient disk/RAM. No local Maven required for this
standalone container command. If lockfile is absent, create it explicitly in
apps/web with npm install --package-lock-only --ignore-scripts, review and commit it.
Do not bypass failed scans, source guards or latency budgets.

## Infrastructure boundaries
Unique project/volume names; no main database mounts. Data network is internal,
and only an ephemeral port range 3400–3499 is published on host 127.0.0.1.
The BFF and core share a network namespace to retain the previously homologated
fixed loopback endpoint; the BFF has network reachability to the data network
but no DB credentials. The core listens only to loopback and never receives
migrator credentials. Runtime services run as non-root with dropped capabilities,
read-only filesystem, capped CPU and memory, and no-new-privileges. The official
PostgreSQL entrypoint owns its data initialization and drops to postgres.
Disposable credentials are generated at runtime in a temporary directory, mounted
as secrets, and never sent to image builds. Local Compose secret files are not
a production vault. Base images have versioned tags, not fully digest-locked
supply chain; exact built image IDs and candidate checksums support verification.

The stack is removed on normal completion or failure, including only its own
volume and two uniquely tagged application images (the shared PostgreSQL base is retained). The runner never prunes Docker. A forced
termination can leave its disposable stack behind; use the printed project name
and inspect compose labels before targeted cleanup. Never delete main volumes.

## Promotion / rollback
CI produces candidates only. For a future trusted target, retain a reviewed
candidate, verify the SHA-256 hashes before docker load, verify image IDs, and
run smoke in staging. Promotion requires explicit operator approval and an
environment-specific secret store, TLS, Secure cookies, domain/ingress policy,
backups and restore/recovery tests. The current loopback stack is not a production
target. Reverting image versions alone must not reverse database migrations:
a schema compatibility check and a tested backup/restore or forward fix are
required. No destructive down migration is provided.


## R1 — image remediation

The 04.05 real gate reported blocking findings in all three images; a PostgreSQL
secret indicator also needs reassessment. No vulnerability exception or secret
ignore list was added. R1 is a remediation candidate, not a certificate.

- Frontend uses the current Node.js 24 / Debian 13 builder with the existing
  lockfile, then copies standalone output into a supported Node.js 24 distroless
  Debian 13 runtime. No global npm/yarn package manager or shell in runtime.
  The read-only cache mount matches the non-root UID 65532.
- The Temurin Java 25 Ubuntu runtime installs available signed package upgrades
  on every candidate build. Java dependency corrections, if still required,
  must be scoped to the actual advisory and fixed version (report includes them).
- PostgreSQL candidate uses the current official PG17 Alpine base with signed
  stable Alpine package updates. The upstream entrypoint still drops privilege,
  using the small packaged su-exec rather than the bundled Go gosu executable.
  Build asserts that it really changes UID; runtime checks actual PID 1 UID.
  This removes a binary, not a finding from the scan. The entire resulting image
  is scanned with vulnerability and secret scanners enabled, with strict gating.
  The original Debian postgres:17 main image, local environment, volume and
  all V1–V18 migrations are untouched. **Never reuse the main data volume**
  with the Alpine image: OS/libc/collation and UID compatibility require a
  separate migration plan. Candidate DBs always initialize from scratch.
- Every rebuild pulls current tags and re-executes the OS update layer via a
  unique non-secret build argument. The exact image identity, lock SHA and
  report are recorded. Versioned tags are still mutable; pinning verified
  digests and signing releases remain separate production requirements.

The severity policy is unchanged: zero secret indicators, zero CRITICAL and
zero fixable HIGH; unfixed HIGH remain visible. If a new report still blocks
release, remediation continues based on actual package/installed/fixed versions.
The original 04.06 installer was created before this checkpoint; do not apply
it over R1. A compatible recovery installer will be prepared after R1 passes.


## R2 — remove the inherited gosu binary from the distributed image

The actual R1 scan confirmed that all 30 remaining blocking findings target
`usr/local/bin/gosu`, Go stdlib v1.24.6, despite replacing the runtime path.
Both application images returned zero HIGH, CRITICAL or secret indicators, and
the PostgreSQL secret indicator disappeared. R2 removes the binary in the
preparation stage, changes only the upstream privilege-drop call sites to
Alpine's packaged su-exec, then copies the entire patched root filesystem into
a new final stage. Unlike retaining an inherited layer containing the old
executable, this changes what is actually distributed. It does not remove the
apk inventory, OS marker, licenses or other runtime files. The final stage
checks binary absence, apk inventory and real privilege drop, and explicitly
restores PostgreSQL 17's entrypoint, volume, locale and fast-shutdown signal.
The gate verifies the layer count and image metadata, requires a real Alpine
package inventory in the complete scan, and retains all vulnerability and
secret thresholds without exclusions. It then runs the same runtime smoke and
performance gate. The final image is a custom candidate, not the upstream
official image. Mutable base tags are recorded but not pinned by digest yet.

Main PostgreSQL image and volume remain unchanged. Do not use the older 04.06
installer over R2; a rebased recovery installer will follow after verification.
