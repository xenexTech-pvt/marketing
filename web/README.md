# Prachaar web

Next.js (App Router). The landing page is `src/app/(marketing)/`; the product UI is `src/app/(app)/app/`, with its components in `src/components/<module>/` and the shared ones in `src/components/app/`. Read `AGENTS.md` first: this Next.js version differs from older ones.

```bash
pnpm install
pnpm dev                 # the web app; the API is proxied from API_PORT
pnpm build && pnpm start -p 3000
pnpm exec tsc --noEmit   # the type check (no lint is configured)
pnpm api:types           # regenerate src/lib/api/schema.d.ts from ../server/openapi.json
WEB_PORT=… API_PORT=… pnpm e2e:stub   # the 150 specs against a stubbed API, four workers, about 40 seconds
WEB_PORT=… API_PORT=… pnpm e2e:api    # the two flows against the real API, one worker, about 7 minutes (the scheduler ticks once a minute)
WEB_PORT=… API_PORT=… pnpm e2e        # both, one after the other
```

The repository's `CLAUDE.md` and `docs/structure.md` describe the layout and the shared components.
