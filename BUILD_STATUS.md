# TamDan build status

_Last updated: 2026-12-21 — coordinator session 1_

## Milestones (phase 1)

| # | Milestone | State |
|---|---|---|
| 1 | Workspace foundation | Backend done and tested; UI for sign-in, creation (step 1), invitations, members, audit, settings done. Setup wizard steps 2–6 in progress |
| 2 | People and academics | Services done (students, employees, guardians, enrollment, imports, academics, timetable); screens in progress |
| 3 | Daily operations | Services done (attendance, corrections, dashboard, announcements, reports); screens in progress |
| 4 | Release verification | Not started |

## Working features (verified)

- Sign-up → local test inbox → verify email → create institution (browser-verified on localhost)
- Service tests: see "Tests" below

## Tests

`npm test` — 12 passing (tests/m1-workspace.test.ts, tests/m3-smoke.test.ts)

## Simulated services

- **Identity**: local auth adapter (scrypt, DB sessions). No MFA for privileged accounts yet.
- **Email**: local test inbox at `/dev/inbox` (dev only). Nothing is delivered externally.

## Open tasks / next steps

- Screens for people, academics, attendance, portals, announcements, reports (sub-agents)
- Seed data with two demo institutions + training cohort; `/dev/demo` role switcher
- Khmer translations (flag for native review); PWA manifest + service worker; release docs
