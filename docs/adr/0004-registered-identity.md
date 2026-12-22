# ADR-0004 — Permanent synthetic registered identities

Status: local implementation; acceptance on the target workstation.

The registered identity is created atomically with a unique permanent
REGISTERED banking scope. A username is an ASCII alias (not an email or
real banking identifier). The password must have at least 12 code points
and at most 72 UTF-8 bytes. Spring Security bcrypt cost 12 is used with a
random salt per hash; no plaintext or hash is returned. Benchmark the work
factor on the deployment hardware before public use. A missing valid-format
username still triggers a bcrypt verification against a dummy hash.

The migration adds only a restricted identity table and narrow
SECURITY DEFINER functions. The app cannot read or modify identity or ledger
tables directly. The app can call the credential lookup function, so a
compromised application process remains inside the credential trust boundary.

Authentication establishes a server-side session with absolute 30-minute
expiry. Registered scope IDs persist across logout and subsequent login.
Demo sessions remain separate; an active identity must log out before switching.
CSRF protection applies to all POST operations. Default form/basic login remain
disabled; all financial endpoints remain denied.

A bounded in-memory rate limiter restricts valid-format login requests per
username and globally and registration globally. This is suitable only for
local acceptance: distributed sessions, distributed rate limiting, abuse
controls, credential recovery/MFA, auditing, session revocation and HTTPS
deployment are future increments. No real money, credentials or KYC should
be used with this prototype.

The acceptance script creates two random synthetic users, checks SQL privileges,
hash format, session behavior, and rate limiting, and deletes only the exact
test identities with empty scopes. An interrupted script can leave synthetic
test identities behind. The script must never delete financial records.
