# TamDan permissions, scopes and demo accounts

Source of truth: `src/lib/permissions.ts` (role presets) and `src/server/access/context.ts` (the
access decision). Every service function in `src/server/services/` checks permission **and**
scope on the server for each call; the browser only uses the matrix to decide which navigation
to show. This page is generated from the code: if they disagree, the code wins.

## Access decision (per request, never cached)

1. **Membership**: active membership of the signed-in user in the institution (by workspace
   address). No membership means no context, and pages return 404 without revealing whether the
   institution exists.
2. **Role grants**: active, non-revoked grants. Employment roles (director, registrar, HR officer,
   teacher, staff, finance, librarian, campus services) are dropped once the person's employee record is offboarded and past its end date.
3. **Permission**: the union of the role presets below.
4. **Scope**: a grant with a campus limits each of its permissions to that campus (`campusScope`).
   Teachers are further limited to the sections they teach *today* with an active employment.
   Guardians are limited to verified, unexpired, unrevoked links, and for adult learners (18+)
   only when the learner has authorised the link. Students are limited to themselves.
5. **Fields**: services return only the fields the role may see (for example, birth date and
   emergency contacts need `students.sensitive`; a teacher's view has no contact details).
6. **Database**: every workspace query runs through `tenantTx`/`ctxTx` as role `tamdan_app`
   under row-level security (`institution_id = app.institution_id`). Child rows reference parents
   by `(institution_id, id)` composite foreign keys.

Records belonging to another institution, or outside the caller's scope, are reported as
**not found**, not "forbidden", so ids from other workspaces reveal nothing.

**Personal data.** Only an owner (`ownership.manage`) can download everything the institution holds about a person, or erase a person who has left. Confidential help requests are never in that copy. Everybody can copy or delete their own account.

**Two-step sign-in.** When an institution requires it, owners, directors, registrars, HR and finance officers get no workspace at all until it is on: `loadWorkspaceCtx()` returns nothing, so pages, actions, exports and calendar addresses are closed together. The platform console needs it in production. Neither applies on the demo site, whose accounts are shared.

## Role × permission matrix

| Permission | Owner | Director | Registrar | HR | Teacher | Staff | Student | Guardian | Finance | Librarian | Services |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `institution.manage` | ✔ |  |  |  |  |  |  |  |  |  |  |
| `ownership.manage` | ✔ |  |  |  |  |  |  |  |  |  |  |
| `members.view` | ✔ | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |
| `members.manage` | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `invitations.manage` | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `audit.view` | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `dashboard.view` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `students.view` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `students.create` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `students.edit` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `students.archive` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `students.enroll` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `students.import` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `students.sensitive` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `guardians.manage` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `employees.view` | ✔ | ✔ |  | ✔ |  |  |  |  |  |  |  |
| `employees.create` | ✔ | ✔ |  | ✔ |  |  |  |  |  |  |  |
| `employees.edit` | ✔ | ✔ |  | ✔ |  |  |  |  |  |  |  |
| `employees.offboard` | ✔ | ✔ |  | ✔ |  |  |  |  |  |  |  |
| `employees.import` | ✔ | ✔ |  | ✔ |  |  |  |  |  |  |  |
| `employees.hr` | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `academics.view` | ✔ | ✔ | ✔ |  | ✔ |  |  |  |  |  |  |
| `academics.manage` | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `attendance.take` | ✔ | ✔ |  |  | ✔ |  |  |  |  |  |  |
| `attendance.view` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `attendance.correct` | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `announcements.publish` | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `reports.view` | ✔ | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |
| `reports.export` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `grading.manage` | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `grades.enter` | ✔ | ✔ |  |  | ✔ |  |  |  |  |  |  |
| `grades.view` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `grades.review` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `progression.manage` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `registration.manage` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `admissions.view` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `admissions.manage` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `leave.manage` | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `cover.manage` | ✔ | ✔ |  | ✔ |  |  |  |  |  |  |  |
| `staffAttendance.manage` | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `contracts.manage` | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `payroll.manage` | ✔ |  |  | ✔ |  |  |  |  |  |  |  |
| `finance.view` | ✔ |  |  |  |  |  |  |  | ✔ |  |  |
| `fees.manage` | ✔ |  |  |  |  |  |  |  | ✔ |  |  |
| `payments.record` | ✔ |  |  |  |  |  |  |  | ✔ |  |  |
| `payments.reverse` | ✔ |  |  |  |  |  |  |  | ✔ |  |  |
| `payments.reconcile` | ✔ |  |  |  |  |  |  |  | ✔ |  |  |
| `library.manage` | ✔ | ✔ |  |  |  |  |  |  |  | ✔ |  |
| `inventory.manage` | ✔ | ✔ |  |  |  |  |  |  |  |  | ✔ |
| `transport.manage` | ✔ | ✔ |  |  |  |  |  |  |  |  | ✔ |
| `dormitory.manage` | ✔ | ✔ |  |  |  |  |  |  |  |  | ✔ |
| `events.manage` | ✔ | ✔ |  |  |  |  |  |  |  |  | ✔ |
| `certificates.manage` | ✔ | ✔ | ✔ |  |  |  |  |  |  |  |  |
| `help.manage` | ✔ | ✔ |  |  |  |  |  |  |  |  | ✔ |
| `messaging.manage` | ✔ | ✔ |  |  |  |  |  |  |  |  |  |
| `subscription.manage` | ✔ |  |  |  |  |  |  |  |  |  |  |
| `integrations.manage` | ✔ |  |  |  |  |  |  |  |  |  |  |

Notes:
- **Platform operator** (`users.is_platform_operator`) is not an institution role and has no
  routine access to student or employee records.
- **Teacher**: `academics.view` and `attendance.take` apply only to sections taught today.
  Teachers see a limited student view (no contact or sensitive fields) for learners in those
  sections, can list their own class (non-sensitive columns only) and can correct their own
  submitted registers. They cannot export.
- **Taking attendance** also requires an active teaching assignment for that section on the
  session date. A director's `attendance.take` lets them take a register only when they are also
  assigned to the section.
- **Student, guardian, staff** have no institution-wide permissions. They use the self-service
  portal: own (or linked learner's) schedule, submitted attendance and inbox. Guardian links
  carry per-link visibility (`can_view_attendance`, `can_view_schedule`, `can_view_announcements`,
  `can_view_results`, `can_view_fees`). Fees are hidden until staff allow them on the link.
- **Finance officer** is also the cashier. They see a billing view of a learner (name, number, class, campus, status) and can't open the student record.
- **HR officer** has no automatic access to student records or grades.
- **Granting**: a user can grant or invite a role only if they hold every permission of that role
  in a scope at least as wide. Only owners grant `owner`. Student and guardian access comes from
  verified records, not from manual grants. The last owner cannot be removed until ownership has
  been transferred to a verified successor.
- **Offboarding** ends employment-related grants and outstanding staff invitations at the
  effective time and ends teaching assignments the day before. Owner, guardian and student
  access are left intact.

## Phase 2 rules on top of the matrix

- `grades.enter` works only for sections the person currently teaches. Staff with `academics.manage` can also enter results in their campus scope.
- A reviewer (`grades.review`) can't approve results they submitted themselves.
- Learners see only their own published results, published report cards, transcript, submissions and registrations. Guardians need a verified link that allows results; they see submission status but never the submitted work.
- `registration.manage` is needed to override a failed registration check, with a reason.
- Applicants (`/apply`, `/applications`) have no workspace access. They see only applications made with their own account.
- `institution.manage` (owner) is needed to switch modules on or off. A switched-off module refuses everyone, including the owner.

## Phase 3 rules on top of the matrix

- Only owners can grant `hr_officer` or `finance_officer`: a director doesn't hold those permissions and so can't pass them on.
- Every current employee sees their own leave, contract and staff attendance, whatever their role.
- Nobody decides their own leave, sets their own allowance, prepares or signs their own contract, or gives themselves a pay component. Nobody gives a scholarship, credit or void to themselves or to a learner they are guardian of.
- Anyone who prepared, changed or submitted a payroll run can't approve it. Payroll needs `payroll.manage` for the whole institution, not one campus.
- `cover.manage` never shows a leave type or reason. Those need `leave.manage`, or being the person on leave.
- A substitute can take the register of the covered session only, from that date until 3 days later, and needs the teacher role. They see nothing else of the class.
- Learners, and guardians with `can_view_fees`, can also pay by KHQR and open codes for that learner. Finance staff (`finance.view`) see all KHQR payments, `payments.record` settles the ones to check, and only the owner (`ownership.manage`) changes the receiving account.
- Learners, and guardians with `can_view_fees`, can read invoices and receipts. Internal notes, void reasons and reversal reasons stay with finance staff.
- The learner's current campus decides which campus-limited finance officer sees an account.
- The database refuses changes to issued financial records for all workspace code, whatever the role (see the end of migration 0005).

## Phase 4 rules on top of the matrix

- **Librarian** and **campus services officer** can't open student or employee records. They find people through `service-people.ts`, which returns name, number, class or job title, and nothing else.
- Learners and employees can use the library catalogue and see their own loans. Nobody sees who else borrowed, rides, lives in a room or registered.
- A driver or assistant opens the boarding list of their own routes, today's trips only, without phone numbers or emergency contacts.
- Guardians see transport for learners whose link allows the schedule, and can register learners whose link allows announcements for events. They don't see library loans, dormitory rooms or certificates.
- A **confidential help topic** is read only by the requester and its named agents. The owner and director are refused like everyone else. Whoever manages topics can add themselves as an agent; that is audited and the other agents are told.
- Requesters never receive internal staff notes; the query leaves them out.
- Phone messages need the person's own opt-in with a confirmed number. No function lets staff opt someone in.
- People with `messaging.manage` see results per person for messages they or colleagues wrote. Automatic notices are shown as totals only.
- Nobody issues a certificate to themselves or to a learner they are guardian of, and nobody revokes their own.
- The public certificate check needs no sign-in and shows six facts for one exact code.

## Scope summary

| Scope | Where it applies | Example |
|---|---|---|
| Institution | grants with `campus_id = null` | Registrar sees every student |
| Campus | grants with a `campus_id` | Director of the north campus sees only its students, sections, registers and announcement audiences |
| Assigned section | teachers (dated `teaching_assignments`, active employment) | Dara sees Grade 7A only |
| Verified relationship | guardians (`guardian_links`: verified, not revoked or expired, adult learner authorised) | Sophea sees S-001 only |
| Self | students (`people.user_id` = account, active student profile) | Chanthy sees own schedule and attendance |

## Demo accounts (synthetic, local only)

Load them with **/dev/demo → Load demo data** while the dev server runs (requires
`TAMDAN_DEV_TOOLS=1`), or with `npm run db:seed` while the dev server is stopped. At `/dev/demo`
you can sign in as any account without typing a password. The page and its actions return 404
when dev tools are off, and they only accept `@demo.tamdan.test` accounts that belong to demo
institutions. Password for every account: the value of `TAMDAN_DEMO_PASSWORD` (default
`demo-pass-123`). All identities are fictional and all demo institutions have `is_demo = true`.
`npm run db:reset -- --demo-only` removes them.

| Institution (address) | Role(s) | Name | Email | What to try |
|---|---|---|---|---|
| Sunrise Demo School (`sunrise-demo`) | owner | Sokha Demo | sunrise.owner@demo.tamdan.test | Settings, members, ownership transfer |
| | director | Vichea Demo | sunrise.director@demo.tamdan.test | Dashboard: submitted/missing registers, corrections |
| | registrar | Bopha Demo | sunrise.registrar@demo.tamdan.test | Students, import, enrollment, guardian links, exports |
| | hr_officer | Rithy Demo | sunrise.hr@demo.tamdan.test | Employees, leave requests, cover, staff attendance, contracts, payroll run |
| | finance_officer | Ratha Demo | sunrise.finance@demo.tamdan.test | Invoices, record a payment, receipts, reconciliation |
| | librarian | Phalla Demo | sunrise.librarian@demo.tamdan.test | Lending desk: lend LIB-0002, return LIB-0008 |
| | services_officer | Serey Demo | sunrise.services@demo.tamdan.test | Transport, dormitories, inventory, events, help desk |
| | staff (driver) | Bunthoeun Demo | sunrise.driver@demo.tamdan.test | Trips: open the boarding list and mark riders |
| | teacher | Channary Demo | sunrise.substitute@demo.tamdan.test | Substitute: covers Grade 7B on the day the demo was loaded |
| | teacher | Dara Demo | dara@demo.tamdan.test | Today → Grade 7A (20 learners) → take attendance |
| | teacher, guardian | Mealea Demo | sunrise.teacher2@demo.tamdan.test | Teaches Grade 7B, on approved leave from the day the demo was loaded, guardian of S-002 |
| | guardian | Sophea Demo | sunrise.guardian@demo.tamdan.test | Linked to S-001 only |
| | student | Chanthy Demo | sunrise.student@demo.tamdan.test | Learner S-001: own schedule and attendance |
| Mekong Demo University (`mekong-demo`) | owner | Kanha Demo | mekong.owner@demo.tamdan.test | Semester, courses, sections |
| | registrar | Sovann Demo | mekong.registrar@demo.tamdan.test | Transfers between ENG101 A and B |
| | teacher | Piseth Demo | mekong.lecturer1@demo.tamdan.test | Lecturer of ENG101 Section A and MATH101 Section A |
| | teacher | Leakena Demo | mekong.lecturer2@demo.tamdan.test | Lecturer of ENG101 Section B |
| | student | Rotha Demo | mekong.student@demo.tamdan.test | S-001 (same ID as at Sunrise), adult, takes two courses |
| | guardian | Dara Demo | dara@demo.tamdan.test | **Same account as the Sunrise teacher**: guardian of adult learner Rotha (authorised by Rotha) |
| Riverside Demo Training Center (`riverside-demo`) | owner | Nary Demo | riverside.owner@demo.tamdan.test | Intake and cohort |
| | teacher | Kosal Demo | riverside.trainer@demo.tamdan.test | Daily practical session, 5 trainees; T-005 joined 3 days ago |
| Lotus Demo Language School (`lotus-demo`) | owner | Malis Demo | lotus.owner@demo.tamdan.test | The trial ran out: read-only until a plan is chosen under Plan & billing |
| (no institution) | platform operator | Platform Demo | platform.operator@demo.tamdan.test | Platform console (`/platform`): record a payment, edit plans |

Demo structure (built relative to the seed's "today", time zone Asia/Phnom_Penh):
- **Sunrise**: academic year September–July with 3 terms; program Grade 7; homeroom Grade 7A
  (exactly 20 learners S-001…S-020, Latin and Khmer names, three with a single Khmer name) and
  Grade 7B (S-021…S-024). Daily register 07:30–08:00 on every day of the week, so a class
  always appears in Today. Employees E-001…E-010. The only
  demo institution with the phase 3, 4 and 5 modules on; every amount and allowance is an invented example.
- **Mekong**: semester containing today; ENG101 with sections A and B (different lecturers),
  MATH101 with section A, meeting at different times every day; 10 students S-001…S-010.
- **Riverside**: intake that started 28 days before today; cohort "Electrical Cohort 1 —
  practical", 14:00–16:00 every day; trainees T-001…T-004 from the start and T-005 from three days ago.
- **TamDan plans**: Sunrise pays yearly for Campus, Mekong's monthly renewal invoice for Growth is
  waiting, Riverside's trial ends in a few days, Lotus never chose a plan.

## What the plan changes

The institution's TamDan plan comes after all of the above and only ever takes away. When a module is
outside the plan, or the workspace is read-only, every role keeps what it can read and export, and
changes are refused by triggers in the database (`plan_guard`, migration 0008). Ending access
(revoking a role, an invitation, a guardian link, an API key) always works. Only the owner sees the
plan. The platform operator sees institutions, plans, counts and TamDan invoices, never school records. The operator also
sees a waiting request for the blue tick with its document photo. Only the owner (`ownership.manage`)
can ask for the tick or withdraw the request.

## Automated checks

`tests/acceptance/*.test.ts` seeds this data into an in-memory database with a fixed date
(2026-12-21) and runs the spec section 9 scenarios at the service layer: setup, isolation
(including row-level security across 22 tables), roles, transfers, import, attendance, recovery,
offboarding, and audience/exports. Run with `npm test`.
