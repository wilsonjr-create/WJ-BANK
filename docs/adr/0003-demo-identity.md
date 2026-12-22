# ADR-0003 — Isolated local demo identity

Status: implementation for local acceptance, no production exposure.

An anonymous browser first requests a CSRF token, then explicitly opens a
demo session. Spring Security maintains an opaque server-managed servlet
session. The database generates a different UUID and a 30-minute absolute
expiry for every new demo. The application role can execute only the narrow
scope-provisioning function; no financial-table grants are added. A repeated
request on an active session returns the same scope.

The cookie is HttpOnly, SameSite Strict, scoped to path / and kept in a
server-side session; its identifier is rotated at authentication. The CSRF
token is rotated on login and logout. Only local loopback HTTP is supported:
Secure=false is strictly local, not a production cookie policy. No CORS access,
default login, registered users, password storage, transfer API, or account
onboarding is introduced. All other routes are denied by default.

Servlet sessions are in-memory in this increment. A backend restart
invalidates them; multi-instance deployments need a shared session store
and centralized expiry, rate limiting, abuse prevention and revocation
before being exposed. Expired scopes may remain as synthetic data until
a separately designed retention process. Do not expose a demo provisioner
to public traffic before abuse controls. The frontend remains unchanged.

## Acceptance

Start the local backend with the existing wjbank-db.cjs helper and run
scripts/wjbank-identity-check.cjs in a second terminal. It tests two
independent cookie jars, CSRF rejection, rotation, scope isolation and logout.
Only scopes created by this test are cleaned up; all source fixtures are
synthetic. If interrupted before cleanup, an empty demo scope can remain
until retention is implemented.
