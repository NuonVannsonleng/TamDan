# TamDan

A multi-tenant education management platform for schools, universities, vocational centers and language centers. Phase 1 covers the workspace foundation, people and academics, and daily operations (attendance, dashboards, portals, announcements, exports). Phase 2 adds learning and academic progress: gradebook with reviewed and published results, assignments, report cards, transcripts, promotion, course registration, competency records and admissions. Phase 3 adds workforce and finance: staff leave with class cover, staff attendance, contracts, a payroll file for your accountant, fee plans, scholarships, invoices, partial payments, receipts and reconciliation. TamDan records money received elsewhere; it takes no payments. Phase 4 adds campus services: library, inventory, transport, dormitories, events, certificates with a public check, help requests, and email and opt-in phone messages. **Messages are simulated: they reach only a local test inbox.** Phase 5 adds platform growth: free trials, plans with limits, TamDan's own invoices and a platform console, a read-only API, private calendar addresses, webhooks (simulated) and offline attendance in the web app. There is no mobile app. The interface is in English and Khmer.

> **Status:** development build. It runs on synthetic data, and external delivery (email, SMS), payments and production deployment are switched off. A successful demo does not mean the app is ready for production or meets any legal requirement. See [BUILD_STATUS.md](BUILD_STATUS.md).

## Requirements

- Node.js 22 or later (tested with Node 24)
- No database server needed: by default TamDan uses an embedded PostgreSQL 17 (PGlite) stored in `./.data/pglite`.
- Optional: a PostgreSQL 15+ server, used when `DATABASE_URL` is set.

## Run it locally

```bash
npm install
cp .env.example .env.local     # local settings; never commit real secrets
npm run db:migrate             # create the schema
npm run db:seed                # optional: four synthetic demo institutions
npm run dev                    # http://localhost:3000
```

Only one process can open the embedded database at a time. Stop `npm run dev` before running `db:seed`, `db:reset` or `db:migrate`.

### Try the first workflow

1. Open http://localhost:3000 and choose **Create new account**. Sign up with any `@example.test` address.
2. Open the **local test inbox** at http://localhost:3000/dev/inbox. Email is simulated: messages are stored there and never leave your computer. Click the verification link.
3. Choose **Create an institution** and follow the six setup steps. Progress is saved after each step, so a reload keeps your place.
4. Under **Settings → Invitations**, invite a teacher. Copy the link, sign out, then open the link and sign up with the invited address. The teacher sees only the classes assigned to them.

### Demo accounts

After `npm run db:seed`, open http://localhost:3000/dev/demo to sign in as a synthetic owner, director, registrar, HR officer, finance officer, librarian, campus services officer, driver, teacher, student or guardian in one of four demo institutions, or as the platform operator. All demo accounts use the password set in `TAMDAN_DEMO_PASSWORD` in `.env.local`. The demo tools appear only when `TAMDAN_DEV_TOOLS=1` and the app is not running in production mode.

If you loaded the demo data before phase 5, load it again to get the newer examples: stop the dev server, run `npm run db:reset -- --demo-only`, start it again and use **Load demo data** at `/dev/demo`. This deletes and recreates the demo institutions only.

### Try the leave and payment workflows

The phase 3 modules are off by default. An institution owner turns them on under **Settings**. In the demo they are on for Sunrise Demo School.

1. **Leave and cover:** sign in as **Rithy Demo** (HR), open **Leave requests** and approve Dara's request. Open **Cover** and choose Channary for one of the classes.
2. **Payment and receipt:** sign in as **Ratha Demo** (finance), open **Invoices**, choose an unpaid invoice and **Record a payment** for part of it. The receipt shows the remaining balance. **Sophea Demo** (guardian) sees receipts for S-001 under **Fees**.

### Try paying by KHQR (test mode)

1. Sign in as **Sophea Demo** (guardian), open **Fees & payments** and choose **Pay now with KHQR**.
2. Choose an invoice and an amount. On the code, choose **Test: pretend to pay**; the receipt follows within seconds.
3. Sign in as **Ratha Demo** (finance) and open **Payments & receipts**, then **KHQR payments**.
4. Sign in as **Sokha Demo** (owner) and open **Finance settings** to see where the school's account goes.

Test codes can't be paid with a bank app. `BUILD_STATUS.md` lists what is needed before real payments.

### Try the campus services

The phase 4 modules are off by default too, and on in the demo for Sunrise Demo School.

1. **Library:** sign in as **Phalla Demo**, find Vanna Lim, enter `LIB-0002`, choose **Check**, then lend it. Return `LIB-0008`: the desk tells you who is waiting for it.
2. **School bus:** sign in as **Bunthoeun Demo** (driver), open **Trips**, open a boarding list and mark the riders. **Sophea Demo** (guardian) sees Chanthy's state under **My transport**.
3. **Messages:** sign in as **Vichea Demo** (director), open **Email & messages** and look at the failed delivery. Send a new message, then read it in the test inbox at `/dev/inbox`.
4. **Certificate:** sign in as **Bopha Demo** (registrar), open **Certificates**, choose one and **Open the public check**.

### Try the plans, integrations and offline attendance

1. **Plan and payment:** sign in as **Malis Demo**, whose trial has ended. Open **Students**: you can read, but not add. Open **Plan & billing**, choose **Starter** and get the invoice. Then sign in as **Platform Demo**, open **Invoices** and record the payment. Malis can add students again.
   **Custom plan:** as **Platform Demo**, open **Plans**. Riverside has asked for a custom plan: choose **Make a custom plan**, set a price and save. Then sign in as the Riverside owner (**Nary Demo**) and open **Plan & billing**: the plan is first in the list, and nobody else can see it.
   **Blue tick:** as **Platform Demo**, open **Verification**. Riverside is waiting: tick both checks and choose **Verify**. Then sign in as **Nary Demo**: the tick is next to the name in the menu. Change the name under **Settings** and it is gone.
2. **API and calendar:** sign in as **Sokha Demo** (owner), open **Integrations** and create a key. As **Dara Demo** (teacher), open **Timetable** and **Add to my calendar**. The API is described in [docs/API.md](docs/API.md).
3. **Offline attendance** needs a production build (`npm run build`, then `npm start`) or `?sw=1` in the address during development. Sign in as **Dara Demo**, open **Registers**, choose **Prepare for offline use**, then switch off the network and reload. See [docs/OFFLINE.md](docs/OFFLINE.md).

To become a platform operator with your own account, run `npx tsx scripts/make-operator.ts you@example.test` while the dev server is stopped, then open `/platform`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server on port 3000 |
| `npm run build` / `npm start` | Production build and server |
| `npm run check` | Types and all tests. Vercel runs it before every publish |
| `npm test` | All automated tests (in-memory database). Always use this script: on Windows it fixes the working-directory drive letter that otherwise breaks Vitest. |
| `npm run lint` | TypeScript type check |
| `npm run db:migrate` | Apply database migrations |
| `npm run db:seed` | Load synthetic demo data (idempotent) |
| `TEST_PG_URL=postgres://… npm test` | The same tests on a real PostgreSQL server on this computer, each file in its own temporary database. Add `TEST_PG_BIN` (folder of the PostgreSQL tools) to also practise a restore. |
| `npm run db:backup` | One encrypted backup of the PostgreSQL database. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#4-backup-and-restore). For a real site, start with [docs/GO_LIVE.md](docs/GO_LIVE.md). For the first school, see [docs/PILOT.md](docs/PILOT.md). |
| `npm run db:restore -- <file>` | Restore a backup into an empty database and compare every table. |
| `npm run files:move` | Move photos and uploads from the database to the private file store (needs `TAMDAN_FILES=supabase`). |
| `npm run khmer:sheet` | Write every Khmer text with its English to `khmer-review.csv`, for a Khmer reader. |
| `npm run khmer:apply -- <file>` | Put the corrected texts back. It shows the changes and refuses broken ones. |
| `npx tsx scripts/load-test.ts <address> 50,200` | Many people at once, for a server on this computer only. |
| `npm run db:reset` | Delete the local embedded database and start empty. Add `-- --demo-only` to remove only the demo institutions and accounts. |

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Leave it empty to use the embedded database. |
| `APP_URL` | Public base URL, used in invitation and verification links |
| `TAMDAN_MESSAGE_WORKER` | `0` stops the timer that sends queued messages every 20 seconds, for hosting that uses its own scheduler |
| `TAMDAN_WEBHOOKS_LIVE` | `1` really sends webhooks. Leave it unset: it needs the owner's approval |
| `TAMDAN_DEV_TOOLS` | `1` turns on the local test inbox and demo switcher (never in production) |
| `TAMDAN_DEMO_PASSWORD` | Password for the seeded synthetic accounts |
| `TAMDAN_SECRET_KEY` | Encrypts the keys of two-step sign-in. Needed in production, at least 32 random characters; keep a copy |

## Using a PostgreSQL server

1. Create a database and a login role that owns it. The app connects as the owner, and migration `0002_rls.sql` creates the non-privileged `tamdan_app` role that row-level security applies to.
2. Set `DATABASE_URL=postgres://user:pass@host:5432/tamdan` in `.env.local`, or in your host's secret store for deployments.
3. Run `npm run db:migrate`.

## Security model

- Every institution-owned row carries `institution_id`. Composite foreign keys stop any link to another institution's records.
- Workspace queries run in a transaction under the `tamdan_app` role, with row-level security filtering on `app.institution_id`.
- Permissions are rebuilt from the database on every request and checked on the server for every page, action and export. A hidden button is never the only protection.
- Passwords are hashed with scrypt. Sessions are random tokens, stored only as SHA-256 hashes, in httpOnly cookies. Two-step sign-in (authenticator app and recovery codes) is optional for everyone, needed for the platform console in production, and an owner can require it from the people who manage records or money.
- The service worker caches only public files. Personal records are never stored in browser caches or local storage. The one exception is offline attendance: when the owner allows it and a teacher prepares a device, today's class lists are kept there, encrypted, until the end of the day. See [docs/OFFLINE.md](docs/OFFLINE.md).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/PERMISSIONS.md](docs/PERMISSIONS.md).

## Translations

English is the source language. Khmer strings in `messages/km/` are machine-drafted and **must be reviewed by a native Khmer speaker before release**. Any missing Khmer string falls back to English.
