# TamDan

A multi-tenant education management platform for schools, universities, vocational centers and language centers. Phase 1 covers the workspace foundation, people and academics, and daily operations (attendance, dashboards, portals, announcements, exports). Phase 2 adds learning and academic progress: gradebook with reviewed and published results, assignments, report cards, transcripts, promotion, course registration, competency records and admissions. The interface is in English and Khmer.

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
npm run db:seed                # optional: three synthetic demo institutions
npm run dev                    # http://localhost:3000
```

Only one process can open the embedded database at a time. Stop `npm run dev` before running `db:seed`, `db:reset` or `db:migrate`.

### Try the first workflow

1. Open http://localhost:3000 and choose **Create institution**. Sign up with any `@example.test` address.
2. Open the **local test inbox** at http://localhost:3000/dev/inbox. Email is simulated: messages are stored there and never leave your computer. Click the verification link.
3. Create a school and follow the six setup steps. Progress is saved after each step, so a reload keeps your place.
4. Under **Settings → Invitations**, invite a teacher. Copy the link, sign out, then open the link and sign up with the invited address. The teacher sees only the classes assigned to them.

### Demo accounts

After `npm run db:seed`, open http://localhost:3000/dev/demo to sign in as a synthetic owner, director, registrar, HR officer, teacher, student or guardian in one of three demo institutions. All demo accounts use the password set in `TAMDAN_DEMO_PASSWORD` in `.env.local`. The demo tools appear only when `TAMDAN_DEV_TOOLS=1` and the app is not running in production mode.

If you loaded the demo data before phase 2, load it again to get the phase 2 examples: stop the dev server, run `npm run db:reset -- --demo-only`, start it again and use **Load demo data** at `/dev/demo`. This deletes and recreates the three demo institutions only.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server on port 3000 |
| `npm run build` / `npm start` | Production build and server |
| `npm test` | All automated tests (in-memory database). Always use this script: on Windows it fixes the working-directory drive letter that otherwise breaks Vitest. |
| `npm run lint` | TypeScript type check |
| `npm run db:migrate` | Apply database migrations |
| `npm run db:seed` | Load synthetic demo data (idempotent) |
| `npm run db:reset` | Delete the local embedded database and start empty. Add `-- --demo-only` to remove only the demo institutions and accounts. |

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Leave it empty to use the embedded database. |
| `APP_URL` | Public base URL, used in invitation and verification links |
| `TAMDAN_DEV_TOOLS` | `1` turns on the local test inbox and demo switcher (never in production) |
| `TAMDAN_DEMO_PASSWORD` | Password for the seeded synthetic accounts |

## Using a PostgreSQL server

1. Create a database and a login role that owns it. The app connects as the owner, and migration `0002_rls.sql` creates the non-privileged `tamdan_app` role that row-level security applies to.
2. Set `DATABASE_URL=postgres://user:pass@host:5432/tamdan` in `.env.local`, or in your host's secret store for deployments.
3. Run `npm run db:migrate`.

## Security model

- Every institution-owned row carries `institution_id`. Composite foreign keys stop any link to another institution's records.
- Workspace queries run in a transaction under the `tamdan_app` role, with row-level security filtering on `app.institution_id`.
- Permissions are rebuilt from the database on every request and checked on the server for every page, action and export. A hidden button is never the only protection.
- Passwords are hashed with scrypt. Sessions are random tokens, stored only as SHA-256 hashes, in httpOnly cookies.
- The service worker caches only public static assets. Personal records are never stored in browser caches or local storage.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/PERMISSIONS.md](docs/PERMISSIONS.md).

## Translations

English is the source language. Khmer strings in `messages/km/` are machine-drafted and **must be reviewed by a native Khmer speaker before release**. Any missing Khmer string falls back to English.
