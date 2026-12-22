# ADR 0010 — Public entry

The root web route shows the public WJ BANK entry until a server-confirmed
snapshot is available. Its login, signup and demo actions reuse the existing
WJ ID access flow. Once authenticated, the original dashboard renders. Logout,
expiry, or inability to confirm a session unmounts account UI; changing scope
also remounts the dashboard, discarding account-local presentation state.

The access page is responsive and uses the existing theme tokens and logo.
It has no new authentication endpoint, backend change, data migration or
new third-party dependency. The card visual is an explicitly simulated
illustration. UI gating is presentation only: the BFF and core authorization
remain the authoritative security boundary.
