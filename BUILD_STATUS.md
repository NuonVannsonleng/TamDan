# TamDan build status

_Last updated: 2027-01-01 (real email is built, and off)_

## Milestones (phase 1)

| # | Milestone | State |
|---|---|---|
| 1 | Workspace foundation | **Done.** The first demo was checked end to end in the browser (see below) |
| 2 | People and academics | **Done.** Screens and services exist; checked by automated tests and partly in the browser |
| 3 | Daily operations | **Done.** Screens and services exist; checked by automated tests and partly in the browser |
| 4 | Release verification | **Done, with skipped checks listed below.** Production build, clean install, web app install, phone layout, automated accessibility and Khmer checks completed |

## The real site, part 1: real email (2027-01-01)

**No real email has been sent, and none can be** until the owner sets `TAMDAN_EMAIL_LIVE`, `RESEND_API_KEY` and `EMAIL_FROM` on the real site. The public demo and demo schools never send real email, even then. There is no real site yet.

- **Emails about accounts** (confirm an address, reset a password, invitations, notices to owners) wait in the new table `mail_queue` and go out right after the page has answered. After a problem TamDan tries again for a day, and for an hour with a password link. One-time links are removed from the database once the email is sent or given up. The list is emptied after 30 days.
- **Messages and notices of schools** use the same sender. The messaging screens say which messages are real.
- Emails are in the reader's language, with a button, and everything people typed is shown as plain text. Invitations now name the institution.
- **Against misuse:** the same email goes to the same address at most 5 times an hour, and one person can send 500 invitations a day.
- **Test button** in `/platform/ready`: one email to the operator's own address. The card also counts waiting and undelivered emails.
- The privacy page names the email service when real email is on.
- Migration 0021, `src/server/auth/email-service.ts`, `src/server/auth/mail.ts`. **Steps for the owner:** [docs/GO_LIVE.md](docs/GO_LIVE.md#email).
- Tests: 26 new ones in `tests/email.test.ts`. All 899 tests in 73 files pass on PostgreSQL 18. On the embedded database 893 pass and 6 that need a server are skipped.
- Checked on a production build with a stand-in for the email service: sign-up, confirming, a password reset in Khmer on a phone in WebKit, and the test button.
- **Not checked:** the real service, whether emails land under spam, how they look in Gmail and Outlook, and the Khmer text by a native speaker. TamDan doesn't hear about addresses that don't exist: the service's own page shows them.
- **Next steps, all for the owner:** buy a web address, open a Resend account, choose paid plans at Vercel and Supabase, and approve the second site.

## Real payments and messages, part 3: a safe first KHQR payment (2027-01-01)

**No real payment has been made, and none is possible** until the owner sets everything below on the real site. Demo schools stay in test mode, even then.

- **Three locks:** the owner's switch (`TAMDAN_PAYMENTS_LIVE`), Bakong's address and token, and a list of schools (`TAMDAN_PAYMENTS_SCHOOLS`, empty means none). With `TAMDAN_PAYMENTS_MAX` one payment can't be larger than, for example, 1 dollar. A limit that can't be read stops all real codes.
- **Test the connection** in `/platform/ready`: asks Bakong about a payment that doesn't exist. Works while payments are off, moves no money. The card shows the schools, the limit, and when the token ends, with a warning 14 days before.
- A school taken off the list gets no new codes, but TamDan still asks about the ones that are out.
- **Steps for the owner:** [docs/GO_LIVE.md](docs/GO_LIVE.md#the-first-real-khqr-payment). **Questions for an accountant:** [docs/ACCOUNTANT.md](docs/ACCOUNTANT.md).
- Found while checking: an amount above the limit gave no clear message on the payment page. Such amounts are no longer offered.
- Tests: 3 new ones in `tests/online-payments.test.ts`, more in `tests/go-live.test.ts`. All 873 tests in 72 files pass on PostgreSQL 18. On the embedded database 867 pass and 6 that need a server are skipped.
- Checked on a production build with a made-up bank address: the card in Chrome and in Khmer on a phone, "didn't answer", the limit, and a code for 1 dollar that has no "Pretend to pay" button.
- **Not checked:** anything with the real Bakong: its address, whether it accepts a server in Singapore, how long a token works, its limits. Tax and invoice rules are open too.
- **Next steps, all for the owner:** access to Bakong, a Telegram bot, the real site, and an accountant.

## Real payments and messages, part 2: automatic notices (2027-01-01)

A school can let TamDan send three short notices by itself, under Settings. **All three start switched off**, also in schools that already exist.

- **Absence:** to guardians who may see attendance, after the teacher submits. Once a day per student, not for excused absences, and only for today and yesterday. If the mark is corrected and no other absence is left that day, they hear that too. The register tells the teacher that guardians will be told.
- **New invoice:** to the student and the guardians who may see fees. A whole billing run makes one notice per person.
- **News:** the post is in everybody's inbox already, so this adds only the message outside TamDan. Not to its author.
- No notice names a student, a class, a mark or an amount. They always arrive in the TamDan inbox, and on email, phone or Telegram only with "Email & messages" on and the person's own choice.
- The guides of parents, students and teachers have a new task about it.
- Migration 0020, `src/server/services/auto-notices.ts`, `src/server/services/family.ts` (who in a family may hear about a learner, now shared with transport). Tests in `tests/auto-notices.test.ts` (12).
- Checked on a production build: switched on in the settings, a register sent from a phone in WebKit, and the notice in the guardian's inbox in English and in Khmer dark mode. Email and Telegram went to the local test inbox only.
- All 870 tests in 72 files pass on PostgreSQL 18 (three clean runs in a row). On the embedded database 864 pass and 6 that need a server are skipped. In the run before those three, a test process crashed once more (exit 3221226505, `tests/files.test.ts`). Its cause is still unknown.
- The test starter now also hides Telegram settings of the host from the tests.
- **Not checked:** delivery to a real phone or mailbox, and the Khmer text by a native speaker.

## Real payments and messages, part 1: Telegram (2027-01-01)

**No real message has been sent, and none can be** until the owner makes a bot and sets `TAMDAN_TELEGRAM_LIVE=1` on the real site. Demo institutions never send real ones, even then.

- **Connect Telegram** under Notifications: a person opens their own link (or scans the code), presses Start, and the page shows that it worked. One-time link, 15 minutes, for that institution only. TamDan asks for no phone number and doesn't keep the Telegram name.
- **To stop:** "Disconnect" in TamDan, `/stop` to the bot, or blocking the bot.
- **Email & messages** has Telegram as a third way to send. On a real site without a bot it isn't offered. In the demo "Pretend to connect" shows how it looks.
- Telegram can't recognise a repeated message. So after a lost answer TamDan doesn't send again by itself: the message is listed as "uncertain" and a person decides.
- The privacy page says in both languages what Telegram learns. `/platform/ready` has a line for it. Steps for the owner: [docs/GO_LIVE.md](docs/GO_LIVE.md#telegram-messages).
- `/api/cron` may now be called every minute: its hourly part runs at most once an hour per server process.
- Migration 0019, `src/server/services/telegram.ts`, `src/app/api/telegram/route.ts`, `scripts/telegram.ts` (`npm run telegram:setup`, `telegram:check`). Tests in `tests/telegram.test.ts` (21), with a stand-in for Telegram.
- Checked on a production build with a made-up bot: connecting, the page noticing it, a wrong secret refused, `/stop`, no token in pages or the server log; the demo button on a phone in WebKit; Khmer in dark mode; the ready page.
- All 858 tests in 71 files pass on PostgreSQL 18. On the embedded database 851 passed, 6 that need a server are skipped, and one failed: it wanted Khmer letters in the name "Telegram". That test is corrected and passes now. In an earlier PostgreSQL run a test process crashed again (exit 3221226505, `tests/events.test.ts`), this time with nothing else running beside it. The next full run was clean. Windows keeps no record of the crash, and the cause is still unknown.
- **Not checked:** the real Telegram, `npm run telegram:setup`, and the Khmer text by a native speaker.

## Ready for a pilot school, part 3: start small (2027-01-01)

- **Only the basics:** a button in setup step 2 and in the settings ticks students, employees, academics, attendance, announcements and reports, and nothing else. "Usual choice" ticks the normal selection again. Nothing changes before saving, and modules can be switched on later.
- **How it is going:** a card in the platform console for each institution. People per role, how many used TamDan in the last 7 days, open invitations, feedback, and for four weeks the classes, submitted registers and news. Counts only. The privacy page says so in both languages.
- Classes come from the timetable, also for days nobody has opened. Without that, a school that takes no attendance would have looked fine.
- **[docs/PILOT.md](docs/PILOT.md):** which school fits, what to agree on first, a plan for each week, questions for the last meeting, and a draft message to a school in English and Khmer.
- Files: `src/server/services/pilot.ts`, `src/app/w/[slug]/settings/module-presets.tsx`. Tests in `tests/pilot.test.ts` (4).
- Checked on a production build: a new school made on a phone in WebKit, basics chosen, saved and still there after a reload, short menu and short guide, gradebook switched on again in the settings. The console card in Chrome on a computer and a phone. The printed teacher guide fits on one page.
- All 837 tests in 70 files pass on PostgreSQL 18; on the embedded database 831 pass and 6 that need a server are skipped. In an earlier PostgreSQL run, at the same time as the embedded one, a test process crashed (exit 3221226505, this time in `tests/leave.test.ts`). The cause is still unknown. Alone, that file passed 3 times out of 3, and the next full run was clean.
- **Waits for the owner:** a school that agrees, and the real site ([docs/GO_LIVE.md](docs/GO_LIVE.md)). The plan has not been tried with a real school. Its targets are suggestions.

## Ready for a pilot school, part 2: a guide for each role (2027-01-01)

- **Guide** is in the menu of every page. It shows the 6 to 12 things a role does most often, in 2 to 4 steps each, with a button to the page. English and Khmer, and a layout for paper.
- Who may invite people can open and print the guide of every role. Everybody else gets only their own.
- The names of buttons in the steps come from the same texts as the buttons, so the guide can't fall behind when a button is renamed. It uses the institution's own words for students and classes.
- Tasks of modules that are switched off are left out, and so are tasks a person can't do (leave without an employee record, trips for staff who don't drive, fees a guardian may not see).
- For their first 14 days, people see a "New here?" card with a link to it on the home screen.
- Files: `src/lib/guides.ts`, `messages/*/guide.json`, `src/app/w/[slug]/guide/`. Tests in `tests/guides.test.ts` (6): every name exists in both languages, every task is allowed for its role.
- Checked on a production build in Chrome: all 11 roles, every task's page opens for that role. Phone pictures in WebKit, Khmer and dark mode looked at. All 833 tests in 69 files pass on PostgreSQL 18; on the embedded database 827 pass and 6 that need a server are skipped.
- **Not checked:** the Khmer text by a native speaker.

## Ready for a pilot school, part 1: feedback (2027-01-01)

- **Send feedback** is in the menu of every page, for every role: a problem, an idea or something good, with a short message. It also works in a read-only workspace.
- It goes to the platform operator (`/platform/feedback`), who can answer or mark it as read. The operator sees the institution, the roles, the kind of page and the kind of device, not the name. Ids of records are cut out of the page address.
- The school can't read it: workspace code has no database right on the table, and the school's audit log doesn't mention it. The person gets a notice in the inbox and reads the answer under "Your feedback".
- It is part of a person's own data copy, goes with a deleted account, and is removed a year after it was dealt with. The privacy page says so in both languages. Ten messages per hour and person.
- Migration 0018, `src/server/services/feedback.ts`, tests in `tests/feedback.test.ts` (10).
- Checked on a production build: sent from a phone in WebKit, opened from both menus in Chrome, answered by the operator, and read by the sender. All 827 tests in 68 files pass on PostgreSQL 18; on the embedded database 821 pass and 6 that need a server are skipped.

## Polish, part 4: Firefox and WebKit (2027-01-01)

Tested with Firefox 162 and WebKit 27.2, the engine of Safari, both from Playwright on Windows. The test tools are not part of the project.

- **Every screen:** 174 screens of the live demo in Firefox, WebKit and Chrome, at desktop and phone size (1,044 page views, read only). No page failed, had a script error, a broken picture, or was wider than the screen.
- **Real use** on a production build with a copy of the demo data, in both browsers and both sizes: take and submit attendance, homework with a file, a KHQR code in test mode, news with a photo, a heart and removing it, adding and importing students, quick search by keyboard, the staff month list and its CSV. On a phone also the menu and swiping the timetable. Signing in, dark mode and changing the language were checked on the live demo at desktop size.
- **Attendance without a connection:** prepared, server switched off, 20 learners marked, server on again, register sent. Works in both.
- **Three problems fixed:**
  - WebKit drew its own grey box over every list, and white text on dark blue disappeared. Lists now look the same everywhere.
  - On a phone the timetable showed Monday's classes under today's title until the page's code had loaded. Only the right day shows now.
  - The staff month field had no picker in Firefox and Safari on a computer. It is a list of the last 24 months now.
- Tests: one new test for the month list (817 in 67 files). One older test looked for two letters in encrypted data and could fail by chance; it is fixed. All 817 pass on PostgreSQL 18; on the embedded database 811 pass and 6 that need a server are skipped.
- The unexplained crash of a test process on Windows (exit 3221226505) came back once, in `tests/files.test.ts`. The same file then passed 15 times out of 15. About half of the computer's memory was free shortly after, so memory is probably not the cause.
- **Not checked:** the real Safari on an iPhone or Mac, and real Android phones. The WebKit build for Windows shows date fields as plain text, so Safari's date picker was not seen. Also open: a screen reader, and the Khmer text by a native speaker.
- **Next steps:** try TamDan on one iPhone and one Android phone; a Khmer reader fills in `khmer-review.csv`; then the open points in `docs/GO_LIVE.md`.

## Polish, part 3: the picture guide (2026-12-31)

- The PDF guide for every role was made again from the live demo: 94 pages, 199 pictures. New in it: prices from USD 5, the custom plan, the blue tick, personal data, two-step sign-in, the privacy page and the "Ready?" page. The PDF is not in the repository.
- All 157 page addresses in the guide were opened on the live demo with the right person, and each showed the expected page.
- **Next steps:** a Khmer reader fills in `khmer-review.csv`; TamDan is tried on real phones, in Safari and Firefox, and with a screen reader; then the open points in `docs/GO_LIVE.md`.

## Polish, part 2: contrast, screen readers and the Khmer sheet (2026-12-31)

- **Contrast** was measured in Chrome on every page the demo people can open, in light and dark: 586 page views before the fixes, 406 on desktop and 508 on a phone after them, in both languages. Borders of fields and hint texts were too pale. They now reach 3:1 and 4.5:1. What the script still reports was looked at by hand and is a false alarm.
- **Screen-reader basics** on the same pages: names of buttons, fields and links, headings in order, one main heading. Transcripts now start with their main heading. 14 dialogs, menus and the quick search keep the focus inside, close with Escape and give the focus back.
- **Phones:** hidden table headings no longer make pages wider than the screen, and two small controls are easier to touch.
- **Khmer review sheet:** `npm run khmer:sheet` writes every text with its English to `khmer-review.csv` for a Khmer reader. `npm run khmer:apply -- khmer-review.csv` shows and saves the corrections, and refuses a text that lost a `{placeholder}`. "Campus" and "archive" are now written one way everywhere.
- **Messages and webhooks** asked the web server's clock whether something was due, but the database had written the time. With a server clock that was behind, a new message waited for the next run. Both now use the database's clock.
- Tests: `tests/khmer-review.test.ts` (7) and one for the clock. All 816 tests in 67 files pass on PostgreSQL 18.
- A test process crashed once more on Windows (exit 3221226505, no message). The next full run passed. The cause isn't known. GitHub and Vercel (Linux) have not shown it.
- **Not checked:** a real screen reader, real phones, Safari and Firefox. No Khmer speaker has read the sheet yet.

## Polish, part 1: known problems fixed (2026-12-31)

- **Import and class places:** neither the preview nor the import looked at the places in a class. The preview now marks rows that don't fit, and the import checks again and takes turns with other imports. A learner who doesn't fit is added without a class, and the result names them.
- **Import and campuses:** someone who looks after one campus could import employees into another one. That is refused now, in the preview and again when saving. When several classes have the same name, the learner's own campus and the class that hasn't ended come first; before, it was chance.
- **Promotions** lock the target classes, so two promotions can't give away the same place.
- **Published news:** someone who publishes for one campus sees their own posts, posts for everyone and posts for that campus, not those of other campuses.
- **Words in the menu:** a training center sees "Trainees" and "Cohorts", a language center "Groups". Under Settings an institution can choose its own names for both lists.
- The invitation form is empty again after an invitation was sent.
- Tests: `tests/import-places.test.ts` (7). All 808 tests in 66 files pass on PostgreSQL 18.

## Ready for a real site, part 4: legal pages and the way to go live (2026-12-31)

- **Privacy page and terms** (`/privacy`, `/terms`) in English and Khmer, linked from every public page. They say only what the software does today, and both are marked **Draft: no lawyer has checked them**. The text is in `src/app/(public)/legal-text.ts`. A test checks that every cookie is named and that both languages have the same parts.
- **What the page promises is built:** counters with network addresses are removed after a day, ended sign-ins and used links after 30 days (`src/server/auth/tidy.ts`, with the scheduled work).
- **Ready for real schools?** (`/platform/ready`, operators only) checks 14 things on the site it runs on: demo mode, demo data, address, keys, two-step sign-in, database access, file store and more. It says what to do, and which points a program can't see.
- **Guide for the owner:** `docs/GO_LIVE.md`, a second site with its own database, step by step.
- The six files of the online demo were moved into its private store with `npm run files:move`.
- Tests: `tests/go-live.test.ts` (9). All 801 tests in 65 files pass on PostgreSQL 18; on the embedded database 796 pass and 5 that need a server are skipped. Checked in Chrome: 72 checks, phone and desktop, both languages, light and dark.
- The crash of a test process on Windows (part 2) came back twice in one run, while a build ran beside the tests and the computer had little free memory. The same run alone passed. Memory is the likely cause, not a proven one.
- **Blockers for real schools:** email is still simulated, so nobody can confirm an address on a real site. A paid plan at Vercel and Supabase, a lawyer's review, and a native Khmer reader are also needed. The real site doesn't exist yet.

## Ready for a real site, part 3: personal data on request (2026-12-31)

- **A copy** (`src/server/services/personal-data.ts`): an owner opens a learner's or employee's profile → **Personal data** and downloads everything the institution holds, as a page to read or as JSON. Confidential help requests are never in it, and the page says so in general, so nobody learns that one exists.
- **Erasing somebody who has left:** the owner types the name to confirm. Names, contacts, family links, homework, report cards, the admission form, comments, reasons and access go. Classes, attendance and results stay without a name, and invoices, receipts, payroll and certificates stay as issued. Guardians who are there only because of this learner go too, and the page names them first. Active people, owners and guardians of others can't be erased. It also works in a read-only workspace.
- **One's own account** (Account page): a copy, and deleting it with the password and the two-step code. The only owner of an institution must hand over first. Closed on the demo site.
- One list (`src/server/personal-data-rules.ts`) says what happens to every table. A test fails when a new table points to a person and isn't on it. The database itself refuses to give an erased record a name again (migration 0017).
- Tests: `tests/personal-data.test.ts` (14). After erasing, a search through every text field of the database finds the person only in issued documents. All 792 tests in 64 files pass on PostgreSQL 18.
- Checked in Chrome: copy, refusal for five other roles, erasing, wrong name, wrong password, phone and desktop.
- Limits: a member's own account keeps its name on work they did until they delete the account. Backups keep erased people until the backup is deleted. The headings in a copy are in English. How long records must be kept is for the institution to find out.

## Ready for a real site, part 2: photos and files outside the database (2026-12-31)

- **Private file store** (`src/server/files.ts`, migration 0016): with `TAMDAN_FILES=supabase`, homework files, photos of school news and registration documents go to a private Supabase Storage bucket. Without it they stay in the database, as before. TamDan still checks who asks for every single file.
- **Nothing is lost or left over:** a file goes up before its row is saved. A refused form removes it again, a deleted post deletes it, and a clean-up removes files that no row uses. While the store can't be reached, nothing is saved and the person is told.
- **Moving older files** (`npm run files:move`) compares every file before it leaves the database. Backups copy the files too, encrypted.
- Tests: `tests/files.test.ts` (8) and one more in `tests/backup.test.ts`, with a stand-in for the store. All 778 tests in 63 files pass on PostgreSQL 18.
- Tried with the real store of the demo project: 4 MB up in 0.8 s and back in 1.2 s, the same bytes. Without the server's key the file can't be opened or listed.
- One full test run on Windows ended with a crashed test process (exit code 0xC0000409, no message). It did not come back in the next runs, and its cause is unknown.
- Not checked: a virus scan of uploads (there is none), and the file store with many people at once.

## Ready for a real site, part 1: many people at once, and backups (2026-12-31)

First part of "Step 2" of the plan. Files outside the database, personal data on request, and the legal pages follow.

- **Tests on a real PostgreSQL server** (`TEST_PG_URL`): every test file gets its own database. Until now the tests ran only on the embedded one, which does everything one after the other. All 769 tests in 62 files pass on PostgreSQL 18. On the embedded database 765 pass and 4 that need a server are skipped. GitHub runs them on PostgreSQL 17 with every push.
- **At the same moment** (`tests/crowd.test.ts`): 25 payments, receipt and invoice numbers, the last places of a plan, one student number, one school from one form, and one sign-in code used twice. No mistake was found in the locks. Two servers that start together now take turns with the migrations.
- **Pages are five times smaller.** The load test showed that every page carried all the text of the app: about 520 KB in English and more in Khmer, plus both languages in the program code. The text is now one file per language that the browser downloads once (`src/server/wording.ts`, `src/components/i18n.tsx`). A page is now about 95 KB before compression, and the program code is a third smaller.
- **Load test** (`scripts/load-test.ts`), one server process on this computer, a synthetic school with 2,000 students and 120,000 attendance entries. Everyone opens a page every 2 to 5 seconds. 50 people: half of the pages within 43 ms, 95% within 119 ms. 200 people: 609 ms and 1.9 s (before the change: 1.1 s and 2.9 s). No page failed. The database needs 2 to 22 ms per page.
- **Backups** (`npm run db:backup`, `npm run db:restore`): encrypted, from one moment, opened again to check. Restoring works only into an empty database and compares every table. Practised with the local demo and with a copy of the live demo site: all tables, access rules, triggers and rights came back.
- The practice with the live demo found a fault that the local one could not: the rights of Supabase name a role that other servers lack. A backup now records every role it needs.
- Browser checks on the production build: 148 pages by 7 demo people and a visitor, changing the language without a reload, and attendance without a connection.
- Not checked: the live site under load (it is on free plans, so a load test could stop it), and a restore into Supabase itself.
- Nothing makes backups by itself yet: that comes with the paid plan of the real site.

## Safe accounts, part 1 (2026-12-31)

First part of "Step 1" of the plan to get ready for real schools: what needs nothing from the owner.

- **Two-step sign-in** (`src/server/services/two-step.ts`, migration 0015): a code from an authenticator app after the password, with 10 one-time recovery codes. Anyone can turn it on under Account. The password alone gives no session. Five wrong codes end a sign-in, one account gets 10 tries in 15 minutes, and no code works twice. A password reset doesn't turn it off.
- **Required where it matters:** the platform console opens only with it in production. An owner can require it from owners, directors, registrars, HR and finance officers under Settings; pages, actions, exports and calendar addresses stay closed until it is on.
- **On the demo site it can't be turned on**, because many people share those accounts. The screens say so.
- **Browser protection** (`src/proxy.ts`, `src/lib/csp.ts`): a Content-Security-Policy with a new nonce for every page, and HSTS.
- **Checks before publishing:** Vercel runs `npm run check` (types and all tests) before it touches the database or builds, so a failing test keeps the last good version online. `.github/workflows/checks.yml` runs the same on GitHub, plus migrations, demo data and a build with a real PostgreSQL 17 server.
- Lost phone and recovery codes: `scripts/reset-two-step.ts`, after making sure who is asking.
- Tests: `tests/two-step.test.ts` and `tests/release-checks.test.ts`. All 759 tests in 60 files pass, also in the time zone of the servers (UTC).
- Browser checks: the whole flow in Chrome on a production build (turn on, sign in with the app code and with a recovery code, the rule for a team, the operator, exports, the demo version, Khmer on a phone). 399 pages opened by 14 demo people and a visitor with nothing blocked. Attendance without a connection still works. A script planted in a page did not run.
- Not checked: a real authenticator app on a real phone (codes were compared with the examples of RFC 6238), a screen reader, Safari and Firefox, and the new Khmer text by a native speaker. The emails about changes are simulated.
- Still open in Step 1: real email (needs a domain and an email service), sign-in with Google and Facebook (needs developer accounts), error alerts.

## Blue tick for verified institutions (2026-12-30)

- The product owner approved the design picture. The tick reads **Verified school**, **Verified university** or **Verified training center**. It shows next to the name in the menu, on school news, in invitations, on the application page and in the list of workspaces. Pressing it on news, in the phone header, in an invitation or on the application page tells what was checked and when.
- An owner asks under **Settings** with the registration number, who issued it, an official phone or email, and a photo of the document. This works on every plan, also while read-only. An operator answers under **Verification** in the platform console: verify (after ticking both checks), decline with a reason, or remove the tick later with a reason.
- The two checks are the operator's own work. TamDan has no connection to an official register.
- The tick belongs to the checked name. When the name changes, it is gone until TamDan checks again (function `institution_verified_at` in migration 0014).
- The document is for operators only. It is deleted with every decision, never cached, and the workspace database role can't read it.
- The tick isn't part of any plan. The message to the owner about the answer is simulated, like all email.
- Demo data: Sunrise and Mekong have the tick, and Riverside has a request waiting, all with an invented document marked "Not a real licence".
- Checked: `npx tsc --noEmit`, `npm test` (739 tests in 58 files, 8 of them new in `tests/verification.test.ts`), and in Chrome with the production build: ask, withdraw, verify, rename and rename back, remove, and the document refused to other people.
- Not checked: a native speaker's review of the new Khmer text, and a screen reader.

## Prices and custom plans (2026-12-30)

| Plan | Month | Year | Active students | Campuses |
|---|---|---|---|---|
| Free | USD 0 | USD 0 | 50 | 1 |
| Starter | USD 5 | USD 50 | 300 | 1 |
| Growth | USD 15 | USD 150 | 1,500 | 3 |
| Campus | USD 40 | USD 400 | 10,000 | 10 |
| Custom | agreed | agreed | agreed | agreed |

- The product owner asked for prices from USD 5 and for a custom plan. USD 15 and 40 keep the earlier ratio between the plans. The operator can change every price in the console.
- Migration 0013 changes only plans that still held the old example prices. An institution keeps the price it agreed to until it changes plan or the operator moves it to the current terms.
- Custom plan: the owner asks under **Plan & billing** (students, campuses, how to pay, a note), also while read-only. The operator sees the request under **Plans** and makes a plan for that one institution, or declines with a reason. The owner then chooses and pays for it like any other plan.
- Nobody else can see or choose a custom plan. The services check it, and so does row-level security in the database.
- The message to the owner about the answer is simulated, like all email.
- Checked: `npx tsc --noEmit`, `npm test` (731 tests in 57 files, 7 of them new in `tests/custom-plans.test.ts`), and the whole flow in Chrome with the production build: ask, make, choose, invoice, another school refused, withdraw, decline.
- Fixed while checking: the "waiting" count in the console stayed after a request was answered.
- Not checked: a native speaker's review of the new Khmer text.

## Demo online (2026-12-30)

**https://tamdan-six.vercel.app** runs on Vercel's free plan with a free Supabase database in Singapore. It holds synthetic data only. Every push to `main` publishes it again.

| Checked on the live site | Result |
|---|---|
| Migrations during the build, four demo schools loaded | Done |
| Sign-in through the real form | 20 demo people |
| Every page type each person can reach, by following links | 1,647 openings, no server error |
| Another school's address, and pages without signing in | Refused |
| `/dev/demo`, `/dev/inbox`, `/api/cron` without its secret | 404 |
| Supabase's public web API | Refuses the tables tried, with the public and the service key |
| Saving a heart, publishing and removing news, uploading a photo | Works, also after a reload |
| Page speed from the owner's connection | About 0.2 to 0.4 seconds |

- Fixed: on the demo site the last button on the welcome page led to the closed sign-up form. It now says "Try the demo".
- Simulated: email, messages, KHQR payments and webhooks. Nothing leaves the site.
- Not tested: the daily job's first scheduled run, a load of many people at once, Safari, Firefox, real phones, and the Khmer text by a native speaker.
- Free plans: 500 MB, no automatic backups, and a Supabase project can pause after about a week without use. Vercel's free plan is for non-commercial use. **Don't put real student records here.**

## Ready for Vercel (2026-12-30)

The owner asked to put TamDan online on Vercel. The site holds synthetic data only; email, messages and payments stay simulated.

- Added: `vercel.json`, migrations during the build, a protected `/api/cron`, due work after people's actions, and a 4 MB upload limit on Vercel.
- Added: `TAMDAN_DEMO_SITE=1` for a public demo. Sign-up and password reset are closed, because no real email is sent. The sign-in form lists the demo people; the password is still needed.
- **First check on a real PostgreSQL server** (version 18, limited owner account): all migrations, the demo data, the switch to the restricted role, and 1,821 page openings by every demo person on a Vercel-style build, without an error. Several people writing at once is still not tested.
- Fixed: three assignment tests failed after 25 December because their deadline had passed. The whole suite was also run with the clock 100 days ahead.
- The owner chose **Supabase** for the database. Supabase shows the tables of `public` through a web API, and a test with its default rights could read the accounts table. Migration `0012` closes this. The connection checks Supabase's certificate; both were tested, the certificate against a real Supabase server.
- 56 files, 724 automated tests. How to deploy: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), section 1a.

## Role test (2026-12-25)

Every page, form and main job was tested as all 11 school roles, the platform operator and a visitor, on a production build with a separate copy of the demo data. Nobody could open records they shouldn't. **14 problems were found and fixed**, including a crash in the contract list, a teacher who couldn't be taken off a class after its period was closed, and import headers that weren't recognised. The plan, results, bugs and gaps are in [docs/ROLE_TESTS.md](docs/ROLE_TESTS.md).

| Command | Result (2026-12-25) |
|---|---|
| `npx tsc --noEmit` | Clean |
| `npm test` | 55 files, 718 tests passed |

Not tested: Safari, Firefox, real phones, a real bank app or messages, many people at once, and the Khmer text by a native speaker.

## Design plan (all 6 steps done, 2026-12-24)

The owner asked for all remaining steps, each pushed on its own.

1. **New look: done.** People have a coloured circle with their initials, and each class has its own colour, also in the timetable. Cards are rounder and softer, headings are bigger. On phones, "More" is a panel with coloured tiles that slides up and can be dragged down to close; questions such as "Archive this student record?" use the same kind of panel. "Saved" messages float above the page; errors stay next to the form.
2. **Home and school feed: done.** One home screen for every role. It starts with what waits for that person: the next class with one big button, late work first for the office, or the schedule, scores, payments and attendance of a learner. Below it, announcements are posts with up to four photos and a heart. There are no comments, and hearts are only counted: nobody sees who gave them.
   - Photos are made smaller in the browser, and hidden data such as the place is cut out there and again on the server. Only people who got the post, and its author, can open its photos, also with a direct link. The composer asks staff to share photos of learners only when the family agreed; TamDan can't check that.
   - The author, or someone who may publish to the whole institution, can remove a post. Its photos are deleted for good; the text stays in the publisher's list, marked as removed.
   - The old "Dashboard" is now "Attendance overview", because its other numbers are on the home screen.
   - `npm run db:seed` and the button at `/dev/demo` also add three posts with drawn pictures and two weeks of attendance to the Sunrise demo school. This only adds, and only once.
3. **Attendance and timetable: done.** The class details are folded, so the first learner is on the screen at once, and a learner takes about 40% less height. A ring at the bottom fills while the teacher marks; when everyone is marked, a short burst of confetti shows it. Submitting and correcting open a panel.
   - Timetable, computers: class names are always readable, only the hours in use are shown, a line marks the time now, and a class opens a panel with its details and links. Phones: a strip with the days of the week, and swiping between days.
   - Fixed: after a refused submit, the message stayed and paused the automatic saving, also when everyone was marked by then.
4. **People, search and a shorter menu: done.** Lists of students and staff show about twice as many people, and a badge only when something is unusual (withdrawn, invited, no account for staff). Opening someone moves their picture into a profile with a cover in their colour; the cover is on the screen at once while the rest loads.
   - **Ctrl+K**, or a press on the search box, finds people, classes and pages while you type. It follows the same access rules as the lists: a teacher finds only learners in their own classes, students and parents have no search, and another school is never searched.
   - The side menu has groups that fold when someone has 13 or more destinations. The browser remembers which groups are open. The class page keeps its forms and long lists folded.
5. **Scores and money: done.** Results show a ring with the weighted percentage and a line with the newest scores and the pass mark, newest result first. A learner sees only their own progress: no class average and no ranking.
   - Fees look like a bank app: a card with what is left to pay, how much is paid, the next date and "Pay now", then invoices and receipts. Paying shows its three steps, the time left as a bar, and a tick that is drawn when the payment arrives.
   - The finance overview has a ring for the received share and bars for the last eight weeks; each bar opens the payments of that week. Currencies stay separate everywhere.
   - `npm run db:seed` also adds five older published tests to the Sunrise class 7A, so there is progress to see.
   - Test receipts no longer say that money was received. The finance overview no longer says that families can't pay in TamDan.
6. **Final polish: done.** Empty pages, refused pages, "not found" and error pages have a small drawing made of the shapes of the logo, in both themes.
   - While a page loads, grey shapes show the layout of that page: a list of people, a form, a week, a register, scores, or a payment card. Moving inside an area, for example from Finance to Invoices, now also shows them at once.
   - If the answer takes longer than a moment, a thin line runs along the top. On phones, a deeper page comes from the right and the way back comes from the left. With reduced motion, nothing moves.

Checked for step 6: 710 automated tests (13 new for the loading shapes); on a production build in Chrome, the drawings and empty pages in both themes, on desktop and phone and in Khmer; loading shapes and the line with the server's answer held back; both directions on a phone, without the page getting wider; and the contrast of all text on 85 page openings (nothing too low on workspace pages; the tool misreads two texts on the welcome page and the figures above bars, which were checked by eye). The error page was not opened in the browser.

Checked for step 5: 697 automated tests; on a production build in Chrome, results, fees and the finance overview on desktop and phone in both themes, and a whole test payment from the amount to the receipt. One older test of the read-only API could fail by chance (a random id containing "555"); it now ignores ids.

Checked for step 4: 697 automated tests (3 new for quick search); on a production build in Chrome, the lists, both profiles, the moving picture and tab marker (also at phone size), quick search with the keyboard and in Khmer, the class page, and the contrast of all text on 87 page openings (none too low).

Checked for step 3: 694 automated tests; on a production build in Chrome at phone size, marking, the refused submit, marking all, submitting, a correction panel, real touch swipes between days and reloading on the chosen day; the week view and its panel on a desktop; both themes and Khmer.

Checked for step 2: 694 automated tests; on a production build in Chrome, the home screen of five roles on desktop and phone, in both themes and in Khmer; writing a post with photos, the heart, the photo viewer by keyboard, removing a post, and that another school gets "not found" for a photo.

Checked for step 1: 682 automated tests; on a production build in Chrome, the main lists, profiles, timetable, phone panel, a confirmation and a "Saved" message in both themes; the contrast of all visible text on 102 page openings (none too low); 360 px in English and Khmer. Fixed on the way: closing a panel puts the keyboard focus back where it was.

Not checked: Safari, Firefox, real phones.

## Light and dark mode (2026-12-23)

- Everyone can choose light, dark or the device's setting: a sun or moon button at the top, and all three options in the account menu, the phone menu and on the account page. Without a choice, TamDan follows the device.
- The choice is a cookie in that browser (`td_theme`), so pages arrive in the right colours. It isn't stored in the account.
- Printed pages are always light, and KHQR codes stay black on white.

Checked on a production build in Chrome: about 390 page openings in the dark theme by 11 demo people, with the contrast of every visible text measured (none too low); 102 openings in the light theme; following the device, a choice in another tab, reduced motion, the offline page, printing, scanning a KHQR code from a dark page, and 360 px in English and Khmer. `tests/theme.test.ts` checks the contrast of the colour tokens.

Not checked: Safari, Firefox, real phones. In browsers without view transitions the colours change at once. The offline page can show the device's colours for a moment before the saved choice.

## KHQR payments by families (2026-12-23)

**State: done in test mode. No real money moves, and nothing has been tried against the real Bakong service.**

- A student, or a parent who may see fees, chooses **Pay now with KHQR**, an invoice and an amount, and gets a code that lasts 10 minutes. TamDan asks the bank whether it was paid, records the payment and writes the receipt.
- The money goes straight to the account the institution owner enters under **Finance settings**. TamDan never holds it. Only the owner can change the account; every change is in the audit log and is emailed to all owners.
- Money that arrives but can't be recorded (for example because someone paid at the desk in the meantime) is never dropped: it waits under **Payments > KHQR payments > To check** for the finance office.
- One bank transfer can be recorded only once; the database enforces it.
- The code follows the National Bank of Cambodia's KHQR guideline and matches its published Java, C# and JavaScript examples. Its iOS examples with Khmer text have a different checksum, so names in codes are Latin letters only.
- Demo institutions only ever get test codes. In production, other institutions see no "Pay now" until live payments are switched on.

Checked: 666 automated tests (23 for KHQR); on a production build in Chrome, paying, too high an amount, late and expired codes, the receipt, retrying and closing a payment to check, the owner's settings, and that a teacher and another school can't open a code; the drawn code and the saved picture were read back by a QR library; 360 px in English and Khmer.

Not verified: a real bank app, the real Bakong service, its rate limits, token lifetime and production address (confirm with the National Bank), and the Khmer wording.

To go live, the product owner needs to: approve live payments; get a Bakong Open API token; put the three values from `.env.example` in the host's secret store; have each institution's owner enter its own Bakong account; then pay a very small real invoice and compare it with the bank statement.

## Student and parent home (2026-12-23)

- The first screen of a student, and of a parent for each linked child, shows the next classes, the three newest published scores, what is left to pay and attendance, each with a link to the full page.
- On a phone, scores and payments are in the bottom bar. The inbox is the bell at the top.
- **Changed by the owner's decision:** a newly linked parent sees fees, invoices and receipts unless staff untick it. Links made before this change keep the setting they had. Adult learners still have to agree first.
- Families can now also pay by KHQR, see above.
- The overview only combines services that check access themselves (`src/server/services/portal.ts`). 5 acceptance tests.

## Brand and welcome page (2026-12-23)

- The owner's TD logo replaces the old one in the header, sidebar, browser tab and installed-app icons. It was redrawn as a vector; the overlap with the original picture is 99%.
- The interface colours come from the logo: navy for structure, blue for actions, cyan as an accent, cool white instead of cream. Every text pairing was calculated to be at least 4.5:1.
- `/` is now a welcome page with sign-in and "Create new account", a small working register that shows what the director and a parent see, what each role can do, and how to start. Sign-in, sign-up and password pages have the same look. Someone who is signed in gets a link to their workspaces instead of the form.
- The welcome texts in Khmer are machine-drafted, like the others, and need a native review. The page says that តាមដាន ("to keep track") is where the name comes from: the owner should confirm that.
- Not checked in Safari or Firefox, or on real phones.

## Motion (2026-12-22)

One motion system for every screen (`src/app/motion.css`): pages and sections, menus, the phone menu, the sidebar, expanders, messages, marking buttons, progress bars, loading placeholders and button presses. Expanders now also show an arrow; many had no sign that they open. Escape closes the phone menu and the account menu. Fixed: with reduced motion on, spinners flickered; they now fade slowly and everything else is instant.

Checked in Chrome on a production build, frame by frame: opening, closing and reopening halfway, nothing left running afterwards, reduced motion. Not checked in Safari or Firefox, or on real phones; in browsers without the newest CSS, expanders open at once instead of unfolding.

Also fixed on phones: the members page was 13 px too wide with a long role name, and small links on the dashboard are easier to tap.

## Phase 5: platform growth (built 2026-12-22)

The spec (section 8) lists phase 5's modules and outcome but no milestones, so the coordinator split it into six:

| # | Milestone | State |
|---|---|---|
| P5-0 | Foundation: migration 0008, plan guard in the database, shared banners and form locking | **Done** |
| P5-1 | Trials, plans, limits and the read-only state | **Done.** Checked on the real screens |
| P5-2 | TamDan invoices, recorded payments and the platform console | **Done.** 29 tests together with P5-1; checked on the real screens |
| P5-3 | Integrations: read-only API, private calendar address, webhooks | **Done.** 58 tests; checked on the real screens |
| P5-4 | Offline attendance in the web app | **Done.** 32 tests; checked in a real browser with the server stopped |
| P5-5 | Phase 5 verification | **Done, with skipped checks listed below.** 6 acceptance tests |

Spec outcome to prove: "A school manages its TamDan subscription independently from student tuition. A plan change preserves authorized data access and export."

Decisions made by the product owner (2026-12-22):
- Plans are tiers by size: a fixed price with limits on active students and campuses and a set of modules. The first example prices (25, 75 and 200 USD a month) were replaced on 2026-12-30, see "Prices and custom plans". The operator edits them in the platform console.
- A new institution gets a 30-day trial with everything on, then 14 grace days, then read-only until it chooses a plan. Reading and exporting always work and nothing is deleted.
- TamDan issues an invoice and the operator records the payment. There is no card checkout, and no money moves in the app.
- No mobile app and no mobile API: the web app only.

### P5-1 Trials, plans and limits
- The database enforces the plan on every workspace transaction (migration 0008), so a forgotten check in a service or screen can't get around it. Ending someone's access, opting out of messages and logging exports always work.
- A module outside the plan stays visible: view and export only. It can be switched off, not on again.
- Limits stop new active students and campuses, also when two people add one at the same moment. Nobody already there is removed. A plan that is too small for the present numbers can't be chosen.
- Every change is previewed: price, start date, what becomes view-only. If the price moved meanwhile, TamDan asks again.
- An upgrade is charged for the days left and starts when paid. A smaller plan or another billing interval starts at renewal.
- Only the owner sees dates and prices. Other people see "read-only for now" without the reason.
- Owners get simulated reminder emails 7 days and 1 day before a trial ends, when it has ended, 3 days before read-only and when it is read-only.

### P5-2 Billing and platform console
- Invoices have their own numbers (TD-000001) and share nothing with student invoices. Issued amounts and terms can't be changed in the database.
- Payments may be partial. A credit lowers what is owed. A bounced payment is reversed with a linked entry; the invoice opens again and the period it paid for is withdrawn.
- Renewal invoices are issued 14 days before the end, once. A renewal paid during the grace days leaves no gap; paid later, it starts that day.
- A paying institution keeps its agreed price and limits when the operator edits the plan. The operator can move it to the current terms at the next renewal; the owner sees that in advance.
- The console shows counts only, never a student, employee or school fee record.
- Browser check (2026-12-22): a lapsed school chose a plan, printed its invoice, the operator recorded the payment, and the school could add students again.
- Phone width and automated accessibility passed on 14 pages in English and Khmer.
- Limitations: no tax lines on TamDan invoices, no refunds or overpayments, one invoice open at a time. A lapsed school with too many students for the plan it wants must take a larger plan or ask for a longer trial, because it can't withdraw students while read-only. Nothing stops one person from starting several trials with several institutions.

### P5-3 Integrations
- Read-only API (`docs/API.md`) for students, employees, classes, enrollments and submitted attendance. No birth dates, contacts, guardians, HR records, notes or reasons. The owner makes a key for each program, chooses what it reads and an end date of at most a year, and can revoke it at any time. The key is shown once; only its hash is stored.
- Private calendar address: teachers and students can add their own timetable to a calendar app. It shows classes, rooms and times, never people. Access is checked on every fetch.
- Webhooks: a message with ids and counts when something happens, signed, with a permanent delivery id, five attempts and visible failures. Events start inside `audit()`, in the same transaction as the work they report, and can't make that work fail.
- **Webhooks are simulated: nothing is sent.** Every screen says so. The real sender (`TAMDAN_WEBHOOKS_LIVE=1`) needs the owner's approval and refuses addresses inside private networks.
- Browser check on a production build (2026-12-22): made a key, read students, was refused employees, a wrong key and a key in the address; revoked it and it stopped at once; a new student produced one event with only an id; a calendar address returned 151 lessons at the right time.
- Phone width and automated accessibility passed on 9 pages in English and Khmer.
- Limitations: a key covers the whole institution, not one campus. A lost signing secret needs a new endpoint. No real calendar app and no real receiver was tested. When the plan leaves integrations out, keys and calendar addresses stop.

### P5-4 Offline attendance
- Off until the owner turns it on, and only on a device where the teacher presses "Prepare for offline use". Only today's own or covered registers.
- This is the single exception to "no personal records in the browser" (`docs/OFFLINE.md`). Class lists and marks are kept in IndexedDB, encrypted with a key that can't be read out. The service worker still keeps public files only. The encryption doesn't protect against someone using the unlocked device; the screen says so.
- Names disappear at the end of the institution's day. Unsent marks stay for at most 7 days, clearly labelled. Signing out deletes everything and asks first when marks are unsent. Another account signing in deletes the first person's data.
- The server decides everything when marks arrive: class assignment, class list, date and version. The same register is never submitted twice, and a register changed by a colleague is shown side by side, never overwritten.
- Browser check on a production build (2026-12-22): prepared, **stopped the server**, opened TamDan, marked 20 learners, closed the page, reopened it and the marks were there; started the server again and the register was submitted once. Also: sign-out question, second account, conflict, keep the server's version. The offline screens fit 360 px.
- Limitations: a device that was never prepared shows the browser's normal error. Expiry needs TamDan to be opened on that device and trusts its clock. Not tested on real phones or in Safari.

### P5-5 Phase 5 verification (2026-12-22)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | Clean |
| `npm test` | **47 files, 638 tests passed**, also in a clean copy after `npm ci` |
| Production build from the clean copy | Pass. `/dev/*` answers 404; signed-out visitors are sent to sign-in; `/platform` answers 404 for everyone but an operator |
| Every page, two details of each kind and every export link, as 19 demo people | 1,905 page openings, no error screens. A sample of pages of another institution: none opened |
| The same for Sunrise after its payment was reversed (read-only) | The same pages and exports opened as before, no error screens |
| Plan change (acceptance test) | Seven exports have the same number of rows before, on the smallest plan and when read-only |
| 360 px width and automated accessibility, English and Khmer | Pass on the new pages |
| Khmer catalogue | 5,849 texts, complete, placeholders match |
| Migrations 0008 and 0009 on a copy of an older local database | Pass. Existing institutions start a new trial; existing demo institutions get complimentary use |

Found and fixed during verification:
- The payroll export stores when it was last exported, so the plan guard refused it in a read-only workspace. Migration 0009 allows that one mark. An acceptance test now exports every file in both states.
- After an upgrade, the renewal would have used the terms from before the upgrade.
- The offline page said "connected again" when Wi-Fi was on but TamDan couldn't be reached. It now asks the server.

Not verified in phase 5:
- A real PostgreSQL server with several people acting at once (the last place in a plan, two operators recording one payment, two webhook workers).
- Real phones, Safari and a real loss of mobile signal. Offline was tested in Chrome on this computer with the server stopped.
- A real webhook receiver, a real calendar app, and printing a TamDan invoice on paper.
- Native review of the Khmer texts.

Needed before real customers: your own prices, business details and payment instructions in the platform console; local advice on invoice contents and tax; an identity service with MFA for owners and operators; an email provider, because reminders are simulated.

## Phase 4: campus services and communication (built 2026-12-22)

The spec (section 8) lists phase 4's modules and outcome but no milestones, so the coordinator split it into six:

| # | Milestone | State |
|---|---|---|
| P4-0 | Foundation: migration 0006, permissions, two service roles, module switches, notices, delivery engine with retries | **Done.** 19 tests |
| P4-1 | Library (catalogue, loans, holds) and inventory (stock, equipment) | **Done.** 46 tests; checked on the real screens |
| P4-2 | Transport (routes, riders, trips) and dormitories (rooms, stays) | **Done.** 54 tests; checked on the real screens |
| P4-3 | Events (registration, attendance) and certificates (issue, revoke, public check) | **Done.** 40 tests; checked on the real screens |
| P4-4 | Help requests, email and opt-in messages with delivery results | **Done.** 48 tests; checked on the real screens |
| P4-5 | Phase 4 verification | **Done, with skipped checks listed below.** 6 acceptance tests |

Spec outcome to prove: "A school enables only the services it uses. Delivery failures are visible and retries do not duplicate messages."

Decisions made for phase 4:
- **No real email or phone message is sent.** The only delivery provider is a simulation that writes to the local test inbox. A real one needs the owner's approval, an account and credentials.
- Phone messages are opt-in: only the person can turn them on, and they confirm the number with a code. Email goes to verified account addresses and can be turned off. Choices are kept per institution.
- Every delivery has one id that is given to the provider with each attempt, so a retry after a lost answer is recognised as the same message. If a provider can't do that, an unanswered message is never resent automatically; a person decides.
- Two new roles, librarian and campus services officer. Neither can open student or employee records.
- All eight modules are off until the institution owner turns them on.
- No fines, transport fees or room charges: TamDan doesn't invent prices. Charges can be added by hand in Fees.
- A server process sends due messages every 20 seconds. Hosting without a long-running process needs a scheduler instead (`TAMDAN_MESSAGE_WORKER=0`).

### P4-1 Library and inventory
- Lending desk: choose a borrower, enter or scan a copy code, see the due date, lend. It refuses with the reason: on loan, set aside, limit reached, lost, borrower has left.
- Lending periods and limits are the institution's own. The starting values are labelled "suggested" until saved. There are no fines.
- Holds: a returned copy is set aside for the first person waiting, who is told. If it isn't collected in time it passes to the next person.
- Readers see how many copies are free, never who has the others. Loan history is visible only to the borrower and library staff.
- Stock on hand is always the sum of its movements and can't go below zero. Movements are never edited; a wrong count is corrected with a reason.
- Equipment has a tag, a condition and one holder at a time. Offboarding an employee shows how many loans and pieces of equipment they still hold.
- Browser check (2026-12-22): refused loans, a loan, a return that went to the next person waiting, a reminder, issuing more than the stock (refused), issuing 3 boxes (8 to 5), CSV, access as learner and driver, offboarding warning.
- Phone width and automated accessibility passed on 17 pages in English and Khmer.
- Limitations: no barcode scanner was tested (a scanner that types the code should work). Lost items aren't charged.

### P4-2 Transport and dormitories
- Routes have a vehicle, a driver, an optional assistant and stops with times. Seats are counted for each direction on every date, so a route can't be overbooked for a later day.
- Drivers use a phone-first boarding list for their own routes only: Boarded, Not boarded, Got off. A trip can't be completed while someone is unmarked or still on board. "Not marked" is never shown as absent.
- The driver sees names, class and stop. There are no phone numbers or emergency contacts.
- Learners and guardians who may see the schedule see the route, stop, times, vehicle and today's boarding state for their own learner only.
- Dormitories: beds are checked for every date of a stay. Someone who hasn't left on the planned day keeps the bed, and is listed under "Needs attention".
- TamDan asks for no gender or other personal field and applies no placement rule; the assign screen says so. Residents don't see roommates' names.
- Learners who withdraw stay on the lists until a person decides, and are shown under "Needs attention".
- Browser check (2026-12-22): a driver opened the list, marked 8 riders, everyone got off, completed the trip; the guardian saw "Got off at 17:42"; the last free bed in a room was given and the room was no longer offered.
- Phone width and automated accessibility passed on 19 pages in English and Khmer.
- Limitations: no live vehicle position. Dormitory changes send no notice. The boarding list needs a connection.

### P4-3 Events and certificates
- Events: draft, publish to an audience, cancel with a reason. Registration can have a limit; then people wait in line, and the first in line gets a freed place and is told.
- Guardians can register a linked learner. Nobody sees who else registered. Managers record who came and download a CSV.
- Certificates: templates with checked placeholders, a preview of the exact list and wording, then issue. An issued certificate never changes, also when the template or the institution's name changes later. A mistake is revoked and replaced by a new, linked certificate.
- Nobody can issue a certificate to themselves or to a learner they are guardian of.
- Public check: anyone with the 20-character code sees the institution, title, name, number, date and Valid or Revoked. Codes are random (100 bits) and checks are limited per address. The page says that it doesn't mean official recognition.
- Browser check (2026-12-22): guardian joined a waiting list and registered for another event, a freed place went to the next in line, CSV, issue preview left out 8 people who already had one, public check signed out, unknown code.
- Phone width and automated accessibility passed on 15 pages in English and Khmer, including the public page.
- Limitations: paper certificates can't be checked while the module is off. The limit per address relies on the proxy setting `x-forwarded-for` correctly. No calendar export.

### P4-4 Help requests and messaging
- Help: topics with named agents, a conversation, internal staff notes, assignment and status. A reply to a waiting or resolved request reopens it.
- Confidential topics are read only by the requester and the named agents. The owner can't open them, and lists, counts, search, the audit log and message results don't show that such a request exists. A confidential topic can never be made open. Someone who manages topics can name themselves as an agent; that is audited and the other agents are told.
- Help numbers are random, because a gap in a sequence would reveal a hidden request.
- Notices say only that something happened, with the request number. The answer itself is never in an email.
- Messaging: compose, check how many people each channel reaches and why others are left out, send once, see each result, try failures again, cancel what is waiting.
- Results of automatic notices are shown as totals without names, because "who got a notice" can be private.
- Phone messages: up to 300 characters (our limit). The person confirms their own number with a 6-digit code; five wrong tries end that code. No function lets staff opt someone in.
- Browser check (2026-12-22): guardian request, internal note (absent from the guardian's page and page source), reply, inbox and email notice, wrong and right phone code, broadcast to teachers, failed delivery tried again, owner sees no confidential request.
- Phone width and automated accessibility passed on 8 pages in English and Khmer.
- Limitations: broadcasts go by email or phone only, not to the TamDan inbox. An owner without an employee record can answer requests but can't be assigned one. No attachments.

### P4-5 Phase 4 verification (2026-12-22)

| Check | How | Result |
|---|---|---|
| Spec outcome 1: a school enables only the services it uses | Each of the 8 services switched off alone: it refuses everyone, the owner included, and leaves the menu; the others keep working (`tests/acceptance/phase4.test.ts`) | Pass |
| Spec outcome 2: delivery failures are visible | Automated test and the real screens: failures come first, with the reason | Pass |
| Spec outcome 2: retries don't duplicate messages | Lost answer, stopped worker, two workers, repeated "Send", repeated "Try again" (`tests/phase4-core.test.ts`, `tests/acceptance/phase4.test.ts`) | Pass with the simulated provider |
| History can't be rewritten | Direct UPDATE and DELETE as the workspace role, 17 cases | Pass: the database refuses all of them |
| Institution isolation | Unfiltered reads of 31 phase 4 tables, and 16 direct ids from another institution | Pass |
| Roles | 11 roles or people against all 8 services; librarian and services officer can't open student or employee records | Pass |
| Confidential help requests | The owner's queue, search, message results and the audit log don't mention one | Pass |
| Leaving the institution | An offboarded driver loses trips and equipment pages; the route is listed under "Needs attention" | Pass |
| Every page as every role | 105 pages as 17 demo users, plus the same pages of an institution they don't belong to | Pass. No error screens, no dead menu links. Dara reaches Mekong by design, as a guardian there |
| Phone width (360 px) and automated accessibility | 60 pages in English and in Khmer | Pass. Small links enlarged, including the "back" link on every page |
| Production build | Clean checkout, `next start` with dev tools off | Pass. Developer pages 404, private pages `no-store`, signed-out visitors redirected from pages and refused on exports, public certificate check works and limits repeated checks |
| Upgrade of existing data | Migrations 0006 and 0007 applied to a copy of the existing development database | Pass |
| Khmer | Every English key has a Khmer text with the same placeholders (5,207 keys) | Pass. **Machine-drafted: needs native review** |

Not verified for phase 4: any real email or phone message, a real PostgreSQL server with several people acting at once (last seat, last bed, last copy, two message workers), real phones, barcode scanners, screen readers, and printing a certificate on paper.

Sub-agent rules for phase 4 are in `docs/PHASE4_BRIEF.md`.

## Phase 3: workforce and finance (built 2026-12-22)

The spec (section 8) lists phase 3's modules and outcome but no milestones, so the coordinator split it into six:

| # | Milestone | State |
|---|---|---|
| P3-0 | Foundation: migration 0005, permissions, module switches, exact money arithmetic, invoice numbering and balances, guardian visibility of results and fees | **Done.** 26 tests |
| P3-1 | Leave: types, allowances, requests, decisions, cover for classes | **Done.** 26 tests; the spec outcome checked on the real screens |
| P3-2 | Staff attendance, contracts, payroll export | **Done.** 35 tests; run approval and export checked on the real screens |
| P3-3 | Fees: plans, scholarships, invoices, adjustments, outstanding balances | **Done.** 28 tests |
| P3-4 | Payments: partial payments, receipts, reversals, reconciliation, fee pages for learners and guardians | **Done.** 26 tests; the spec outcome checked on the real screens |
| P3-5 | Phase 3 verification | **Done, with skipped checks listed below.** 7 acceptance tests |

Spec outcome to prove: "HR approves leave and arranges cover. A cashier records a partial payment and issues a receipt showing the remaining balance."

Decisions made for phase 3:
- Money is stored in whole minor units with a currency. Amounts in different currencies are never added together.
- Issued invoices, payments, receipts and reversals can't be edited or deleted. The database refuses it for all workspace code; corrections are linked records.
- TamDan only records money received elsewhere. It has no online payment.
- No tax rule, pay formula or legal leave entitlement is built in. Institutions enter their own, and need qualified local review.
- The new modules are off until the institution owner turns them on. Directors get no HR or finance access; they can only arrange cover. As a result, only an owner can invite a finance or HR officer.
- Guardians see fees only when their link allows it. Since 2026-12-23 a new link allows it by default.

### P3-1 Leave and cover
- Institutions define their own leave types, days per leave year and the month the leave year starts. TamDan suggests no legal entitlement.
- Employees see the number of working days and what remains before sending a request. Overlaps, days beyond the allowance, and requests that cross into the next leave year are refused.
- HR approves, declines (with a note) or cancels. Nobody can decide their own request, so an HR officer's own leave needs another HR officer or the owner.
- Approving shows the classes affected and how many still need cover. HR or a director assigns a free substitute; people with a clash are listed with the reason.
- A substitute can open only that session's register, from the class date until 3 days later. Corrections stay with the class teacher and the office. Cancelling the cover removes access at the next request.
- Leave types and reasons are visible only to the employee and people with `leave.manage`. Someone arranging cover sees only that a teacher is away and when.
- Browser check (2026-12-22): request, approve, assign cover, substitute submits the register, another teacher refused, withdraw, decline, cancel. Changing the leave settings was tested in the service only.
- Limitation: on the desktop timetable, "Covered by" can be cut off when two classes are side by side. The phone view and the Cover page show it in full.

### P3-2 Staff attendance, contracts and payroll export
- Staff attendance: one sheet per day. People start as "not marked" and are never counted as absent for that reason. Approved leave is prefilled without its type. Changing a saved entry needs a reason, and two people can edit one sheet without losing each other's rows.
- Contracts: draft, sign, amend, end. Signed terms can't be edited; an amendment is a new contract that ends the old one. Nobody can prepare or sign their own contract. TamDan records the signing date, not a signature.
- Payroll export: base pay from signed contracts plus components the institution defines itself. There is no tax rule, legal rate or pay formula, and nothing is prorated automatically: the run flags what a person must decide. Every screen and file says the amounts need qualified local review.
- Draft → in review → approved. Anyone who prepared, changed or submitted a run can't approve it, so an institution needs two people with payroll access. Only an approved run can be exported, and it can't change afterwards.
- Payroll needs whole-institution permission; a campus-limited HR officer can't open it. Directors, teachers and finance officers see only their own contract and attendance.
- Browser check (2026-12-22): HR prepared and submitted a run, the export was refused, the owner approved it and the CSV matched the screen.
- Not included: payslips, paying anyone, contract file uploads.

### P3-3 Fees, scholarships and invoices
- Fee plans have items and a payment schedule whose percentages add up to exactly 100%. A plan that has been billed can't change; copy it instead.
- Scholarships are a percentage or a fixed amount. Together they never exceed the charges they apply to. Changing or ending one never touches an issued invoice.
- Billing a class, a programme or chosen learners goes through a preview. If anything changed since the preview, the server refuses and shows it again. A learner is billed once per plan.
- Issued invoices never change. Corrections are numbered credits or extra charges with a reason, or a void when nothing is paid.
- Overview per currency: invoiced, received, outstanding, overdue, how late, and a CSV of outstanding balances.
- Nobody can give a scholarship, credit or void to themselves or to a learner they are guardian of.
- Limitation: the overview and the invoice list work out balances for all matching invoices at once. Not timed with thousands of invoices, or with a full batch of 500 learners.

### P3-4 Payments, receipts and reconciliation
- The cashier records money already received, splits it over invoices and confirms. The receipt keeps the figures of that moment, prints on A4 or a narrow roll, and is readable by the learner and permitted guardians.
- A retry after a lost response returns the first receipt instead of recording a second payment.
- Overpayments are refused. There are no credit balances, refunds or payments in another currency than the invoice.
- A mistake is corrected by reversing the whole payment, once, with a reason. The original receipt stays and shows "Reversed".
- Reconciliation compares recorded payments with counted cash or a statement. A difference needs a note, and a closed reconciliation can't be edited.
- Browser check (2026-12-22): USD 50.00 paid on an invoice of USD 300.00 with USD 120.00 paid before. The receipt shows USD 130.00 left on the invoice and USD 580.00 owed in total. The learner and guardian can open it; the director, the teacher and HR can't open receipts or finance pages.
- Not verified: two cashiers at the same moment on a real PostgreSQL server, and a physical receipt printer.

### P3-5 Phase 3 verification (2026-12-22)

| Check | How | Result |
|---|---|---|
| Spec outcome 1: HR approves leave and arranges cover | Automated test and the real screens, including the substitute's register | Pass |
| Spec outcome 2: a cashier records a partial payment and the receipt shows the remaining balance | Automated test and the real screens | Pass |
| Modules work together | Unpaid leave appears on the staff sheet without its type and flags the payroll line; pay isn't changed automatically (`tests/acceptance/phase3.test.ts`) | Pass |
| Issued records can't be changed | Direct UPDATE and DELETE as the workspace role on 16 cases (`tests/finance-core.test.ts`) | Pass: the database refuses all of them |
| Institution isolation | Unfiltered reads of 23 phase 3 tables, and direct ids from another institution | Pass |
| Module switches | Each phase 3 module switched off alone refuses everyone, including the owner; payroll goes off with contracts | Pass |
| Roles | HR, finance, director, registrar, teacher, student and guardian against every new area | Pass |
| Every page as every role | 68 pages as 14 demo users, plus the same pages of an institution they don't belong to | Pass. No error screens, no dead menu links, no access to another institution |
| Phone width (360 px) and automated accessibility | 38 page views in English and in Khmer | Pass. Two small links enlarged |
| Production build | Clean checkout, `next start` with dev tools off | Pass. Developer pages 404, private pages `no-store`, signed-out visitors redirected from pages and refused on every export |
| Upgrade of existing data | Migration 0005 applied to the existing development database | Pass |
| Khmer | Every English key has a Khmer text with the same placeholders (3,618 keys) | Pass. **Machine-drafted: needs native review** |

Not verified for phase 3: a real PostgreSQL server with several people writing at once, real phones, screen readers, printing on paper or a receipt printer, and review of the payroll, invoice and leave wording by a qualified local professional.

Sub-agent rules for phase 3 are in `docs/PHASE3_BRIEF.md`.

## Phase 2: learning and academic progress (built 2026-12-22)

The spec (section 8) lists phase 2's modules and outcome but no milestones, so the coordinator split it into six:

| # | Milestone | State |
|---|---|---|
| P2-0 | Foundation: migration 0004, permissions, module switches, shared grading arithmetic | **Done** (`12cd931`, `6f09d4b`) |
| P2-1 | Gradebook: grading scales, assessments, result entry, review → approve → publish, amendments | **Done.** 10 tests; the full spec outcome checked in the browser |
| P2-2 | Assignments and submissions | **Done.** 7 tests; upload, refusal and download permissions checked in the browser |
| P2-3 | Final course results, report cards, GPA and credits, transcripts, cohort promotion | **Done.** 12 tests; the full registrar flow checked in the browser |
| P2-4 | Course registration (prerequisites, add/drop windows, credit limits) and vocational competencies | **Done.** 20 tests; add, drop and recording an outcome checked in the browser |
| P2-5 | Admissions: cycles, applications, decisions, enrolling accepted applicants | **Done.** 12 tests; checked in the browser from application to enrollment |
| P2-6 | Phase 2 verification: acceptance tests for the spec outcomes, Khmer, phone layout, module switches | **Done, with skipped checks listed below** |

Spec outcomes to prove: "A teacher enters results, a reviewer approves them and the learner sees only published results. A registrar advances a cohort without losing history."

### P2-1 Gradebook
- Each institution configures its own grading scales. An optional example scale is labelled as an example; TamDan never presents a scale as official.
- Workflow: draft → in review → returned or approved → published. A reviewer can't approve results they submitted themselves. Results can't be submitted until every learner has a score or a mark (absent, excused, missing).
- Learners and guardians see only published results; there is no sign of drafts, reviews or averages before that. After publishing, a change is an amendment with a required reason, and the original value is kept.
- Browser check (2026-12-22) as teacher, registrar, learner and guardian: incomplete and over-maximum scores refused, submit, return with comment, resubmit, approve, publish, inbox notice, amend. The learner's screen was checked before each step became public.
- Publishing results creates an in-app notice that also appears in the announcements list for people who can publish announcements.

### P2-2 Assignments
- Learners submit text and up to 3 files (5 MB each: PDF, PNG, JPG, DOCX, TXT, checked by content). Every attempt is kept, late work is flagged, and an account can submit at most 30 times an hour.
- Files are stored in the database and downloaded only by the learner, their teachers and staff with `grades.view`; everyone else gets 404. Guardians see the status only.
- Not included: virus scanning of uploaded files. Add it before real use (see `docs/DEPLOYMENT.md`).
- Phone width (360 px) and automated accessibility passed on 12 page views in English and in Khmer for P2-1 and P2-2.

### P2-3 Report cards, transcripts and promotion
- Finalizing a class computes final results from published assessments only. Changed results create a new record and keep the old one as superseded. A registrar's manual or transfer entry is never replaced by recalculation.
- Report cards are snapshots: drafts are staff-only, published cards never change, and a withdrawn card stays on record. Transcripts show GPA and credits per period and overall, and are labelled unofficial.
- Promotion: passed learners are suggested for promotion, those who did not pass repeat, and those without a final result stay on hold until the registrar decides. Applying runs once, closes old enrollments and opens new ones; nothing is deleted.
- Browser check (2026-12-22): finalized Grade 7A, generated 20 draft cards, published one (hidden from the learner before, visible after), then promoted 19 learners to Grade 8A with 1 repeating. The old class stayed in the learner's history.
- Phone width and automated accessibility passed on 14 pages in English and Khmer.
- Limitations: graduating or withdrawing learners in a promotion ends their student access as soon as it is applied, even with a later date (the screen says so). A withdrawn result keeps its reason in the note field.

### P2-4 Registration and competencies
- Registrars set one add/drop window per period (in the institution's time zone) with optional credit limits, and course prerequisites with an optional minimum percentage; circular prerequisites are refused.
- Students add and drop sections at their own campus. Every section shows why it can or can't be added: window, seats, prerequisites, clash, same course twice, credit limit. Repeated taps never create two registrations.
- Staff can override a failed check with a required reason; the audit record lists what was overridden.
- Competencies belong to a course or trade. Trainers record "competent" or "not yet competent" with evidence for their own groups; every judgement is kept and the latest counts.
- Checked 2026-12-22 in the browser and at 360 px in English and Khmer (6 pages).
- Not verified: two students racing for the last seat on a real PostgreSQL server. The embedded test database runs transactions one at a time, so the row locks have not been exercised under real concurrency.

### P2-5 Admissions
- Directors and registrars create cycles, open or close them and share `/apply/<slug>`. Only open cycles are public; an unknown institution, admissions turned off or nothing open all give the same 404.
- Applicants use their own verified TamDan account and see only their own applications. There is no lookup by name, student ID or birth date. Applying never gives workspace access.
- Review: submitted → under review → accepted, waitlisted or rejected (a note is required for the last two). Accepting beyond capacity needs a recorded override. Enrolling creates the student record, program enrollment and optional class placement in one transaction.
- Browser check (2026-12-22): validation, submit, review, accept, enroll with invitation; an applicant opening the staff page by direct link gets "Page not found". Phone width (360 px) and automated accessibility passed on 8 pages in English and Khmer.
- Limitation: registrars can enroll but cannot send the student invitation, because the registrar role does not hold `invitations.manage`; a director or owner sends it.

### P2-6 Phase 2 verification (2026-12-22)

| Check | How | Result |
|---|---|---|
| Spec outcome 1: teacher enters, reviewer approves, learner sees only published results | Automated tests and the real screens | Pass |
| Spec outcome 2: registrar advances a cohort without losing history | Automated tests and the real screens | Pass |
| Modules work together | Published result → finalized → unlocks a course with a prerequisite → appears on the transcript (`tests/acceptance/phase2.test.ts`) | Pass |
| Institution isolation | Every table with institution data has row-level security; unfiltered reads return only the current institution | Pass |
| Module switches | Each phase 2 module switched off alone refuses everyone, including the owner; only dependent modules go off with it | Pass |
| Every page as every role | 41 pages as 12 demo users, plus the same pages of an institution they don't belong to | Pass. No error screens, no dead menu links, no access to another institution. Fixed: four Settings pages showed "Something went wrong" instead of a no-access message |
| Production build | Clean checkout, `next start` with dev tools off | Pass. Developer pages 404, private pages `no-store`, signed-out visitors redirected or 404 |
| Upgrade of existing data | Migration 0004 applied to the phase 1 development database | Pass |
| Khmer | Every English key has a Khmer text with the same placeholders | Pass. **Machine-drafted: needs native review** |

Not verified for phase 2: a real PostgreSQL server (row locks under real concurrency), real phones, screen readers, printing on paper.

Sub-agent rules for phase 2 are in `docs/PHASE2_BRIEF.md`. Phases 4–5 (campus services, platform growth) are not started.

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
| `npm test` | **47 files, 638 tests passed**, including acceptance tests for every section 9 scenario and the outcomes of phases 2 to 5 |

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

## Milestone 4: release verification (2026-12-22)

| Check | How | Result |
|---|---|---|
| Clean install and production build | Fresh `git worktree` of `main` → `npm ci` → `npm run build` | Pass. All 50 routes build. A Turbopack warning about tracing the whole project was fixed with `turbopackIgnore` on the runtime database path |
| Production behaviour | `next start` on port 3001 with an empty database and dev tools off | Pass. `/dev/demo`, `/dev/inbox` and `/platform` return 404. Workspace pages send `Cache-Control: private, no-store`, `X-Frame-Options: DENY`, `nosniff` and `Referrer-Policy` |
| Web app install | Production server in Chrome | Pass. Manifest (standalone; 192, 512 and maskable icons), service worker registered and activated. The cache holds only `/icons/*` and `/_next/static/*`. Local storage is empty |
| Phone layout (360×780, touch) | Headless Chrome over the DevTools protocol (`scripts/mobile-check.mjs`) as teacher, owner and director | Pass on 21 pages. No horizontal overflow after fixing the members page; bottom tab bar; register usable with sticky totals and submit |
| Accessibility (automated) | Same script: `lang`, exactly one `h1`, no skipped heading levels, labelled form controls, named buttons and links, image `alt`, duplicate ids, `<main>` | Pass on 21 pages in English and Khmer. Two untranslated strings fixed ("(you)" on members, "Loading…" for screen readers) |
| Khmer | Validation script on all 6 catalogues, plus Khmer screenshots | Pass. Keys and placeholders match English, Noto Sans Khmer renders, `lang="km"` set. **Machine-drafted: needs native review** |
| Desktop layout (1536 px) | Claude in Chrome | Pass for the dashboard, setup wizard, classes, invitations and the register |

## Simulated services (labelled in the app)

- **Identity**: local sign-in adapter (scrypt, database sessions, optional two-step sign-in).
- **Email**: local test inbox at `/dev/inbox`. Nothing is delivered externally.
- **Demo data**: synthetic only, `is_demo = true`. The password comes from `TAMDAN_DEMO_PASSWORD`, which falls back to a dev-only default and is refused in production.

## Not verified / skipped

- Real phones (iOS Safari, Android Chrome). Phone layout was checked with Chrome device emulation only, and web app install on desktop Chrome only.
- Screen-reader testing (NVDA, VoiceOver, a Khmer screen reader). Only automated label, role and heading checks were done.
- Colour contrast is measured in Chrome only (see "Polish, part 2"). Brand accent colours are contrast-checked in settings.
- Clean install was done in a fresh worktree on this machine, not on a separate machine or container.
- A director limited to one campus (the demo has one campus per institution). Service tests cover the scope rules.
- Khmer: all catalogues drafted and validated, but **machine-drafted: needs review by a native speaker** before release.

## Known limitations / follow-ups


## Next steps

1. Native-speaker review of the Khmer texts with `npm run khmer:sheet`.
2. Screen-reader and real-device passes (iOS and Android), Safari and Firefox.
3. Decide on an identity service and an email provider (each needs approval) before any real users. See `docs/DEPLOYMENT.md`.
4. All five phases of the specification are built, except native mobile apps, which the product owner postponed. Set real prices and business details in the platform console before offering paid plans.
