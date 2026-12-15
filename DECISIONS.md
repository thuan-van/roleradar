# Architecture Decisions

Short, dated records of the important technical choices, what we gave up for them, and when we'd revisit them. New decisions are added at the bottom. If a decision changes, add a new entry that replaces the old one rather than editing it.

---

## ADR-001: Next.js + FastAPI + PostgreSQL, split into two services

**Date:** 2026-12-14 · **Status:** Accepted

### Context
RoleRadar has two kinds of work:
1. **Ordinary web app work:** sign-in, pages, and creating, editing and listing job applications for one user.
2. **Data and text-processing work:** parsing resumes (including PDFs), extracting and scoring skills, calling an LLM for structured suggestions, and pulling jobs from external job boards on a schedule.

All of this *could* live in one Next.js app. We chose to split it.

### Decision
- **Next.js (App Router, TypeScript, Tailwind)** owns the UI, authentication, and all application CRUD. It talks to PostgreSQL directly.
- **FastAPI (Python 3.11+, Pydantic)** is an internal service that handles only matching and job ingestion. Only the Next.js server calls it, using a shared `X-Internal-Token`. The browser never reaches it.
- **PostgreSQL** is the single shared database. Next.js owns the schema and migrations through Drizzle. FastAPI reads and writes the same tables but never migrates them.

### Why
- **Python is a better fit for the matching work.** PDF extraction, text normalization, and future NLP (spaCy, embeddings, scikit-learn) all have mature Python libraries.
- **Strict contracts.** Pydantic validates every request and response (for example, a score from 0 to 100 and exactly 2 suggestions). FastAPI produces an OpenAPI spec from those models, and the frontend's TypeScript types are generated from that spec, so if the two sides drift apart, CI fails.
- **Isolation.** Slow or unreliable work (LLM calls, scraping many job boards) doesn't run inside the web server that renders the dashboard. Ingestion can run on a schedule and retry without affecting the UI.
- **Testability.** The scoring and filtering logic is plain Python functions that pytest covers quickly, with no browser, auth or network needed.
- **PostgreSQL** because the data is relational: users → applications, users → watched companies → scraped jobs. We need foreign keys, unique constraints for idempotent upserts, and array columns for keywords. Managed hosting (Neon, Supabase, RDS) is free or cheap.

### Tradeoffs we accept
- There are two services to run and deploy instead of one.
- Table definitions exist in two places: Drizzle (TypeScript) and SQLAlchemy (Python). We'll add a test that checks they match.
- Matching requests make one extra network hop between Next.js and FastAPI, which is negligible next to the LLM call.

### Revisit if
Matching turns out to need no Python-only libraries and the ops overhead becomes a burden. In that case, fold FastAPI into Next.js route handlers.

---

## ADR-002: Ingest jobs from Greenhouse and Lever public JSON APIs, not by scraping HTML

**Date:** 2026-12-14 · **Status:** Accepted

### Context
We want to find new SWE and intern postings at companies a user watches. Many companies host their careers pages on Greenhouse or Lever, and both expose **public, unauthenticated JSON endpoints** for their job boards:

- Greenhouse: `https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true`
- Lever: `https://api.lever.co/v0/postings/{company}?mode=json`

### Decision
Support only these two providers in v1, through their JSON APIs. Each provider is an adapter that converts its response into a common `NormalizedJob` shape, so adding Ashby, Workday and others later means writing a new adapter, not changing the pipeline.

### Why
- **Reliability.** The JSON responses are structured and stable. HTML scraping breaks whenever a page layout changes and runs into anti-bot measures (CAPTCHAs, Cloudflare, rate limiting).
- **Legitimacy.** These endpoints are published for exactly this purpose (embedding job boards elsewhere). Scraping arbitrary career sites raises terms-of-service problems.
- **Testability.** We can save real JSON responses as fixtures and replay them in tests, so CI never touches the network.
- **Coverage.** A large share of startups and mid-size tech companies use one of these two systems, so they cover most of the target market for new grads.

### Tradeoffs we accept
- Companies on Workday, iCIMS, or custom career sites aren't covered in v1.
- Users have to know a company's board token, for example `stripe`. We'll add a validation endpoint that checks the token before it's saved.

### Revisit if
Users ask for companies outside Greenhouse and Lever. Add an adapter for another JSON-based applicant tracking system before considering HTML scraping.

---

## ADR-003: Initial schema: Drizzle-owned, global `jobs` table, Auth.js-standard `users`

**Date:** 2026-12-15 · **Status:** Accepted

### Context
Step 2 creates the first tables:
- the Auth.js adapter set: `users`, `accounts`, `sessions`, `verification_tokens`
- `resumes`
- `jobs` (ingested postings)
- `job_matches` (a user's score for a job against one of their resumes)

Two services read this database, Next.js and FastAPI, so we need one clear owner of the schema.

### Decisions
1. **Drizzle owns the schema.** [`frontend/src/db/schema.ts`](frontend/src/db/schema.ts) is the single source of truth. FastAPI connects with SQLAlchemy and never creates or alters tables.
   - Database columns are explicit `snake_case`, so the Python side reads naturally.
   - All timestamps are `timestamptz`.
2. **`jobs` is global, not per-user.** A posting is stored once, keyed by `UNIQUE (source, external_id)`, which is also the upsert key for ingestion.
   - Anything that belongs to one user (score, missing skills, triage status) lives in `job_matches`, keyed by `UNIQUE (user_id, job_id, resume_id)`.
   - Popular companies' postings aren't duplicated for every user who watches them.
3. **`users.id` is `text`** holding a UUID, which is the shape `@auth/drizzle-adapter` expects, so every `user_id` foreign key is `text`. Our own tables use native `uuid` primary keys.
4. **Integrity lives in the database, not only in app code.**
   - Every user-owned row uses `ON DELETE CASCADE`.
   - `job_matches.score` has `CHECK (score BETWEEN 0 AND 100)`.
   - `source` and `status` are Postgres enums (`job_source`, `match_status`).
   - Indexes are shaped for the expected queries: a user's newest resumes, and a user's best new matches (`user_id, status, score DESC`).
5. **`job_matches.status` is triage, not the application pipeline.** Its values are `new | saved | applied | dismissed`. The Saved → Applied → OA → Interview → Offer/Rejected pipeline gets its own `applications` table in Step 4.
6. **`sessions` exists, but email/password login will use JWT sessions.** Auth.js's Credentials provider can't use database sessions. The table is kept so the standard adapter works unchanged, for example for OAuth-only setups. `password_hash` is added in Step 3.
7. **Local development uses `drizzle-kit push`, and migrations are still generated and committed.** `pnpm db:generate` writes SQL to `frontend/drizzle/`. CI checks this in two ways:
   - **Drift check:** regenerating must produce no new files, so `schema.ts` and the committed SQL always match.
   - **Apply check:** the committed SQL is applied to a real Postgres 16 container.

### Tradeoffs we accept
- `push` doesn't record which migrations were applied. Local databases set up with `push` would need resetting (or baselining) before switching to `drizzle-kit migrate`.
- Table definitions will exist in both TypeScript and Python once FastAPI reads them (from Step 6). A test will keep them in step.
- Text user ids are slightly larger than `uuid`, which doesn't matter at this scale.

### Revisit when
- **Before the first deployment:** switch shared databases from `push` to `drizzle-kit migrate` (so applied migrations are tracked), and run it as a deploy step.
- **If job volume grows large:** partition `jobs` or prune stale postings.

---

## ADR-004: Dependency build scripts need explicit approval (`allowBuilds`)

**Date:** 2026-12-15 · **Status:** Accepted

### Context
pnpm blocks dependency install scripts (`preinstall`, `install`, `postinstall`) by default, because they are a common supply-chain attack route. When CI installs (`CI=true`) and a dependency's script hasn't been approved, the install fails with `ERR_PNPM_IGNORED_BUILDS`.

Adding `drizzle-kit` in Step 2 brought in `esbuild` (three versions), which has an install script, so the frontend CI job failed.

This project pins **pnpm 12** (`packageManager` in `frontend/package.json`). The pnpm 10 settings (`pnpm.onlyBuiltDependencies` / `pnpm.ignoredBuiltDependencies` in `package.json`) no longer apply:
- pnpm 11 replaced them with `allowBuilds`.
- pnpm 12 doesn't read the `pnpm` field of `package.json` at all.

### Decision
Keep pnpm's block-by-default behavior and approve each package by name in [`frontend/pnpm-workspace.yaml`](frontend/pnpm-workspace.yaml):

```yaml
allowBuilds:
  esbuild: true
```

The file holds settings for a single package. It doesn't make the frontend a multi-package workspace.

### Why approve `esbuild` rather than deny it
- It's the build tool `drizzle-kit` runs on, and it's widely used and well maintained.
- Its install script only checks that the right native binary for the platform is present, and falls back to fetching one if not. Denying the script happened to work on macOS, but on another platform or install mode it could fail without a clear error.

### Tradeoffs we accept
- Every new dependency with an install script fails CI until someone approves (`true`) or denies (`false`) it here. That friction is the point: each one is a deliberate, reviewed decision.

### Revisit when
- **Moving away from pnpm 12:** if we switch package managers or downgrade pnpm, this setting has to move to that tool's equivalent.
- **A dependency's install script stops being needed:** deny it explicitly with `false`.
