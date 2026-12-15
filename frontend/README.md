# RoleRadar frontend

Next.js 15 (App Router) + TypeScript + Tailwind CSS v4, managed with pnpm.

```bash
cp .env.example .env.local   # BACKEND_URL defaults to http://localhost:8000
pnpm install
pnpm dev                     # http://localhost:3000
```

| Script | What it does |
|---|---|
| `pnpm dev` | Dev server |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm build` | Production build |

`GET /api/health` reports the health of the frontend and of the FastAPI backend (`BACKEND_URL/health`). It returns 200 when both are up and 503 when the backend is down. The home page shows the same status.

See the root [README](../README.md) for the full architecture.
