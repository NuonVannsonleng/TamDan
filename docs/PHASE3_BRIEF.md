# Phase 3 build brief (shared by every phase 3 sub-agent)

Phases 1 and 2 are finished and pushed. Phase 3 is "Workforce and finance" (spec section 8).
Spec outcome: "HR approves leave and arranges cover. A cashier records a partial payment and issues
a receipt showing the remaining balance."

Spec rules that bind this phase:
- "Keep money in exact decimal or minor-unit amounts with an explicit currency."
- "Preserve issued transactions with linked adjustments."
- "Keep payroll and tax rules configurable for qualified local review. Never invent a country's
  grading scale, payroll formula or required fields."
- HR and finance permissions are separate from directors. The finance officer sees only "student
  details needed for billing". HR has "no automatic grade or student record access".
- No live payments. TamDan records money received elsewhere; it never moves money, and no screen
  may suggest that it does. There is no "Pay now" button.

## Read first
1. `docs/PHASE2_BRIEF.md`, sections "Conventions" and "Tests and checks": they all still apply
   (Zod + AppErrors with message keys, `ctxTx`, `audit`, `run()`, `getWorkspace`, shared UI
   components, 360 px, one h1, labelled inputs, no hard-coded English, a Khmer draft for every key).
2. `db/migrations/0005_phase3_workforce_finance.sql`: every table you need, with comments.
3. `src/lib/money.ts` and `src/server/services/finance-core.ts` (finance agents).
4. A phase 2 example of a full workflow: `src/server/services/registration.ts` and its pages.

## Already done by the coordinator (don't edit; ask in your report)
Migration 0005, `src/lib/permissions.ts`, `src/lib/templates.ts`, `src/lib/money.ts`,
`src/server/access/context.ts`, `src/server/services/finance-core.ts`, `src/server/nav.ts`,
`src/components/shell.tsx`, `src/server/dev/seed.ts`, `messages/index.ts`, `messages/*/core.json`,
`BUILD_STATUS.md`, `docs/`, existing tests.
- Permissions: `leave.manage`, `cover.manage` (HR **and** director), `staffAttendance.manage`,
  `contracts.manage`, `payroll.manage`, `finance.view`, `fees.manage`, `payments.record`,
  `payments.reverse`, `payments.reconcile`. The owner holds all of them.
- Modules (off by default): `leave`, `staffAttendance`, `contracts`, `payroll`, `fees`. Every
  service function starts with `assertModule(ctx, ...)`. In tests, switch a module on with
  `update institutions set modules = modules || '{"fees": true}'` through `systemQuery`, then
  rebuild the context.
- `ctx.isEmployee`: has a current employee record here, whatever their roles. Use it for self-service.
- `ctx.guardianOf[].canViewFees`, and `feeAccess()` in finance-core.
- `bigint` columns arrive as JavaScript numbers. `sum(bigint)` returns `numeric`, which arrives as
  text: always cast it, `sum(x)::bigint`. `numeric` columns (days, hours, units) arrive as text.

## Database privileges (important)
The workspace role can't UPDATE or DELETE issued records; the end of migration 0005 lists the
columns that may change. Design around this instead of working around it: never use `systemQuery`
or `systemTx` in a service to get past a "permission denied".

## Money rules
- Amounts are integers in minor units from the form boundary to the database. Parse with
  `parseMoney` (null = show a field error), show with `formatMoney`, prefill and export with
  `minorToDecimal` plus a separate currency column. Never use `parseFloat`, `toFixed` or `*`/`/`
  on money: use `percentOf`, `mulDiv`, `splitByShares`, `sumMinor`.
- Never add amounts in different currencies. Totals are listed per currency.
- Every action that writes money takes a `requestKey` generated once per opened form, so a double
  tap or a retry after a lost response returns the first result instead of writing twice. Compare
  the stored record with the retried input; the same key with different input is a conflict.
- Lock with `lockInvoices` before reading a balance you are about to act on.

## Privacy
- Leave reasons, HR notes, pay and contract terms: only the person themselves and the matching
  manage permission. Not directors, not supervisors, not colleagues. A director arranging cover
  learns that someone is away and when, never the leave type or the reason.
- Audit details hold ids, field names, document numbers and statuses only. No names, reasons,
  notes, salaries or amounts.
- Records outside the caller's scope are "not found".

## Separation of duties
Nobody decides their own leave, approves a payroll run they prepared or submitted, or awards
themselves anything. Say so in a clear message when someone tries.

## Shared machine
- Four agents work in the same folder at the same time. Touch only your own files. If
  `npx tsc --noEmit` reports errors in files you don't own, ignore them and say so in your report.
- Run your own tests with `node scripts/test.mjs run tests/<file>`; tests use an in-memory database.
- The coordinator owns the dev server on port 3000. Don't stop it, don't start another one on the
  same database, and don't run `db:*` scripts.
- Don't commit, push, stash, reset or check out anything in git.

## Demo seed
Export `async function seed<Area>(tx, ids)` from your own `src/server/dev/seed-<area>.ts`, as
phase 2 did (`src/server/dev/seed-gradebook.ts`). Synthetic data only; amounts and allowances are
examples and are labelled "example" where a reader could take them for a rule. State exactly which
ids it needs. Don't edit `seed.ts`.

## Final report (keep it short)
Files created or changed, routes, menu entries wanted (route, label key, icon, who sees it), seed
signature, schema changes wanted, test counts, and anything not finished, not verified or decided
differently from the brief.
