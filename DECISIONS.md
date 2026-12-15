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
