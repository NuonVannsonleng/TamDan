# TamDan build status

_Last updated: 2026-12-22, coordinator session 2_

## Milestones (phase 1)

| # | Milestone | State |
|---|---|---|
| 1 | Workspace foundation | **Done.** The first demo was checked end to end in the browser (see below) |
| 2 | People and academics | **Done.** Screens and services exist; checked by automated tests and partly in the browser |
| 3 | Daily operations | **Done.** Screens and services exist; checked by automated tests and partly in the browser |
| 4 | Release verification | **In progress.** Docs written, Khmer drafted; mobile, accessibility and install checks still to do |

Phases 2–5 (fees, grades, learning content, mobile apps and so on) are not started and stay out of the first-release navigation.

## Working workflows

**Milestone 1: workspace foundation**
- Sign up, verify email through the local test inbox, create an institution (step 1), then setup wizard steps 2–6 (structure and labels, calendar with term splitting, first class with teacher and meeting times, people, checklist). Progress is saved per step and survives a reload.
- Invitations are bound to one email, one role and one scope. They expire after 7 days and work once. Revoked, expired and used links are refused. Resending replaces the old link.
- Step 5 lists staff records without an account. Inviting them from there links the invitation to their record, so after accepting they see their assigned classes. Membership is never inferred from a matching email.
- Members and roles: no granting roles above your own, a last-owner guard, ownership transfer, and an audit log.
- Institution settings: details, branding with a contrast check, labels and modules, campuses.
- Tenant isolation through composite foreign keys, row-level security (`tamdan_app` role) and per-request access checks in every page, action and export.

**Milestone 2: people and academics**
- Students: directory (search, filters, sorting, paging), add and edit with optional sensitive fields, profile tabs (overview, enrollment, attendance, contacts), status changes with history.
- Enrollment with capacity, duplicate and clash checks. Mid-term transfers keep earlier attendance with the original class.
- Guardians: verified links with visibility per link, adult-learner authorisation, revocation, and a guardian portal (`/learners`).
- Employees: directory, profile, private HR section, departments, invitations, and offboarding (a preview of classes and roles affected).
- CSV import (students and employees): upload, column mapping, a preview with valid / needs review / error rows, similar-name review (never merged automatically), and an idempotent commit.
- Academics: periods (year → terms), programs, courses, rooms, holidays (which cancel sessions), classes and sections, teacher assignment, weekly meeting times with room and teacher clash checks, one-off and cancelled sessions, and a timetable (weekly grid on desktop, daily agenda on phones).
- Search across students, employees and classes, limited to what the caller may see.

**Milestone 3: daily operations**
- Today page for each role (owner, director, teacher, student, guardian, staff).
- Attendance register built for phones first: mark all present, autosave of drafts, a confirmed submit, conflict comparison when two devices edit, safe retry after a lost connection, and corrections with a required reason that keep the original mark.
- Rate = (present + late) / (present + late + absent). Excused, unmarked and cancelled are excluded, and daily registers are reported separately from course sessions.
- Director dashboard: figures, missing registers, per-campus table.
- Announcements: audience by class, campus or role, a live recipient count, idempotent publishing, and an inbox with read state.
- Reports: attendance summary and class list. Both are printable on A4 and export to CSV (UTF-8 with byte-order mark, formula injection neutralised, sensitive fields only with permission).

**Tooling**
- `/dev/demo`: demo role switcher and a "Load demo data" button. Only available when `TAMDAN_DEV_TOOLS=1` and not in production.
- `/dev/inbox`: local test inbox.
- `/platform`: operator console (404 for everyone except operators).
- Installable web app: manifest, icons, and a service worker that caches only public static files.

## Tests

| Command | Result (2026-12-22) |
|---|---|
| `npx tsc --noEmit` | Clean |
| `npm test` | **17 files, 81 tests passed**, including 39 acceptance tests in `tests/acceptance/` covering every section 9 scenario |

**Browser check on localhost:3000 (2026-12-22), first demo**

| Step | Result |
|---|---|
| A new director signs up, verifies email and creates "Lotus Test School" | Pass |
| Wizard steps 2–4; reload, progress kept (checklist 29%) | Pass |
| Teacher invited and revoked invitation refused ("This invitation was revoked") | Pass |
| Teacher signs up from the invitation, verifies, accepts | Pass. Sees only their class, and the menu is limited to teacher pages |
| Teacher opens `/w/sunrise-demo/students` and the Sunrise export URL directly | Pass ("Page not found") |
| Attendance register: draft, conflict, submit, correction (as a demo teacher, by the operations agent) | Pass |

Bugs found during integration and fixed:
- PGlite dates came back as JS Date objects.
- Institution deletion was blocked by missing cascades on two employee tables.
- Student and employee search failed with "$1 type".
- Error message keys were collapsed into a generic "invalid" message.
- Zod 4 enum records were rejecting partial settings.
- Setup invitations weren't linked to staff records.
- The invited email was placed in the sign-up URL.
- The invite role picker defaulted to "Institution owner".

## Simulated services (labelled in the app)

- **Identity**: local sign-in adapter (scrypt, database sessions). No MFA yet.
- **Email**: local test inbox at `/dev/inbox`. Nothing is delivered externally.
- **Demo data**: synthetic only, `is_demo = true`. The password comes from `TAMDAN_DEMO_PASSWORD`, which falls back to a dev-only default and is refused in production.

## Not verified / skipped

- Phone layout (360 px) in a real browser: the automation browser window cannot be made narrower than about 1500 px. Responsive classes are in place but unseen.
- Screen-reader testing (NVDA, VoiceOver). Only label and role inspection has been done.
- Web app installation on a real phone.
- Clean-environment install (`docs/DEPLOYMENT.md` §2) on a fresh machine.
- A director limited to one campus (the demo has one campus per institution). Service tests cover the scope rules.
- Khmer: machine-drafted, needs review by a native speaker. `academics.json` is still being translated.
- Backup and restore drill.

## Known limitations / follow-ups

- The side menu uses fixed plural names ("Students"). Renamed labels (e.g. "Pupil") appear on pages but not in the menu, because plural forms per language are needed first.
- `commitImport` enrolls rows into a named class without re-checking capacity or campus scope (the preview step does check).
- A campus-limited director sees all published announcements in the list, not only those for their campus.
- No Content-Security-Policy header yet (see `docs/DEPLOYMENT.md`).
- The invite form keeps the email in the field after a successful send.

## Next steps

1. Milestone 4: check phone layout with device emulation, accessibility, web app install, clean install, and finish the Khmer translation.
2. Native-speaker review of `messages/km/*`.
3. Then a separate request for phase 2.
