# RoleRadar frontend

Next.js 15 (App Router) + TypeScript + Tailwind CSS v4, managed with pnpm.

```bash
cp .env.example .env.local   # then fill in the secrets (see the root README)
pnpm install
pnpm dev                     # http://localhost:3000
```

| Script | What it does |
|---|---|
| `pnpm dev` | Dev server |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | `next typegen`, then `tsc --noEmit`. The first creates the types for images and routes, which Git ignores |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm test:db` | Query tests against PostgreSQL; needs a `roleradar_test` database |
| `pnpm build` | Production build |
| `pnpm test:e2e` | Browser tests (Playwright); needs `pnpm build` and a `roleradar_test` database |

`GET /api/health` reports the health of the frontend, the database and the FastAPI backend (`BACKEND_URL/health`). It returns 200 when all are up and 503 otherwise. The home page shows the same status.

See the root [README](../README.md) for the full architecture.
