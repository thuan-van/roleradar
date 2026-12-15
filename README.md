# RoleRadar

A job application tracker and resume matcher for new-grad software engineers.

- **Track** every application through a pipeline: Saved → Applied → OA → Interview → Offer / Rejected.
- **Match** your resume against a job description and get a 0–100 score, the skills you match, the keywords you're missing, and two resume bullet suggestions.
- **Discover** new SWE and intern roles automatically from the public Greenhouse and Lever job boards of companies you watch.

> **Status:** early development. Step 1 (repo scaffold + FastAPI health check) is done. Auth, the tracker UI, matching and ingestion are not built yet.

## Architecture

```mermaid
flowchart LR
    B[Browser] -->|HTTPS| N[Next.js app<br/>UI, auth, application CRUD]
    N -->|Drizzle ORM| P[(PostgreSQL)]
    N -->|server-to-server<br/>X-Internal-Token| F[FastAPI service<br/>matching + ingestion]
    F -->|SQLAlchemy Core| P
    F -->|public JSON APIs| G[Greenhouse / Lever<br/>job boards]
```

- The browser only ever talks to **Next.js**.
- Next.js reads and writes **PostgreSQL** directly for normal tracker operations, always scoped to the signed-in user.
- Next.js calls **FastAPI** from the server for the two heavier jobs: resume matching and job-board ingestion. FastAPI isn't exposed publicly, and every request to it must carry a shared internal token.
- The database schema and migrations are owned by Next.js (Drizzle). FastAPI uses the tables but never changes them.

The reasons behind these choices are in [DECISIONS.md](DECISIONS.md).

## Repository layout

```
roleradar/
├── frontend/   # Next.js App Router + TypeScript + Tailwind (not scaffolded yet)
├── backend/    # Python 3.11+ FastAPI service
│   ├── app/
│   │   ├── main.py        # app factory
│   │   ├── config.py      # settings from environment
│   │   └── api/health.py  # GET /health
│   └── tests/
├── README.md
└── DECISIONS.md
```

## Running the backend locally

Requires Python 3.11+.

```bash
cd backend
python3.11 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"

uvicorn app.main:app --reload      # http://localhost:8000
curl http://localhost:8000/health  # {"status":"ok","version":"0.1.0"}
```

Interactive API docs are served at http://localhost:8000/docs.

### Tests and linting

```bash
cd backend
pytest
ruff check .
ruff format --check .
```

## Roadmap

1. ✅ Repo scaffold, FastAPI `/health`, docs
2. PostgreSQL schema + Drizzle migrations
3. Auth (Auth.js: email/password + GitHub)
4. Application pipeline dashboard
5. Matching core (deterministic scorer)
6. `/api/v1/match` endpoints (text + PDF), LLM-written bullet suggestions with template fallback
7. Match UI
8. Greenhouse / Lever ingestion
9. Jobs feed, watched companies, scheduled ingestion
10. CI hardening, seed data, deployment
