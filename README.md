# RoleRadar

A job application tracker and resume matcher for new-grad software engineers.

- **Track** every application through a pipeline: Saved → Applied → OA → Interview → Offer / Rejected.
- **Match** your resume against a job description and get a 0–100 score and the reasons for it: skills you match, skills you're missing, keywords, role fit and seniority. Then get AI suggestions for rewording bullets you already have.
- **Discover** roles from the public Greenhouse and Lever job boards of companies you follow, ranked by how well they match you, with early-career engineering roles first. Apply on the company's site, save or score one in a click.

> **Status:** early development. Steps 1–15 are done: the repo scaffold, CI, the PostgreSQL schema (Drizzle), live health checks, authentication (email/password, optional GitHub), the application pipeline dashboard, resume upload with text extraction, resume matching, AI bullet suggestions, job board syncing, scheduled syncing with a ranked feed, everything needed to [deploy it for free](#deployment), [rate limits](#rate-limits) on sign-up, login and resume uploads, [demo data](#try-it-with-demo-data), a feed that [knows seniority and role type](#how-matching-works), and [syncing, scoring and browsing](#scheduled-syncing-and-the-ranked-feed) that need fewer clicks. It hasn't been deployed yet.

## Architecture

```mermaid
flowchart LR
    B[Browser] -->|HTTPS| N[Next.js app<br/>UI, auth, application CRUD]
    N -->|Drizzle ORM| P[(PostgreSQL)]
    N -->|server-to-server<br/>signed 60s user token| F[FastAPI service<br/>matching, suggestions, job boards]
    F -->|health check only| P
    F -->|public JSON APIs| G[Greenhouse / Lever<br/>job boards]
    F -->|bullet suggestions| A[Anthropic API]
```

- The browser only ever talks to **Next.js**.
- Next.js reads and writes **PostgreSQL** directly for normal tracker operations, always scoped to the signed-in user.
- Next.js calls **FastAPI** from the server for the heavier jobs: reading PDFs, resume matching, bullet suggestions and downloading job boards. Browsers never call FastAPI. Each `/api/v1` request must carry a token, signed by Next.js and valid for 60 seconds, that names the signed-in user.
- The database schema and migrations are owned by Next.js (Drizzle). FastAPI returns its results and Next.js saves them.

The reasons behind these choices are in [DECISIONS.md](DECISIONS.md).

## Repository layout

```
roleradar/
├── frontend/                 # Next.js 15 App Router + TypeScript + Tailwind (pnpm)
│   ├── src/
│   │   ├── app/page.tsx              # system status page
│   │   ├── app/api/health/route.ts   # GET /api/health (frontend + database + backend)
│   │   ├── db/schema.ts              # Drizzle schema: single source of truth for all tables
│   │   ├── db/index.ts               # server-only Drizzle client (postgres.js)
│   │   └── lib/health.ts             # shared, server-only health check
│   ├── src/auth.ts                   # Auth.js config
│   ├── src/instrumentation.ts        # refuses to start in production with unsafe settings
│   ├── src/server/                   # server actions, requireUser(), backendFetch(), wakeBackend()
│   ├── scripts/migrate.mjs           # applies migrations to a production database
│   ├── scripts/seed.mjs              # creates the demo account (content in scripts/seed/)
│   ├── e2e/                          # Playwright tests
│   ├── drizzle/                      # generated SQL migrations (committed)
│   └── drizzle.config.ts
├── backend/                  # Python 3.11+ FastAPI service
│   ├── app/
│   │   ├── main.py           # app factory
│   │   ├── config.py         # settings from environment
│   │   ├── db.py             # SQLAlchemy engine + database health check (no migrations)
│   │   ├── security.py       # verifies the identity token from Next.js
│   │   ├── resumes/          # PDF text extraction, run in a separate process
│   │   ├── matching/         # skill list, skill extraction, seniority, scoring (no LLM)
│   │   ├── boards/           # downloads Greenhouse and Lever boards, cleans postings
│   │   ├── suggestions/      # Claude call, prompt, and the checks on every suggestion
│   │   └── api/              # GET /health, GET /livez and, under /api/v1: GET /me, POST /resumes/extract,
│   │                         #   POST /match, POST /suggestions, GET /suggestions/status,
│   │                         #   POST /boards/fetch, POST /match/batch, GET /match/version
│   ├── scripts/score_demo_data.py    # scores the demo data for seed.mjs
│   ├── requirements.lock     # exact versions, installed by CI and Render
│   └── tests/                # unit tests + integration/ (need PostgreSQL)
├── scripts/smoke-prod.mjs    # checks a deployed app from the outside
├── render.yaml               # FastAPI on Render
├── .github/workflows/
│   ├── ci.yml                # lint + tests for both services
│   └── sync-boards.yml       # syncs boards and scores postings every 6 hours
├── docker-compose.yml        # local PostgreSQL 16
├── README.md
└── DECISIONS.md
```

## Local development

### Try it with demo data

Once [PostgreSQL](#1-postgresql-16), the [tables](#2-database-schema), the [backend](#3-backend) and the [frontend](#4-frontend) are set up:

```bash
cd frontend
pnpm db:seed
pnpm dev        # http://localhost:3000/login
```

| Email | Password |
|---|---|
| `demo@roleradar.example` | `roleradar-demo` |

A good tour: the **dashboard**, with applications at every stage, then **Jobs**, which opens on the 4 early-career engineering roles and has toggles for the rest, then **Match**, where the "Software Engineer, New Grad" report has suggestions.

- **It's all made up:** the person, the 4 companies and the 26 postings, so **Apply on Company Site** leads nowhere. The scores are real, worked out by the app's own scorer. Seeding calls no outside service and costs nothing.
- **Running it again resets the demo.** That deletes whatever you changed in the demo account. Other accounts aren't touched.
- **The demo boards are paused,** because the companies don't exist. To try syncing, follow a real one.
- **Only for your own machine by default.** A database anywhere else is refused unless you name its host: `pnpm db:seed --allow-remote=<host name>`. The demo account then gets a random password, shown once.

To change the content, edit [`demo.json`](frontend/scripts/seed/demo.json), then run `python scripts/score_demo_data.py` in `backend/` to update the scores. Do the same after changing the scoring rules.

### 1. PostgreSQL 16

Use either option. Both apps read a plain `DATABASE_URL` such as `postgresql://user:pass@localhost:5432/roleradar`.

**Homebrew**

```bash
brew install postgresql@16 && brew services start postgresql@16
createdb roleradar
# DATABASE_URL=postgresql://postgres@localhost:5432/roleradar
# (use your macOS username instead of "postgres" if that role doesn't exist)
```

**Docker**

```bash
cp .env.example .env          # optional: override the default credentials
docker compose up -d db       # postgres:16 on localhost:5432, data kept in the roleradar_pgdata volume
docker compose ps             # wait until the status shows "healthy"
# DATABASE_URL=postgresql://roleradar:roleradar@localhost:5432/roleradar
```

### 2. Database schema

The schema lives in [`frontend/src/db/schema.ts`](frontend/src/db/schema.ts) and is managed with Drizzle Kit.

```bash
cd frontend
cp .env.example .env.local    # then set DATABASE_URL, AUTH_SECRET and INTERNAL_JWT_SECRET
pnpm install
pnpm db:push                  # create/update the tables in your local database
```

| Script | What it does |
|---|---|
| `pnpm db:generate` | Write a SQL migration to `drizzle/` from changes in `schema.ts` (commit it) |
| `pnpm db:migrate` | Apply the committed migrations to the database in `MIGRATION_DATABASE_URL` (production, see [Deployment](#deployment)) |
| `pnpm db:push` | Apply `schema.ts` directly to the database in `DATABASE_URL` (local development) |
| `pnpm db:seed` | Create or reset the [demo account](#try-it-with-demo-data) |
| `pnpm db:studio` | Browse the database in Drizzle Studio |

Tables: `users`, `accounts`, `sessions`, `verification_tokens` (the Auth.js adapter set), plus `resumes`, `job_boards` and `jobs` (postings, shared by all users), `tracked_boards` (who follows which board), `job_matches` (how each posting scores against a user's active resume), `cron_locks` (stops scheduled runs from overlapping), `rate_limits` (counts login, sign-up and upload attempts), `applications`, `application_events` (status history), `match_reports` (scores against pasted job descriptions), `bullet_suggestions` (the saved suggestions for a report) and `llm_requests` (counts AI generations for the daily limit). Tracked applications are deliberately independent of job matches and resumes. Only a resume's extracted text is stored, not the PDF. The reasons behind the design are in [DECISIONS.md](DECISIONS.md) (ADR-003, ADR-006, ADR-007, ADR-008, ADR-009, ADR-010, ADR-011, ADR-013, ADR-014 and ADR-017).

### 3. Backend

Requires Python 3.11+.

```bash
cd backend
cp .env.example .env               # then set DATABASE_URL and INTERNAL_JWT_SECRET (same values as the frontend)
python3.11 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"

uvicorn app.main:app --reload      # http://localhost:8000
curl http://localhost:8000/health  # {"status":"ok","version":"0.1.0","database":"ok"}
```

`/health` returns **200** when PostgreSQL answers `SELECT 1`. Otherwise it returns **503** with `"status":"degraded"` and `"database":"down"` (or `"not_configured"`). `/livez` returns 200 whenever the process is up, without using the database.

Interactive API docs are served at http://localhost:8000/docs.

Backend tests and linting:

```bash
cd backend
pytest              # tests marked `db` run only when DATABASE_URL is configured, otherwise they're skipped
ruff check .
ruff format --check .
```

### 4. Frontend

Requires Node.js 22.12+ and pnpm (the version is pinned in `frontend/package.json`; with Corepack, `corepack pnpm …` works without a global install).

```bash
cd frontend
pnpm dev                      # http://localhost:3000 shows system status
curl http://localhost:3000/api/health
```

`/api/health` checks three things in parallel:
- **frontend:** always `ok`.
- **database:** `select 1` from the Next.js server.
- **backend:** the FastAPI `/health`. It's `degraded` when FastAPI is reachable but its database is down, and `down` when FastAPI is unreachable.

It returns 200 only when everything is `ok`, and 503 otherwise. The home page shows the same status.

Frontend checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Authentication

Sign up at `/signup`. Generate each secret with `openssl rand -hex 32`:

| Variable | Where | Purpose |
|---|---|---|
| `AUTH_SECRET` | `frontend/.env.local` | Encrypts session cookies |
| `INTERNAL_JWT_SECRET` | `frontend/.env.local` and `backend/.env` (same value) | Signs the identity token Next.js sends to FastAPI |

**GitHub login is optional.** To turn it on, create a GitHub OAuth app with the callback URL `http://localhost:3000/api/auth/callback/github`, then set `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET` in `frontend/.env.local`.

### Rate limits

| What | Counted by | Allowed |
|---|---|---|
| Failed logins | Email and IP address together | 5 in 15 minutes |
| Failed logins | IP address | 30 in 15 minutes |
| Failed logins | Email, from any address | 20 in 15 minutes |
| Sign-ups, including for an email that's taken | IP address | 20 an hour |
| Resume uploads | User | 10 an hour and 30 a day |

A successful login doesn't count. The message is the same whether or not the email has an account.

Every PDF sent to FastAPI counts as an upload, including ones it can't read. A file that's refused before that doesn't count: one over 4 MB, or any file when you already have 10 resumes. Neither does one that couldn't be sent because FastAPI didn't wake up.

The counts are in PostgreSQL, with IP addresses, emails and user IDs hashed, and old ones are deleted as new attempts come in. The limits are in [`rate-limit.ts`](frontend/src/server/rate-limit.ts). GitHub login isn't limited.

**Finding the visitor's address:** on Vercel this needs no setup. Anywhere else, visitors could fake the headers that hold it, so none is trusted and everyone shares one set of login and sign-up limits. That's fine on your own machine. Behind a proxy that sets such a header itself, put its name in `TRUSTED_IP_HEADER`, for example `x-real-ip`.

If you reach a limit in development, run `DELETE FROM rate_limits;`.

### How matching works

Paste a job description at `/match` to score your active resume. The same text always gets the same score:

| Part | Points | What it measures |
|---|---|---|
| Skills | 70 | Share of the requested skills found in your resume. "Nice to have" skills count half, and "Python, Java or Go" is met by any one |
| Keywords | 20 | Other words the description uses more than once |
| Role | 10 | Whether your resume fits the kind of role, such as backend or mobile |

If a part can't be judged, its points are shared among the others.

The job's title then decides whether the total is reduced:

| Posting | Effect on the total |
|---|---|
| Not an engineering role, such as Technical Account Manager, Sales Engineer or Solutions Architect | No role points, then × 0.5 |
| Senior, staff or above, or a manager, when your resume looks early-career | × 0.6 |

- **Level:** intern, entry (new grad, junior, associate, Engineer I), mid, or senior (senior, staff, lead, principal, manager). If the title doesn't say, the required years do: 0–1 is entry, 2–4 is mid and 5 or more is senior. With neither, it's mid.
- **Early-career resume:** it shows an expected graduation, an internship or a recent degree, and neither 3 or more years of experience nor a senior title. If it isn't clear, nothing is taken off for seniority.
- A pasted description without a title is never reduced. The report lists every reduction.

The rules are in [`seniority.py`](backend/app/matching/seniority.py). The skill list, with aliases such as Postgres for PostgreSQL, is in [`backend/app/matching/skills.py`](backend/app/matching/skills.py). When a change to either, or to the scoring rules, affects scores, bump `SCORING_VERSION` in `score.py` and update the [demo scores](#try-it-with-demo-data).

### AI bullet suggestions (optional)

A match report can suggest clearer wording for bullets already in your resume. Without an API key, the report says suggestions aren't available and everything else works.

To turn it on, create a key in the [Claude Console](https://platform.claude.com/), set a spend limit there, then edit `backend/.env` and restart FastAPI:

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Your key. Leave it blank to turn the feature off |
| `ANTHROPIC_MODEL` | The Claude model to use. The default is `claude-sonnet-4-6` |

- **Nothing invented:** each suggestion must quote the bullet it rewrites. Code drops it if it adds a skill, number, name or claim that bullet doesn't have. The checks can't judge meaning, so read each one before using it.
- **What is sent to Anthropic:** your resume text without emails, phone numbers and links, plus the job title and the report's skills and keywords. The job description isn't sent.
- **Cost:** roughly 4¢ per generation with the default model, by estimate. Each user gets 10 per 24 hours. Results are saved, so viewing them again is free.

The checks are in [`backend/app/suggestions/grounding.py`](backend/app/suggestions/grounding.py). When you change the prompt, bump `PROMPT_VERSION` in `prompt.py`.

### Job boards

Follow companies at `/jobs/boards`: pick one of 15 popular ones, or paste a Greenhouse or Lever board URL such as `https://boards.greenhouse.io/stripe` or `https://jobs.lever.co/palantir`, or just its slug (`stripe`). A company's own careers page and Workday, Ashby or LinkedIn links don't work. Postings appear at `/jobs`, where you can search, filter, apply on the company's site, save one to your applications or score your resume against it. No API key is needed.

- **Syncing** happens on a schedule if you set it up (below), or when you click **Sync** on a board or **Sync all boards**, which goes through them one by one and skips paused ones. A board can be synced every 15 minutes, whoever asks. Postings that have left the board are marked closed, not deleted. A failed sync changes no postings.
- **Postings are shared, what you do with them is private.** Each board is stored once, and you see only the boards you follow. When a board's last follower removes it, its postings are deleted, except any saved to an application.
- **Only two hosts are ever contacted:** `boards-api.greenhouse.io` and `api.lever.co`. A pasted link is used only to read the company's name from it.
- **Limits:** 20 boards per user, 100 across the app, and 2,000 postings per board. These are in [`result.ts`](frontend/src/lib/boards/result.ts) and [`normalize.py`](backend/app/boards/normalize.py).

- **Location and language** are worked out when a board is synced. A posting counts as in the US if any of its places is. If the location only says "Hybrid" or "N/A", Greenhouse's offices or Lever's country are used. The place names are in [`region.py`](backend/app/boards/region.py), and the language rules in [`language.py`](backend/app/boards/language.py).

The popular companies are listed in [`presets.ts`](frontend/src/lib/boards/presets.ts). If one changes provider, adding it says the board wasn't found.

### Scheduled syncing and the ranked feed

Open postings are scored against your active resume by the same rules as a match report, never by an LLM. `/jobs` lists the highest match first. It opens on engineering roles for interns, new grads and entry level, with one-click toggles for **Mid-level**, **Senior / Staff+**, **Non-engineering** and **Remote**. **US only** is on at first, and hides postings that are abroad or not in English. The page says how many postings are hidden, with links to show them. A posting whose level, place or language isn't known is always shown. For postings stored before these rules existed, that lasts until their board's next sync.

Early-career engineering postings are scored by themselves after you sync or follow a board, or upload or switch your resume. **Score new and outdated postings** scores everything that's left: outdated scores first, then early-career engineering postings, then the rest. Progress shows under the header, with a Stop button. Scoring goes on while you move between pages, but closing the tab ends it, and the next scheduled run does the rest.

A score marked "outdated, rescore" comes from older rules, or from before the posting's text changed. Postings that name only one or two skills are marked "limited info" and listed after the others, and postings that name none get no score.

[`sync-boards.yml`](.github/workflows/sync-boards.yml) runs every 6 hours. It calls `POST /api/internal/cron/sync-boards` until nothing is left, up to 10 times. Each call:

1. deletes postings that closed more than 30 days ago, unless they're saved to an application
2. syncs up to 5 boards that someone follows and hasn't paused, and that haven't been synced for 3 hours
3. scores up to 300 postings

To turn it on:

| Where | Name | Value |
|---|---|---|
| The app's environment | `CRON_SECRET` | At least 32 characters: `openssl rand -hex 32`. While it's unset, the endpoint refuses every request |
| The app's environment | `CLOSED_POSTING_RETENTION_DAYS` | Optional. Default 30 |
| GitHub: Settings → Secrets and variables → Actions | `CRON_SECRET` | The same value |
| GitHub: the same place | `APP_URL` | The app's address, starting with `https://` |

Without the GitHub secrets the workflow does nothing and succeeds. You can also start it by hand from the Actions tab, or call the endpoint yourself:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/internal/cron/sync-boards
# {"status":"ok","more":false,"boards":{"synced":2,"failed":0},"postings":{"scored":41,"failedBatches":0,"deleted":0}}
```

`more` means another call has work to do. The other replies are 401 (wrong secret), 409 (another run is going) and 503 (`CRON_SECRET` isn't set, or FastAPI is down). GitHub may start scheduled runs late, and turns them off in public repositories after 60 days without activity.

### Database and end-to-end tests

`pnpm test:db` checks the application, resume, match report, suggestion and job board queries (user scoping, status history, the active resume, syncing, scheduled runs, limits), the rate limits and the demo data against a real PostgreSQL. Playwright runs the production build of both services, with small fake servers in place of Anthropic, Greenhouse and Lever, so no test needs an API key, costs anything or uses the network. Each test has its own IP address, so the real rate limits apply without getting in the way: import `test` from `e2e/test.ts`, not from Playwright. Both use a separate database and **delete everything in it on each run**, so they refuse any name that doesn't end in `_test`.

```bash
createdb roleradar_test                  # once
cd frontend
pnpm exec playwright install chromium    # once
pnpm test:db
pnpm build && pnpm test:e2e              # set E2E_DATABASE_URL if your Postgres needs other credentials
```

## Deployment

Everything runs on free plans: PostgreSQL on **Neon**, FastAPI on **Render**, Next.js on **Vercel** and the schedule on **GitHub Actions**. Follow the steps in order, because each needs something from the one before. Use US East everywhere, since Neon's and Render's regions can't be changed later.

> **To be sure of $0, don't add a payment method to Render.** Without one, going over the free limits suspends the service until next month. With one, Render bills you for extra traffic. Bullet suggestions are the only feature that costs money, and they stay off until you add an Anthropic key.

### 1. Generate the secrets

Run `openssl rand -hex 32` four times and keep the results in a password manager:

| Name | Goes in |
|---|---|
| `AUTH_SECRET` | Vercel |
| `INTERNAL_JWT_SECRET` | Vercel and Render (same value) |
| `CRON_SECRET` | Vercel and GitHub (same value) |
| Password for `roleradar_health` | Step 2 |

Never commit them. `.env` files are ignored by Git.

### 2. Neon: the database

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

### 3. Render: FastAPI

1. Choose **New → Blueprint** and select this repository. Render reads [`render.yaml`](render.yaml).
2. Enter `DATABASE_URL` (the `roleradar_health` URL) and `INTERNAL_JWT_SECRET`.
3. When it's live, copy its address and check it:

   ```bash
   curl https://<service>.onrender.com/health   # {"status":"ok","version":"0.1.0","database":"ok"}
   ```

If the deploy fails with `Value error, …`, the message names the setting to fix.

### 4. Vercel: Next.js

1. Import the repository and set **Root Directory** to `frontend`.
2. Add these for the **Production** environment only:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | Neon's **pooled** URL |
   | `BACKEND_URL` | The Render address, starting with `https://` |
   | `AUTH_SECRET`, `INTERNAL_JWT_SECRET`, `CRON_SECRET` | From step 1 |
   | `CLOSED_POSTING_RETENTION_DAYS` | Optional. Default 30 |

   Leave out `AUTH_TRUST_HOST`: Vercel doesn't need it.
3. Deploy. If every page returns an error 500, open the function logs. `Refusing to start` lists the settings to fix. Changed settings take effect after a redeploy.

[`vercel.json`](frontend/vercel.json) skips preview deployments, which would otherwise need the production secrets. Vercel's free plan is for personal, non-commercial use.

**GitHub login (optional):** create a GitHub OAuth app with the callback URL `https://<app>.vercel.app/api/auth/callback/github`, then add `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET`.

### 5. Run the smoke test

```bash
APP_URL=https://<app>.vercel.app BACKEND_URL=https://<service>.onrender.com node scripts/smoke-prod.mjs
```

It only reads. It checks that all three services are healthy, that `/jobs` sends visitors to the login page, and that the cron endpoint and FastAPI refuse strangers. The first run may wait two minutes for Render to wake. Then sign up, upload a resume and follow a company.

### 6. GitHub Actions: the schedule

1. Under **Settings → Secrets and variables → Actions**, add `APP_URL` (`https://<app>.vercel.app`) and `CRON_SECRET`.
2. Open **Actions → Sync job boards → Run workflow**, and check that it succeeds.

To do one run from your own machine instead:

```bash
read -rs CRON_SECRET && export CRON_SECRET    # paste it: this keeps it out of your shell history
APP_URL=https://<app>.vercel.app node scripts/smoke-prod.mjs --run-cron
```

This is a real run: it syncs boards, scores postings and deletes expired ones.

### When the server is asleep

Render's free service sleeps after 15 minutes without a request and takes about a minute to wake. Neon sleeps after 5 minutes and wakes in under a second.

- **In the app:** before an upload, match, sync or suggestion, Next.js asks FastAPI's `/livez` for up to 75 seconds until it answers, then sends the real request once. After 5 seconds the page explains the wait. Opening the dashboard also wakes it. A server that doesn't wake never uses up one of the day's suggestions.
- **On the schedule:** a call waits up to 25 seconds for FastAPI and otherwise returns 503 before touching any board. The workflow tries again after 30 seconds and gives up after 5 failures in a row, about 4 minutes.
- **Tracking applications** doesn't use FastAPI, so it's never affected.

Nothing pings the service to keep it awake. Render discourages that, and it would use nearly all of the month's free hours.

### Releasing a change

1. If the change has a new file in `frontend/drizzle/`, run `pnpm db:migrate` against production **before** pushing. The old code keeps running meanwhile, so migrations should only add things. Remove a column in a later release, once nothing uses it.
2. Push to `main`. Render waits for CI to pass. **Vercel doesn't**, so let CI pass on a branch first.
3. Run the smoke test.

**To undo a release**, use Vercel's Instant Rollback and Render's Rollback. The database isn't rolled back, which is another reason for migrations to only add things.

**To change a secret:** update every place in the table in step 1, then redeploy. Between the two deploys of a new `INTERNAL_JWT_SECRET`, matching and uploads fail. A new `AUTH_SECRET` logs everyone out.

**To change Python packages:** edit `pyproject.toml`, then run `pip-compile --generate-hashes --strip-extras --output-file=requirements.lock pyproject.toml` in `backend/` with Python 3.11 (from `pip-tools`). CI and Render both install from that file.

### If something goes wrong

| What you see | Likely cause |
|---|---|
| Every page returns 500 | A setting is missing or weak. Look for `Refusing to start` in Vercel's logs |
| Uploads and matches are always "unavailable", but `/health` is ok | `INTERNAL_JWT_SECRET` differs between Vercel and Render |
| FastAPI answers 400 `Invalid host header` | You use a custom domain. Add it to `ALLOWED_HOSTS` in Render, along with the `onrender.com` name |
| The workflow reports HTTP 401 | `CRON_SECRET` differs between GitHub and Vercel |
| The workflow reports HTTP 503 | `CRON_SECRET` isn't set in Vercel, or FastAPI isn't waking up |
| Someone sees "Too many login attempts" or "Too many sign-ups" | They, or others on their network, reached a [rate limit](#rate-limits). It ends by itself. To end it for everyone now, run `DELETE FROM rate_limits;` in Neon's SQL Editor |
| Someone sees "Too many uploads" or "You've reached the daily upload limit" | They reached their own [upload limit](#rate-limits). It ends by itself, within an hour or a day |
| Every login and sign-up fails after an update | The newest migration wasn't applied. Run `pnpm db:migrate` |
| `db:migrate` says there's no migration history | The database was made with `db:push`. Use an empty one |

### Free limits to watch

As of December 2026. Check the providers' pages for changes.

| Limit | What uses it |
|---|---|
| Render: 5 GB outbound a month | Board syncs, by far the most. Uncompressed, the 15 popular boards would use about 2.4 GB and 100 boards about 16 GB (estimates). Replies are compressed, but with many boards, run the schedule every 12 hours |
| Render: 750 hours a month | Enough for one service running all month. Other free services in the workspace share it |
| Render: 512 MB and a tenth of a CPU | Reading PDFs, so they're read one at a time |
| Neon: 1 GB, 100 compute-hours and 5 GB outbound a month | Postings and matches |
| Vercel: 300 seconds a request | The slowest pages allow themselves 150 |

After the first few scheduled runs, look at how long each call takes in the workflow log, and at memory and bandwidth in Render's dashboard. The limits per run in [`cron.ts`](frontend/src/server/cron.ts) were set from measurements on a laptop.

> **Before sharing the link widely:** anyone can sign up. Sign-up, login and uploads are [limited](#rate-limits). More than 20 people signing up within an hour on the same Wi-Fi, such as at an event, will be refused.

## Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push and pull request, with three parallel jobs:

- **Backend:** `ruff check`, `ruff format --check`, then `pytest` on Python 3.11, against a `postgres:16` service container. The committed migrations in `frontend/drizzle/` are applied to that container first, which proves they run on a real database.
- **Frontend:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, a **schema drift check** (`pnpm db:generate` must produce no new files), then `pnpm build` on Node 24. The build needs no database or secrets.
- **End-to-end:** the database tests, then Playwright against both real servers and a `postgres:16` container: sign-up and login and their limits, identity confirmed by FastAPI, the application pipeline, resume uploads (including unusable files and the upload limits), resume matching, bullet suggestions, job boards and scheduled syncing (against the fake servers), the production smoke test, the demo account, and one user being unable to open another's data.

## Roadmap

1. ✅ Repo scaffold, health checks, status page, CI, docs
2. ✅ PostgreSQL schema (Drizzle), live database health checks
3. ✅ Auth (Auth.js: email/password + GitHub)
4. ✅ Application pipeline dashboard
5. ✅ Resume upload, text extraction and management
6. ✅ Resume matching: deterministic scorer, `/api/v1/match` and match reports
7. ✅ AI bullet suggestions, checked against the resume
8. ✅ Greenhouse / Lever job boards: follow, sync, browse, save and score
9. ✅ Scheduled syncing, automatic feed scoring, closed-posting cleanup
10. ✅ Deployment: configuration, startup checks, smoke test and runbook
11. ✅ Rate limits on sign-up and login
12. ✅ Rate limits on resume uploads
13. ✅ Demo data: `pnpm db:seed`
14. ✅ Seniority and role type in scoring, a feed for early-career engineers, and apply links
15. ✅ Sync all boards, automatic scoring, a US-only feed, and page and scroll navigation
