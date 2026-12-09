# Meta connector: Facebook Pages and Instagram, with Facebook Login

Date: 2026-12-09. Status: proposed.

## Intent

Approved drafts go out to a brand's Facebook Page and Instagram business account at their scheduled time, through Meta's own Graph API, instead of the owner posting them by hand. The owner chose to build this into Prachaar rather than run Postiz (ADR-005: own adapters for the 2–3 pilot channels). Meta is first because one Meta app covers both Facebook and Instagram.

The owner connects a brand's accounts with Facebook Login inside Prachaar (owner's pick, option A of 2026-12-09). Meta's app review asks for a screencast of exactly this flow, and the Page tokens it yields do not expire, so nothing here is thrown away before review.

## Goals

- A brand owner clicks **Connect Facebook and Instagram** on the Channels screen, logs in to Facebook, then ticks which Pages and Instagram accounts this brand posts to. Each ticked one becomes an API channel.
- A scheduled job on such a channel is sent by a `meta` connector behind the existing contract (`connectors/types.ts`), through the existing send workflow: approval gate at send time, one idempotency key, retries, and reconcile after a timeout.
- Facebook: text only, 1 image, 2–10 images, or 1 video. Instagram: 1 image, a carousel of 2–10 images or videos, or 1 video as a Reel.
- A channel whose token Meta refuses becomes `needs_reconnect` (already what an `auth` outcome does); **Reconnect** runs the same login and replaces its token.
- Page tokens are encrypted and never leave the server: not in a response, a log, an audit row or a DBOS step output.

## Non-goals

- Stories, Facebook Groups, personal profiles, first comments, location or product tags, scheduled posting on Meta's side.
- Analytics, comments and the inbox (status.md: they come with Results and Inbox).
- A daily credential health workflow (spec WF-019). Send-time `auth` errors already flag the channel.
- Deleting a channel or revoking Meta access from Prachaar. Disabling a channel stays the way to stop it.
- Meta app creation, business verification, app review, the privacy policy and the data deletion URL Meta asks for. Those are the owner's steps in Meta's dashboard (listed under Rollout).
- A live test against Meta: there is no Meta app yet. Everything is tested against a fake Graph API.

## Anti-goals

- A post sent twice. A timeout is reconciled before anything is sent again, as today.
- A post sent without a valid approval. Nothing in the send path changes order: the gate runs inside the send step, right before the call.
- One brand's Page token readable or usable from another brand: tokens live in a brand-owned table under row-level security.

## Constraints found in the code and spec

- FR-SEC-001: "Encrypt credentials and keep secrets outside application tables." The stack has no vault and adds no servers (stack.md).
- There is no login (status.md §Login and users). Every request acts as the one tenant; the API sits behind something that checks callers.
- Meta needs a fixed, exactly registered redirect URI, so the callback cannot carry the brand in its path.
- Instagram takes media only by public URL, and only JPEG for images. Studio stores PNG renders in a private bucket and hands out 15-minute presigned URLs.
- The Graph API has no idempotency key.
- DBOS stores every step's return value in its system database.

## Approaches considered

| | How a brand connects | Trade-off | |
|---|---|---|---|
| A | Facebook Login in Prachaar, then a picker of the Pages and Instagram accounts granted | Bigger change (routes, a picker, app settings); what app review requires; non-expiring Page tokens | **Picked by the owner** |
| B | Paste a Page token from Meta's Graph API Explorer | Smallest change; a stopgap to replace before app review | Not picked |
| — | Run Postiz as the engine behind one connector | ~3 GB RAM measured on the shared box, a second scheduler and retry layer, all brands' tokens in one Postiz account | Ruled out by ADR-005 and the 2026-12-09 test |

## Design

### Settings (`server/src/config.ts`)

| Variable | Meaning |
|---|---|
| `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID` | The Meta app, and its Facebook Login for Business configuration (user access token, the permissions below). Unset: the connect route answers 503 with a plain message, the way search does without a key |
| `PUBLIC_URL` | Where the web app is reached, such as `https://prachaar.example`. The redirect URI is `${PUBLIC_URL}/api/publish/meta/callback` |
| `SECRETS_KEY` | 32 bytes, base64. Encrypts channel secrets. Required in production once any Meta setting is set |

The Graph API version is one constant in the connector, set to Meta's current version when this is built.

### Secrets (`server/src/secrets.ts`)

`seal(plaintext, aad)` and `open(sealed, aad)`: AES-256-GCM with `SECRETS_KEY`, a random 12-byte IV, stored as `v1.<iv>.<tag>.<ciphertext>` (base64url). The AAD binds a ciphertext to its row (the channel id, or the login id), so a sealed value copied to another row does not open. This is our reading of FR-SEC-001 without a vault: secrets sit in their own table, encrypted with a key that is not in the database.

### Schema (`server/src/db/schema/publish.ts`, migration generated)

- `channels.connector` gains `'meta'`. New nullable column `external_id`: the Page id or Instagram user id, not secret. A unique index on (brand, platform, external_id) where it is set, so reconnecting finds the same channel after a Page is renamed.
- New `channel_secrets`: `channel_id` (primary key, references channels, cascade delete), brand columns, `sealed` text, `updated_at`. Brand-owned with `brandPolicies`. Holds `{ token }` sealed with the channel id.
- New `meta_logins`: id, brand columns, `nonce` (32 random bytes, hex), `status` (`pending` | `authorized` | `used`), `expires_at` (15 minutes), `sealed` (the granted Pages, their tokens and Instagram accounts, sealed with the login id; null until authorized, cleared when used), `created_at`. Brand-owned.

### The login flow (new `server/src/domain/publish/meta/`)

1. `POST /brands/{brandId}/publish/meta/connect` makes a `pending` login and answers `{ url }`, Meta's login dialog with `client_id`, `redirect_uri`, `state = <brandId>.<nonce>`, `response_type=code` and `config_id`. A Business-type app uses Facebook Login for Business, whose dialog takes a configuration instead of a `scope` list (builder's call; check at build time). That configuration, made by the owner in Meta's dashboard, uses a user access token and the permissions `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `business_management`, `instagram_basic`, `instagram_content_publish`. The web app sends the browser there.
2. `GET /publish/meta/callback?code&state` (or `?error&state`): splits the brand id from `state`, finds the `pending`, unexpired login with that nonce inside `withBrand`, and marks it used for this purpose so a replay fails. It swaps the code for a user token, then for a long-lived user token, then reads `/me/accounts` (`id,name,link,access_token,instagram_business_account{id,username}`, following paging). It seals that list into the login, sets `authorized`, drops the user token, and redirects to `${PUBLIC_URL}/app/b/<brandId>/publish/channels?meta=<loginId>`. Any failure redirects with `?meta_error=<plain reason>` instead. A malformed state, or one whose brand does not exist, gets a plain 400 page and no redirect.
3. `GET /brands/{brandId}/publish/meta/logins/{id}` answers the granted Pages with their Instagram account, and for each whether it is already a channel. No tokens. 404 once used or expired.
4. `POST /brands/{brandId}/publish/meta/logins/{id}/channels` with `{ facebook: pageId[], instagram: igUserId[] }` creates or reconnects one channel per id. It matches an existing channel on (platform, external_id); failing that, it takes over a manual channel of the same platform whose account name equals the Page name or Instagram username (compared through `foldText`; owner's call, 2026-12-09). Then it sets `connector 'meta'`, `mode 'api'`, `status 'connected'`, the account name (Page name, Instagram username) and link. It writes the Page token into `channel_secrets` (an Instagram channel uses its Page's token), audits each channel, marks the login `used` and clears its sealed list. An id that was not granted in this login is a 400.

The callback is the one route outside `/brands/{brandId}`; it goes in `isolation.int.test.ts` with a note on why.

### The connector (`server/src/domain/publish/connectors/meta.ts`)

`new MetaConnector({ platform, accountId, token, fetch? })`, built per send from the channel and its opened secret.

- **Text sent:** the request's caption, then its hashtags on their own line. One function builds it, used by both publish and reconcile.
- **Facebook publish:** text → `POST /{page}/feed`. One image → `POST /{page}/photos` with `url` and `message`. 2–10 images → each `POST /{page}/photos` with `published=false`, then `POST /{page}/feed` with `attached_media`. One video → `POST /{page}/videos` on `graph-video.facebook.com` with `file_url` and `description`. Video mixed with images → `unsupported`. The answer's id → `GET /{id}?fields=permalink_url` for the link.
- **Instagram publish:** each image is converted from PNG to JPEG with sharp (already a dependency) and stored next to its render (`<key>.ig.jpg`, the same brand prefix, overwritten on a retry), then presigned. One image → a container with `image_url` and `caption`, then `media_publish`. Carousel → child containers (`is_carousel_item`), a `CAROUSEL` container, then `media_publish`. One video → a `REELS` container with `video_url`, polled every 5 s for up to 5 minutes until `FINISHED`, then `media_publish`. Text only → `unsupported`. The link comes from `GET /{media}?fields=permalink`.
- **Which failures can have posted:** only the last call (`feed`, `photos` with one image, `videos`, `media_publish`). Instagram's `media_publish` is known to answer an error and publish anyway, and a 5xx can come after the post was made. So on the last call, a network error, a 30-second timeout, a 5xx, `is_transient` and codes 1 and 2 all throw `ConnectorError('timeout')`: the job goes `unknown` and is reconciled, never retried blind. Only `auth`, `scope`, `rate_limited` and a plain refusal (a 4xx that is not transient) keep their kind there. A failure on an earlier call posted nothing and is mapped by the table below (builder's call, from the rule "never retry a send whose outcome is unknown").
- **Errors:** Graph codes 190, 102, 463, 467 → `auth`; 10 and 200–299 → `scope`; 4, 17, 32, 613 and 80001–80009 → `rate_limited`; `is_transient`, codes 1 and 2, and HTTP 5xx → `server`; any other refusal (a bad parameter, a media fetch error) → `unsupported` with Meta's message, so it is not retried. A container that ends in `ERROR` → `unsupported` with its status.
- **Reconcile:** reads the account's 25 most recent posts (`/{page}/published_posts?fields=id,message,permalink_url` or `/{ig}/media?fields=id,caption,permalink`) and compares each text with the text sent, through `text/normalise.ts`. A match → found, with its id and link. No match, or any error → unknown, never "not found": a Facebook video only shows in `published_posts` after Meta processes it, and an early miss would send the post again. The owner settles such a job with the existing resolve-unknown action (builder's call, same rule). A brand that posts the same text by hand within those 25 posts would look found; that is accepted and noted in status.md.
- `validateCredentials` and `healthCheck` → `GET /me?fields=id` with the token. `redactLogs` blanks `access_token=` values and the token itself. `refreshToken` is absent: Page tokens from a long-lived user token do not expire.

### Changes to the send path (`send.ts`, `connectors/`)

- `Connector.id` becomes `'manual' | 'mock' | 'meta'`.
- `reconcile(idempotencyKey, req)` takes the request too, since Meta can only match by text. The manual and mock connectors ignore it. The reconcile steps rebuild the request from the draft (`draftOf`, `requestFor`). If the draft changed since sending, the text no longer matches, the answer is "not found", and the retry is then refused by the gate, so nothing is sent twice.
- The secret is opened inside the step that uses it (`send`, each `reconcile:<i>`), in that step's `withBrand`, and the connector is built there. No step returns it, so DBOS never stores it. `connectorFor(channel, secret)` returns a `MetaConnector` for `connector 'meta'`; tests still pass their own through `deps.connector`.

### Web (`web/src/components/publish/channels.tsx`)

- A **Connect Facebook and Instagram** button. A 503 from the connect route shows "Meta is not set up on this server yet" instead.
- With `?meta=<id>`, a panel lists the granted Pages, each with a checkbox for its Facebook Page and one for its Instagram account (if any), already-connected ones marked. **Add channels** posts the ticks, clears the query and refreshes the list. With `?meta_error=`, the reason shows in the page's error style.
- A Page or account that will take over a manual channel says so in the picker ("replaces your hand-posted channel Acme Nepal"). After a takeover, that channel's scheduled posts go out automatically at their times, the approval still checked right before sending; posts already waiting to be posted by hand stay manual.
- A `needs_reconnect` Meta channel shows **Reconnect**, which starts the same login.
- The header text stops saying every channel is posted by hand; a Meta channel's row says it posts automatically.

### Tests

- `meta.test.ts`, against an injected fake `fetch`: every Facebook and Instagram shape, the error table, a timeout on the last call versus an earlier one, Reel polling to `FINISHED` and to `ERROR`, reconcile found, not found and unknown, `redactLogs`.
- `secrets.test.ts`: a round trip; a wrong AAD, a changed byte or another key fails.
- `meta/routes.int.test.ts`, with the fake Graph: connect without settings (503), the full flow, taking over a same-name manual channel with a scheduled job that then sends through Meta, an expired, replayed or forged state, a `?error` from Meta, an id not granted, reconnect of a renamed Page, no token in any response or audit row.
- `send.int.test.ts`: a Meta channel through the real send path with a fake Graph, including timeout then reconcile.
- `isolation.int.test.ts` entries for every new route.
- A web stub spec: the button, the picker, the 503 message, Reconnect.

### Docs

`.env.example`, status.md (the Meta connector exists; the deployment settings; storage must be reachable by Meta; the reconcile caveat), architecture.md row 12, ADR-005 (Meta built natively), the publish design's "No platform app credentials" note.

## Rollout (the owner's steps, outside this change)

1. Create a Meta app (Business type) with Facebook Login for Business and the Instagram Graph API, add the redirect URI, and add the owner as a tester.
2. Set the four settings. Production storage must answer presigned GETs from the internet, since Meta fetches media from those URLs.
3. Make a Facebook Login for Business configuration with a user access token and the permissions above; its id is `META_CONFIG_ID`.
4. While the app is in development mode, it posts to Pages and accounts of the app's admins and testers. Meta may show those posts only to people with a role on the app; check this with the first test post before the pilot counts on it. Posting for client brands, and public posts if the above holds, needs Live mode: business verification, app review with a screencast of the login flow, a privacy policy URL and a data deletion URL.

## Left to the builder

- The current Graph API version, and each endpoint's parameter names, checked against Meta's docs at build time. Set `lastVerified` for Facebook and Instagram in `capabilities.ts` to that date only where checked.
- How the picker looks within the existing components.
- Whether the JPEG copy for Instagram is cached across retries or made again (either is safe).
