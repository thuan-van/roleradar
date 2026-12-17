# Deployment

Everything runs on free plans: PostgreSQL on **Neon**, FastAPI on **Render**, Next.js on **Vercel** and the schedule on **GitHub Actions**. Follow the steps in order, because each needs something from the one before. Use US East everywhere, since Neon's and Render's regions can't be changed later.

> **To be sure of $0, don't add a payment method to Render.** Without one, going over the free limits suspends the service until next month. With one, Render bills you for extra traffic. Bullet suggestions are the only feature that costs money, and they stay off until you add an Anthropic key.

## 1. Generate the secrets

Run `openssl rand -hex 32` four times and keep the results in a password manager:

| Name | Goes in |
|---|---|
| `AUTH_SECRET` | Vercel |
| `INTERNAL_JWT_SECRET` | Vercel and Render (same value) |
| `CRON_SECRET` | Vercel and GitHub (same value) |
| Password for `roleradar_health` | Step 2 |

Never commit them. `.env` files are ignored by Git.

## 2. Neon: the database

1. Create a project in **AWS US East 1 (N. Virginia)** with **PostgreSQL 16**, the version CI tests.
2. Under **Connect**, copy two URLs: the **pooled** one (its host contains `-pooler`) and the **direct** one (turn connection pooling off). Keep the `?sslmode=require…` part.
3. Create the tables, using the **direct** URL:

   ```bash
   cd frontend && pnpm install
   MIGRATION_DATABASE_URL='postgresql://…direct URL…' pnpm db:migrate
   ```

   It names the database, applies the files in `frontend/drizzle/` that are missing, and can be run again safely. **Never use `pnpm db:push` in production:** it can drop columns, and it leaves no record of what was applied.
4. FastAPI only checks that the database answers, so give it a login that can't read any table. In Neon's SQL Editor:

   ```sql
   CREATE ROLE roleradar_health LOGIN PASSWORD 'the fourth secret';
   ```

   Its URL is the pooled URL with this user name and password.

## 3. Render: FastAPI

1. Choose **New → Blueprint** and select this repository. Render reads [`render.yaml`](../render.yaml).
2. Enter `DATABASE_URL` (the `roleradar_health` URL) and `INTERNAL_JWT_SECRET`.
3. When it's live, copy its address and check it:

   ```bash
   curl https://<service>.onrender.com/health   # {"status":"ok","version":"0.1.0","database":"ok"}
   ```

If the deploy fails with `Value error, …`, the message names the setting to fix.

## 4. Vercel: Next.js

1. Import the repository and set **Root Directory** to `frontend`.
2. Add these for the **Production** environment only:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | Neon's **pooled** URL |
   | `BACKEND_URL` | The Render address, starting with `https://` |
   | `AUTH_SECRET`, `INTERNAL_JWT_SECRET`, `CRON_SECRET` | From step 1 |
   | `CLOSED_POSTING_RETENTION_DAYS` | Optional. Default 30 |
   | `PUBLIC_DEMO` | Optional. `1` turns on the [public demo](#7-the-public-demo-optional). Add it after step 7.1 |

   Leave out `AUTH_TRUST_HOST`: Vercel doesn't need it.
3. Deploy. If every page returns an error 500, open the function logs. `Refusing to start` lists the settings to fix. Changed settings take effect after a redeploy.

[`vercel.json`](../frontend/vercel.json) deploys only `main`. Other branches would be preview deployments, which need the production secrets. Vercel's free plan is for personal, non-commercial use.

**GitHub login (optional):** create a GitHub OAuth app with the callback URL `https://<app>.vercel.app/api/auth/callback/github`, then add `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET`.

## 5. Run the smoke test

```bash
APP_URL=https://<app>.vercel.app BACKEND_URL=https://<service>.onrender.com node scripts/smoke-prod.mjs
```

It only reads. It checks that all three services are healthy, that `/jobs` sends visitors to the login page, and that the cron endpoint and FastAPI refuse strangers. The first run may wait two minutes for Render to wake. Then sign up, upload a resume and follow a company.

## 6. GitHub Actions: the schedule

1. Under **Settings → Secrets and variables → Actions**, add `APP_URL` (`https://<app>.vercel.app`) and `CRON_SECRET`.
2. Open **Actions → Sync job boards → Run workflow**, and check that it succeeds.

To do one run from your own machine instead:

```bash
read -rs CRON_SECRET && export CRON_SECRET    # paste it: this keeps it out of your shell history
APP_URL=https://<app>.vercel.app node scripts/smoke-prod.mjs --run-cron
```

This is a real run: it syncs boards, scores postings and deletes expired ones.

## 7. The public demo (optional)

**Try the live demo** on the home page opens a made-up account without a password. Nobody can change anything in it, and it needs no FastAPI, so it's fast even while Render is asleep.

1. Create the account, using Neon's **direct** URL and its host name:

   ```bash
   cd frontend
   DATABASE_URL='postgresql://…direct URL…' pnpm db:seed --allow-remote=<host name>
   ```

   You can ignore the password it prints.
2. In Vercel, set `PUBLIC_DEMO` to `1` and redeploy.
3. Open the home page in a private window and try it.

**Run step 1 again every few weeks,** and before sending out the link. The demo's dates are set when it runs, so its postings and applications slowly get old. Also run it after changing the scoring rules.

## When the server is asleep

Render's free service sleeps after 15 minutes without a request and takes about a minute to wake. Neon sleeps after 5 minutes and wakes in under a second.

- **In the app:** before an upload, match, sync or suggestion, Next.js asks FastAPI's `/livez` for up to 75 seconds until it answers, then sends the real request once. After 5 seconds the page explains the wait. Opening your applications also wakes it. The public demo never uses it. A server that doesn't wake never uses up one of the day's suggestions.
- **On the schedule:** a call waits up to 25 seconds for FastAPI and otherwise returns 503 before touching any board. The workflow tries again after 30 seconds and gives up after 5 failures in a row, about 4 minutes.
- **Tracking applications** doesn't use FastAPI, so it's never affected.

Nothing pings the service to keep it awake. Render discourages that, and it would use nearly all of the month's free hours.

## Releasing a change

1. If the change has a new file in `frontend/drizzle/`, run `pnpm db:migrate` against production **before** pushing. The old code keeps running meanwhile, so migrations should only add things. Remove a column in a later release, once nothing uses it.
2. Push to `main`. Render waits for CI to pass. **Vercel doesn't**, so let CI pass on a branch first.
3. Run the smoke test.

**To undo a release**, use Vercel's Instant Rollback and Render's Rollback. The database isn't rolled back, which is another reason for migrations to only add things.

**To change a secret:** update every place in the table in step 1, then redeploy. Between the two deploys of a new `INTERNAL_JWT_SECRET`, matching and uploads fail. A new `AUTH_SECRET` logs everyone out.

**To change Python packages:** edit `pyproject.toml`, then run `pip-compile --generate-hashes --strip-extras --output-file=requirements.lock pyproject.toml` in `backend/` with Python 3.11 (from `pip-tools`). CI and Render both install from that file.

## If something goes wrong

| What you see | Likely cause |
|---|---|
| Every page returns 500 | A setting is missing or weak. Look for `Refusing to start` in Vercel's logs |
| Uploads and matches are always "unavailable", but `/health` is ok | `INTERNAL_JWT_SECRET` differs between Vercel and Render |
| FastAPI answers 400 `Invalid host header` | You use a custom domain. Add it to `ALLOWED_HOSTS` in Render, along with the `onrender.com` name |
| The workflow reports HTTP 401 | `CRON_SECRET` differs between GitHub and Vercel |
| The workflow reports HTTP 503 | `CRON_SECRET` isn't set in Vercel, or FastAPI isn't waking up |
| Someone sees "Too many login attempts" or "Too many sign-ups" | They, or others on their network, reached a [rate limit](../README.md#rate-limits). It ends by itself. To end it for everyone now, run `DELETE FROM rate_limits;` in Neon's SQL Editor |
| Someone sees "Too many uploads" or "You've reached the daily upload limit" | They reached their own [upload limit](../README.md#rate-limits). It ends by itself, within an hour or a day |
| Every login and sign-up fails after an update | The newest migration wasn't applied. Run `pnpm db:migrate` |
| `db:migrate` says there's no migration history | The database was made with `db:push`. Use an empty one |

## Free limits to watch

As of December 2026. Check the providers' pages for changes.

| Limit | What uses it |
|---|---|
| Render: 5 GB outbound a month | Board syncs, by far the most. Uncompressed, the 15 popular boards would use about 2.4 GB and 100 boards about 16 GB (estimates). Replies are compressed, but with many boards, run the schedule every 12 hours |
| Render: 750 hours a month | Enough for one service running all month. Other free services in the workspace share it |
| Render: 512 MB and a tenth of a CPU | Reading PDFs, so they're read one at a time |
| Neon: 1 GB, 100 compute-hours and 5 GB outbound a month | Postings and matches |
| Vercel: 300 seconds a request | The slowest pages allow themselves 150 |

After the first few scheduled runs, look at how long each call takes in the workflow log, and at memory and bandwidth in Render's dashboard. The limits per run in [`cron.ts`](../frontend/src/server/cron.ts) were set from measurements on a laptop.

> **Before sharing the link widely:** anyone can sign up. Sign-up, login and uploads are [limited](../README.md#rate-limits). More than 20 people signing up within an hour on the same Wi-Fi, such as at an event, will be refused.
