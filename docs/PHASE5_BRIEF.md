# Phase 5 build brief (shared by every phase 5 sub-agent)

Phase 5 is "Platform growth" (spec section 8): trials, subscriptions, plan limits, institution
billing, integrations and carefully scoped offline work. **No mobile app and no mobile API**: the
product owner decided to stay on the web for now. Spec outcome: "A school manages its TamDan
subscription independently from student tuition. A plan change preserves authorized data access and
export."

## Decisions made by the product owner
Plans are tiers by size (active students, campuses, modules). A new institution gets a 30-day trial
with everything on, then 14 grace days, then read-only until it chooses a plan. Reading and exporting
always work and nothing is deleted. TamDan issues an invoice; the operator records the payment.

## Read first
1. `docs/PHASE2_BRIEF.md` "Conventions" and "Tests and checks", `docs/PHASE3_BRIEF.md` "Database
   privileges", `docs/PHASE4_BRIEF.md` "Shared machine". They all apply, except that the dev server is
   not running and must not be started.
2. `db/migrations/0008_phase5_platform_growth.sql`: your tables, the privileges at the end, and the
   plan guard. If you need a schema change, ask for it in your report; don't edit a migration.
3. `src/server/access/context.ts`: `ctx.plan`, `moduleEnabled` (switched on), `moduleWritable`
   (switched on, in the plan, workspace not read-only).

## How the plan is enforced
`tenantTx()` tells the database what the plan allows; triggers refuse the rest with an AppError
(`error.planReadOnly`, `error.planModule`, …). Services need no plan checks of their own for writes.
Side effects of other work must not fail because of the plan: check `moduleWritable` and skip them.
In the interface, `ActionForm`/`SubmitButton`/`ActionButton` disable themselves; pass `always` for
actions that end access or opt out.

## Coordinator's files (don't edit unless your brief names them)
Migration 0008, `src/lib/{permissions,templates,billing}.ts`, `src/server/db/`, `src/server/access/`,
`src/server/nav.ts`, `src/components/{shell,ui,form,plan-lock}.tsx`,
`src/server/services/{subscriptions,platform-billing,platform,institutions}.ts`,
`src/server/dev/seed.ts`, `src/app/platform/**`, `src/app/w/[slug]/subscription/**`,
`messages/index.ts`, `messages/*/{core,subscription}.json`, `BUILD_STATUS.md`, `docs/`, existing tests.

## Milestones
| Milestone | Content | Owner |
|---|---|---|
| P5-0 | Tables, plan guard, shared interface parts | Coordinator |
| P5-1 | Trials, plans, limits, read-only state, plan pages | Coordinator |
| P5-2 | TamDan invoices, recorded payments, platform console | Coordinator |
| P5-3 | Integrations: read-only API, private calendar address, webhooks | Integrations agent |
| P5-4 | Offline attendance in the web app | Offline agent |
| P5-5 | Verification, languages, documentation | Coordinator |
