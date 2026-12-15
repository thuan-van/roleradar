# RoleRadar

A job application tracker and resume matcher for new-grad software engineers.

- **Track** every application through a pipeline: Saved → Applied → OA → Interview → Offer / Rejected.
- **Match** your resume against a job description and get a 0–100 score and the reasons for it: skills you match, skills you're missing, keywords and role fit. Then get AI suggestions for rewording bullets you already have.
- **Discover** new SWE and intern roles automatically from the public Greenhouse and Lever job boards of companies you watch.

> **Status:** early development. Steps 1–7 are done: the repo scaffold, CI, the PostgreSQL schema (Drizzle), live health checks, authentication (email/password, optional GitHub), the application pipeline dashboard, resume upload with text extraction, resume matching, and AI bullet suggestions. Job-board ingestion is not built yet.

## Architecture

```mermaid
flowchart LR
    B[Browser] -->|HTTPS| N[Next.js app<br/>UI, auth, application CRUD]
    N -->|Drizzle ORM| P[(PostgreSQL)]
    N -->|server-to-server<br/>signed 60s user token| F[FastAPI service<br/>matching, suggestions, ingestion]
    F -->|SQLAlchemy Core| P
    F -->|public JSON APIs| G[Greenhouse / Lever<br/>job boards]
    F -->|bullet suggestions| A[Anthropic API]
```

- The browser only ever talks to **Next.js**.
- Next.js reads and writes **PostgreSQL** directly for normal tracker operations, always scoped to the signed-in user.
- Next.js calls **FastAPI** from the server for the heavier jobs: reading PDFs, resume matching, bullet suggestions and job-board ingestion. FastAPI isn't exposed publicly. Each `/api/v1` request must carry a token, signed by Next.js and valid for 60 seconds, that names the signed-in user.
- The database schema and migrations are owned by Next.js (Drizzle). FastAPI uses the tables but never changes them.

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
│   ├── src/server/                   # server actions, requireUser(), backendFetch()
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
│   │   ├── matching/         # skill list, skill extraction, scoring (no LLM)
│   │   ├── suggestions/      # Claude call, prompt, and the checks on every suggestion
│   │   └── api/              # GET /health and, under /api/v1: GET /me, POST /resumes/extract,
│   │                         #   POST /match, POST /suggestions, GET /suggestions/status
│   └── tests/                # unit tests + integration/ (need PostgreSQL)
├── .github/workflows/ci.yml  # lint + tests for both services
├── docker-compose.yml        # local PostgreSQL 16
├── README.md
└── DECISIONS.md
```

## Local development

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
| `pnpm db:push` | Apply `schema.ts` directly to the database in `DATABASE_URL` (local development) |
| `pnpm db:studio` | Browse the database in Drizzle Studio |

Tables: `users`, `accounts`, `sessions`, `verification_tokens` (the Auth.js adapter set), plus `resumes`, `jobs`, `job_matches`, `applications`, `application_events` (status history), `match_reports` (scores against pasted job descriptions), `bullet_suggestions` (the saved suggestions for a report) and `llm_requests` (counts AI generations for the daily limit). Tracked applications are deliberately independent of job matches and resumes. Only a resume's extracted text is stored, not the PDF. The reasons behind the design are in [DECISIONS.md](DECISIONS.md) (ADR-003, ADR-006, ADR-007, ADR-008 and ADR-009).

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

`/health` returns **200** when PostgreSQL answers `SELECT 1`. Otherwise it returns **503** with `"status":"degraded"` and `"database":"down"` (or `"not_configured"`).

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

Sign up at `/signup`. Generate each secret with `openssl rand -base64 48`:

| Variable | Where | Purpose |
|---|---|---|
| `AUTH_SECRET` | `frontend/.env.local` | Encrypts session cookies |
| `INTERNAL_JWT_SECRET` | `frontend/.env.local` and `backend/.env` (same value) | Signs the identity token Next.js sends to FastAPI |

**GitHub login is optional.** To turn it on, create a GitHub OAuth app with the callback URL `http://localhost:3000/api/auth/callback/github`, then set `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET` in `frontend/.env.local`.

### How matching works

Paste a job description at `/match` to score your active resume. The same text always gets the same score:

| Part | Points | What it measures |
|---|---|---|
| Skills | 70 | Share of the requested skills found in your resume. "Nice to have" skills count half, and "Python, Java or Go" is met by any one |
| Keywords | 20 | Other words the description uses more than once |
| Role | 10 | Whether your resume fits the kind of role, such as backend or mobile |

If a part can't be judged, its points are shared among the others. The skill list, with aliases such as Postgres for PostgreSQL, is in [`backend/app/matching/skills.py`](backend/app/matching/skills.py). When a change there or in the scoring rules affects scores, bump `SCORING_VERSION` in `score.py`.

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

### Database and end-to-end tests

`pnpm test:db` checks the application, resume, match report and suggestion queries (user scoping, status history, the active resume, limits) against a real PostgreSQL. Playwright runs the production build of both services, with a small fake server in place of Anthropic, so no test needs an API key or costs anything. Both use a separate database and **delete everything in it on each run**, so they refuse any name that doesn't end in `_test`.

```bash
createdb roleradar_test                  # once
cd frontend
pnpm exec playwright install chromium    # once
pnpm test:db
pnpm build && pnpm test:e2e              # set E2E_DATABASE_URL if your Postgres needs other credentials
```

## Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push and pull request, with three parallel jobs:

- **Backend:** `ruff check`, `ruff format --check`, then `pytest` on Python 3.11, against a `postgres:16` service container. The committed migrations in `frontend/drizzle/` are applied to that container first, which proves they run on a real database.
- **Frontend:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, a **schema drift check** (`pnpm db:generate` must produce no new files), then `pnpm build` on Node 24. The build needs no database or secrets.
- **End-to-end:** the database tests, then Playwright against both real servers and a `postgres:16` container: sign-up and login, identity confirmed by FastAPI, the application pipeline, resume uploads (including unusable files), resume matching, bullet suggestions (against the fake Anthropic server), and one user being unable to open another's data.

## Roadmap

1. ✅ Repo scaffold, health checks, status page, CI, docs
2. ✅ PostgreSQL schema (Drizzle), live database health checks
3. ✅ Auth (Auth.js: email/password + GitHub)
4. ✅ Application pipeline dashboard
5. ✅ Resume upload, text extraction and management
6. ✅ Resume matching: deterministic scorer, `/api/v1/match` and match reports
7. ✅ AI bullet suggestions, checked against the resume
8. Greenhouse / Lever ingestion
9. Jobs feed, watched companies, scheduled ingestion
10. CI hardening, seed data, deployment
