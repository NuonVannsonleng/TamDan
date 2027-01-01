# Opening a real TamDan site

For the owner of TamDan. The demo stays as it is. Real schools get a **second, separate site** with its own database, so demo data and real data never mix.

**Don't put real people's data in the demo.** Everyone with the demo password can read and change it.

## What must be ready first

| What | Who | Why |
| --- | --- | --- |
| A web address (domain) and an account at an email service | You | TamDan can send real email, but it is off until you connect the service ([Email](#email)). Without it nobody can confirm an address, so nobody can join |
| A paid Vercel plan | You | The free plan is for personal use only |
| A paid Supabase plan | You | The free plan has no backups and can pause |
| A check of the [privacy page](../src/app/(public)/legal-text.ts) and the terms | A local lawyer | Both are drafts. TamDan doesn't claim to follow any country's law |
| A check of the Khmer texts | A native speaker | They were written by a machine |
| A password manager | You | Two keys below can't be replaced when they are lost |

Look at the current prices on the websites of Vercel and Supabase before you decide.

## Set it up

1. **New database.** In Supabase, make a new project in Singapore. Don't reuse `tamdan-db`. Switch the Data API off, and check that daily backups are on.
2. **New site.** In Vercel, make a second project from the same GitHub repository. Connect the new database to it, for Production only.
3. **Its own branch.** In the settings of the new project, choose a branch named `live` as the production branch. The demo keeps following `main`. So every change is seen on the demo first, and reaches real schools when `main` is merged into `live`.
4. **Settings.** Add these to the new project, for Production only:

   | Name | Value |
   | --- | --- |
   | `APP_URL` | The https address of the real site |
   | `TAMDAN_SECRET_KEY` | A new random text of 32 characters or more. **Keep a copy in the password manager** |
   | `CRON_SECRET` | Another random text of 32 characters |
   | `TAMDAN_FILES` | `supabase` |

   Email needs three more: see [Email](#email) below.

   This makes a random text on your computer: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`

   Leave these out: `TAMDAN_DEMO_SITE`, `TAMDAN_DEV_TOOLS`, `TAMDAN_DEMO_PASSWORD`, `TAMDAN_PAYMENTS_LIVE`, `TAMDAN_PAYMENTS_SCHOOLS`, `TAMDAN_TELEGRAM_LIVE`, `TAMDAN_WEBHOOKS_LIVE`.
5. **Publish.** The first build makes the tables and the private file store. Don't run `npm run db:seed` here: it loads the demo schools.
6. **Your operator account.** Sign up on the new site, confirm your email and switch on two-step sign-in under Account. Then run this once in the SQL editor of the new Supabase project, with your address:

   ```sql
   update users set is_platform_operator = true where email = 'you@your-domain';
   ```
7. **Check.** Open `/platform/settings` and fill in your business name, address and payment instructions. Then open `/platform/ready` and work through every line that says "Fix this" or "Check yourself".

## Email

TamDan sends through [Resend](https://resend.com). Look at its prices first: when this was written, the free plan allowed 100 emails a day and 3,000 a month. That is enough for trying it out. Inviting a whole school in one day needs a paid plan.

1. **Account.** Sign up at Resend yourself and switch on two-step sign-in there.
2. **Your domain.** Add it at Resend. Resend then shows a few DNS records. Add exactly those where you bought the domain, and wait until Resend says that the domain is verified.
3. **Key.** Make an API key that may only send email. Keep it in the password manager and never send it to anyone.
4. **Settings.** Add these to the **real** project in Vercel, for Production only, and publish:

   | Name | Value |
   | --- | --- |
   | `RESEND_API_KEY` | The key |
   | `EMAIL_FROM` | `TamDan <no-reply@your-domain>` |
   | `TAMDAN_EMAIL_LIVE` | `1`, which means you approve real emails |

5. **Try it.** Sign up on the real site with your own address. After you became the operator (step 6 above), open `/platform/ready` and press **Send me a test email**. Try a Gmail address too, and look whether the email lands under spam.

Good to know:

- "Sent" means that Resend took the email. TamDan doesn't hear about an address that doesn't exist: look in Resend for that.
- After a problem TamDan tries again for a day, and for an hour with a link to reset a password. On Vercel these repeats wait for the scheduler, which runs once a day. With a paid plan, change the schedule in `vercel.json` on the branch `live` to `* * * * *`, so it runs every minute.
- The demo never sends real email, even if someone adds these settings there.
- To stop all real email at once, remove `TAMDAN_EMAIL_LIVE` and publish again. If the key leaks, delete it at Resend first and make a new one.

## Before the first school

- **Practise a restore** with a backup of the new database: [DEPLOYMENT.md, section 4](DEPLOYMENT.md#4-backup-and-restore). Keep `TAMDAN_BACKUP_KEY` in the password manager, apart from the backups.
- **Try the whole way yourself** with invented names: make a school, invite a teacher and a parent, take attendance, issue an invoice. Then suspend that school in the platform console: TamDan has no button that deletes a whole school.
- **Agree with the school** which data it enters, how long it keeps them, and whom to call when something goes wrong.
- **Start with one small school** for a few weeks. [PILOT.md](PILOT.md) has a plan for every week.

## Every week

- Look at open invoices, custom plan requests and the blue tick requests in the platform console.
- Make one encrypted backup (`npm run db:backup`) and keep it with another company than Supabase.
- Look at failed builds in Vercel. When one fails, the last good version stays online.

## Later, each with its own approval

Real KHQR payments, Telegram, phone messages, webhooks. All of them are simulated until you approve and test them ([DEPLOYMENT.md](DEPLOYMENT.md), sections 3 and 6).

### Telegram messages

People connect their own Telegram under **Notifications**. Nobody gets a message without connecting first, and the demo never sends one.

1. **Make the bot.** In Telegram, write to `@BotFather`, send `/newbot` and choose a name. BotFather gives you a token. Whoever has the token can write as your bot: keep it in the password manager and never send it to anyone.
2. **Settings.** Add these to the **real** project in Vercel, for Production only, and publish again:

   | Name | Value |
   | --- | --- |
   | `TELEGRAM_BOT_TOKEN` | The token from BotFather |
   | `TELEGRAM_BOT_NAME` | The bot's user name without `@` |
   | `TELEGRAM_WEBHOOK_SECRET` | A new random text of 32 characters or more, made as above |
   | `TAMDAN_TELEGRAM_LIVE` | `1`, which means you approve real messages |

3. **Tell Telegram where the site is.** On your computer, put the first three values and `APP_URL` of the real site in a file `.env.local` of a separate copy of the project, then run `npm run telegram:setup`. It sends nothing to people. Delete the file afterwards.
4. **Try it with yourself.** Open `/platform/ready`: the Telegram line must be fine. In your own test school, connect your phone under **Notifications** and send one message to only yourself. Then send `/stop` to the bot and look whether TamDan shows "not connected".
5. **Send on time.** On Vercel, messages go out right after somebody does something. Only repeats after a problem wait for the scheduler, which runs once a day. With a paid plan, change the schedule in `vercel.json` on the branch `live` to `* * * * *`, so it runs every minute.

Each school decides under **Settings → Automatic notices** whether families hear about absences, invoices and news. All three start switched off.

To stop all Telegram messages at once, remove `TAMDAN_TELEGRAM_LIVE` and publish again. If the token leaks, send `/revoke` to BotFather, change the setting and run the setup again.

### The first real KHQR payment

Do this alone, with your own money, before any family can pay. The money goes straight from the payer's bank to the school's account. TamDan never holds it, and it can't send it back.

**What nobody has checked yet.** TamDan was never tried with the real Bakong service. Ask the National Bank of Cambodia:

- whether you may use the Bakong Open API for this, and on which conditions;
- the address of the service, and whether there is a test service;
- whether it accepts a server in Singapore;
- how long a token works, how to renew it, and how often TamDan may ask.

**Steps**

1. **Connection only.** Add `BAKONG_API_URL` (starts with `https://`) and `BAKONG_API_TOKEN` to the **real** project in Vercel, for Production only, and publish. Payments stay off.
2. Open `/platform/ready` and press **Test the connection**. It asks about a payment that doesn't exist. Go on only when it says that the connection works. The card also shows when the token ends, if the token says so.
3. **One school, very small.** Make your own test school on the real site, and under **Finance settings** enter **your own** Bakong account. Then add:

   | Name | Value |
   | --- | --- |
   | `TAMDAN_PAYMENTS_SCHOOLS` | The web name of your test school, the part after `/w/` |
   | `TAMDAN_PAYMENTS_MAX` | `USD:1,KHR:4000` |
   | `TAMDAN_PAYMENTS_LIVE` | `1`, which means you approve real payments |

4. Issue an invoice of 1,000 riel to a made-up student and open it as that student. Check the **receiver's name in your bank app** before you pay. Pay once.
5. **Compare.** The receipt in TamDan and the bank statement must show the same amount, currency, time and bank reference. Look at **Finance → KHQR payments**: nothing may wait for a decision.
6. Try the awkward cases too: close the page right after paying, and let a code end without paying.
7. **The first school.** Replace your test school's name with the school's, and keep the limit. The school's owner enters its account and makes one small payment as well. Raise or remove `TAMDAN_PAYMENTS_MAX` only after the school has compared its statement for a few days.

**When something is wrong:** remove `TAMDAN_PAYMENTS_SCHOOLS` and publish. No new codes are made, and TamDan still asks about the ones that are out. Don't remove the token or `TAMDAN_PAYMENTS_LIVE` in the next 25 hours, or payments on their way are not recorded. Then the finance office compares the statement and records them by hand.

Before schools charge real families, ask a local accountant the questions in [ACCOUNTANT.md](ACCOUNTANT.md).
