# Account workspace (03.6)

The account module is a dedicated read-only workspace for the existing authorized
dashboard snapshot, not a new account API. It uses the approved WJ design system,
including the theme, sidebar, locale provider and existing card surfaces.
The account reference is a WJ-SIM identifier and never claimed to be an IBAN.
Account creation and one-time synthetic funding retain the existing profile
dialog and authorized backend paths. Sending and receiving are unavailable in
the isolated demo or on an inactive account. All mutations retain expected-scope
and CSRF protections from the existing dialog. Refresh uses the existing
session-owned dashboard fetch; no new polling loop.

Cash flow (7/30/90 calendar days in UTC) is calculated from integer minor units
in the snapshot. The balance chart and cash flow use the same selected period.
The snapshot contains at most 50 movements; neither panel implies complete
historical coverage. No mock balances, fabricated transactions, or credit
products are merged with the account balance. The CSV contains the available
snapshot rows only, machine-readable decimals, UTC date, explicit simulated
flag, and canonical operation/transaction identifiers. Text fields are escaped
and formula-like content is neutralized. No customer ID or credentials are
included. Export and reference copy are disabled when values are hidden.

Acceptance:
- next typecheck, production build, and account-ui-check;
- user with no open account: open through existing dialog, show actual EUR
  account and available synthetic funding; no automatic grant;
- registered user: claim via existing explicit grant flow; verify balance and
  captured snapshot; no duplicate grant; click transfer and receive;
- demo user: check unavailable transfer controls; inspect account details,
  chart empty state or available history, manual refresh and CSV;
- hide values: hide amounts, reference, ID and proportional flow bar; disable
  export/copy; switch theme, role and locale with sidebar intact;
- mobile and desktop: no horizontal overflow, long reference wraps and can be
  copied when visible; all nine languages and Arabic RTL retained.
