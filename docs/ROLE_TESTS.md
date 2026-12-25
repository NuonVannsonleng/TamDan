# Role test (2026-12-25)

A test of the whole web app as every role. It ran on a production build with a separate copy of the
demo data, in Chrome. No real school, message, payment or person was involved.

## Plan

1. **Access.** Every page and download, opened as every role, as a member of another institution and
   signed out. Nobody may open more than `PERMISSIONS.md` says.
2. **Screens.** Every screen on a computer and at phone size, in English and Khmer.
3. **Forms.** Every form a role can see, filled in and sent. First the ordinary ones, then the ones that
   archive, cancel, void, revoke or remove.
4. **Jobs.** The real work of each role by clicking, including work that passes from one role to another.

Bugs are fixed, covered by an automated test where possible, and checked again.

## Results

| Part | Amount | Result |
|---|---|---|
| Access | About 3,400 checks in the four demo institutions | Nobody opened anything they shouldn't. Signed-out visitors always reach the sign-in page |
| Screens | 1,758 page openings and about 995 screens in Chrome | 1 page crashed, 1 page had a script error in Khmer. Both fixed |
| Forms | About 300 ordinary and 160 risky forms | None crashed. 1 refused something it should allow. Fixed |
| Jobs | See below | All work after the fixes |

### Jobs tested by role

| Role | Jobs |
|---|---|
| Owner | Roles, removing a member, transfer of ownership, payroll approval, API key, refusing to remove the last owner |
| Director | Invitation, post with a heart, removing a post, message to families (simulated), attendance overview |
| Registrar | CSV import, admission from application to enrolment, publishing scores, report card, promotion, graduation, withdrawal |
| HR officer | Leave decision, contracts, payroll run (can't approve their own), offboarding |
| Finance officer | Invoice, cash payment, receipt, reversal, KHQR in test mode, bank reconciliation |
| Teacher, trainer | Attendance, attendance with the server switched off, scores, competency record. Can't publish scores or open other classes |
| Student | Schedule, scores, assignment, library request, dropping and adding a course, help request |
| Parent or guardian | Child's attendance, scores, fees, test payment, event registration. Can't see other children |
| Librarian | Lending, return, hold, lost book |
| Campus services | Stock, dormitory place, trip, event, help request |
| Driver | Boarding list and completing a trip |
| Platform operator | Pausing and restoring an institution, cancelling a plan invoice. Can't open school records |
| Visitor | Sign-up, email verification, invitation, revoked invitation, password reset, public certificate check |

## Bugs found and fixed

| Bug | Automated test |
|---|---|
| Contracts: the "Drafts" filter crashed for the owner and HR | `workforce.test.ts` |
| A teacher could not be taken off a class early once its period was closed ("We could not find that record") | `academics-schedule.test.ts` |
| Import did not recognise headers such as `student_number` or `birth_date` | `people-services.test.ts` |
| Members of a paused institution saw it disappear without a reason. The list of workspaces now says it is paused | `m1-workspace.test.ts` |
| Audit log and change history showed internal codes such as `period.closed`. All events have English and Khmer names | `audit-labels.test.ts` |
| A term outside its school year was refused without saying why | `academics-schedule.test.ts` |
| "Grant a role" had "Institution owner" selected already. Nothing is selected now, and making someone an owner asks first | Browser |
| Calendar: script error in Khmer | Browser |
| Many forms saved without saying so. They now show "Done" | Browser |
| Timetable: a teacher who is also a parent got a link to a class page they can't open | Browser |
| Password reset: the confirmation disappeared after a moment. It stays on the page now | Browser |
| Members: a removed person's status was shown as "ended" in both languages | Browser |
| "Not found" and error pages had no main heading for screen readers | Browser |
| Demo data: older scores had no publisher | Browser |

## Not tested

- Safari, Firefox and real phones. Phone size was simulated in Chrome.
- A real bank app, the real Bakong service, real email, SMS or Telegram. All of these are simulated.
- A PostgreSQL server: the test ran on the built-in database.
- Many people at the same time.
- The Khmer text by a native speaker. It is machine-drafted.
