# WJ BANK — 04.02 Security hardening

This phase keeps WJ BANK a **local, fictional EUR banking simulation**.
It does not make the system suitable for production banking.

## Changes

- V18 introduces PostgreSQL-backed admission counters for registration,
  login, demo creation and CSRF bootstrap. Global and per-identifier
  login limits are atomic and survive JVM restart. No fallback to RAM
  when the database is unavailable. The 60-second window starts with the
  first admitted attempt; old pseudonymous alias digests are pruned.
- Passwords remain bcrypt cost 12. A valid but absent login still performs
  a dummy bcrypt check. Auth events record only type, timestamp, ID and
  successful scope UUID; rejected events have no scope UUID. No raw alias,
  password, password hash, token, cookie, IP or request body in events.
  Alias rate keys are SHA-256 pseudonyms, not anonymous data. Audit is
  append-only in this sandbox and requires a production retention policy.
- Central expiry, disabled-scope and credential-epoch checks at the API
  boundary. The preexisting CSRF bootstrap stays available to permit
  clients to renew their token; protected operations are still denied.
  In-flight requests admitted before revocation may finish.
- Runtime can call only authorized database functions, with no direct
  bank-table grants. Security-definer search paths are pinned and PUBLIC
  execution revoked. The migrator remains privileged over its own schema.
- Loopback only frontend and backend; host/origin, Fetch Metadata, JSON
  UTF-8, content encoding and real request length are checked at both
  browser BFF and direct HTTP API. BFF caps body reading to 5 seconds.
  Backend limits parser complexity and rejects duplicate keys/trailing
  documents; existing server-derived ownership contracts remain.
- Nonce CSP on dynamic page rendering, frame denial, nosniff, restrictive
  referrer and browser permissions. No unsafe-inline/unsafe-eval for
  production scripts. Inline **styles** remain permitted: live CSS
  chart progress bars rely on them. Dev only retains unsafe-eval for
  the Next.js tooling. CSP requires per-request HTML rendering; no
  shared page cache. The front-end payload, colours and navigation
  are otherwise unchanged.
- Session cookies forwarded only in canonical path/HttpOnly/SameSite
  Strict form. Secure and HSTS are deliberately not asserted on local HTTP.

## Apply and verify

1. Stop ordinary frontend/backend but keep local Docker PostgreSQL active.
2. Apply the guarded 04.02 installer. Start the ordinary backend once
   using `node scripts/wjbank-db.cjs backend`; ensure Flyway V18 succeeded
   and Actuator is UP, then stop it with Ctrl+C. This applies the additive
   security migration to the established local database.
3. Run `node scripts/wjbank-homologation.cjs full` from project root with
   ports 8088 and 3000 free. The suite builds and starts its own temporary
   stack, verifies prior functionality and the new security checks. When
   resetting admission windows between legacy suites, it only uses the
   disposable container's validated identity. Durable audit and the
   rate window are checked across an actual JVM restart. The ordinary
   database is read only during tests.
4. Review both local reports. Start ordinary servers afterwards and
   manually inspect page hydration on desktop/mobile viewport, dark/light,
   interactions and dev console CSP errors.

## Remaining production gates

No real network or card integration; no claim of PCI DSS, PSD2, GDPR or
other compliance. Before public deployment: TLS and Secure cookies,
production origin and proxy trust configuration, MFA/passkeys, distributed
session management, perimeter limiting/DDoS mitigation, secret rotation,
central audit export with retention and alerts, independent penetration
testing, verified dependency/SBOM and vulnerability scanning, backups
and disaster recovery. Do not expose the local profile on the internet.
