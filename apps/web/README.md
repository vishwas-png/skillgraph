# apps/web — Next.js frontend (Stage 4)

App Router + TanStack Query + Tailwind v4. Talks only to the Express API (`NEXT_PUBLIC_API_URL`, default `http://localhost:4000`).

| Path | What it is |
|---|---|
| `src/lib/api.ts` | The only API client: token, JSON/FormData, `ApiError`, 401 → logout |
| `src/lib/token.ts`, `src/lib/auth.tsx` | Token in localStorage (trade-off in LEARNING.md → Stage 4), `useAuth`, `RequireAuth` |
| `src/lib/queries.ts` | All query keys, queries and mutations (invalidation rules) |
| `src/app/` | Pages: `/login`, `/register`, `/dashboard`, `/matches/[id]`, `/history` |
| `src/components/` | Field, States (loading/empty/error), ScoreBadge, Nav, AuthForm |
| `tests/` | Vitest unit tests (14) |

```bash
npm install
npm run dev        # http://localhost:3000 (API on :4000, ML on :8000)
npm test && npm run lint && npm run typecheck && npm run build
```
Screenshots: `docs/screenshots/`.
