# WJ BANK — Backup & Disaster Recovery (04.06-R4)

## Scope
Simulation only. This layer neither changes the UI nor deploys services, changes
the original V1–V18 migrations, or imports data into the main local database.
PostgreSQL 17 logical backup of the complete **bank** schema, including all tables,
constraints, functions, history and grants. Cluster roles are recreated from the
versioned init script with new random credentials. The archive deliberately
excludes cluster-wide settings, environment variables, TLS keys, or other databases.
A compatible versioned checkout and external secret custody are also required
for genuine recovery.

### Security/performance
- A single nice-priority pg_dump process uses the schema owner's existing role,
  read-only defaults, custom format, compression level 1 and a five-second
  initial lock-wait timeout. PostgreSQL produces a consistent online snapshot.
  The application need not stop for the manual backup. DDL can conflict; schedule
  away from migration windows and peaks. Read locks, I/O, CPU and a long-lived
  snapshot still have a cost; no "zero overhead" claim.
- Streaming AES-256-GCM (random 96-bit nonce, 128-bit tag), authenticated versioned
  header, memory-bounded stream, complete producer exit check, fsync, full
  authenticated read-back, and a same-directory atomic hard link with no
  overwrite. A failure removes the partial file. Requires a filesystem supporting
  hard links such as local NTFS/ext4. The header contains non-secret format,
  schema, time and backup ID; content including password hashes is encrypted.
- Key is a random 256-bit external file. No key, plaintext archive, or real backup
  is committed or uploaded by CI. Unix key files require mode 0600. Windows file
  mode is not an ACL; use a private restricted NTFS folder, encrypted disk and
  a secure independently managed copy. Never send keys or backups to chat/logs.
- Every restore authenticates before creating and again before interpreting an
  archive, stages plaintext only in a size-limited tmpfs inside a uniquely
  labeled disposable PostgreSQL container (network none; no host port or bind
  mounts), restores using new temporary local credentials, then destroys it.
  The helper never restores into an existing database. Max compressed plaintext
  payload is 256 MiB (local sandbox limit); target memory is capped at 768 MiB.
- The DB only runs in a sealed recovery rehearsal while loading pre-data/data
  and post-data in separate atomic transactions. Original financial rows
  are verified before proceeding. **Important:** historical created_xid is a
  cluster-local PostgreSQL transaction ID used to close journals. Logical
  restoration could reuse it in the new cluster. Before post-data installs
  immutability/validation triggers, the restore helper fences only this technical
  column to xid8 zero (never an actual assigned transaction ID). The source
  archive stays exact. No business row or financial amount changes; other
  columns, permissions and triggers are checked after restore. No trigger is
  disabled, and no database is exposed while incomplete. The recovered journal
  history rejects new postings and mutation. A new app-role transfer succeeds
  within a transaction with immediate constraints and rolls back. Never use
  bare pg_restore for promotion of this ledger without an equivalent XID fence.
- Restore SQL runs as the original migrator owner; CREATE on the disposable
  database is granted only for the pre-data/data transaction and then revoked.
  The app is never elevated. Function ACLs including PUBLIC and the original
  definition hashes are compared individually; failures print only schema
  object names and mismatch types, not function bodies or values.
- V9/V11/V15 have four CHECKs using BETWEEN nested in AND. PostgreSQL can
  flatten the Boolean expression on logical restore. Only the four identified by exact table and referenced column set can
  differ in their raw deparsed hash, and only when the canonical PostgreSQL
  definition and validation/deferral/inheritance flags match the independent
  original migration expressions in both source and restore. Actual catalog
  constraint names must match exactly across the snapshots; auto-generated
  multi-column CHECK names are discovered rather than guessed. Missing or
  ambiguous matches fail closed. The reference
  and four intentionally weakened negative variants are created in temporary
  tables inside the sealed recovery target and rolled back. Other objects
  (and missing/extra/changed predicates) remain exact-match, fail-closed.
- The drill compares table row counts/hashes (including original XIDs before
  fencing), effective runtime permissions, functions/constraints/indexes/triggers,
  exact financial values, and ledger balance. Hashes and customer rows are not
  printed. The main bank is fingerprinted before/after by the existing runner.
- CI retains the 04.05-R2 image and Trivy gates. It stops only the isolated
  candidate web/core after smoke/load, verifies the exact candidate tag and
  image labels, and restores using that same PostgreSQL image ID. CI exercises
  the encrypted restore of its own synthetic HTTP fixture before
  creating a candidate. Reports contain summaries only. Cryptographic corruption,
  wrong key, truncated files and a failed dump are tested even without Docker.

## Homologation
Keep Docker and the existing main local PostgreSQL running. Stop the local web
and Java servers. From project root:
```powershell
node .\scripts\wjbank-homologation.cjs recovery
```
This runs the existing models, Java tests, TypeScript and production builds,
the unchanged 04.03 real bounded load gate, then shuts down the **disposable**
source web and core to keep the synthetic fixture stable. It creates and restores
an encrypted backup with a disposable key, verifies the original data, proves
the recovered ledger and removes the rehearsal. Reports contain actual timings.
The RTO budget is 180 seconds for the local drill (from authentication through
SQL validation, excluding downloading infrastructure or disaster declaration).
The RPO monitoring objective is a verified backup no older than 24 hours;
the capture-start time gives an approximate snapshot age, not a guaranteed
maximum loss. Neither target is a production SLA. Existing data is not
backed up automatically by this homologation. The status is RECOVERY_PASS only
when the complete gate passes. Ordinary model mode includes crypto tests.

## Manual operational backup (explicit user action)
Choose storage outside the project, on a private NTFS/ext4 filesystem.
The following makes separate folders; place the recoverable copy of the key
and ciphertext in separate, access-controlled locations, not merely two folders
on the same device. Only generate a key once; keygen refuses overwriting.
```powershell
New-Item -ItemType Directory -Force "$HOME\WJ-BANK-KEYS","$HOME\WJ-BANK-BACKUPS" | Out-Null
node .\scripts\wjbank-recovery.cjs keygen "$HOME\WJ-BANK-KEYS\archive.backup.key"
node .\scripts\wjbank-recovery.cjs backup "$HOME\WJ-BANK-BACKUPS" "$HOME\WJ-BANK-KEYS\archive.backup.key"
node .\scripts\wjbank-recovery.cjs status "$HOME\WJ-BANK-BACKUPS" "$HOME\WJ-BANK-KEYS\archive.backup.key"
```
Run keygen only if the file doesn't exist. The main source is selected exclusively
by its known Compose labels, exact loopback binding, volume and PG17 image name;
no arbitrary DB URL accepted. Backup filenames are unique. The backup folder
lock rejects concurrent backups to the same location; if forcibly interrupted
and the lock remains, verify no backup process is running before removing the
lock. Never manually remove a live lock. A partial filename is not recoverable.
The manual restore-test does not compare to the live source (which can change
after capture); it authenticates the file and validates recovered contents and
DB boundaries. The test always destroys the target; never promotes it.
```powershell
$backup = Get-ChildItem "$HOME\WJ-BANK-BACKUPS" -Filter *.wjdr | Sort-Object LastWriteTime -Descending | Select-Object -First 1
node .\scripts\wjbank-recovery.cjs verify "$($backup.FullName)" "$HOME\WJ-BANK-KEYS\archive.backup.key"
node .\scripts\wjbank-recovery.cjs restore-test "$($backup.FullName)" "$HOME\WJ-BANK-KEYS\archive.backup.key"
```
Missing or invalid files fail closed. For manually restored real sandbox data
no new transaction is generated. The synthetic drill and CI additionally
exercise a rollback transfer. The report measures recovery time; manual
restore-test does not enforce a production RTO.

## Scheduling, retention and operations
- Configure Task Scheduler (or cron on a future host) to run the backup command
  every 12 hours under a restricted account with Docker access and private key
  access. Use absolute paths to node.exe/script, and set "do not start a new
  instance" if one is running. Do not store the key itself in task arguments.
  The status command checks **all** retained archives (up to 100) and rejects
  tampering or an age over 24 hours; run daily and alert on nonzero exit/missed
  execution. The scheduler is not installed by this phase. Do not allow routine
  Docker access to untrusted accounts.
- Suggested retention: 7 daily, 4 weekly, 12 monthly, subject to storage policy.
  Keep at least 3 copies, on 2 storage types, with 1 offsite and preferably
  immutable/offline; independently escrow the key and checkout. Verify copies
  regularly, and perform a quarterly timed restore rehearsal. Do not delete the
  only recoverable copy. Automated deletion and cloud replication are deliberately
  not enabled. Rotate keys by starting a separate backup folder with its own
  key; retain previous keys until the corresponding archives expire.
- On incident: isolate affected services, preserve original volumes and logs,
  select the latest known-good authenticated archive, use restore-test and
  review reconciliation/security/timings. Before actual promotion require a
  clean target plan, independent key custody, fresh role credentials, app
  configuration and Flyway checksum validation, TLS and session revocation,
  smoke/load acceptance, and explicit human approval. The current tool
  intentionally cannot promote or overwrite the original.
- Logical snapshots do not provide WAL archiving/PITR, physical replica,
  automated failover, cross-region storage, ransomware-resistant retention,
  or a production RTO/RPO guarantee. A future production deployment should use
  managed PITR/physical base backups and independently tested failover.
  Disk-full, network storage outage, catastrophic Docker host failure, and
  hardware loss require operational exercises beyond the isolated drill.
