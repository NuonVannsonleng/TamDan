# Offline attendance

A teacher can take **today's own or covered registers, marks only**, without a connection and send
them later. The module `offlineAttendance` is off until the owner turns it on, needs `attendance`, and
is part of every plan. This is the one exception to "nothing personal is stored on the device".

## What is stored, and where
Nothing, until a teacher presses "Prepare for offline use" on that device.

| Where | What |
|---|---|
| IndexedDB `tamdan-offline`, encrypted | Per register: session id, class label, date and time, register version, submit key, marks. Per learner: person id, name, local name, student number. Plus user id, institution id and name, and time zone |
| The same database | The encryption key, marked non-extractable |
| Service worker cache `tamdan-offline-<hash>` | The public `/offline` page and the scripts, styles and fonts it names. No personal data |

Never stored: photos, notes, contacts, reasons for absence. Nothing personal goes into service worker
caches, `localStorage` or `sessionStorage`.

## For how long
- **End of the institution's day** (a time from the server, corrected for a wrong phone clock): registers
  without unsent marks are deleted the next time TamDan or the offline page opens. For unsent registers
  the learners' names are deleted; class, date and marks stay.
- **Unsent marks** stay until they are sent or the teacher deletes them, for 7 days at most, counted from
  the first mark. The date is on the screen; a deletion after 7 days leaves a notice.
- **After sending**, names and marks are deleted at once.
- **Sign-out** deletes everything. With unsent marks it asks first.
- **Another account signs in**: everything is deleted unseen, unsent marks included. The same person in
  another institution never sees the registers there, but unsent marks are kept and announced.
- **Access withdrawn**: the server refuses, the copy is deleted and a notice says so.

"Deleted" happens when TamDan next runs on the device. A phone that is never opened keeps its encrypted
copy. Browsers may also clear their storage themselves (Safari after about 7 days without a visit).

## What it protects against
Protected: reading names from copied browser files or a backup without the key; another account on the
same device; a register being overwritten or submitted twice.

**Not protected: someone using the unlocked device.** `/offline` opens without a sign-in, because no
server can be asked, so until the end of the day anyone holding the device can read the prepared class
lists. The key is on the same device, so encryption does not stop a person with that browser profile, or
a script running on this site. Teachers should lock their screen and not prepare registers on shared
computers; the help text says so. Signing a device out remotely can't reach it while it is offline.

## Sending
`sendOffline()` calls `submitRegister()` for finished registers and `saveDraft()` for unfinished ones, so
every rule for online registers applies, including the dates: yesterday's register can be sent the next
morning, and a substitute has the usual three days.

- The submit key is made when preparing and goes with every attempt. A repeated send is recognised. If the
  marks were changed after an attempt that did arrive, the teacher sees a conflict.
- If the register changed since it was prepared, nothing is written. Both sides are shown; the teacher
  keeps the server's register or opens it.
- If the class list changed, the marks can be saved as a draft and finished online.
- Notes in an existing draft are not sent to the device and are kept when its marks come back.
- Finished registers are sent automatically only while the Registers page is open and online with the
  same account. Unfinished ones wait for "Send now".
- Module switched off or workspace read-only: refused with the reason; the marks stay on the device.

## The offline page and new releases
`public/sw.js` fetches `/offline` without cookies, reads the `/_next/static/` files named in its HTML and
the fonts named in the styles, and stores them together. The page is stored last, so a set is either
complete or ignored. When TamDan opens online, the set is renewed at most once an hour; the old one goes
only after the new one is complete. When a page can't be reached, the browser goes to `/offline`. All
other pages, API answers and server actions are never cached.

Keep it working: no `import()`, images or server data in `src/app/offline/` or what it imports.
The page uses the shared root layout, so Next.js renders it on request rather than at build time.

## Tests
`node scripts/test.mjs run tests/offline.test.ts` covers the server rules, the device copy with an
in-memory store, and `public/sw.js` run with stand-ins for caches and network. IndexedDB, Web Locks and
a real service worker are not covered there and need a check in a browser.
