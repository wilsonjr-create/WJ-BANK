# ADR 0008 — Local web integration with the banking core

Status: implemented; local build, browser and HTTP acceptance pending.

## Visual contract

Retain the approved 01.18 palette, typography, brand, CSS, layout, responsive
breakpoints, ticker, card illustration and surface animations. Existing panels
now display persistent account data where backed by API. The debit-card
illustration, savings calculators, demo-only pockets and demo credit remain
visually present but are explicitly not issued products or ledger operations.
Recipient items come from transfer counterpart references. Name/alias
directory, external payments, real cards, credit, savings and investment
operations are not yet available. The transfer dialog requires a WJ-SIM
reference; no external IBAN is implied.

## Read model and client

- GET /api/v1/dashboard requires an active DEMO or REGISTERED identity and
  returns session, primary account (or null), up to 50 movements, funding
  eligibility and capture time. A read-only REPEATABLE READ transaction
  composes the existing authorized routines from one consistent snapshot.
  No new migration or direct table grants; V1–V8 remain unchanged.
- The frontend never uses a fixture as an operational cash balance or
  statement. Unauthenticated/unavailable data is not replaced by synthetic
  values. History is derived from observed journal movements and the
  snapshot balance, with no invented days before the oldest available
  movement. The 50-row bound limits coverage. Unsafe numeric values fail
  closed rather than being rounded; the UI supports exact minor units up
  to 10 trillion cents.
- Profile controls reuse existing native dialog styles for demo access,
  registration, login, logout, opening a primary account, claiming a
  one-time simulation grant and copying an own-account reference. Explicit
  demo entry opens an isolated demo account. Registered accounts start
  with zero and can explicitly claim the fixed fictitious grant.
- Transfer supports only registered accounts and exact WJ-SIM recipient
  references. The browser stores a pending operation's key and simulated
  amount/reference in sessionStorage for retry in the same tab if the
  response is uncertain. No credential, password, session cookie or CSRF
  token is persisted by client JavaScript. SessionStorage-disabled clients
  retain pending operations in memory only; check the ledger before
  attempting a fresh payment across tabs or devices.
- The UI refreshes from the server following mutations and when visible /
  focused, not through a fabricated or optimistic financial balance.

## BFF and local trust boundary

Next.js route handlers at /api/banking forward a fixed list of method/path
pairs to the local Spring Boot origin. Same-origin POST, local Host allowlist,
bounded bodies, opaque HttpOnly/SameSite cookie forwarding, CSRF token and
idempotency headers, no arbitrary query strings/destinations and no-store
responses. The expected-scope header is a stale-session guard, not an
authorization credential. For financial mutations the BFF verifies its
captured cookie resolves to the expected identity before forwarding that
same cookie. Spring Security and database routines still authorize every
operation. The endpoint is intentionally limited to localhost or 127.0.0.1,
not a public/mobile-LAN deployment. Production HTTPS, shared session
storage and other hardening are future work.

## Acceptance

With Docker running, restart the Spring backend so the dashboard endpoint
is available. Run frontend typecheck and production build before starting
Next.js on localhost:3000.

Run from the repository root:

```powershell
node .\scripts\wjbank-web-check.cjs
```

The script checks the exact-cent model, BFF same-origin guards, auth,
cookie/CSRF forwarding, identity mismatch, explicit account opening,
ledger-based zero balances, invalid grant input, insufficient funds and
logout. It creates only uniquely named registered fixtures with no
postings or funding, and cleans those fixtures after guarding against
financial records. Positive funded transfer HTTP acceptance was already
performed with the phase 02.3.3 disposable database; the user should now
validate the happy path through the browser using deliberately created
simulation accounts. Run acceptance in an otherwise idle local environment.
