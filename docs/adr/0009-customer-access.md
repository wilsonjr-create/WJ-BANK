# ADR 0009 — WJ customer access

Accepted for the local simulation. The WJ ID is a synthetic customer login,
not a national identity document, IBAN, payment reference or secret.
The web client generates 12 random decimal digits (WJ-0000-0000-0000 format)
using Web Crypto, before registering. The existing canonical username column,
unique constraint, session manager and password policy remain authoritative.
Existing aliases remain valid; no database migration or data reset is required.

Registration confirms the exact identifier before offering sign-in. Passwords
are not persisted by the UI. An uncertain registration response retains the
candidate identifier so the user can attempt login without blindly creating
another account. Authentication and account opening remain separate actions.

The authenticated dashboard snapshot adds the current registered principal's
canonical customerId; demo sessions return null. The BFF route and no-store
policy remain unchanged. The browser does not supply the snapshot identity.
Only the access/profile dialog gets new scoped CSS. Dashboard, exchange,
transfer dialog, financial ledger and account grants are unchanged.
