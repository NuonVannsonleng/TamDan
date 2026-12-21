# Phase 2 build brief (shared by every phase 2 sub-agent)

TamDan phase 1 (workspace, people, academics, attendance, portals, reports) is finished and pushed.
Phase 2 is "Learning and academic progress" (spec section 8). Spec outcome:
"A teacher enters results, a reviewer approves them and the learner sees only published results.
A registrar advances a cohort without losing history."
Spec rule: "Each new module needs permissions, migrations, a complete workflow, auditing where
sensitive and tests. Institutions can turn modules on individually." Never invent a country's
grading scale or required fields.

## Already done by the coordinator (do not edit these files; ask the coordinator for changes)
- `db/migrations/0004_phase2_learning.sql`: all phase 2 tables. Read it first. If you need a schema
  change, do not edit 0004: describe the change in your final report; the coordinator writes 0005.
- `src/lib/permissions.ts`: new permissions `grading.manage`, `grades.enter` (teacher/director;
  assigned sections only, use `ctx.teachingSectionIds`), `grades.view`, `grades.review`,
  `progression.manage`, `registration.manage`, `admissions.view`, `admissions.manage`.
- `src/lib/templates.ts`: modules `gradebook`, `assignments`, `progression`, `registration`,
  `competencies`, `admissions`, plus `MODULE_REQUIRES`. Use `assertModule(ctx, "...")` in every service.
- `src/server/access/context.ts`: `moduleEnabled` honours dependencies; guardians have
  `guardianOf[].canViewResults`.
- `src/lib/grading.ts`: shared arithmetic (`weightedPercent`, `bandFor`, `isPass`, `gpa`,
  `sumCredits`, `bandProblems`, `round2`). Use it; never re-implement grade maths.
- `src/server/nav.ts`, `src/server/dev/seed.ts`, `BUILD_STATUS.md`, `messages/index.ts`,
  `messages/*/core.json`: coordinator only. Report the menu entries you want (route, label key,
  who sees it) in your final report; nav labels `nav.gradebook`, `nav.reviewQueue`,
  `nav.gradingSchemes`, `nav.assignments`, `nav.myResults`, `nav.competencies`,
  `nav.registration`, `nav.progression`, `nav.admissions`, `nav.myApplications` already exist.

## Conventions (follow the existing code; read a phase 1 example before writing)
- Services live in `src/server/services/*.ts` and take `ctx: WorkspaceCtx` first. Validate input
  with Zod; throw `invalid(zodFields(...))`, `forbidden()`, `notFound()`, `conflict` AppErrors with
  i18n message keys (see `src/server/errors.ts`). Run SQL through `ctxTx(ctx, tx => ...)` so RLS
  applies. Use `one`/`many` from `src/server/db`. Record sensitive changes with `audit(...)`
  (`src/server/services/audit.ts`). Examples: `attendance.ts` (optimistic `version`, idempotent
  submit keys, corrections that keep the original), `students.ts`, `announcements.ts`.
- Server actions in a route's `actions.ts`, wrapped with `run()` from `src/server/action.ts`, using
  `actionWorkspace(slug)`. Pages use `getWorkspace(slug)` and `getT()`; client components use
  `useT()`. Reuse `src/components/ui.tsx` and `src/components/form.tsx` (ActionForm, fields,
  SubmitButton) and the look of existing pages (e.g. `attendance/`, `students/`).
- Next.js 16 App Router: `params` and `searchParams` are Promises. Read `AGENTS.md`.
- Access: every page and action re-checks permission, module and scope on the server. A user
  outside scope gets `notFound()` (pages) or `forbidden` (actions); never reveal other
  institutions' or other learners' records. Teachers only touch sections in
  `ctx.teachingSectionIds`. Campus-scoped staff use `campusScope`/`assertCampus`. Students see only
  their own records (`ctx.personId`, `ctx.isStudent`); guardians only learners in `ctx.guardianOf`
  with the relevant flag.
- All interface text goes in your own message files `messages/en/<area>.json` and
  `messages/km/<area>.json` (top-level key = your area, e.g. `{"gradebook": {...}}`). Write
  English first, then a Khmer draft for every key (keep the `_meta` note: machine-drafted, needs
  native review). No hard-coded English in TSX.
- Mobile first: pages must work at 360 px wide (no sideways scrolling, tap targets ≥ 40 px),
  semantic headings (one h1), labelled inputs. Printable pages use the `no-print` class on controls.
- Money is not involved in phase 2. Use synthetic data only. Never log personal records.
- Dates are strings (`YYYY-MM-DD`); `ctx.today` is the institution's local date.

## Tests and checks (required before you report done)
- Add Vitest tests in `tests/<area>.test.ts` using `tests/helpers.ts` (freshDb, makeUser,
  makeInstitution, ctxFor, expectCode). Cover the workflow, permission denials, cross-institution
  isolation (a second institution's ids must fail) and module-off denial.
- Run `npx tsc --noEmit` (must be clean) and `npm test` (always via npm: the wrapper fixes a
  Windows drive-letter issue). Run your own file with `node scripts/test.mjs run tests/<file>`.
- Provide a demo seed function in your own file `src/server/dev/seed-<area>.ts` exporting
  `async function seed<Area>(tx: Queryable, ids: {...})` that adds clearly synthetic phase 2 data to
  the existing demo institutions (read `src/server/dev/seed.ts` to see what exists; do not edit
  it). State in your report exactly what ids it needs; the coordinator wires it in.
- The dev server is already running at http://localhost:3000 (coordinator owns it; do not stop or
  restart it, and do not run `db:seed`/`db:reset`: the PGlite file is locked by the server). If you
  check pages in a browser, open your own new tab and close it afterwards.
- Do not commit or push; the coordinator integrates, verifies and pushes each milestone.

## File ownership
Only create or edit files listed in your own brief. If you must touch another file (for example,
to add a link on an existing page), keep the edit minimal and list it in your report.

## Final report (keep it short)
Files created or changed, routes, menu entries wanted, seed function signature, schema changes
wanted (if any), test results (counts), anything not finished or not verified.
