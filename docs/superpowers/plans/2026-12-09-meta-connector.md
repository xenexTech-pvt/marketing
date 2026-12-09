# Meta Connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Approved drafts go out to a brand's Facebook Page and Instagram business account through the Graph API, connected with Facebook Login for Business inside Prachaar.

**Architecture:** A `meta` connector behind the existing `Connector` contract, built per send from the channel and its sealed Page token. A four-route login flow (connect, callback, read login, add channels) turns a Facebook login into API channels. Tokens are sealed with AES-256-GCM in their own brand-owned table and are opened only inside the DBOS step that uses them.

**Tech Stack:** TypeScript, Hono + `@hono/zod-openapi`, Drizzle on Postgres with RLS, DBOS, sharp, vitest, Next.js 16 + TanStack Query, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-meta-connector-design.md`

## Global Constraints

- Every query on a brand-owned table runs inside `withBrand(brandId, tx => …)`; new brand-owned tables declare `brandPolicies('<table>')`.
- Migrations come from `pnpm db:generate` after a schema change; never hand-written; no `drizzle-kit push`.
- `server/openapi.json` (`pnpm openapi`) and `web/src/lib/api/schema.d.ts` (`pnpm api:types`) are regenerated, never edited.
- Text from Meta or a person is compared through `server/src/text/normalise.ts` (`foldText`), never bare `===`.
- Nothing publishes without the gate in `send.ts`; a send whose outcome is unknown is never retried blind.
- A Page token never appears in a response, a log line, an audit row or a DBOS step's return value.
- Settings: `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID`, `PUBLIC_URL`, `SECRETS_KEY` (32 bytes, base64). Redirect URI: `${PUBLIC_URL}/api/publish/meta/callback`.
- Login permissions (in the owner's configuration): `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `business_management`, `instagram_basic`, `instagram_content_publish`.
- A login expires after 15 minutes. Reel polling: every 5 s, up to 5 minutes. Graph calls time out after 30 s. Reconcile reads the 25 most recent posts.
- Commit messages carry no Claude or AI attribution (workspace CLAUDE.md).

## Review Focus

1. A Page with no linked Instagram account: the picker offers only its Facebook checkbox, and an Instagram id that was not granted is a 400. Test in Task 6.
2. Facebook grants no Pages (the owner unticks all, or has none): the callback still redirects with `?meta=<id>`, and the picker says "Facebook gave Prachaar no Pages" with a link to try again. Tests in Tasks 6 and 8.
3. A caption with emoji, Devanagari, trailing spaces or a zero-width character: reconcile still matches the post Meta stored (whitespace collapsed and `foldText` on both sides). Test in Task 4.
4. A draft that Meta cannot take (Instagram text only, video mixed with images): the job fails as `unsupported` with a plain message and is never retried. Tests in Tasks 4 and 5.
5. The owner takes longer than 15 minutes on Facebook, or reloads the callback URL: `?meta_error=` says the login expired or was already used, and no channel changes. Test in Task 6.

---

### Task 1: Settings and sealed secrets

**Files:**
- Modify: `server/src/config.ts`, `server/src/config.test.ts`, `server/.env.example`
- Create: `server/src/secrets.ts`, `server/src/secrets.test.ts`

**Interfaces:**
- Produces: `config.META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID`, `PUBLIC_URL`, `SECRETS_KEY` (all `string | undefined`); `metaReady(): void` (throws `MetaUnavailable`, an `HttpError(503, 'meta_unavailable', 'Meta is not set up on this server: set META_APP_ID, META_APP_SECRET, META_CONFIG_ID, PUBLIC_URL and SECRETS_KEY')`); `seal(plaintext: string, aad: string): string`; `open(sealed: string, aad: string): string` (throws on any tampering or wrong key).

- [ ] **Step 1: Write the failing tests**

`secrets.test.ts`: `round trips` (`open(seal('tok', 'a'), 'a') === 'tok'`); `starts with v1.` ; `two seals of the same text differ` (random IV); `a wrong aad does not open` (`expect(() => open(seal('t','a'),'b')).toThrow()`); `a changed byte does not open`; `another key does not open` (set `config.SECRETS_KEY` to a second key between seal and open). `config.test.ts`: `production refuses a Meta app without SECRETS_KEY and PUBLIC_URL` (env with `NODE_ENV=production`, the safe values the file's other tests use, `META_APP_ID=1`; error message names `META_APP_SECRET, META_CONFIG_ID, PUBLIC_URL, SECRETS_KEY`); `production accepts no Meta settings at all`; `SECRETS_KEY must decode to 32 bytes` (a 16-byte key is refused in any NODE_ENV).

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run src/secrets.test.ts src/config.test.ts` (in `server/`)
Expected: FAIL, `secrets.ts` missing and the new config cases failing.

- [ ] **Step 3: Implement**

`config.ts`: add the five optional strings; `SECRETS_KEY` refined to base64 decoding to 32 bytes; in production, if any `META_*` is set, every one of the five must be. `secrets.ts`: AES-256-GCM via `node:crypto`, 12-byte random IV, format `v1.<iv>.<tag>.<ciphertext>` in base64url, AAD = the `aad` argument; reads `config.SECRETS_KEY` at call time (so tests can swap it). `MetaUnavailable` and `metaReady()` live in `server/src/domain/publish/meta/ready.ts` (create it here). `.env.example`: the five settings, commented, with one line each.

- [ ] **Step 4: Run them to see them pass**

Run: `pnpm vitest run src/secrets.test.ts src/config.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** — `Seal channel secrets with a key from the environment`

### Task 2: Schema for Meta channels, secrets and logins

**Files:**
- Modify: `server/src/db/schema/publish.ts`, `server/src/contracts/publish.ts`, `server/openapi.json` (regenerated), `web/src/lib/api/schema.d.ts` (regenerated)
- Create: the generated migration in `server/src/db/migrations/`

**Interfaces:**
- Produces: `publishChannels.connector` enum `['manual', 'mock', 'meta']`; `publishChannels.externalId` (`external_id text`, nullable) with unique index `channels_external` on `(brand_id, platform, external_id) where external_id is not null`; `channelSecrets` table `channel_secrets` (`channelId` pk → `channels.id` on delete cascade, brand columns, `sealed text not null`, `updatedAt timestamptz not null default now()`); `metaLogins` table `meta_logins` (`id` uuidv7, brand columns, `nonce text not null unique`, `status text enum ['pending','authorized','used'] not null default 'pending'`, `expiresAt timestamptz not null`, `sealed text`, `createdAt`). Both new tables use `brandPolicies`. Contract `Channel.connector` enum gains `'meta'`; `Channel` gains nothing else (external id stays server-side).

- [ ] **Step 1: Change the schema and contract**, then run `pnpm db:generate`, `pnpm openapi`, and in `web/` `pnpm api:types`.

- [ ] **Step 2: Verify**

Run: `pnpm typecheck && pnpm openapi:check && pnpm vitest run src/domain/publish` (in `server/`)
Expected: PASS (the existing publish tests run on the new schema from `test/global-setup.ts`).

- [ ] **Step 3: Commit** — `Add Meta channels, sealed channel secrets and login rows to the schema`

### Task 3: Reconcile with the request, and secrets opened inside the step

**Files:**
- Create: `server/src/domain/publish/channel-secrets.ts`, `server/src/domain/publish/channel-secrets.int.test.ts`
- Modify: `server/src/domain/publish/connectors/types.ts`, `connectors/index.ts`, `connectors/manual.ts`, `connectors/mock.ts`, `server/src/domain/publish/send.ts`, `send.int.test.ts`

**Interfaces:**
- Consumes: `seal`, `open` (Task 1); `channelSecrets` (Task 2).
- Produces:
  - `type ChannelSecret = { token: string }`
  - `saveChannelSecret(tx: Tx, brandId: string, channelId: string, s: ChannelSecret): Promise<void>` (upsert, sealed with AAD `channel:<channelId>`)
  - `openChannelSecret(tx: Tx, brandId: string, channelId: string): Promise<ChannelSecret | null>`
  - `Connector.id: 'manual' | 'mock' | 'meta'`; `Connector.reconcile(idempotencyKey: string, req: PublishRequest): Promise<Reconciled>`
  - `connectorFor(channel: Pick<Channel, 'mode' | 'connector' | 'platform' | 'externalId'>, secret: ChannelSecret | null, apiConnector?: Connector): Connector` — `meta` with a secret and an external id → `new MetaConnector({ platform, accountId: externalId, token })` (Task 4 adds the class; until then this branch throws `ConnectorError('auth', 'The channel has no login: reconnect it')`); `meta` without a secret → the same `auth` error, so the job blocks and the channel needs reconnecting.

- [ ] **Step 1: Write the failing tests**

`channel-secrets.int.test.ts`: `saves and opens a secret`; `saving again replaces it`; `another brand cannot open it` (open under brand B's `withBrand` → `null`); `the stored value is not the token` (`adminQuery('select sealed from channel_secrets')` contains no `'tok-123'`). `send.int.test.ts`: `reconcile gets the request rebuilt from the draft` (timeout then reconcile; the mock records the `req` passed to `reconcile`, which equals what `publish` got); `reconcileJob after a sweep passes the request too`; `no step output carries the token` (a `meta` channel with a saved secret and a test connector via `deps.connector`; then `t.adminQuery("select output from dbos.operation_outputs where output like '%' || $1 || '%'", [token])` returns no rows; `launchTestWorkflows` puts DBOS's tables in the test database's `dbos` schema).

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run src/domain/publish/channel-secrets.int.test.ts src/domain/publish/send.int.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement**

`send.ts`: the `channel` step returns `externalId` too, never the secret. Inside the `send` step's `withBrand` (the gate's transaction) call `openChannelSecret` and build the connector with `connectorFor(channel, secret, deps.connector)`; call `publish` after the transaction. Each `reconcile:<i>` step opens the secret and rebuilds the request the same way (`draftOf` → `requestFor`) in its own `withBrand`, then calls `connector.reconcile(key, req)`; a missing draft → `{ found: 'unknown' }`. `reconcileJob` does the same. The manual and mock connectors take and ignore `req` (the mock records it).

- [ ] **Step 4: Run them to see them pass**, then the whole publish folder: `pnpm vitest run src/domain/publish`
Expected: PASS

- [ ] **Step 5: Commit** — `Pass the request to reconcile and open channel secrets inside the step`

### Task 4: Graph client, error table and Facebook

**Files:**
- Create: `server/src/domain/publish/connectors/graph.ts`, `connectors/meta.ts`, `connectors/meta.test.ts`
- Modify: `connectors/index.ts` (export, wire into `connectorFor`), `server/src/domain/publish/capabilities.ts` (`lastVerified` for facebook only once checked)

**Interfaces:**
- Consumes: `ConnectorError`, `PublishRequest`, `Reconciled` (types.ts); `presignDownload` (storage); `foldText` (normalise).
- Produces:
  - `GRAPH_VERSION` constant (Meta's current version, checked at build time in Meta's changelog)
  - `testGraph: { fetch?: typeof fetch }` — tests set it; `graph()` uses it before the global `fetch`
  - `graph(path: string, o: { token: string; method?: 'GET' | 'POST'; params?: Record<string, string>; host?: 'graph' | 'graph-video'; final?: boolean }): Promise<any>` — 30 s timeout; maps errors by the table below; `final: true` turns network errors, timeouts, 5xx, `is_transient`, codes 1 and 2 into `ConnectorError('timeout')`
  - `postText(req: PublishRequest): string` — `caption`, then a blank line and the hashtags joined by spaces when there are any
  - `sameText(a: string, b: string): boolean` — `foldText` of each with all whitespace runs collapsed to one space and trimmed
  - `class MetaConnector implements Connector` with `constructor(o: { platform: 'facebook' | 'instagram'; accountId: string; token: string })`, `id = 'meta'`

Error table (non-final calls): codes 190, 102, 463, 467 → `auth`; 10 and 200–299 → `scope`; 4, 17, 32, 613, 80001–80009 → `rate_limited`; `is_transient`, codes 1, 2, HTTP 5xx, network error, timeout → `server`; anything else → `unsupported` with Meta's `error.message`.

- [ ] **Step 1: Write the failing tests** (fake fetch recording each call's URL, method and body; answers queued per test)

- `posts text to the Page feed` — one `POST /<v>/<page>/feed` with `message` = `postText(req)`; result `{ status: 'published', externalId: 'p_1', url: <permalink_url from the follow-up GET> }`
- `posts one image as a photo` — `POST /<page>/photos` with `url` = a presigned URL and `message`
- `posts 2 to 10 images as one post` — each `photos` with `published=false`, then `feed` with `attached_media[0]={"media_fbid":"…"}` …
- `posts one video to graph-video` — host `graph-video.facebook.com`, `file_url`, `description`
- `refuses video mixed with images` — `ConnectorError` kind `unsupported`, no call made
- `maps each Graph error` — table-driven over the codes above, on a non-final call
- `a timeout or 5xx on the last call is a timeout, on an earlier call is server` — the multi-image case: failing `photos` (unpublished) → `server`; failing `feed` → `timeout`
- `a plain refusal on the last call stays unsupported` — `{ error: { code: 100, message: 'Invalid parameter' } }` on `feed` → `unsupported` with that message
- `reconcile finds the post by its text` — `published_posts` holds a post whose `message` is the sent text with a trailing space and `​` → `{ found: true, externalId, url }`
- `reconcile matches emoji and Devanagari text` (Review Focus 3)
- `reconcile never says not found` — no match → `{ found: 'unknown' }`; an error → `{ found: 'unknown' }`
- `redactLogs blanks the token` — the token and `access_token=…` both gone
- `validateCredentials asks /me` — true on 200, false on code 190

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run src/domain/publish/connectors/meta.test.ts`
Expected: FAIL, module missing.

- [ ] **Step 3: Check the endpoints**, then implement

Read Meta's docs for the Pages API (`/feed`, `/photos`, `/videos`, `published_posts`) and the current Graph version; correct parameter names here and in the tests if they differ. Implement `graph.ts` and the Facebook half of `meta.ts` (`publish`, `reconcile`, `validateCredentials`, `healthCheck`, `redactLogs`). `connectorFor` now builds `MetaConnector`. Set `CAPABILITIES.facebook.lastVerified` to today only for what was checked.

- [ ] **Step 4: Run them to see them pass**

Run: `pnpm vitest run src/domain/publish/connectors/meta.test.ts && pnpm typecheck`
Expected: PASS

- [ ] **Step 5: Commit** — `Send Facebook Page posts through the Graph API`

### Task 5: Instagram

**Files:**
- Modify: `connectors/meta.ts`, `connectors/meta.test.ts`, `capabilities.ts`

**Interfaces:**
- Consumes: `graph`, `postText`, `sameText`, `testGraph` (Task 4); `getObject`, `putObject`, `presignDownload` (storage); sharp.
- Produces: `jpegFor(key: string): Promise<string>` in `meta.ts` — reads the render, writes `<key>.ig.jpg` (JPEG, quality 90) next to it, returns that key. `testMeta: { sleep?: (ms: number) => Promise<void> }` so Reel polling runs instantly in tests.

- [ ] **Step 1: Write the failing tests**

- `posts one image as a container then publishes it` — `POST /<ig>/media` with `image_url` (the presigned `.ig.jpg`) and `caption`; then `POST /<ig>/media_publish` with `creation_id`; link from `GET /<media>?fields=permalink`
- `converts the PNG render to JPEG` — `putObject` called with key `<render>.ig.jpg` and content type `image/jpeg` (storage functions stubbed with `vi.mock('../../../storage/index.ts')`)
- `posts a carousel` — child containers with `is_carousel_item=true` (a video child has `media_type=VIDEO`, `video_url`), a `CAROUSEL` container with `children=<ids joined by comma>`, then `media_publish`
- `posts one video as a Reel after it finishes processing` — `media_type=REELS`, `video_url`; polls `GET /<container>?fields=status_code` returning `IN_PROGRESS`, `IN_PROGRESS`, `FINISHED`; then publishes
- `a Reel that ends in ERROR is unsupported, and one still processing after 5 minutes is server` — nothing published either way
- `refuses text only` — `unsupported`, no call (Review Focus 4)
- `only media_publish is the final call` — a timeout on a container call → `server`; on `media_publish` → `timeout`
- `reconcile reads /<ig>/media captions` — found by `sameText`; no match → `unknown`

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run src/domain/publish/connectors/meta.test.ts`
Expected: FAIL on the new cases.

- [ ] **Step 3: Check the Instagram Content Publishing docs, then implement**

Confirm parameter names, the JPEG rule, the carousel limit and the container status values; correct the tests if Meta's names differ. Set `CAPABILITIES.instagram.lastVerified` only for what was checked.

- [ ] **Step 4: Run them to see them pass**

Run: `pnpm vitest run src/domain/publish/connectors/meta.test.ts && pnpm typecheck`
Expected: PASS

- [ ] **Step 5: Commit** — `Send Instagram posts, carousels and Reels through the Graph API`

### Task 6: The login flow

**Files:**
- Create: `server/src/domain/publish/meta/login.ts`, `meta/routes.ts`, `meta/routes.int.test.ts`
- Modify: `server/src/domain/publish/routes.ts` (mount `meta/routes.ts`), `server/src/contracts/publish.ts` (new schemas), `server/src/isolation.int.test.ts`, `server/openapi.json`, `web/src/lib/api/schema.d.ts` (regenerated)

**Interfaces:**
- Consumes: `metaReady`, `seal`, `open` (Task 1); `metaLogins`, `publishChannels.externalId` (Task 2); `saveChannelSecret` (Task 3); `graph`, `testGraph`, `GRAPH_VERSION` (Task 4); `audit`; `foldText`.
- Produces:
  - `startLogin(tx: Tx, brandId: string): Promise<{ url: string }>`
  - `finishLogin(q: { code?: string; state?: string; error?: string }): Promise<string>` — returns the URL to redirect to (`…/channels?meta=<id>` or `?meta_error=<text>`); throws `ValidationError` for a malformed state or unknown brand
  - `loginPages(tx: Tx, brandId: string, id: string): Promise<z.infer<typeof C.MetaLogin>>`
  - `addMetaChannels(tx: Tx, brandId: string, id: string, pick: { facebook: string[]; instagram: string[] }): Promise<Channel[]>`
  - Contracts: `C.MetaConnect = { url: string }`; `C.MetaLogin = { pages: { pageId: string; name: string; link: string | null; facebook: { connected: boolean; replaces: string | null }; instagram: { id: string; username: string; connected: boolean; replaces: string | null } | null }[] }` (`replaces`: the name of the manual channel this would take over); `C.MetaPick = { facebook: string[]; instagram: string[] }` (each at most 100 ids)
  - Routes: `POST /brands/{brandId}/publish/meta/connect` → 200 `MetaConnect`, 503; `GET /publish/meta/callback` → 302 (400 plain text for a bad state); `GET /brands/{brandId}/publish/meta/logins/{id}` → 200 `MetaLogin`, 404; `POST /brands/{brandId}/publish/meta/logins/{id}/channels` → 200 `Channel[]`, 400, 404

- [ ] **Step 1: Write the failing tests** (fake Graph through `testGraph.fetch`; settings set on `config` and restored after)

- `connect answers 503 without the Meta settings`
- `connect returns Meta's dialog with config_id, the redirect URI and a state of brand.nonce`
- `the callback swaps the code, keeps no user token and redirects to the picker` — the three Graph calls in order (`oauth/access_token` with `code`; `oauth/access_token` with `grant_type=fb_exchange_token`; `me/accounts` with paging followed); `Location` is `${PUBLIC_URL}/app/b/<brand>/publish/channels?meta=<id>`; the login row is `authorized` and its `sealed` opens to the pages, with no user token in it
- `the picker lists Pages, their Instagram accounts and what each replaces` — a Page without Instagram has `instagram: null` (Review Focus 1); a manual facebook channel named "Acme Nepal" (any case or accents) makes `replaces: 'Acme Nepal'`
- `no Pages granted still reaches the picker with an empty list` (Review Focus 2)
- `adding channels creates Meta channels with sealed tokens` — `connector 'meta'`, `mode 'api'`, `externalId` set; Instagram's link `https://www.instagram.com/<username>`; one audit row each; the login is `used` and its `sealed` is null
- `takes over a same-name manual channel, and its scheduled job then sends through Meta` — schedule a job on the manual channel first; after adding, the channel row is the same id with `connector 'meta'`; `sendJob` with the fake gate posts through the fake Graph and the job is `published`
- `reconnecting a renamed Page updates the existing channel` — matched by external id; token replaced; status back to `connected`
- `an id not granted is a 400, and nothing changes`
- `an expired, replayed or forged state redirects with meta_error and changes nothing` (Review Focus 5) — expired (`expiresAt` in the past), the same callback twice, a nonce of another brand
- `?error=access_denied from Meta redirects with meta_error`
- `a malformed state is a 400 page`
- `no response or audit row carries a token` — scan every response body and `select * from audit_events`

`isolation.int.test.ts`: BODY entries for the new brand routes (`'POST /api/brands/:brandId/publish/meta/connect': {}`, `'POST /api/brands/:brandId/publish/meta/logins/:id/channels': { facebook: [], instagram: [] }`), a `$metaLogin` id kind if the walk needs one, and `'GET /api/publish/meta/callback'` in `UNSCOPED` with the comment "Meta needs one fixed redirect URI; the brand is read from state and checked with withBrand".

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run src/domain/publish/meta/routes.int.test.ts src/isolation.int.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement**

The callback marks the login `used` before calling Meta when the call fails, `authorized` when it succeeds, so a reload can never authorize twice. The dialog URL is `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth` with `client_id`, `redirect_uri`, `state`, `response_type=code`, `config_id`. Takeover: in `addMetaChannels`, match by `(platform, externalId)`, else a manual channel of that platform whose `foldText(accountName)` equals `foldText(<Page name or username>)`. Regenerate `openapi.json` and the web types.

- [ ] **Step 4: Run them to see them pass**, then `pnpm test` (whole server) and `pnpm typecheck && pnpm openapi:check`
Expected: PASS

- [ ] **Step 5: Commit** — `Connect Facebook Pages and Instagram accounts with Facebook Login`

### Task 7: The Channels screen

**Files:**
- Modify: `web/src/components/publish/channels.tsx`, `web/src/components/publish/lib.tsx` (a `useMetaLogin(b, id)` query), `web/e2e/publish.stub.spec.ts`

**Interfaces:**
- Consumes: the four routes and contracts from Task 6 (through `schema.d.ts`).
- Produces: nothing other tasks use.

- [ ] **Step 1: Write the failing stub specs** in `publish.stub.spec.ts`, following its stubbed-API helper:

- `Connect Facebook and Instagram sends the browser to Meta` — the stub answers `{ url: 'https://www.facebook.com/x' }`; the page navigates there (intercept the navigation)
- `a server without Meta says so` — connect answers 503 `meta_unavailable`; the text "Meta is not set up on this server yet" shows and the button is disabled
- `the picker adds the ticked accounts` — load `/app/b/<id>/publish/channels?meta=L1`; the stub's login has two Pages, one with Instagram, one already connected, one replacing "Acme Nepal"; tick and submit; the POST body is `{ facebook: […], instagram: […] }`; the query is removed and the list refetched
- `the picker says when Facebook gave no Pages` (Review Focus 2)
- `meta_error shows its reason`
- `a Meta channel that needs reconnecting starts the login` — **Reconnect** calls connect, not PATCH

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm exec playwright test e2e/publish.stub.spec.ts` (in `web/`)
Expected: FAIL on the new cases.

- [ ] **Step 3: Implement** in `channels.tsx` with the existing components (`PageHeader`, `StateBlock`, `MutationError`, `LiveStatus`, `panel`, `btn`). Header text: "The accounts you post to. Facebook and Instagram can post automatically once connected; every other channel is posted by hand: at the scheduled time you get the finished post and confirm it with its link." Picker copy for a takeover: "Replaces your hand-posted channel <name>: its scheduled posts will go out automatically."

- [ ] **Step 4: Run them to see them pass**, then `pnpm exec tsc --noEmit` and `pnpm build`
Expected: PASS

- [ ] **Step 5: Commit** — `Connect and reconnect Meta channels from the Channels screen`

### Task 8: Docs

**Files:**
- Modify: `docs/status.md`, `docs/architecture.md` (row 12), `docs/stack.md` (ADR-005), `docs/superpowers/specs/2026-11-27-publish-design.md` (the "No platform app credentials" line)

- [ ] **Step 1: Write** — status.md: Publish has a Meta connector; the five settings in the deployment table; production storage must answer presigned GETs from the internet; the reconcile caveat (a same-text post by hand within the last 25 counts as found; a timeout is never "not found"); the rollout steps from the spec. ADR-005: Meta built natively on 2026-12-09.

- [ ] **Step 2: Verify** — `pnpm test`, `pnpm typecheck`, `pnpm openapi:check` in `server/`; `pnpm exec tsc --noEmit`, `pnpm build`, `pnpm exec playwright test e2e/*.stub.spec.ts` in `web/`
Expected: all PASS

- [ ] **Step 3: Commit** — `Document the Meta connector and what a deployment must set`
