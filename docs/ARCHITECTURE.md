# TamDan architecture and conventions

TamDan is a multi-tenant education management platform. This page explains the data model,
the tenant boundary, and the conventions every contributor (human or agent) follows.

## Stack

| Layer | Choice | Notes |
|---|---|---|
| Web app | Next.js 16 (App Router), React 19, TypeScript | Server components for pages, server actions for writes |
| Styling | Tailwind CSS 4, tokens in `src/app/globals.css` | Deep navy navigation, teal primary, warm white surfaces |
| Database | PostgreSQL 17 | Embedded **PGlite** by default (`.data/pglite`); set `DATABASE_URL` for a Postgres server |
| Validation | Zod 4 | Error messages are i18n keys (`v.*`, `<area>.error.*`) |
| Auth | Local adapter (`src/server/services/accounts.ts`) | **Simulated identity service**: replace with a managed provider before production |
| Mail | Local test inbox (`dev_outbox`, `/dev/inbox`) | **Simulated delivery**: nothing leaves the machine |
| Tests | Vitest, in-memory PGlite per test file | `npm test` |

## Tenant boundary

1. **Every institution-owned row has `institution_id`.** Child rows reference parents with
   composite foreign keys `(institution_id, x_id) → parent(institution_id, id)`, so a record can
   never point at another institution's record (enforced by PostgreSQL).
2. **Row-level security.** Workspace queries run through `tenantTx()` / `ctxTx()`, which open a
   transaction, `SET LOCAL ROLE tamdan_app` (no BYPASSRLS) and set `app.institution_id`. Every
   policy is `institution_id = app_institution_id()`. A query that forgets a `where` still cannot
   see another institution.
3. **Access decision on every request** (`src/server/access/context.ts`): active membership →
   role grants → permission → scope (campus, assigned section, verified guardian link, self) →
   permitted fields. Nothing is cached across requests, so revocations apply on the next request.
4. Privileged access (`systemQuery`/`systemTx`) is used only for authentication, invitation
   tokens, institution creation and listing the caller's own memberships. Never for workspace data.
5. Membership is never inferred from email domains, names, phone numbers or school codes.

## Data model (phase 1)

- **Identity & access**: `users`, `auth_sessions`, `auth_tokens`, `institutions`, `campuses`,
  `memberships` (user ↔ institution), `role_grants` (role + optional campus scope + source),
  `invitations` (bound to email, role, scope; single use; expiring; revocable), `audit_events`.
- **People**: `people` (institution-local person, optional `user_id`), `student_profiles`
  (scoped unique `student_number`), `employee_profiles` (scoped unique `employee_number`),
  `employee_campuses`, `employee_hr_records` (private HR fields), `departments`,
  `guardian_links` (verified, per-link visibility, student authorisation, expiry, revocation).
  One person can be student, employee and guardian without duplicate profiles.
- **Academics**: `academic_periods` (year/term/semester/intake), `programs`, `courses`, `rooms`,
  `sections` (homeroom/section/cohort/group), `teaching_assignments` (dated), `program_enrollments`,
  `enrollments` (dated; closed, never deleted), `meeting_rules` (weekly), `holidays`,
  `class_sessions` (dated meetings, materialised from rules or one-off).
- **Operations**: `attendance_registers` (one per session; `version` for concurrency; `submit_key`
  for idempotent submission), `attendance_entries` (one per register and learner; `original_status`
  preserved), `attendance_corrections` (old, new, reason, editor, time), `announcements`,
  `inbox_items`, `import_jobs`.

A session's eligible roster = learners whose enrollment covers the session date
(`rosterOn()` in `students.ts`). Transfers close the old enrollment the day before the effective
date and open a new one, so earlier marks stay on the original section's register.

Attendance rate (first release): `(present + late) / (present + late + absent)`. Excused,
cancelled sessions, drafts and unmarked records are excluded. See `computeRate()`.

## Data model (phase 2)

Migration `0004_phase2_learning.sql`. Every table follows the same tenant rules as phase 1.

- **Results:** `grading_schemes`, `grade_bands`, `assessments` (with the review status), `assessment_results`, `result_amendments`. Grade arithmetic lives only in `src/lib/grading.ts`.
- **Assignments:** `submissions` (one row per attempt), `submission_files` (file bytes in the database).
- **Final records:** `course_results` (superseded or withdrawn, never edited), `report_cards` (JSON snapshot), `promotion_runs`, `promotion_decisions`.
- **Registration:** `course_prerequisites`, `registration_windows`, `registration_events` next to the dated `enrollments`.
- **Competencies:** `competencies`, `competency_assessments` (append-only; the latest row counts).
- **Admissions:** `admission_cycles`, `applications`, `application_events`. Applicants have no membership; their queries run in the institution's tenant transaction and also filter by account.

Flow between modules: published `assessment_results` → finalized `course_results` → report cards, transcripts, prerequisites and promotion suggestions.

## Data model (phase 3)

Migration `0005_phase3_workforce_finance.sql`. Same tenant rules as before.

- **Leave and cover:** `workforce_settings`, `leave_types`, `leave_allowances`, `leave_requests` with frozen `leave_request_days` and `leave_request_events`, `cover_assignments`. A cover row opens one session's register to one person (`coverAccess()` in `cover.ts`, used by `attendance.ts`).
- **Staff attendance:** `staff_attendance` (one row per person and day, with a version) and `staff_attendance_changes`.
- **Contracts:** `employment_contracts`. An amendment is a new row that supersedes the old one.
- **Payroll export:** `pay_components`, `employee_pay_components`, `payroll_runs`, `payroll_lines` (a snapshot of names, terms, days and amounts).
- **Fees:** `fee_plans` with items and instalment shares, `scholarships`, `scholarship_awards`, `invoices` with `invoice_lines` and `invoice_installments`, `invoice_adjustments`.
- **Payments:** `payments` (each is its own receipt, with a JSON snapshot), `payment_allocations`, `payment_reversals`, `reconciliations`, `reconciliation_items`, `document_counters`.

Rules for money:

1. Amounts are integers in minor units next to an ISO currency code. All arithmetic goes through `src/lib/money.ts`; currencies are never added together.
2. A balance is never stored. It is worked out from the invoice, its adjustments and the payments that haven't been reversed (`invoiceBalances()` in `finance-core.ts`).
3. `tamdan_app` has no UPDATE or DELETE privilege on issued financial records. A correction is a linked record: an adjustment, a void or a reversal.
4. Anything that acts on a balance locks the invoices first (`lockInvoices()`). Document numbers come from a locked counter, so they have no gaps.
5. Actions that write money carry a request key: a retry returns the first result, and the same key with other content is a conflict.

## Data model (phase 4)

Migrations `0006_phase4_campus_services.sql` and `0007_phase4_corrections.sql`. Same tenant rules as before.

- **Library:** `library_settings`, `library_titles`, `library_copies`, `library_loans` with `library_loan_events`, `library_holds`. "On loan" and "set aside" are derived.
- **Inventory:** `inventory_locations`, `inventory_items`, `inventory_movements` (stock is their sum), `inventory_assets`, `inventory_asset_assignments`.
- **Transport:** `transport_vehicles`, `transport_routes`, `transport_stops`, `transport_riders` (dated places), `transport_trips` with `transport_trip_riders` (a copy of who rides that day).
- **Dormitories:** `dormitories`, `dormitory_rooms`, `dormitory_stays`.
- **Events and certificates:** `events`, `event_registrations`, `certificate_templates`, `certificates` (wording and institution name frozen at issue).
- **Help:** `help_topics`, `help_topic_agents`, `help_requests`, `help_messages`, `help_request_events`.
- **Messaging:** `contact_preferences`, `contact_verifications`, `contact_consent_events`, `message_batches`, `message_deliveries`, `message_attempts`.

Sending messages (`messaging-core.ts`):

1. A workflow calls `notifyUsers()` or `queueBatch()` inside its own transaction. If the work isn't saved, nothing is sent.
2. `deliverDue()` claims due deliveries under a row lock, checks again that the person still allows the channel, then calls the provider. A timer in `src/server/worker.ts` runs it every 20 seconds; `deliverSoon()` runs it right after an action.
3. The delivery id is the idempotency key for every attempt. Temporary problems are retried after 1, 5, 30 and 120 minutes, then shown as failed. A provider that can't recognise repeats gets no automatic retry after a lost answer: the delivery becomes "uncertain" and a person decides.
4. The only provider is `simulatedProvider`, which writes to `dev_outbox`. To connect a real one, implement `DeliveryProvider` and return it from `currentProvider()`, after approval.

## Data model (phase 5)

Migrations `0008_phase5_platform_growth.sql` and `0009_phase5_export_mark.sql`.

- **What TamDan sells:** `plans`, `platform_settings` (trial, grace and notice days, invoice wording). Not owned by an institution.
- **What an institution has agreed to:** `subscription_periods` (dated, with a copy of the terms), `subscriptions` (what happens at the end), `subscription_invoices`, `subscription_entries` (payments, credits, reversals), `subscription_events`. Workspace code can only read them; `subscriptions.ts` and `platform-billing.ts` write on the privileged connection after checking the caller.
- **Integrations:** `api_keys`, `api_key_usage`, `calendar_feeds`, `webhook_endpoints`, `webhook_events`, `webhook_deliveries`. Workspace code can't select a key hash, a calendar token hash or a signing secret.
- **Offline attendance** has no tables. The device copy is described in `OFFLINE.md`.

How the plan is enforced:

1. `plan_status(institution)` finds the newest period that covers today in the institution's time zone: active, in its grace days, or read-only.
2. `tenantTx()` sets the result for the transaction. The `plan_guard` trigger on every school table refuses inserts, updates and deletes that the plan doesn't allow; two more triggers count active students and campuses. `tenantTx()` turns the refusal into an AppError.
3. A new school table needs the trigger with its module's name. `tests/acceptance/phase5.test.ts` fails when one is missing.
4. Side effects of other work check `moduleWritable()` and are skipped instead of failing it.
5. Reading must never write to a guarded table. If a view or export has to leave a mark, name that column in the trigger, as for `payroll_runs.last_exported_at`.
6. `subscriptionTick()` issues renewal invoices and reminders. The worker runs it for every institution hourly; repeating it changes nothing.

Webhook events start in `audit()`: a mapped action (`src/lib/integrations.ts`) writes the event in the same transaction, and `deliverWebhooks()` sends it later. The default sender is simulated.

## KHQR payments

- `online_payments` holds one row per code (migration 0010). `src/lib/khqr.ts` writes the code's text, `src/lib/qr.ts` draws it, `khqr-provider.ts` asks Bakong or the simulated bank, and `online-payments.ts` decides what happens with the answer.
- States: `waiting`, then `paid` (has a payment), `review` (money arrived, a person decides), `resolved` or `expired`. A code can't be scanned after 10 minutes but is asked about for 24 hours.
- The browser never says that something was paid. Only the provider's answer does, and its account, amount and currency must match the code.
- The account is copied into each code, so changing the settings doesn't affect codes that already exist.
- Live mode needs three settings (`.env.example`) and never applies to demo institutions.

## Code layout

```
db/migrations/            SQL migrations (applied automatically on first DB use)
messages/en|km/<area>.json  UI text per product area (English source, Khmer with English fallback)
src/lib/                  Shared pure code: permissions, templates, dates, csv, i18n
src/server/db/            Database engines, tenantTx/systemTx
src/server/access/        Workspace context and permission checks
src/server/services/      Business logic. Every exported function takes a WorkspaceCtx and checks permissions itself
src/server/action.ts      run(): converts AppError to { ok:false, error } with translated messages
src/server/workspace.ts   getWorkspace(slug) for pages (404 when no access), actionWorkspace(slug) for actions
src/components/           ui.tsx (Card, Button, Badge, Table, EmptyState, Alert, Stat…), form.tsx (ActionForm, fields), shell.tsx
src/app/(public)/         Sign-in, sign-up, invitation, create institution, workspaces list
src/app/w/[slug]/         The private workspace. One folder per area
tests/                    Vitest suites (service level, in-memory database)
```

## Page and action conventions

- **Pages** are async server components:
  ```tsx
  export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params;
    const ctx = await getWorkspace(slug);      // 404 if no membership
    const t = await getT();                    // translations
    const data = await someService(ctx, ...);  // permission-checked
    ...
  }
  ```
  Throwing `AppError("forbidden")` from a service inside a page renders the error boundary;
  prefer checking `can(ctx, perm)` first and showing a helpful empty state.
- **Writes** go through server actions in an `actions.ts` next to the page (`"use server"`):
  ```ts
  export async function doThing(fd: FormData) {
    return run(async () => someService(await actionWorkspace(String(fd.get("slug"))), formObject(fd)));
  }
  ```
  Client forms use `<ActionForm action={doThing}>` with `TextField`, `SelectField`, … from
  `@/components/form`. Field errors map by input `name`. Connection loss is handled by ActionForm.
- **Never** trust ids from the client for authorisation; services re-check scope.
- **Every screen has a clear next action** and handles empty, loading (`loading.tsx` exists at
  workspace level), permission and error states.
- **Text**: no hard-coded UI strings. Add keys to your area's `messages/en/<area>.json` (nested
  objects; key = `<area>.<...>`). Khmer is added later by the UX/translation agent.
- **Statuses** always combine text with an icon or badge, never colour alone.
- **Mobile first**: test at 360 px; touch targets ≥ 44 px (`min-h-11`); keep primary actions reachable.
- **Dates**: ISO strings `YYYY-MM-DD` in the institution time zone (`ctx.today`). Use `src/lib/dates.ts`.
- **Privacy**: no personal data in URLs (ids are fine), logs or audit details beyond ids/field names.

## Brand

- The logo is vector paths in `src/lib/logo.ts`, traced from the original artwork. `LogoMark` and `Wordmark` (`src/components/brand-client.tsx`) and the app icons (`src/app/icons`) all use them. `public/icons/icon.svg` is a copy for browser tabs. When an icon changes, raise the cache name in `public/sw.js`.
- Colours are tokens in `src/app/globals.css`: `navy` from the T, `brand` from the D. `brand-700` is for buttons and links (5.5:1 on white). The exact logo blue (`brand-600`) and `cyan` are too light for white text: use them for shapes, or cyan with navy text.
- The welcome, sign-in, sign-up and password pages share `AuthScene` (`src/app/(public)/auth-scene.tsx`).

## Light and dark

- `src/app/globals.css` holds each colour token twice: light in `@theme`, dark under `@variant dark`. Screens use tokens and rarely need `dark:`.
- Choose a token by its job: `bg-card` for a surface, `text-heading` for navy text, `bg-action` and `bg-*-solid` behind white text, `brand-*`, `ok`, `warn` and `danger` for coloured text and outlines. Don't use `bg-white` or `text-navy-900` for these: they don't change.
- The choice is the `td_theme` cookie, put on `<html data-theme>` by the root layout. `src/lib/theme.ts` changes it. The dark values apply to screens only, never to paper.

## People, classes, panels and messages

- `src/lib/hues.ts` picks one of eight colours from a name, so a person or class looks the same everywhere without storing anything. The colours are in `src/app/hues.css` and leave out green, amber and red, which mean ok, warning and problem. Colour is only a help to recognise something: the name is always there too.
- Use `Avatar` for people and `ClassTile` for classes (`src/components/ui.tsx`). For anything else, put `data-hue={hueOf(name)}` on the element and use `bg-hue-50`, `text-hue-ink`, `border-hue`.
- `Sheet` (`src/components/sheet.tsx`) is the only panel over a page: from the bottom on phones, a window on larger screens. `confirm` on a form or button uses it.
- `successMessage` on a form or button, or `useToast()`, shows a short floating message. Only for success: errors stay by the form, where they can be fixed.

## Home, school feed and figures

- The home screen (`src/app/w/[slug]/page.tsx`) is one page for all roles; its parts are in `home-parts.tsx`. `todos()` in `src/server/services/home.ts` counts work through the same services as the pages it links to, so access and numbers always agree. Add a new kind of work there.
- A post is an announcement. `src/server/services/feed.ts` decides who sees it (`VISIBLE`): people who received it and its author. Use it for anything new about posts.
- Photos are in `announcement_photos` and are served only by `/api/w/[slug]/photos/[photoId]`, with an access check and `no-store`. `cleanJpeg()` (`src/server/jpeg.ts`) keeps only what is needed to draw the picture; never store a photo without it.
- `src/components/figures.tsx` has the ring, the day bars, the score line and counting numbers. They are plain markup with CSS motion; the number is always written as text too.
- `WeekStrip` (`src/components/week-strip.tsx`) is the row of seven days; use it wherever a page shows one day. The timetable's `DayPager` adds swiping with the browser's own scroll snapping.
- Extra demo content belongs in `src/server/dev/seed-showcase.ts`, not in `seedDemo()`, whose exact contents the tests check.

## People, profiles and quick search

- `src/components/person.tsx` has `PersonAvatar` (its circle travels between pages with React's `<ViewTransition>`; use it at most once per person on a page) and `ProfileCover`. Link to a profile with `PersonLink`, so its `loading.tsx` can show the cover at once. The pressed name stays in memory only.
- Lists of people use `PeopleTable`, `PersonCell`, `personRow` and `wideOnly` from `students/people-ui.tsx`: one table for all screen sizes.
- `src/server/services/quick-search.ts` decides what can be searched (`searchScope`), for Ctrl+K and for the search page. Names are sent in an action, so they stay out of addresses and logs.

## Motion

All animation is in `src/app/motion.css`; there is no animation library. Most rules follow the markup (`role="alert"`, `role="alertdialog"`, `aria-pressed`, `<details>`), so a new screen gets them without extra classes.

- **Loading:** `src/components/page-shape.tsx` picks a shape from the path (`shapeOf`). Every first-level folder with pages below it has a one-line `loading.tsx`; without it, moving inside that folder gives no feedback. Add a new area to `shapeOf` if `list` or `detail` doesn't fit.
- **Direction and progress:** `src/components/nav-motion.tsx` sets `data-nav` on `<html>` and shows the line at the top. A link that opens a panel instead of a page needs `data-opens`.
- **Drawings:** `EmptyState` turns its icon into a drawing (`src/components/art.tsx`). Icons without a drawing are shown on a tile.

- Keep it under about 250 ms, and animate opacity and transforms only. Never delay something a person is waiting for.
- `animate-reveal` for a panel or message that appears, `animate-pop` for a small confirmation, `bar-fill` for progress, `skeleton` for loading.
- To animate something that closes, keep it mounted with `usePresence()` and make it `inert` while it leaves.
- Don't put a transform on a page's outer elements: it would shift fixed bars inside them.
- Reduced motion and printing are handled centrally. Check a new animation with the device's reduced-motion setting on.

## Verifying your work

- Type-check: `npx tsc --noEmit` (filter output to your files when others are mid-edit).
- Tests: `npm test` (always via npm; it fixes a Windows drive-letter issue).
- A dev server normally runs on http://localhost:3000. Do not start a second one against the same
  PGlite directory (the database refuses a second process).
