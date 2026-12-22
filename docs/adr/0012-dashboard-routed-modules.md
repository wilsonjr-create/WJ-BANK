# Dashboard: independent routes and shared authenticated layout (03.5)

## Decision
The public landing stays at / and is unchanged visually. An authenticated session
redirects to /dashboard. Account, debit cards, credit, transfers, recipients,
statement, pockets, goals, spending, exchange, investments, benefits, settings
use independent App Router pages under that path. Sidebar links use Next Link
and reflect the actual URL. Unknown modules are not generated.
The authenticated dashboard layout owns the session fetch and common chrome.
It fails closed during loading, offline and unauthenticated states. Pages use
the same decoded snapshot and never contain private data in their static output.
Server-side authorization continues to be enforced by the existing Spring Boot
API and proxy; the client gate is a presentation guard, not a security boundary.

The keyed identity scope owns balance visibility, simulated credit use and
pockets across navigation. Those simulated values remain tab-memory state,
not actual account funds or persistent ledger records. Statement and
calculator inputs are page-local. The overview retains the summary and now
links to the dedicated pages. Investment functionality is not invented;
the page announces the existing future implementation. Actual transfers
still use the already validated transfer dialog with CSRF, expected scope and
idempotency key. Landing artwork, locale catalogue, API and database unchanged.

## Verification
Run typecheck and production build. With frontend and existing backend running:
- node scripts/wjbank-landing-check.cjs (HTTP, no database writes)
- node scripts/wjbank-navigation-check.cjs (route model, anonymous HTML and API)
- node scripts/wjbank-web-check.cjs (existing local integration check).

Browser acceptance:
1. Open / in a fresh private window. Check five scenes, native snap, payment
   simulation label, FX arrow/hover, flags, all locales and Arabic RTL.
2. Try demo; confirm URL /dashboard and correct demo balance. Navigate all
   sidebar pages; confirm distinct URLs, active tab, back/forward and refresh.
3. Toggle language/theme and hide balance, switch pages; preferences remain
   while navigating. Simulate a pocket deposit and credit purchase, switch
   away and back; state remains in this scope without affecting account balance.
4. Open a registered account, check statement and recipient list, open a
   transfer dialog. Do not submit a real test transfer unless using an
   authorized synthetic test account. Logout and paste /dashboard/statement
   into the address bar; guest should return to public landing. Confirm a
   different scope has its own local demo state.
5. Check mobile drawer, close-on-navigation and no horizontal overflow.
