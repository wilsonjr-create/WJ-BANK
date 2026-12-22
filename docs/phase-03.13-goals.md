# Phase 03.13 — Savings goals

Goals are simulation-only planning metadata, one per existing pocket. Pocket name and target are shared; savings derive from the existing liability ledger. Editing the goal target updates the pocket target in the same owner-locked transaction; both versions are checked. Goal metadata never posts financial entries. Archived goals remain persisted and can be restored as long as the source pocket is active.

Monthly planned amount is informational, never a debit instruction. Required contribution divides the remaining cents by the number of monthly intervals (rounded up; final partial interval can end at the deadline). Manual forecast starts one month after the current UTC date, uses calendar-clamped monthly dates and stops at 120 months. Status compares actual savings against a linear plan from initial savings to the target. The upcoming schedule reflects the real pocket scheduler and is not a guarantee. History groups actual immutable pocket movements by UTC day, selecting the most recent 90 calendar days, with cumulative balances including earlier movements.

Flyway V12 is additive. Runtime can only call authorized functions; authenticated APIs use existing session, CSRF and expected-scope BFF checks. No changes to former migrations, global CSS, themes or landing. Goal creation is keyed by pocket, optimistic versions prevent concurrent overwrites. A repeated identical create does not create another plan.

## Local validation

Run backend unit tests, frontend typecheck/build, then:
- node scripts/wjbank-goals-check.cjs (disposable PostgreSQL and Spring Boot instance)
- node scripts/wjbank-goals-check.cjs local (read-only local migration/privilege check)
- node scripts/wjbank-goals-ui-check.cjs (model and anonymous HTTP checks)

No real banking operations, credit, returns, or regulated services.
