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

---

## ADR-005: Auth.js with JWT sessions; signed per-user tokens to FastAPI

**Date:** 2026-12-15 · **Status:** Accepted · **Replaces:** the shared `X-Internal-Token` in ADR-001

### Context
Users need to sign up and log in, with GitHub login optional so local development and CI need no OAuth keys. FastAPI also has to know which user a request is for.

ADR-001 planned a static shared header for FastAPI. That proves the caller is Next.js, but not which user it's acting for: the user id would be ordinary request data, and anyone who obtained the header could claim to be any user indefinitely.

### Decisions
1. **Auth.js v5 with the Drizzle adapter**, pinned to an exact version because v5 is still a beta. It is the version built for the App Router.
2. **Sessions are encrypted JWT cookies lasting 7 days.** The Credentials provider doesn't support database sessions, so `sessions` stays empty, as ADR-003 expected.
3. **Protection happens next to the data.** Every protected page and action calls `requireUser()`, which also checks that the user still exists. There is no auth middleware: it would be a second, easily bypassed place to keep correct.
4. **Passwords are hashed with bcrypt, cost 12.** Passwords over 72 bytes are refused, because bcrypt ignores the rest.
5. **Accounts are never linked by email.** Emails are unverified, so linking GitHub and password accounts automatically would allow account takeover.
6. **Next.js signs a token for each FastAPI request** (HS256, 60 seconds) with the user id as its subject.
   - `backendFetch()` takes the id from the session and has no parameter for it.
   - `INTERNAL_JWT_SECRET` is separate from `AUTH_SECRET`, so FastAPI can't read or forge browser sessions.
   - FastAPI refuses requests when the secret isn't configured.

### Tradeoffs we accept
- A stolen session cookie can't be revoked on its own. It works until it expires, the user is deleted, or `AUTH_SECRET` changes (which logs everyone out).
- `requireUser()` costs one small database query per request.
- Sign-up reveals whether an email is registered. Avoiding that needs email delivery. Login doesn't reveal it.
- With a shared signing key, FastAPI could also create tokens. Both services are ours, so this is acceptable.
- There is no email verification or password reset yet.

### Revisit when
- **Before a public deployment:** add rate limiting to login and sign-up. Nothing currently slows down password guessing.
- **An email provider is added:** add verification and password reset, then reconsider account linking.
- **Scheduled ingestion is built (Step 8):** it runs without a user, so it needs its own service identity.
- **Another service needs to verify tokens:** switch to asymmetric signing, so only Next.js can create them.

---

## ADR-006: Applications are tracked separately from job matches

**Date:** 2026-12-15 · **Status:** Accepted · **Changes:** the `match_status` values in ADR-003

### Context
The product has two ideas that are easy to confuse:
- **Discovery:** how well a posting fits one of your resumes, and whether you want to see it again.
- **Tracking:** what actually happened after you decided to pursue a role.

`job_matches` has one row per user, job *and resume*, and its status included `applied`. Scoring the same job with a second resume would have created a second, contradictory answer to "did I apply?", and deleting a resume would have erased it.

### Decisions
1. **`applications` is the only record of the pipeline** (Saved → Applied → OA → Interview → Offer / Rejected). It has no reference to `job_matches` or `resumes`.
2. **`applied` is removed from `match_status`**, leaving `new | saved | dismissed`. "Saved" on a match means shortlisted in the feed. "Saved" on an application means you plan to apply.
3. **An application owns its data.** Company, role and URL are copied in. The optional `job_id` becomes null if the posting is deleted.
4. **Every status change is recorded** in `application_events`, in the same transaction as the change. A move locks its row first, so simultaneous moves can't record a false history.
5. **Any status can move to any other**, so mistakes are easy to correct.
6. **Every query filters on the signed-in user's id** in the same statement that reads or writes. The id comes only from `requireUser()`. Someone else's application gives the same 404 as one that doesn't exist.
7. **No new FastAPI endpoints.** CRUD goes from Next.js to PostgreSQL, as in ADR-001. A backend test fails if any API route answers without a valid user token.
8. **The applied date is the user's calendar date.** The browser sends its local date, because late evening in the US is already tomorrow in UTC. The server uses the UTC date only if none is sent.

### Tradeoffs we accept
- Copied job details don't follow later edits to the posting.
- Corrections appear in the history as ordinary moves.
- Two tabs editing the same application's details: the last save wins. Status isn't part of that form, so a stale tab can't undo a move.
- Scoping is enforced in application code, not by PostgreSQL row-level security. Database tests cover it.

### Revisit when
- **The job feed is built (Step 9):** `job_matches.status` is stored per resume, so a job dismissed for one resume is still "new" for another. Triage probably belongs to the user and job, without the resume.
- **Boards reach hundreds of cards:** the dashboard loads all of a user's applications at once.
- **Another service writes to `applications`:** consider row-level security.

---

## ADR-007: Resumes: FastAPI extracts text in a separate process, and only the text is stored

**Date:** 2026-12-15 · **Status:** Accepted

### Context
Job matching needs the text of a user's resume, and resumes arrive as PDFs. PDFs from users are untrusted input: they can be corrupted, password-protected, scanned images with no text, or built to hang a parser or exhaust its memory.

### Decisions
1. **FastAPI extracts the text; Next.js stores it.** `POST /api/v1/resumes/extract` takes the PDF as the raw request body and returns text. It saves nothing, so user data still has one writer, as in ADR-001.
2. **Each PDF is parsed in its own process**, with a 10-second limit, a memory limit on Linux, no access to our secrets, and at most 4 running at once. Python can't stop a running thread, but a process can be killed without affecting the server.
3. **`pypdf` is the parser.** It is pure Python, so a malformed file raises an error instead of crashing native code.
4. **Only the extracted text is stored, not the PDF.** Matching needs nothing else, and it means no file storage and less personal data.
5. **Every rejection has a code** (`too_large`, `not_pdf`, `unreadable`, `password_protected`, `no_text`, `too_long`). The frontend turns it into a message, and a test checks that both sides list the same codes. Contents decide whether a file is a PDF, not its name or declared type.
6. **A user with any resumes has exactly one active.** The first upload becomes active, and deleting the active one promotes the newest remaining.
   - A partial unique index makes two active resumes impossible.
   - Changes lock the user's row, so simultaneous requests can't break the rule.
7. **Limits:** 4 MB, 20 pages, 50,000 characters, 10 resumes per user. 4 MB fits under Vercel's 4.5 MB request limit.
8. **Resumes and applications stay unconnected** (ADR-006). Deleting a resume removes its own match scores and nothing else.

### Tradeoffs we accept
- Users can't download the PDF they uploaded, and improving the parser later won't improve resumes already stored.
- Starting a process adds a fraction of a second to each upload.
- Scanned resumes are rejected instead of read with OCR.
- Complex layouts, such as multiple columns, can come out in an odd order. The extracted text is shown to the user so they can spot this.
- `parsed_skills` stays empty until the skills list exists (Step 6).

### Revisit when
- **Before a public deployment:** rate-limit uploads, along with login (ADR-005).
- **Users want their original file back, or we change parsers:** store the PDF in object storage.
- **Scanned resumes turn out to be common:** add OCR.

---

## ADR-008: Deterministic, explainable matching; reports for pasted jobs are private

**Date:** 2026-12-15 · **Status:** Accepted

### Context
Users want to know how well their resume fits a job, and why. A score is only useful if it can be explained and doesn't change between runs. The job description is text the user pasted, so it isn't one of the shared postings in `jobs`.

### Decisions
1. **Scoring uses rules, not an LLM.** FastAPI finds skills with a hand-written list of names and aliases ("Postgres" is PostgreSQL) and compares the two texts. The same input always gives the same result. As with resumes (ADR-007), FastAPI stores nothing and Next.js saves the result.
2. **Weights: 70 skills, 20 keywords, 10 role.** If a part can't be judged, its points are shared among the others and the report says so. Keywords are judged only when at least 3 non-skill words appear more than once.
3. **Rules that follow how postings are written:**
   - Either/or lists ("Python, Java or Go", "one of…", "languages such as…") are one requirement, met by any of them.
   - Skills described as preferred, a plus or nice to have count half.
   - A specific skill satisfies a general one (PostgreSQL covers SQL), never the reverse.
   - Names that are ordinary words, such as Go, C and Spring, count only beside another skill in a list or after a phrase like "experience in".
4. **No recognizable skills means no score** (code `no_skills`). One or two skills are scored with a warning.
5. **Results go in a new table, `match_reports`, not `job_matches`.** `job_matches` points to `jobs`, which all users share, and pasted text must stay private. `job_matches` remains for ingested postings.
6. **Every run is a new report**, up to 100 per user, with a message at the limit. Nothing is deleted silently.
7. **A report can link to an application but never changes it** (ADR-006). Deleting the application clears the link. Deleting the resume deletes its reports.
8. **Each report stores its full breakdown and a `scoring_version`**, so an old score can still be explained after the rules change.

### Tradeoffs we accept
- A skill missing from the list is invisible: it isn't counted or shown as missing.
- Years of experience, seniority, degree and location are ignored.
- Negation isn't understood: "no Ruby needed" still asks for Ruby.
- Short postings often repeat too few words to judge keywords, so skills decide more of the score.
- Two tables hold scores.
- Old reports aren't re-scored when the rules change, so scores from different versions may not be comparable.
- `resumes.parsed_skills` stays unused. Scoring reads the full text each time, because a stored copy would go stale whenever the skill list changes.

### Revisit when
- **Jobs are ingested (Step 8):** the same scorer should fill `job_matches`.
- **Users report missing or wrong skills often:** extend the list, or add an LLM or embedding step for extraction.
- **There is outcome data**, such as which applications got interviews: tune the weights with it.

---

## ADR-009: Bullet suggestions: the LLM writes, code checks every claim

**Date:** 2026-12-15 · **Status:** Accepted · Replaces the "exactly 2 suggestions" example in ADR-001

### Context
A match report shows which skills a user has and lacks, but not how to present them better. An LLM is good at rewording bullets, but it also invents things: a metric, a tool, a leadership role. On a resume that's a lie the user has to defend in an interview. A prompt can ask the model not to invent, but can't guarantee it. The resume and the job posting are also untrusted text that may contain instructions, and every call costs money.

### Decisions
1. **Suggestions only reword bullets already in the resume.** The model must quote the passage it rewrites. Code drops the suggestion if the quote isn't in the resume, or if the rewrite adds a skill, number, name, type of claim (such as "led" or "reduced") or job keyword that the quoted passage doesn't have. It compares with that passage, not the whole resume, so a fact can't move from one project to another.
2. **Show up to 3, and possibly none.** The model writes up to 5. If none pass, the page says so. A fixed number, as in ADR-001, would push us to show weak ones.
3. **The job description isn't sent.** The model gets the job title and the report's skills and keywords, with the resume, as escaped JSON marked as data. It has no tools. An injected instruction can at most change some wording, which must still pass the checks. Emails, phone numbers and links are removed first.
4. **Claude through the official SDK, called by FastAPI.** The default model is `claude-sonnet-4-6`, and `ANTHROPIC_MODEL` changes it. Replies use structured output and are validated again with Pydantic. There is one retry and a 45-second deadline. Only FastAPI has the API key.
5. **Two limits.** Next.js allows 10 generations per user in any 24 hours, counted in PostgreSQL (`llm_requests`) under a per-user lock. FastAPI also limits bursts in memory: 3 a minute and one at a time per user, 8 at a time overall. `llm_requests` doesn't point to reports, so deleting a report doesn't give a use back.
6. **Only attempts that can't have cost anything are free**, such as a rejected key or a busy provider. Timeouts, refusals and unusable replies count, because they may have been billed.
7. **One saved set per report, in `bullet_suggestions`.** Viewing it again costs nothing. A new set replaces it only on success. `match_reports`, the score and the resume are never changed. Each set stores its model and `prompt_version`.
8. **No template fallback.** Without a key or a working provider, the page says suggestions aren't available and everything else works. Fill-in-the-blank bullets ("improved X by Y%") would invite made-up numbers.
9. **Tests never call Anthropic.** They run the real SDK against a small fake server, so CI needs no key.

### Tradeoffs we accept
- The checks compare words, not meaning. "Helped build" can become "built". The page shows the original beside each suggestion and asks the user to check it.
- Strict checks also drop some honest suggestions, and the user still spends one of their 10.
- Skills missing from the skill list are caught only if they look like names, for example with a capital letter.
- Names, employers and schools in the resume are sent to Anthropic. The page says the resume text is sent.
- Without the job description, suggestions can't follow the posting's own phrasing.
- The burst limit resets on restart and applies to each FastAPI process separately. The daily limit doesn't have this problem.
- The quality of real suggestions hasn't been measured yet. Tests prove the checks and error handling, not the writing.

### Revisit when
- **An API key is available:** read real suggestions for several varied resumes, count how many the checks drop, then tune the prompt and compare models.
- **Exaggerated wording gets through often:** add a second model call that judges meaning, after the code checks.
- **FastAPI runs as several processes:** move the burst limit to shared storage.
- **Costs grow:** use the token counts in `llm_requests` to choose a cheaper model or change the limit.

---

## ADR-010: Job boards: postings are shared, following is private, and syncing is manual

**Date:** 2026-12-15 · **Status:** Accepted · **Changes:** FastAPI writing jobs (ADR-001), and filling `job_matches` in Step 8 (ADR-008)

### Context
Users want to follow companies and see their postings. ADR-002 chose the Greenhouse and Lever public APIs. On the day this was built, 15 popular boards held 4,628 postings with 27 MB of descriptions, and our free Neon database holds 0.5 GB. Users also paste links, and fetching an address a user supplies could let them reach our internal network (SSRF).

### Decisions
1. **Postings are shared; `tracked_boards` says who follows what.** A copy per user would fill the database with about 20 users. The text is public and comes only from the official APIs, so users can't alter it. Every posting query joins `tracked_boards` on the user's id, and a posting from another board gives a 404.
2. **No user input becomes a URL.** A pasted link is only read for its provider and board name, on exact hosts. FastAPI takes `{source, token}`, checks the token again, and builds the address from a constant host. Redirects and proxy settings are off. Posting links are stored but never fetched.
3. **FastAPI downloads and cleans; Next.js saves**, as in ADR-007 and ADR-008. The tables stay defined in one place.
4. **Descriptions are stored as plain text**, cut to the 20,000 characters the matcher accepts. No HTML from a board is ever rendered.
5. **A sync is all or nothing.** The download happens outside any transaction, and the save inside one. Only changed rows are written. Postings no longer listed get a `closed_at`, which is cleared if they return.
6. **Doubt never closes a posting.** Any error, even "not found", leaves postings alone. If some postings in a reply can't be read, the rest are saved but none are closed.
7. **Limits:** 20 boards per user, 100 in all, 2,000 postings and 30 MB per board, 25 seconds per download. A board can be synced every 15 minutes, shared by all users and enforced in PostgreSQL. FastAPI also allows each user 10 downloads a minute, one at a time.
8. **Pausing stops syncing and keeps postings visible. Removing hides them.** When the last follower leaves, postings are deleted unless an application or match points to them.
9. **Scoring a posting creates an ordinary match report** with its own copy of the description, so breakdowns and suggestions work unchanged. `job_matches` stays empty until postings are scored automatically.
10. **Tests never contact Greenhouse or Lever.** They use mocked replies and a small fake server. The setting that points FastAPI at it accepts only `http://localhost`.

### Tradeoffs we accept
- One user's sync updates the board for everyone who follows it.
- Each sync passes the whole board between the services, up to about 7 MB for the largest seen.
- Lever doesn't give a company name, so boards outside the popular list show a tidied version of their token.
- A popular company that changes provider stays in the list until someone removes it. CI can't notice, because it has no network.
- Closed postings are kept while anyone follows the board.
- Search covers title, company, department and location, not descriptions.
- Companies on the providers' EU sites aren't supported.

### Measured
The 15 popular boards take 21 MB in PostgreSQL, indexes included. At that average, 100 boards would take about 140 MB. Each took under 4 seconds to add.

### Revisit when
- **Syncing is scheduled (Step 9):** it runs without a user, so it needs its own service identity (ADR-005), and a rule for deleting old closed postings.
- **Postings are scored automatically (Step 9):** fill `job_matches`, and reconsider keeping triage per resume (ADR-006).
- **The 100-board limit is reached:** pay for storage, or store only the roles users look for.
- **FastAPI runs as several processes:** its per-user limit is in memory, as in ADR-009.

---

## ADR-011: Scheduled runs: small repeated calls, free scoring, and cleanup of closed postings

**Date:** 2026-12-15 · **Status:** Accepted · **Changes:** who may call FastAPI (ADR-005), manual-only syncing and which postings are kept when the last follower leaves (ADR-010)

### Context
Boards were synced only when someone clicked, so the feed went stale and nothing ranked it. Closed postings stayed as long as anyone followed the board. Doing this on a schedule means work without a signed-in user, on free hosting that limits how long a request may run. It must never spend money.

### Decisions
1. **GitHub Actions calls a Next.js endpoint every 6 hours.** Next.js owns all database writes, so the work belongs there. There is no queue or worker to pay for. Without its two secrets the workflow does nothing.
2. **Each call does a little and says whether there is more.** It aims to finish within 50 seconds, with at most 5 boards and 300 scores. The workflow repeats it up to 10 times. All progress is in PostgreSQL, so a run that dies loses little.
3. **`CRON_SECRET` is the only way in.** It's compared in constant time. If it's missing or under 32 characters the endpoint refuses everyone, in development too.
4. **FastAPI sees a separate identity.** A scheduled run's token has its own audience, which only three free routes accept. `/suggestions`, the one route that costs money, refuses it. A test checks every route.
5. **A lock row with an end time stops runs from overlapping.** PostgreSQL's session locks don't work through Neon's connection pooler. Boards are still claimed one by one, so manual syncs stay safe.
6. **A board that fails waits at least 15 minutes, and the run goes on.** Boards are taken in order of when they became due, so a broken one can't hold up the rest.
7. **`job_matches` holds the feed's scores**, for the active resume, by the rules in ADR-008. Users take turns, smallest backlog first. Users without a resume are skipped.
8. **Version numbers show which scores are stale.** `jobs.content_version` goes up when a title or description changes. A match stores that and the `scoring_version`. Comparing times instead could miss a change made while scoring.
9. **"Can't be scored" is saved as a null score**, so those postings aren't tried on every run.
10. **Scores based on one or two skills rank after the others** and are marked "limited info". Otherwise a vague posting with one matching skill would lead the list.
11. **Matches are derived data, so they can be deleted.** They no longer keep a posting when the last follower leaves, or automatic scoring would keep every posting forever. Matches for resumes that aren't active are removed unless the user has sorted them.
12. **Postings closed for more than 30 days are deleted**, unless an application points to them. `match_reports` doesn't refer to postings: each report has its own copy of the text.
13. **Users can score up to 100 postings at once with a button**, instead of waiting up to 6 hours after following a company or changing resume.

### Tradeoffs we accept
- One workflow run covers 50 boards and 3,000 scores at most. With 100 boards, a full refresh takes two runs.
- A board that fails in a scheduled run can't be synced by hand for 15 minutes either.
- A changed posting shows its old score until it's scored again.
- Anyone with `CRON_SECRET` can start runs, but a run returns only counts and can't exceed its limits.
- GitHub may start runs late, and turns schedules off in public repositories after 60 days without activity.
- Users who never come back are still scored.
- Triage is still stored per resume (ADR-006). Nothing in the app sets it yet.

### Measured
On a laptop, with made-up data: scoring took 17 to 91 ms per posting, depending on text length. A match takes about 300 bytes with its indexes, so a user with 6,000 postings needs about 1.8 MB. With 120,000 matches, finding every user's backlog took 112 ms and one ranked page 8 ms.

### Revisit when
- **The app is deployed (Step 10):** measure a run on the real hosts, and set the limits from that.
- **Runs often end with work left:** run more often, or skip users who haven't signed in lately.
- **Matches take a large share of the database:** store only the best ones per user.
- **Users can dismiss postings in the feed:** move triage to the user and posting, without the resume.

---

## ADR-012: Deployment: free plans, startup checks, and waking a sleeping server

**Date:** 2026-12-15 · **Status:** Accepted · **Changes:** limits on reading PDFs (ADR-007), request timeouts (ADR-008, ADR-010)

### Context
The app must run for $0 a month on Neon, Render, Vercel and GitHub Actions. Free plans bring limits that a laptop doesn't have. Render's service sleeps after 15 idle minutes, takes about a minute to wake, and has 512 MB, a tenth of a CPU and 5 GB of outbound traffic a month. The app also has several secrets, and a missing or weak one could quietly leave it open.

### Decisions
1. **An unsafe production server doesn't start.** Both services check their settings first: required values, secret length and variety, secrets that repeat each other, encrypted connections, no test-only addresses. Messages name the setting, never its value. On Render the checks run even if `ENVIRONMENT` was forgotten. Builds, development and tests need no production settings.
2. **`CRON_SECRET` may be missing but not weak.** Without it only the scheduled endpoint is closed, as in ADR-011.
3. **Wake FastAPI first, then send the request once.** Next.js repeats a harmless `GET /livez` for up to 75 seconds. Retrying the real request could pay for suggestions twice, and its 60-second token could expire while it waited. The wait comes before reserving a suggestion or claiming a board.
4. **No pings to keep the server awake.** Render discourages them, and they would use nearly all of the 750 free hours.
5. **`/livez` is separate from `/health`.** Render polls `/livez`, which ignores the database. Otherwise a Neon outage would make Render restart a healthy server over and over, and the polling would keep Neon awake. `/health` still checks the database.
6. **No CORS and no list of allowed origins.** No browser calls FastAPI, so allowing any origin would only weaken it. It answers only to its own host names, and describes its API only in development.
7. **Remote database connections always check the certificate in Next.js.** postgres.js takes `sslmode=require` to mean "encrypt, but trust anyone". We also remove Neon's `channel_binding` from the URL, because postgres.js passes it to the server as a setting and PostgreSQL refuses the connection.
8. **Migrations are run by hand, from the committed files, over Neon's direct connection.** `pnpm db:migrate` reads no `.env` file, and refuses a pooled address or a database made with `db:push`. They run before the code that needs them, so they should only add things.
9. **FastAPI's database login can't read any table.** It only checks that the database answers.
10. **Render builds from `render.yaml` with its own Python, not Docker.** CI and Render install the same locked versions, with hashes.
11. **PDFs are read one at a time, in 384 MB and 30 seconds.** Four at once with 1 GB each could crash a 512 MB server. The limit on CPU time stays at 10 seconds.
12. **FastAPI compresses its replies**, because syncing many boards would otherwise use up the free traffic.
13. **Only production is deployed on Vercel.** Previews would need the production secrets and database.

### Tradeoffs we accept
- The first action after a quiet period can take over a minute. During a real outage, users wait 75 seconds for the error.
- Vercel deploys without waiting for CI, unlike Render.
- Someone has to remember to run migrations.
- Uploads queue behind each other, so several at once may time out.
- Next.js reports unsafe settings as an error 500 on every page. The reason is only in the logs.
- One Render worker, because the burst limits are in memory (ADR-009).
- Sign-up and login have no rate limit.

### Not measured yet
Nothing has been deployed. TLS and pooling on Neon, the real time to wake, memory use, compressed traffic and the length of a scheduled run are still unknown. Traffic without compression is estimated from ADR-010's board sizes: about 2.4 GB a month for 15 boards, and 16 GB for 100.

### Revisit when
- **It's deployed:** record those measurements, then set the limits in `cron.ts` from them (ADR-011).
- **The link is shared widely:** add rate limits to sign-up and login first.
- **Traffic nears 5 GB a month:** sync every 12 hours, or skip boards that haven't changed.
- **The wait bothers people:** pay for a Render instance that doesn't sleep.
- **Someone forgets a migration:** run them from a workflow that needs approval.

---

## ADR-013: Rate limits on sign-up and login, counted in PostgreSQL

**Date:** 2026-12-15 · **Status:** Accepted · **Changes:** unlimited login and sign-up (ADR-005, ADR-012)

### Context
Nothing slowed down password guessing or mass sign-ups, and the app will be shared widely in spring. On Vercel, requests are spread over many short-lived servers, so counting in memory wouldn't work. A separate store such as Redis would be one more service to run. Many real users may also share one IP address, for example on campus Wi-Fi.

### Decisions
1. **Counts are in a PostgreSQL table, `rate_limits`.** Each counter is one row with an end time, changed in a single statement. Simultaneous attempts wait for each other, so they can't slip past a limit.
2. **Failed logins have three limits per 15 minutes:** 5 per email and IP address together, 30 per address, and 20 per email from anywhere. The first stops ordinary guessing, the second stops trying many emails, and the third stops guessing from many addresses.
3. **Sign-ups are limited to 20 an hour per address.** Every valid submission counts, because each one costs a password hash and reveals whether an email is registered.
4. **The login limit is checked inside Auth.js's `authorize()`.** Auth.js also accepts logins at `/api/auth/callback/credentials`, which would avoid a limit in our own form's action.
5. **An attempt is counted before the password is checked, and given back if the login succeeds.** Counting afterwards would let many guesses run at once.
6. **A refused attempt changes nothing.** All counters change in one transaction, or none do. So refusals add no rows, don't extend the wait and don't use up the allowance of others on the same network.
7. **Being refused says nothing about the account.** Unknown emails are counted the same way, the message is always the same, and the right password is refused too.
8. **An address comes only from a header that our own proxy sets.** On Vercel that's `x-real-ip`, which Vercel overwrites. Elsewhere `TRUSTED_IP_HEADER` names it, and without it nothing is trusted. Only the last address in a list counts. Visitors without a usable address share one set of limits. IPv6 addresses count by their first 64 bits, because one customer usually has all of the rest.
9. **Keys are hashed with `AUTH_SECRET`**, so the table doesn't show who tried to log in or from where.
10. **Attempts clean up after each other.** Each allowed one adds at most 3 rows and deletes up to 10 expired ones. This needs no schedule, which may not be set up (ADR-011).
11. **Creating an account clears the failed logins for its email.** Otherwise someone who tried to log in before signing up would be refused straight away.
12. **Tests use the real limits.** Each end-to-end test sends its own address, so there is no switch that turns limits off.

### Tradeoffs we accept
- Someone with 4 or more addresses can keep a user from logging in, for up to 15 minutes at a time. Users who are already logged in aren't affected.
- Up to twice the limit can fit around the moment a window ends.
- More than 20 people can't sign up within an hour on one network.
- Sign-up still says whether an email is registered (ADR-005). Finding out about many emails is now slower, not impossible.
- Refused requests still reach Vercel and the database, so this doesn't protect against a flood of traffic.
- Auth.js answers a refused direct call with a redirect, not HTTP 429.
- The message gives the longest possible wait, not the time left.
- Changing `AUTH_SECRET` resets every count.
- After a quiet period, some expired rows stay until the next attempt.

### Revisit when
- **Before a public deployment:** limit uploads per user too (ADR-007). This step doesn't.
- **An email provider is added:** sign-up can stop revealing registered emails, and a locked-out user can get back in by email.
- **Real users reach a limit, or an event is planned:** raise the sign-up limit.
- **The app moves off Vercel, or gets a proxy in front of it:** check which header holds the visitor's address.

---

## ADR-014: Rate limits on resume uploads, counted per user

**Date:** 2026-12-15 · **Status:** Accepted · **Changes:** unlimited uploads (ADR-007, ADR-013)

### Context
FastAPI reads one PDF at a time, for up to 30 seconds each, because the free server has little memory. A user could keep only 10 resumes, but could send any number of PDFs, so one person could hold up uploads for everyone. ADR-007 and ADR-013 both left this to be fixed before the app is shared.

### Decisions
1. **Each user gets 10 uploads an hour and 30 a day.** Ten is also the most resumes a user can keep, so someone new can add them all at once. At worst, one user takes about 5 minutes of reading time an hour and 15 a day.
2. **The counts use the `rate_limits` table and code from ADR-013.** Each user has two counters, changed together or not at all, so simultaneous uploads can't slip past and a refused one changes nothing. Keys are hashed like the others. No migration was needed.
3. **Uploads count by user, not by IP address.** Uploading needs an account, and many students may share one network.
4. **The limit is checked before FastAPI is contacted, even to wake it.** A refused upload costs it nothing, and the user gets an answer at once.
5. **Every PDF sent to FastAPI counts, including those it rejects.** Reading a broken file costs as much as reading a good one. Files refused earlier don't count: no file, over 4 MB, or already at 10 resumes.
6. **An attempt is given back only if FastAPI never woke up**, because then the file was never sent. Timeouts and errors after sending still count. Otherwise someone could send slow PDFs, let them time out and never reach the limit.
7. **The message says which limit was reached.** If both were, it gives the longer wait.

### Tradeoffs we accept
- Honest mistakes, such as uploading a scan, use up attempts.
- If FastAPI fails after waking, retries use up attempts too.
- Someone with several accounts gets several allowances. Sign-ups are limited to 20 an hour per address (ADR-013).
- Up to twice a limit can fit around the moment a window ends.
- A refused file has still been sent to Vercel.
- The message gives the longest possible wait, not the time left.

### Revisit when
- **Real users reach a limit:** raise it, or stop counting files that aren't PDFs, which are cheap to reject.
- **FastAPI gets more memory and reads several PDFs at once:** raise the limits.
- **Many accounts are used to get around this:** add a limit per address, or one for the whole app.

---

## ADR-015: Demo data: one command, fictional companies, real scores

**Date:** 2026-12-15 · **Status:** Accepted

### Context
A new database is empty. Seeing the ranked feed, a match report and a full pipeline took a sign-up, a resume, several board syncs and a scoring run, with both servers up. Demos also depended on what real job boards listed that day.

### Decisions
1. **`pnpm db:seed` creates one demo account.** It has a resume, 4 boards, 24 postings, 10 applications over every stage, 3 match reports and a set of suggestions. It's a command only, so the deployed app gains nothing that could be misused.
2. **The companies are fictional.** Boards are shared by all users (ADR-010), so invented postings under a real company's name would reach everyone who follows it, until the next sync closed them. Their links use `.example` addresses, which can never be real sites.
3. **The demo boards are paused.** Scheduled runs skip them. Otherwise every run would ask Greenhouse and Lever for companies that don't exist.
4. **Scores come from the real scorer and are saved in a file.** `backend/scripts/score_demo_data.py` writes `scores.json`, so seeding needs no running server and the rules aren't written twice. A backend test fails when the file is out of date. The sample suggestions pass the same checks as real ones (ADR-009).
5. **Running it again resets the demo.** One transaction deletes the demo account and demo boards and creates them again, with fresh dates. IDs stay the same, so links and logins keep working. If someone else's account uses the demo email, it stops.
6. **A database on another machine is refused unless the command names its host**: `--allow-remote=<host name>`. A plain `--force` could be repeated by habit against the wrong database.
7. **The password in the README is only for local databases.** On a remote one it's random and shown once. Otherwise anyone could log in there and use the account's AI suggestions, which cost money.

### Tradeoffs we accept
- Changes made in the demo account are lost on a reset.
- New users don't get sample data in their own account.
- Syncing a demo board after resuming it says the board wasn't found. Its postings stay.
- Anyone who follows a demo board by typing its name loses it on a reset.
- After a change to the scoring rules or the demo text, someone has to run the script that writes the scores. The test reminds them.
- A remote database reached through an SSH tunnel looks local, so it isn't refused.
- The page says the sample suggestions were written by AI, as it does for real ones, but no request was made for them.

### Revisit when
- **New users are confused by an empty dashboard:** add a "Load sample data" button, with a way to remove it.
- **A public demo login is wanted:** make the account read-only first, with suggestions off.

---

## ADR-016: Seniority and role type: rules on the title, lower scores, and an early-career feed

**Date:** 2026-12-16 · **Status:** Accepted · **Changes:** ignoring seniority (ADR-008), newest-first listing and scoring (ADR-011)

### Context
Using the app with a real resume and 10 live boards gave a poor feed. Technical Account Manager, Solutions Architect and Staff Engineer postings ranked near the top. A title that named no role had its role points shared out, or earned them from words in the description. Seniority wasn't considered at all. Of 4,193 open postings, about 100 had a score, because the newest were scored first. There was also no clear way to go and apply.

### Decisions
1. **Rules on the title decide whether a job is engineering and what level it's for.** They are checked against real titles in the tests. If the title names no level, the required years do: 0–1 is entry, 2–4 is mid, 5 or more is senior. With neither, it's mid.
2. **A job that isn't engineering gets no role points, and its total is halved.** Losing only the role points would still leave a good skill match at 90.
3. **Senior postings are multiplied by 0.6 for early-career resumes.** "Senior" covers staff, lead, principal and managers. The most such a posting can reach is 60, below the green badge at 70. We multiply instead of subtracting, so good matches still rank above bad ones.
4. **A resume is early-career only if it shows it**, by an expected graduation, an internship or a recent degree, with no sign of 3 or more years of experience. In doubt, nothing is taken off. "Recent" is judged by the latest year in the resume, not today's date, so the same text always gets the same score.
5. **Every reduction is stored in the report and shown**, so a score can still be explained. Text pasted without a title is never reduced.
6. **The level and role type are stored with the posting**, not with the match. The filters then work before anything is scored and without a resume. FastAPI works them out when a board is fetched, so each sync also applies any change to the rules.
7. **The feed opens on early-career engineering roles, highest match first.** On the boards above, that's 131 of 4,193 postings. The page says how many are hidden and has a link to show them. A posting that isn't classified yet is always shown.
8. **Outdated scores are replaced first, whatever the posting.** They still rank in the feed, so a wrong one would otherwise stay on top. Then come the postings the feed shows by default, then other engineering jobs, then the rest.
9. **"Apply on Company Site" opens the stored link in a new tab and changes nothing in the app.** Opening a posting isn't the same as applying. Closed postings don't have the button.

### Tradeoffs we accept
- Some titles are misjudged. "Integration Reliability Engineer" counts as customer work, and a data analyst as an engineer.
- About half of the mid-level engineering postings say nothing about level. Some may suit new grads, and are one click away.
- "3 years of experience" beside a single skill makes a student's resume look experienced, so senior postings aren't marked down.
- The rules know only English.
- The two multipliers are judgment, not measured.
- After the scoring version changes, old scores show until they're replaced. The button does 100 at a time.
- The role type and level of a posting on a paused board stay as they were until it's synced again.

### Revisit when
- **There is outcome data**, such as which applications got interviews: set the multipliers from it.
- **Experienced people use the app:** let users choose their own level and default filters.
- **Wrong titles are reported often:** use the department as well, which boards already provide.

---

## ADR-017: A US feed, sync all, and scoring driven by the browser

**Date:** 2026-12-16 · **Status:** Accepted · **Changes:** syncing one board at a time (ADR-010), 100 scores per click (ADR-011), the default feed (ADR-016)

### Context
Using the app with 12 real boards showed more friction. Each board had to be synced by hand, and scoring took many clicks of 100. Of 137 early-career engineering postings, 52 were abroad. Going back from a posting lost the filters, the page and the place in the list. About 590 of 4,291 postings named no place at all: Cloudflare writes "Hybrid" and Stripe sometimes "N/A".

### Decisions
1. **FastAPI works out whether a posting is in the US and in English when a board is fetched**, and both are stored with the posting, like the level (ADR-016). Each can be unknown.
2. **Location is decided by lists of names, and any US place is enough.** A two-letter state code counts for less than a foreign name, so "Toronto, CA" isn't California. If the location names no place, Greenhouse's offices or Lever's country decide, and the offices are shown with it.
3. **A posting isn't in English if 20% of its letters aren't Latin, or 6% of its words are common words of one of seven other languages.** The closest real postings were at 21% and 9.6% on one side, and 0% and 2.8% on the other. A half-French posting counts as not in English.
4. **The feed hides these postings by default, and scores don't change.** A lower score would mix two questions, whether you fit and whether you could take the job, and would make every score outdated. Unknown postings are shown, because hiding a good job is worse than showing a foreign one.
5. **"Remote" has one meaning for both providers:** Lever's workplace type, or "remote" or "distributed" in the location. With US only on, remote jobs tied to another country stay hidden.
6. **"Sync all" is a loop in the browser over the existing sync.** Each request stays short, and the 15-minute wait still applies per board. FastAPI now allows 30 downloads a minute per user instead of 10, since a user can follow 20 boards. It's still one at a time.
7. **Scoring is also a loop in the browser, of up to 40 postings per request.** It lives in the layout, so it survives moving between pages. It's a route and not a server action, because a page runs its actions one at a time and saving a posting would have to wait.
8. **Syncing or changing the resume scores only early-career engineering postings, including those abroad.** The button scores everything. The list is refreshed once, at the end, so it doesn't move while it's being read.
9. **Outdated scores are marked by comparing them with a copy of the scoring version in the frontend.** A test keeps the copy right. Asking FastAPI would mean waking it for every page view.
10. **The place in the list is kept in the tab's session storage**, not in the posting's URL, which people share.

### Tradeoffs we accept
- Closing the tab ends scoring. The next trigger or scheduled run does the rest.
- Towns that aren't in the lists are unknown, so postings there are shown.
- "In the US" is about the place. It says nothing about visas or work authorization.
- Stored postings aren't classified until their board's next sync. On a paused board that never comes.
- Deleting the active resume doesn't start scoring for the one that takes its place.
- The outdated mark can be wrong for a few minutes while only one of the two services has been updated.

### Revisit when
- **People outside the US use the app:** let users choose their countries.
- **Wrong places are reported often:** use a real place database.
- **Scoring has to finish without an open tab:** add a job queue.

---

## ADR-018: A public read-only demo, a landing page, and triage in the feed

**Date:** 2026-12-16 · **Status:** Accepted · **Changes:** no public demo (ADR-015), what Apply does (ADR-016), the board's address

### Context
An audit looked at the app as a recruiter with 45 seconds, and as someone using it every day. The home page was a system status page that said "Degraded" whenever Render was asleep, and nothing pointed to the demo. `/applications` didn't exist. In the feed, rows didn't say why they scored as they did, a posting couldn't be hidden, and applying wasn't recorded anywhere.

### Decisions
1. **`PUBLIC_DEMO=1` lets anyone open the demo account without a password.** It's off by default. A separate Auth.js provider opens that one account and exists only while the setting is on.
2. **The public demo is read-only, enforced on the server.** Every action that changes data or costs money calls `requireEditor()`, which refuses the demo account. A test calls every action and fails if one doesn't. The disabled buttons are only a courtesy.
3. **The demo never calls FastAPI.** Its scores, reports and suggestions are seeded, so a sleeping backend can't slow down a first visit. An end-to-end test runs it with no FastAPI at all.
4. **The home page explains the product and waits for nothing.** The system status moved to `/status`. A backend that times out is shown as waking up, not down.
5. **Feed rows show the missing skills and the application's stage.** "Why this score?" opens the report that explains the score if there is one, instead of making another.
6. **"Not interested" uses the `dismissed` status that matches already had.** It counts under any of the user's resumes. When a resume is deleted, the one that takes over gets its dismissals.
7. **After Apply is clicked, the row asks "Did you apply?"** Only the answer changes anything, so opening a posting still isn't the same as applying.
8. **The board is at `/applications`,** and `/dashboard` redirects there. An application with no answer after 14 days is marked for follow-up. The time in a stage comes from its history, because `updated_at` also changes when notes do.

### Tradeoffs we accept
- Visitors can't try saving or moving anything in the demo without signing up.
- The demo's dates get older until someone seeds it again.
- Dismissing needs a resume, and deleting the last one forgets what was dismissed.
- "Why this score?" makes a new report each time for a posting that isn't saved, because reports are linked to applications.
- "Did you apply?" is forgotten when the page is left.
- 14 days is a guess. It can't be changed yet.

### Revisit when
- **Visitors want to try changes in the demo:** give each a private copy that expires.
- **Many reports pile up for unsaved postings:** link reports to postings.
- **The demo looks stale too often:** seed it on a schedule.

---

## ADR-019: Following is instant, and syncing is separate

**Date:** 2026-12-16 · **Status:** Accepted · **Changes:** saving a board only once it has been fetched (ADR-010), for popular companies

### Context
While using the live app on free plans, following the 15 popular companies took about 7–10 seconds each, one at a time. Every follow waited for a board sync, and sometimes for Render to wake. New users met this before seeing a single job. The schedule (ADR-011) already syncs every followed board, including one that has never been synced.

### Decisions
1. **Following a popular company, or any board already stored, only writes to the database.** The 6-hour schedule or a manual sync gets the postings. FastAPI isn't involved, so it may be asleep.
2. **One button follows every popular company.** It follows as many as the limits allow (ADR-010), in the order of the list, and says so if some didn't fit. The list comes from the server, not the browser.
3. **Any other new board is still fetched before it's followed**, because that's how we know it exists.
4. **A board that has never been synced says so**, on its row and in the feed, with a button that gets only the missing postings. "0 open" would look like a company that isn't hiring.
5. **The first sync doesn't start by itself.** A page runs its server actions one at a time (ADR-017), so it would hold up the next click.

### Tradeoffs we accept
- The first follower of a board sees no postings until the next scheduled run, which GitHub may start late, or a manual sync.
- A popular company that has changed provider is noticed at its first sync, not when it's followed.
- Following a stored board no longer refreshes it, so its postings can be some hours old.
- In return, onboarding is instant and wakes Render less.

### Revisit when
- **New users often see boards that aren't synced:** sync the popular ones even when nobody follows them.
- **The popular list outgrows the 20 boards a user may follow:** let users choose a group.
