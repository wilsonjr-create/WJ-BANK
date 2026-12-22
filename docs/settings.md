# WJ BANK — Settings (phase 03.18)

Settings stores an optional private fictional display name, locale, theme and sign-in balance masking per scope. No new identity documents or real personal details are collected. Device controls retain existing behavior; stored account preferences are applied after sign-in. A fresh scope inherits device language/theme and previously established visible-balance default, but balances remain masked while the preferences request is pending. Failure leaves them masked until the user explicitly reveals them or retries.

The preference record has an optimistic version. The API validates exact integer versions, locale/theme allowlists, Boolean privacy and display name limits. Stale concurrent saves return 409; unchanged saves do not increment the version or add an event. Profile/history are private, and export contains only preferences and the last 20 settings events (no credentials or session IDs).

## Access security

All settings operations use authenticated, CSRF-protected POSTs through the allowlisted scoped BFF. A registered customer may change password or explicitly revoke all sessions by re-authenticating with their current password. The server uses the established bcrypt cost-12 encoder; password material is never placed in the preferences or event tables. A credential epoch is incremented atomically using the authenticated scope, previous hash and expected epoch. The current session is cleared; a security-chain filter checks the DB epoch on subsequent requests by registered principals and rejects obsolete sessions. A request already authorized before revocation can still finish. Login now loads the epoch along with the hash.

Demo sessions may save preferences but may not change credentials or revoke registered sessions. The existing 30-minute identity expiry and process-local limiter are retained. Revocation is not a device inventory; there is no MFA, external notification provider, recovery email or production distributed session store in this local sandbox. The existing local HTTP cookie policy applies; production deployment requires TLS, secure cookies, shared rate limiting, external security review and operational controls.

Migration V17 is additive; cash, balances, transfers and journals are not changed. Settings audit events are append-only and runtime has no direct table access. The runtime uses scoped authorized functions. Isolated homologation creates a separate PostgreSQL container and Spring Boot process and always removes them; local verification checks schema and privileges only.
