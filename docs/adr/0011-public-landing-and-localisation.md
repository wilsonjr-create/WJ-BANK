# Public marketing landing and interface localisation (03.3)

## Decision
The approved Digital Life direction becomes a five-section responsive public
landing with native scroll snapping, photo assets, explicit simulation labels,
and access to existing sign-in, registration and demo flows. No changes to
Spring Boot, PostgreSQL, sessions, permissions, posting logic or upstream proxy.
Payment wallets are illustrative, not integrations. Public exchange values are
fixed demonstration data; authenticated exchange retains its existing ECB feed.

English (en-GB) is the deterministic server/default locale; a shared React
provider persists only the chosen locale in localStorage and updates lang/dir.
Nine locale choices use local flag assets from the installed flag-icons
dependency. Chinese is offered in simplified (China) and traditional (Taiwan)
writing, not as separate spoken languages. Arabic uses RTL. Identifiers and
currency codes remain canonical; locale-specific input digits are converted to
exact integer minor units without permitting grouping or exponential notation.
No translation API, dependency, tracker or real identity data is introduced.

## Verification
The model test checks the locale catalogue, formatting, decimal parsing,
existing ledger projections and registration models; the full local web check
also checks the public markup and existing HTTP integration. Manual acceptance
on desktop/mobile and native-language copy review remain required.
