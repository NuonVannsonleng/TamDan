# Deployment, backup and launch checklist

The owner approved a **demo site on Vercel with synthetic data** on 2026-12-30 (section 1a). A production site with real people, real email or SMS delivery and live payments stay off until the project owner explicitly approves them. This document is what a release specialist works through before asking for that approval. [GO_LIVE.md](GO_LIVE.md) is the short version for the owner.

## 1. Environments

| Environment | Database | Email | Dev tools | Data |
| --- | --- | --- | --- | --- |
| Local development | Embedded PGlite in `./.data/pglite` | Local test inbox (`/dev/inbox`) | On (`TAMDAN_DEV_TOOLS=1`) | Synthetic only |
| Staging (to be created) | Managed PostgreSQL 15+ | Provider sandbox, or still the test inbox | Off | Synthetic only |
| Production (not approved) | Managed PostgreSQL with point-in-time recovery | Real provider, after approval | **Off** | Real |

## 1a. Demo site on Vercel

The demo is at https://tamdan-six.vercel.app (Vercel project `tamdan`, Supabase database `tamdan-db`). `vercel.json` holds the setup: functions in Singapore, a build that applies new migrations first (`npm run db:deploy`), and a daily call to `/api/cron`. Every push to `main` builds and publishes a new version. Preview builds never touch the database.

| Variable (Production only) | Value |
| --- | --- |
| `POSTGRES_URL`, `POSTGRES_URL_NON_POOLING` | Set by the connected **Supabase** database. A Neon database sets `DATABASE_URL` and `DATABASE_URL_UNPOOLED` instead; both work |
| `CRON_SECRET` | A long random text. Without it `/api/cron` answers 404 |
| `TAMDAN_DEMO_SITE` | `1`: sign-up and password reset are closed, the sign-in form lists the demo people, search engines are told to stay away |
| `TAMDAN_FILES` | `supabase`: photos and uploads go to the private bucket. The Supabase connection sets the two keys it needs |
| `APP_URL` | Optional. The project's address on Vercel is used when it is empty |

Load the demo data once, from a computer, with a strong demo password. Put `DATABASE_URL` in the environment for this command only, never in the repository:

```bash
TAMDAN_DEMO_PASSWORD='...' DATABASE_URL='...' npm run db:seed
```

**Supabase.** TamDan uses its PostgreSQL database and, with `TAMDAN_FILES=supabase`, a private storage bucket (section 4). It does not use its sign-in or its web API.
- Supabase publishes the `public` schema through a web API. Migration `0012` takes every right away from the roles of that API and turns on row-level security for every table. Also switch the Data API off in the Supabase dashboard; TamDan doesn't need it.
- The connection is encrypted and the server is verified with Supabase's root certificate (`src/server/db/connection.ts`), which is valid until April 2031.
- The free plan pauses a project after about a week without activity, holds 500 MB and has no automatic backups. The daily `/api/cron` call should keep it active. Use a paid plan with backups before storing real data.

**Publishing.** Every push to `main` runs `npm run check`, then the migrations, then the build. If one fails, the last good version stays online: look at the failed deployment in Vercel or at the Checks tab on GitHub.

Differences from a normal server:
- Nothing keeps running between requests. Due messages, webhooks and payment checks run after people's actions and once a day; subscription notices run at least daily. Vercel's free plan allows no more than a daily schedule.
- Vercel refuses requests above 4.5 MB, so uploads are limited to 4 MB in total there.
- Vercel's free plan is for personal, non-commercial use. Move to a paid plan before selling TamDan.
- Anyone who has the demo password can change the demo data. To start again, run `npm run db:reset -- --demo-only` and the seed command against that database.

## 2. Clean-environment install check

Run this on a machine or container that has never had the project:

```bash
git clone https://github.com/NuonVannsonleng/TamDan.git && cd TamDan
npm ci
cp .env.example .env.local
npm run lint          # type check
npm test              # automated tests, in-memory database
npm run db:migrate
npm run db:seed
npm run build && npm start   # production server on port 3000
```

Expected results: the type check finishes clean, every test passes, the migrations report "Database ready", the seed reports its four demo institutions, and `npm start` serves http://localhost:3000. In production mode `/dev/inbox` and `/dev/demo` must return 404.

## 3. Pre-deployment checklist

The platform console checks the settings a program can see by itself: `/platform/ready` on the site in question. It does not replace this list.

**Configuration**
- [ ] `DATABASE_URL` points to a managed PostgreSQL that has TLS, automated backups and point-in-time recovery.
- [ ] `APP_URL` is the public HTTPS address.
- [ ] `TAMDAN_DEV_TOOLS` is unset or `0`. `NODE_ENV=production`.
- [ ] `TAMDAN_SECRET_KEY` is set to at least 32 random characters, with a copy in a safe place. Without it nobody can turn on two-step sign-in, and the platform console stays closed. If it changes, everyone who uses two-step sign-in must be reset with `scripts/reset-two-step.ts`.
- [ ] Secrets live in the host's secret store, not in the repository or the image.
- [ ] The database login owns the schema. Migration `0002_rls.sql` creates role `tamdan_app`. Verify that row-level security is enabled: `select relname from pg_class where relrowsecurity` lists every tenant table.

**Identity and email**
- [ ] The built-in sign-in is a local adapter. Before real users arrive, choose and approve an identity service (or keep the local adapter after a security review). Configure password reset, verification and lockout policy.
- [ ] Every platform operator has two-step sign-in on (the console asks for it), and has stored the recovery codes away from the phone.
- [ ] Email: leave `TAMDAN_EMAIL_LIVE` unset until the owner approves real email. Then follow [GO_LIVE.md](GO_LIVE.md#email). It goes through Resend (`src/server/auth/email-service.ts`) and was never tried with the real service.
- [ ] Connect phone messages through `DeliveryProvider` in `messaging-core.ts` **only after approval**. Set `idempotent: true` only if the provider really recognises a repeated key.
- [ ] Telegram: leave `TAMDAN_TELEGRAM_LIVE` unset until the owner approves real messages. Then follow [GO_LIVE.md](GO_LIVE.md#telegram-messages). `npm run telegram:check` shows the last problem Telegram had with the site.
- [ ] Decide who sends queued messages. A long-running server does it by itself. On serverless hosting set `TAMDAN_MESSAGE_WORKER=0` and call `deliverDue()` and `deliverWebhooks()` every minute and `runSubscriptionTicks()` at least daily from the host's scheduler. Without the last one, renewal invoices and reminders are not sent, but nobody loses access early: the state is worked out from the dates.
- [ ] Get local advice on consent, sender registration and opt-out wording for phone messages.

**Plans and billing**
- [ ] Review the four plans in the platform console (`/platform/plans`): Free, Starter USD 5, Growth USD 15 and Campus USD 40 a month. Answer requests for a custom plan there too.
- [ ] Fill in your business name, address and payment instructions under `/platform/settings`. New invoices copy them.
- [ ] KHQR payments: leave `TAMDAN_PAYMENTS_LIVE` unset until the owner approves live payments. Then follow [GO_LIVE.md](GO_LIVE.md#the-first-real-khqr-payment): one school, a small limit, one payment. Without a long-running process, call `checkWaitingPayments()` from the host's scheduler every minute.
- [ ] Get local advice on what a subscription invoice must contain, including tax. TamDan's invoices have no tax lines.
- [ ] Decide who may be a platform operator. The operator records payments and can suspend institutions.

**Integrations**
- [ ] Leave `TAMDAN_WEBHOOKS_LIVE` unset. Real webhook sending needs the owner's approval; also block outgoing traffic to private networks at the host.
- [ ] Keep API keys out of proxy logs: don't log the `Authorization` header or the path under `/api/calendar/`.

**Security**
- [ ] HTTPS only, with HSTS on the domain.
- [ ] Response headers checked: X-Frame-Options and Referrer-Policy are set in `next.config.ts`. `src/proxy.ts` sets a Content-Security-Policy with a new nonce for every page.
- [ ] Workspace pages and APIs answer with `Cache-Control: private, no-store`.
- [ ] The reverse proxy overwrites `x-forwarded-for`. The limits on sign-in and on the public certificate check rely on it.
- [ ] A cross-institution access test passes against the deployed database (`tests/acceptance`).
- [ ] An operator account has been created with `scripts/make-operator.ts`, and the operator console is reachable only by that account.

**Data**
- [ ] No demo data in production (`institutions.is_demo` is false for every row).
- [ ] A data retention and deletion policy has been agreed with the institutions. TamDan does not claim to comply with any law by default.
- [ ] A local lawyer has checked `/privacy` and `/terms`. Their text is in `src/app/(public)/legal-text.ts`; `LEGAL_REVIEWED_ON` there removes the word "Draft". Change the text whenever the software or the hosting changes.

## 4. Backup and restore

**PostgreSQL server**

Needs the PostgreSQL client tools (`pg_dump`, `pg_restore`), at least as new as the server. If they aren't on the PATH, set `PG_BIN` to their folder.

```bash
# One encrypted backup into ./backups, opened again to check it
TAMDAN_BACKUP_KEY=… DATABASE_URL=postgres://… npm run db:backup

# Is an older backup still good?
npm run db:backup -- --check backups/<file>

# Restore into a new, EMPTY database. Every table is compared with the backup.
TAMDAN_BACKUP_KEY=… RESTORE_URL=postgres://… npm run db:restore -- backups/<file>
```

- A backup is from one moment, even while people keep working. It is encrypted (AES-256-GCM), and a changed or damaged file is refused.
- **Keep `TAMDAN_BACKUP_KEY` (32 or more random characters) in a password manager, apart from the backups. Without it nobody can open them.**
- Restoring refuses a database that already has tables, and never uses `DATABASE_URL`, so it can't overwrite the site you are running. After a restore, point the site at the new database.
- The backup holds the tables, rules and access rights of TamDan. The database role is created again, without a way to sign in.
- **Nothing runs this for you yet.** For real schools, use the daily backups of a paid database plan and also make one of these every week, kept with another company. The free Supabase plan has no backups to restore from.
- Never put a backup in the repository: `backups/` is ignored, and the repository is public.

**Embedded database (local only)**: stop the dev server, then copy the `.data/pglite` folder. To restore, put the copied folder back while the server is stopped.

**Restore drill.** `tests/backup.test.ts` practises it on GitHub with every push. Before launch and every few months, do it by hand with a real backup: restore into a new database, start TamDan on it, sign in and look at one class.

**Photos and uploads.** They are kept in the database until `TAMDAN_FILES=supabase` is set. Then new ones go to the private bucket `tamdan-files` of Supabase Storage (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`).

- Nobody opens the bucket directly. Every file goes through TamDan, which checks who asks each time. The bucket is made by the deployment, and TamDan refuses to use a public one.
- `npm run files:move` moves files that are still in the database. It reads each one back and compares it before it changes anything, and it can be stopped and started again.
- Files of deleted posts, decided requests, refused forms and deleted institutions are removed at once, or by the clean-up that runs with the scheduled work. A file that is in use is never removed.
- `npm run db:backup` also copies new files, encrypted, to `backups/files`. `npm run db:restore -- <file> --files` puts back those the store lacks.
- To go back to the database, unset `TAMDAN_FILES`. Files already in the bucket stay readable as long as the two Supabase settings are there.

**After a restore, erase again.** A backup still holds people who were erased after it was made. The audit log of the old database lists them as `person.erased` and `account.deleted` with their ids. Keep that list apart from the backups, and delete old backups on a schedule.

## 5. Migrations

Migrations in `db/migrations` run in filename order and are recorded in `schema_migrations`. Never edit a migration that has been applied; add a new numbered file instead. Take a backup before each production migration.

## 6. Launch risks and open items

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Khmer text is machine-drafted | Misleading or wrong wording for Khmer users | Have a native speaker review `messages/km/*` before release |
| Local identity adapter | No social sign-in, simple lockout; two-step sign-in is built in | Approve an identity service, or do a security review of the adapter |
| Real email is off until the owner connects Resend, and was never tried with the real service | Nobody can join a real site without it; emails may land under spam | Follow [GO_LIVE.md](GO_LIVE.md#email) and send a test to several mailboxes. Until then use "Copy invitation link" |
| Embedded database is single-process | Not suitable for more than one server | Use PostgreSQL (`DATABASE_URL`) for any shared environment |
| No legal or compliance review; the privacy page and the terms are drafts | Privacy obligations unknown per country | Get legal review before storing real student data |
| Accessibility checked by automated rules and manual keyboard passes only | Some screen-reader issues may remain | Test with NVDA or VoiceOver and with a Khmer screen reader |
| Uploaded files are not virus-scanned | A learner could upload a harmful file that a teacher opens | Files are type-checked and always download as attachments, but add malware scanning before real use |
| Photos and uploads are in the database unless `TAMDAN_FILES=supabase` is set; requests may be up to 16 MB | Database and backups grow quickly; large requests use server memory | Switch the file store on for real schools (section 4), and set the same limit on the reverse proxy |
| Payroll figures contain no tax or legal rule | An institution could pay wrong amounts if it treats the export as final | Every screen and file says the amounts need review. Have a qualified local professional check the components and one real run before use |
| Leave allowances, invoices and receipts follow no country's required format | An invoice or receipt may lack fields that local law requires | Get local accounting and labour advice before issuing them to real families or staff |
| KHQR payments are simulated and were never tried with the real Bakong service | A mistake in the connection could leave real payments unrecorded | Get approval, confirm the address, limits and token lifetime with the National Bank of Cambodia, then pay a very small real invoice and compare it with the bank statement |
| The Bakong token ends or the service can't be reached | Families have paid, but no receipt appears yet | Renew the token in time. Codes are asked about for 24 hours; after that, compare the bank statement with **KHQR payments** and record the money by hand |
| The wrong receiving account is entered | Families' money goes to someone else | Only the owner can change it, all owners get an email, and each code shows the receiver's name. Check with a small payment after every change |
| There are no refunds in the app | A family that paid too much waits for its money | The finance office gives it back outside TamDan and reverses the payment |
| The load test ran on one computer with synthetic data | A real start of a school day can be busier or uneven | Watch response times with the pilot school, and choose a paid plan before many schools join |
| Phone messages are simulated, and email until it is switched on | Institutions may believe families were told something | Every messaging screen says which messages are real. "Sent" means that the service took the message, not that somebody read it |
| Telegram was never tried with a real bot | Messages may not arrive, or connecting may fail | Connect the owner's own phone first and send one message to one person |
| Telegram can't recognise a repeated message | After a lost answer a message may or may not have arrived | TamDan doesn't send it again by itself. It is listed as "uncertain", and a person decides |
| A person's Telegram is open on a shared phone | Somebody else in the family reads the message | Automatic notices name no learner, mark or amount. Ask staff to do the same in their own messages |
| Phone messages have no inbound handling | A person who replies STOP is not opted out | People turn messages off in TamDan. Handle STOP replies when connecting a real provider |
| The help desk is not an emergency service | Someone in danger may write there and wait | The form says so. Tell families which number to call |
| Boarding lists depend on staff marking them and on a connection | A wrong or missing mark could mislead a guardian | Treat them as a record, not as a safety system |
| Paper certificates can't be checked while the module is off | A valid certificate looks unconfirmed | Keep the module on while certificates are in use |
| Subscription payments are recorded by hand | A payment that isn't recorded makes a paying institution read-only after the grace days | Check open invoices in the platform console every day. The grace days give time to correct it |
| Offline class lists on a device | Someone using a teacher's unlocked device can read today's names | Off by default. Names disappear at the end of the day and on sign-out. Ask teachers to use a screen lock |
| Webhooks are simulated and API keys cover a whole institution | A receiver gets nothing; a leaked key exposes names and attendance | Every screen says webhooks are simulated. Keys expire, can read only, and can be revoked at once |
| No mobile app | Institutions may expect one | The web app can be installed. Keep a store app out of the launch announcement |
