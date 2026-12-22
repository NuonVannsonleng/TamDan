# Phase 4 build brief (shared by every phase 4 sub-agent)

Phases 1 to 3 are finished and pushed. Phase 4 is "Campus services and communication" (spec
section 8): library loans, inventory, transport, dormitories, events, certificates, help requests,
email and opt-in messaging. Spec outcome:
"A school enables only the services it uses. Delivery failures are visible and retries do not
duplicate messages."

## Read first
1. `docs/PHASE2_BRIEF.md`, sections "Conventions" and "Tests and checks", and `docs/PHASE3_BRIEF.md`,
   sections "Database privileges" and "Shared machine". They all still apply (Zod + AppErrors with
   message keys, `ctxTx`, `audit`, `run()`, `getWorkspace`, shared UI components, 360 px, one h1,
   labelled inputs, no hard-coded English, a Khmer draft for every key).
2. `db/migrations/0006_phase4_campus_services.sql`: your tables, with comments, and the privileges at
   the end. Many records are append-only or change only in named columns. Design around that; never
   use `systemQuery`/`systemTx` in a service to get past "permission denied".
3. One full workflow as an example: `src/server/services/cover.ts` or `registration.ts` with its pages.

## Already done by the coordinator (don't edit; ask in your report)
Migration 0006, `src/lib/permissions.ts`, `src/lib/templates.ts`, `src/server/access/context.ts`,
`src/server/nav.ts`, `src/components/{shell,ui,form,person-picker}.tsx`,
`src/server/services/{messaging-core,service-people,announcements,finance-core}.ts`,
`src/server/{deliver,worker}.ts`, `src/server/dev/seed.ts`, `messages/index.ts`,
`messages/*/core.json`, `BUILD_STATUS.md`, `docs/`, existing tests.

- Permissions: `library.manage`, `inventory.manage`, `transport.manage`, `dormitory.manage`,
  `events.manage`, `certificates.manage`, `help.manage`, `messaging.manage`. Owner and director hold
  all; `librarian` has library; `services_officer` has inventory, transport, dormitory, events and
  help; registrar has certificates. Each may be limited to campuses: use `campusScope`/`inCampusScope`.
- Modules (all off by default): `library`, `inventory`, `transport`, `dormitories`, `events`,
  `certificates`, `help`, `messaging`. Every service function starts with `assertModule`.
- `ctx.isStudent`, `ctx.isEmployee`, `ctx.guardianOf[].canViewSchedule`, `ctx.isRouteStaff` (drives or
  assists on a route), `ctx.helpTopicIds` (topics this employee answers).
- `service-people.ts`: `findServicePeople(ctx, permission, q, kinds)` and
  `servicePerson(tx, ctx, permission, personId, kinds)` are the ONLY way to look people up. Service
  staff may not open student or employee records: never link to `/students/…` or `/employees/…`
  unless the viewer holds `students.view` / `employees.view`, and never show phone numbers, birth
  dates, addresses or emergency contacts.
- `PersonPicker` in `src/components/person-picker.tsx`: use it for choosing a person. Pass a server
  action that calls `findServicePeople` inside `run()`.
- `audienceUserIds` / `applyAudienceScope` in `announcements.ts` for audiences.
- `nextDocumentNumber(tx, institutionId, "certificate" | "help")` in `finance-core.ts`.
- `notifyUsers(tx, ctx, {...})` in `messaging-core.ts`: puts a notice in inboxes and, when the
  institution uses messaging, queues email and opt-in messages. Call it inside your own transaction
  with a `dedupeKey` for the thing that happened, then call `deliverSoon(ctx.institution.id)` from
  `src/server/deliver.ts` in the server action (not in the service, so tests stay simple).
  `template` is a key in your own message file with `.title` and `.body` below it. A notice may leave
  TamDan by email, so it says that something happened and never contains private content.

## Menu routes (already in `nav.ts`; your pages must live there)
`/library`; `/inventory`, `/inventory/mine`; `/transport`, `/transport/trips`, `/transport/mine`;
`/dormitories`, `/dormitories/mine`; `/events`; `/certificates`, `/certificates/mine`; `/help`,
`/help/queue`; `/messages`, `/notifications`.

## Rules for every area
- History is kept: end, archive, return, cancel or revoke; never delete.
- Anything that can be pressed twice takes a `requestKey` generated once per opened form. The same key
  with the same input returns the first result; with different input it is a conflict.
- Limits (copies, stock, seats, beds, places) are checked under a row lock (`for update` on the parent
  row) and state plainly why something is refused.
- Working screens are for busy people: the main job first, then lists with search, filters and paging
  (50 per page). Every empty state says what to do next. Status is text plus icon, never colour alone.
- TamDan invents no rules: lending periods, dormitory rules and similar are the institution's own,
  editable, and shown as "suggested" until changed. No fines, fees or prices in this phase.
- Learners and guardians see only their own or their linked learner's information. No list ever shows
  one learner who else borrowed, rides, lives in a room or registered.
- Records outside the caller's scope are "not found".
- Audit sensitive changes with ids, numbers and statuses only.

## Shared machine
Four agents work in the same folder at the same time. Touch only your own files; ignore type errors in
files you don't own and say so. No dev server is running: don't start one. Don't run `next build` or
`db:*` scripts. Don't commit, push, stash, reset or check out anything in git. Run your tests with
`node scripts/test.mjs run tests/<file>` (in-memory database) and `npx tsc --noEmit`.

## Demo seed
Export `async function seed<Area>(ids)` from your own `src/server/dev/seed-<area>.ts`, using your
services with the given contexts where possible. Synthetic data only. State exactly what it needs.
Available at Sunrise Demo School: today, institution id, campus id, contexts for the owner, director,
librarian, services officer and registrar, employee person ids (Bunthoeun Demo is a driver, with an
account), the 20 Grade 7A learners' person ids in order (index 0, Chanthy Demo, has an account and a
guardian, Sophea Demo) and the Grade 7A section id. The modules are on when your seed runs.

## Final report (keep it short)
Files created or changed, routes, seed signature, schema or shared-code changes wanted, test counts,
and anything not finished, not verified or decided differently from the brief.
