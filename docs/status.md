# Status

Where the product stands, for the owner and for whoever deploys it. Everything here was read from the code, the `package.json` scripts and the module designs. The test suites were not run to write it, so "tests" below means the test files that exist, not a pass count.

## 1. What is built

The tests run everything against the mock model. On 2026-11-30 Plan, Studio, Approve and Publish also ran end to end against a real model (`openrouter:nvidia/nemotron-3.5-super-vl:free`) on one brand, after Brand and Research had run live two days earlier; section 5 lists what that run found and could not fix. The API and the screens exist for each module below; `web/src/nav.ts` lists them all.

| Module | Server (`server/src/domain/`) | Server tests (unit / integration files) | Web screens | Web e2e (`web/e2e/`) |
|---|---|---|---|---|
| Brands, sources, costs, audit (base) | `brands`, `sources`, `costs`, `audit` | 6 / 4 | brand list, new brand | none |
| Search gateway (base) | `server/src/search/` (Serper, and a mock for tests) | 1 / 1 | none | none |
| Brand | `knowledge` | 6 / 1 | `assets/` (the asset library: folders, search, filter by rights state, upload with rights and proof, archive) and `brand/` (facts, review, sources, visual identity, brand book with readiness answered in place and drafts of the hard fields; a JSON template of every field to download, fill in and upload) | `brand.stub.spec.ts`, `assets.stub.spec.ts`, `knowledge.stub.spec.ts` |
| Research | `research` (with `discovery/`) | 9 / 1 | `research/` (competitors, find competitors, opportunities, battlecards, research briefs) | `research.stub.spec.ts`, `discover.stub.spec.ts`, `briefs.stub.spec.ts` |
| Plan | `plan` | 2 / 1 | `plan/` (calendar, campaigns, settings, strategy) | `plan.stub.spec.ts`, `strategy.stub.spec.ts` |
| Studio | `studio`, `render/` | 3 / 1 | `studio/` (dashboard, draft editor, slide pictures) | `studio.stub.spec.ts` |
| Approve | `approve` | 1 / 5 | `approve/` (queue, version preview, settings) | `approve.stub.spec.ts` |
| Publish | `publish` | 3 / 7 | `publish/` (week and month calendar, channels, jobs, settings with spacing and quiet days, Pause all) | `publish.spec.ts`, `publish.stub.spec.ts` |
| Paid media (S19) | `paid` | 0 / 1 | `paid/` (plans with spend limits, approval of the exact plan, manual launch record, results by day) | `paid.stub.spec.ts` |
| Results (S20, Learn) | `results` | 2 / 1 | `results/` (Overview: totals, roll-ups by channel and campaign, per-post numbers with manual entry and a source note; Learn: proposed learnings with evidence, accept or reject) | `results.stub.spec.ts` |
| Home (S03 Today) | `home` | 1 / 1 | the brand's first page: header actions, KPI strip, ranked queue with why now, readiness, unresolved external actions, recent activity | `home.stub.spec.ts` |
| Inbox (S15) | `inbox` | 2 / 1 (plus `approve/reply`) | `inbox/`: the queue with filters (open, waiting, done, spam), conversation, AI reply draft with flags, approve and send, assign, status, hand to human, hide on the platform | `inbox.stub.spec.ts` |
| Cost and usage (S25) | `costs` (`brandCosts`) | in the base row | `costs/`: month spent, projected, left of the shared cap, failed calls, daily spend, by task, model and run, cap thresholds, CSV report | `costs.stub.spec.ts` |
| Audit (S26) | `audit` (`listAudit` filters, `verifyBrandChain`) | in the base row | `audit/`: the log with filters (who, what, decision, UTC dates), a check of the brand's whole hash chain, CSV export | `audit.stub.spec.ts` |
| Models and Integrations (S23, S24) | `settings`; `ai/choice.ts` reads the choice | 0 / 1 | `settings/`: Models (price, licence line and key present or missing for each text and picture model, the model for research, copy and images per brand, the shared cap and spend) and Integrations (channels, the Meta app, storage, model providers, a "Test connection" with last check) | `settings.stub.spec.ts` |
| Workflows (S21) | `runs` (`listRuns`, `getRunDetail`, `cancel`, `retry`) | none (reads each module's run table and `publish_jobs`) | `workflows/`: one list of the brand's runs (import, plan, studio, research, publish sends) with state, step, started, finished, cost from the ledger, retries and failure reason; detail with the DBOS steps; Cancel and Retry call each module's own function; a publish send is never cancelled or retried here, and an unknown outcome says so | `workflows.stub.spec.ts`, `runs.int.test.ts` |
| AI roles (S22) | `roles` (`assertRoleOn`, `listRoles`, `setRole`) | `ai_role_settings` | `roles/`: six roles (researcher, strategist, copywriter, designer, community manager, analyst) with purpose, allowed actions (a description; models get no tools), model in use, calls and spend this month, and an on/off switch per brand. `ai.extract`, `ai.generateImages` and `search` call `assertRoleOn` for the call's run type (`roles/catalog.ts` ties run types to roles) before reserving any cost; a switched-off role fails the run retryably | `workflows.stub.spec.ts`, `roles.int.test.ts` |

Across modules: `server/src/isolation.int.test.ts` (every route against another tenant's brand), `server/src/seams.int.test.ts` (one post through the real Brand, Plan, Studio, Approve and Publish modules), `web/e2e/a11y.stub.spec.ts`, `lib.stub.spec.ts` (shared components). `web/e2e/own.spec.ts` and `publish.spec.ts` are the two flows against the real API (own post, and a brand to a post published by hand). The rest of the suite is a core set: isolation, auth, approval and publish tests, and one happy path per module and screen.

The asset library (design screen S11) is the Assets screen at `/app/b/{brandId}/assets`, served by the `knowledge` module (`GET /knowledge/library`, `POST /knowledge/assets/{id}/proof|archive|restore`). An asset carries a name, a folder (brand kit, product, campaigns, customer content, licensed), tags, its rights record (owner, licence, territory, channels, commercial and paid use, term, end date, whether it shows people), an optional proof file and an archive flag. `domain/knowledge/rights.ts` (`rightsOf`) is the one place that turns the record into a state: ok, expiring (the licence ends within 30 days, still usable), missing (no licence), no_consent (people shown, no release) or expired (blocked from the instant the end date arrives; an end date that cannot be read counts as passed). Studio (`env.ts`, the photo picker, the `no_rights` check), Approve (`usableAssets`, so an approval turns invalid when a cited asset's licence ends or the asset is archived, and its expiry is capped at the licence end) and Readiness all read that state, so they cannot disagree. Attaching proof to a photo of people records the release. Not built: a count of the scheduled posts that use an expiring asset, a warning at publish time on the licence's channel or paid-use limits (they are recorded and shown, and nothing checks a post's channel against them), versions of an asset and documents and templates as asset kinds. Editors and higher can edit rights. A proof file is an ordinary upload, so it also appears on Sources.

Today (design screen S03) is the Home screen. Its header has New campaign (Plan's campaigns) and Review approvals. The KPI strip has three tiles, each read through its module: approvals waiting with how many approved drafts end within 24 hours (Approve), the brand's month spend against the tenant's shared monthly cap with the day of the month (costs), and unresolved outcomes (Publish jobs in `unknown`). There is no leads tile: no leads source exists. A module that did not answer shows "Unknown" in its tile, never 0. The queue is as before and each row's sentence is labelled "Why now". Below it: Brand readiness (score, band, gates, what is missing, from `readiness`), Unresolved external actions (each `unknown` job with a Reconcile link to the job; nothing is retried), and Recent activity (the last 8 audit events, linking to Audit). Not built from the design: a cost on each queue row (no module stores an estimate per item), owner on a row (no users), the campaign health card (no campaign progress data), the "Why this order?" explainer, the prototype's stale and denied banners.

Brand knowledge (design screen S05) is `/app/b/{brandId}/brand/knowledge` (the Knowledge tab; the Review tab is still where facts are approved, edited, rejected and conflicts resolved). A table of the brand's current facts (ID, fact, value, source, verifier, verified, expires, state) with chips and counts (`GET /knowledge/facts/counts`: all, approved, unverified, inferred, conflicting, expiring soon within 30 days, expired, rejected) and a side panel with the value, source and quote, verifier, "Used in" (`GET /approve/facts/{factId}/usage`: the drafts whose current version cites any version of the fact, with their approval state today and the reason when void), the fact's versions, **Re-verify and extend** (`POST …/facts/{id}/reverify`: the verifier's name, a future end date and a confirmation that the source is still true; it sets the fact's verifier and verified date) and **Mark expired** (`POST …/facts/{id}/expire`: the end date becomes a moment already past). Both change the fact in place, keeping its id, so drafts keep citing it, and each writes an audit event. The Change history tab is `GET /knowledge/facts/changes`, the last 100 `fact.*` audit events. A fact that expires, by passing its date or by Mark expired, leaves `approvedFacts` at once, and Approve reads the facts on every look: the approval of every draft citing it turns `invalid` ("A cited fact is no longer approved"), `validApproval` returns nothing, so Publish sends nothing, and the draft cannot be approved again until the fact is re-verified (tests: `approve/fact-expiry.int.test.ts`, and `decisions.int.test.ts` for a fact whose date passes). The draft itself is not moved back to draft: its state is worked out on read, and it stays ready with a void approval. Not built from S05: the Voice rules and Source records tabs inside this screen (Brand book, Sources and Visual identity are their own tabs), Add fact and Import buttons on this screen (they are on Review and Sources), "Run brand health check", a stable FACT-0207 style number (every version of a fact has its own id, so the ID column shows the first eight characters of the current one), a notification when a fact is about to expire, and the readiness sentence on the panel ("3 expiring facts lower Product truth").

A brand can be filled in from a file: a PDF goes through the import run and the model, and the JSON template (`GET /knowledge/template`, built from the catalogue) goes through the same run with a parser in the model's place, at no cost. Facts from either wait for the owner's review; colours arrive without a role. A video draft is its scene cards joined with a 0.4 second crossfade and a closing card that shows the logo and the call to action.

Publish works with a manual channel (the owner posts by hand and confirms with the link), a mock connector that only tests can use, and a Meta connector (`connectors/meta.ts`) for Facebook Pages and Instagram business accounts. The owner connects them with Facebook Login on the Channels screen and picks the Pages and accounts; a scheduled post on such a channel then goes out by itself, with the approval checked right before the send. Facebook takes text, images (1 to 10) or a video. Instagram takes images, carousels (2 to 10) and Reels; a text-only post is refused. Connecting a Page takes over a manual channel of the same platform with the same name (a leading "@" is ignored): its scheduled posts then go out automatically, and posts already waiting to be posted by hand stay manual. Page tokens are stored sealed (AES-256-GCM) in `channel_secrets`. It has only been tested against a fake Graph API: there is no Meta app yet. A connector for another platform is one file under `domain/publish/connectors/` implementing `Connector`.

Paid media (design screen S19, `server/src/domain/paid/`, tables `paid_settings`, `ad_campaigns`, `ad_results`, API under `/brands/{brandId}/paid`, migration 0013; added 2026-12-21). A campaign plan holds an objective, an audience (a knowledge segment, places, ages, languages), creatives (ready Studio drafts that have a valid post approval, pinned at their version and file hashes), a daily and a total budget in whole NPR (the total is the campaign's own cap), dates and the most one result may cost. Limits: `PUT /paid/settings` (Owner only, audited as `paid.limits.set` or `paid.limits.raised` with the old and new figures) sets the account cap, the campaign cap and the daily cap; a cap of 0 (the default) means nothing may launch, the account cap cannot go above `ADS_CAP_CEILING_NPR` (default 100000, a deployment setting no one can raise in the app), the campaign cap cannot exceed the account cap and the daily cap cannot exceed the campaign cap. A plan can be saved over a limit but cannot be approved or launched: `problemsOf` reads the limits today, and committed spend is the total budget of launched or paused campaigns (what an ended one really spent). Planning refuses a daily budget times days above the total. An approval is the gate `approveAd` / `validAdApproval` in `domain/approve/ad.ts` (object type `ad_campaign`, the same append-only `approvals` table): its hash covers the revision, creatives with file hashes, audience, budgets and dates, so any edit (a new revision) or a changed creative voids it; it lapses after 72 hours, and the person who last edited the plan cannot approve it (an Owner only with the brand's own-approval switch). Launch (Approver) needs a valid approval and no limit problem. **No ad platform is connected and no code spends money:** `connectorFor` answers null outside tests, the screen says "No ad account connected", and a launch is recorded by hand with the platform's own campaign id (`launchMode: manual`, audited). `AdsConnector` (`paid/connector.ts`) is the interface a real connector fills (launch with an idempotency key, pause, resume, fetch daily results); `FakeAdsConnector` is the test one. A connector timeout leaves the plan as it was and says the outcome is not known: nothing is retried and the owner confirms by hand. Pause and resume (Approver); resume is refused once the total budget is spent, the dates are over or a limit is exceeded. Results by day are fetched by a connector or typed with a required source note (`PUT /paid/campaigns/{id}/results`; a typed day is never overwritten by a fetch); a count nobody reported is null; cost per lead and per conversion need at least one lead or conversion. The campaign shows advice (stop when the total is spent; pause when a result costs over twice the allowed cost after a quarter of the budget), which only advises. Results reads the period's spend through `paid/index.ts` (`paidSummary`) into the `paid` block of its overview. Not built: a real ad platform connector (Meta Marketing API), stop-loss and 50/75/90% spend alerts, the experiment record (hypothesis, control, variant, KPI, guardrail, minimum sample), the QA checklist of URL, UTM and tracking events, pausing on lost conversion tracking, forecasts, duplicating or widening an audience, the "request access" action on the no-access state, and the account-level approval queue entry (an ad plan is approved on its own screen, not in the Approve queue).

Results (`server/src/domain/results/`, tables `result_metrics`, `result_syncs`, `learnings`, API under `/brands/{brandId}/results`): one row per published post holds reach, impressions, engagement, clicks, saves, shares and comments. A count the source did not report is null and shows as a dash, never zero. A `MetricsSource` fetches them: `MetaMetricsSource` (Graph API insights with the Page's stored token, one request per metric so a metric Meta does not offer leaves only that number empty) when all five Meta settings are set, a `FakeMetricsSource` in tests, nothing otherwise. Without a source the server fetches nothing and the screen says numbers are typed in. The daily workflow `resultsDailyIngest` (21:00 UTC, started by `applyResultsSchedule()` in `main.ts`) refreshes posts published in the last 30 days that have an API channel and were not made by hand; "Fetch numbers now" does the same for one brand. A number the owner types (with a required source note) is never overwritten by a fetch. Roll-ups by channel and campaign sum only reported numbers and say how many posts have any. Engagement rate is engagement ÷ reach and CTR is clicks ÷ impressions, each over the posts that reported both. Publishing reliability is published ÷ (published + failed + unknown + blocked) from Publish's summary. Learn (`POST /results/learn`) sends the recent posts that have numbers (at least 3) to `extract` once; a learning is kept only if it cites a known post and a reported number (the evidence values are filled in from storage) and states no number that was not in the prompt; the owner accepts or rejects each. Only a model call, no estimate step: the monthly cap applies. The Meta insight metric names (`meta-source.ts`) were written from Meta's documentation and have not run against a real account; check them on the first live run.

## 2. Deliberately left out of each module

From each design's "not in this sprint" section (the Brand design lists non-goals instead).

| Module | Left out | Why |
|---|---|---|
| Brand | Embeddings and vector search over sources | Studio was expected to be the first to need retrieval; it does not use them |
| Brand | PPTX and XLSX parsing, audio and video transcripts, OCR of scanned PDFs | The owner can upload a PDF export instead |
| Brand | Channel connections, website tracking, CRM settings, quiet hours, auto-actions | Their modules add their own onboarding |
| Research | Screenshots of competitor pages | They need a headless browser on the server. The landing page says "with screenshots saved", so this is a gap against published copy; the saved page text and before and after quotes stand in |
| Research | Public ad library scan | Meta's API needs an approved app and a verified identity; a link field per competitor stands in |
| Research | Market and trend scans, search gap, AI answer visibility | Each needs its own design. The search gateway they would use exists; competitor discovery is built on it |
| Research | A schedule for competitor discovery or for opportunity scans | They would spend money without being asked; the owner starts each one |
| Research | Reading a competitor's Facebook, Instagram or TikTok page | They need a login. A business found only there is described from its search results and its Maps listing |
| Research | A step and a running count while a discovery run is in progress | The run shows its state; the counts appear when it ends |
| Research | Research briefs that search the web, read reviews or pull search trends (S07) | A brief is answered only from what the brand already holds: approved facts, competitor changes, profiles and discovery rows. Its limits say so on every brief. Web research, the 120-review sample and search-trend sources of the design need the search gateway and review consent designed first |
| Research | Research brief PDF export | Export is CSV only |
| Research | Review and voice-of-customer scan | Needs consent and PII handling |
| Research | Social content scan | Platform APIs and policies vary by channel; it belongs with Publish |
| Research | Email or push alerts | There is no user to notify; new observations show on the Research screen |
| Plan | A weekly schedule that drafts the plan on its own | It would spend money without being asked; the owner starts each draft |
| Plan | The fatigue index and planning from past performance | They need the Results module's data |
| Plan | Experiments | They belong with Results (paid media plans are built: the Paid module) |
| Plan | Drag and drop on the calendar | Items are moved by editing their day |
| Studio | Voice, music, sound effects, subtitles from speech | They need Piper, whisper.cpp and a rights registry for audio; videos have no sound |
| Studio | AI-generated video, pictures for video scenes, editing a picture or giving the model a reference image, actors, UGC, product-URL import | Pictures for static and carousel slides are built (an image model behind the template's words, made on request, priced first, picked by the owner, marked AI-generated); the rest needs more providers and synthetic-media rights |
| Studio | A timeline editor, a choice of transitions, motion graphics | `docs/stack.md` says not to build an editor; every cut is the same short crossfade |
| Studio | Long-form formats (blog, email, landing page) as their own kinds | They get a `post` draft |
| Studio | A separate media worker process | Renders run in the API process |
| Approve | Reminders and escalation | There is nobody to notify |
| Approve | Approval of anything but Studio drafts | Facts, briefs, weeks and battlecards are approved in their own modules; the record can take other object types later |
| Approve | Publication windows and quiet hours | They belong with Publish |
| Publish | Connectors other than Meta | Meta (Facebook and Instagram) is built; the rest need their own app credentials and review |
| Publish | A daily token health check | A send that Meta refuses with an `auth` error flags the channel `needs_reconnect` instead |
| Publish | Metrics and delete through Meta | No analytics, and no deleting a post or revoking access from Prachaar |
| Inbox | Lead creation from a lead comment, consent, case and ticket records, auto-reply to approved FAQs, reviews, mentions, Instagram messages, a settings screen for the answer times, people to assign to | Leads and consent have no module; the answer times are constants in `inbox/triage.ts`; Instagram message access needs its own Meta review; assignee is free text until login exists |
| Publish | Platform analytics | They come with real connectors and Results |
| Publish | Evergreen recycling | Needs performance data |
| Publish | Reddit, Pinterest | Plan does not offer them |
| Publish | Add a slot (a draft slot made by hand), and keeping two posts closer than the spacing with a reason | The calendar shows approved drafts only; a post too close to another is refused, and the owner lowers the spacing or moves one |

Strategy and campaign workspace (design screens S08 and S09, in the Plan module, added 2026-12-21). `GET/PUT /plan/strategy` and `POST /plan/strategy/approve` keep one strategy per brand: business goal and a KPI tree (rows with a parent, target, baseline, note and a kind: goal, KPI, the one primary KPI, guardrail), positioning (category, promise, differentiators, prohibited claims), offer, terms, margin floor, total marketing budget, paid media and an AI cap. Paid media plus the AI cap may not exceed the total. Every save is a new revision, and approval must quote the revision on screen (409 otherwise). A change to the total, paid media or the AI cap sends an approved strategy back to draft, records the budget before and after, and writes a `plan.strategy.return_to_draft` audit row. While it is back for that reason, `spendBlocker` refuses brief drafts and week drafts with 402; once approved, the AI cap also refuses a draft that would take the brand's AI spend for the month past it. A brand with no strategy is not limited. `GET /plan/campaigns/{id}/workspace` reads the S09 tabs in one call: the task graph (research, brief, content plan, drafts, checks, approval, publish, measure, each state read from the module that owns it), the cost panel, pause state, risks and claims (the strategy's prohibited claims, the brief's risk section, Studio's blocking checks, cited facts that expire within 14 days), the timeline of the campaign's plan items with draft, approval and publish state, the audience segment with its approved facts, library assets that its drafts use and the approvals of its ready drafts. Results has no data and shows its empty state. A campaign's `budgetNpr` is its cap: a brief draft whose estimate would take the spend over it is refused with 402 before a run starts, the campaign records the refusal (`capBlockedAt`, an audit row with result denied) for the over-budget banner, and changing the budget clears it. `POST /plan/campaigns/{id}/pause|resume` (an active campaign only) set `pausedAt` and `pausedBy`; a paused campaign refuses brief drafts and drops out of week drafting. A campaign also carries its own primary KPI, target and baseline, falling back to the strategy's primary row.

Not built for S08 and S09: "Ask CMO role for a draft" (a model-written strategy; the owner types it), a campaign's Budget and Landing page tabs, the crisis owner line, a count of cost by task. The campaign cost panel counts brief drafts only: Studio copy and picture runs are not tied to a campaign, so a campaign's cap does not see them. Pause stops Plan's own tasks; what is already scheduled in Publish stops only with Pause all there. The strategy's margin floor, offer and positioning are stored and shown but no check compares a post or price against them yet.


### Cost and Audit screens: what the designs show that is not built

| Design element | State |
|---|---|
| Estimated against actual cost, "anomaly" notes | The estimate is only held while a call is reserved, then overwritten by the actual. Nothing stores it. The screen shows a straight-line projection of the month instead, labelled as one |
| Cost by role, by campaign, cost per approved asset | `cost_events` has a run type and run ID, no role or campaign. "By task" groups runs by run type |
| Editing the cap, "Request override" | The cap is `AI_MONTHLY_CAP_NPR`, one figure for the tenant. The screen shows it and says when it is reached |
| Cancel on the loading state, correlation ID and last-good-data on the error state | The API sends no correlation ID and the screen keeps no earlier copy beyond what React Query holds; a failed refresh shows the stale notice |
| Audit "policy decision" column | Shown as the event's result (Allowed, Denied, Failed) and its reason. Rules such as "bound to v3" are not recorded as a decision |
| Public action trace, security and incidents panels, incident banner | No incident or login-failure data exists. The approval a post was sent under is on the job page in Publish |
| Audit export for a date range from the server | The export is the events the screen holds (up to 1,000 for the filter shown). Rows beginning with `=`, `+`, `-` or `@` are written with a leading quote |
| Chain check | Covers the brand's own chain. Tenant-level events about the brand (creation, denials) are a separate chain and are listed but not checked |

### Models and Integrations screens: what the designs show that is not built

| Design element | State |
|---|---|
| Add provider, tiers T0 to T4, routing policy, privacy classes, local model, per-role and per-task caps | One server model (`AI_MODEL`) and a registry in `ai/registry.ts`. A brand picks one registry model for each of three tasks (research, copy, images); no choice follows the server's model. A choice whose provider key is missing falls back to the server's model. The cap is the one `AI_MONTHLY_CAP_NPR` |
| Provider health in seconds, "Rate limited" | Only key present or missing. "Test connection" on a provider checks the key is set and makes no call, so it spends nothing |
| Connecting accounts with OAuth (Reconnect, Request access, Google Business Profile, WhatsApp Business) | Facebook and Instagram connect on Publish, Channels. The Integrations screen links there and does not run OAuth itself. Google Business Profile and WhatsApp Business show as not built with a disabled Connect. Token expiry and scopes are not stored, so the screen shows neither |
| Capability matrix | `publish/capabilities.ts` has it; the screen does not repeat it |
| Secrets vault | Channel logins are sealed with `SECRETS_KEY`; provider keys are environment variables. Neither is shown or returned: only present or missing |
| Meta insights connection | Needs the Results module |

### Workflows and AI roles: what the designs show that is not built

| Design | Here |
|---|---|
| Recurring jobs with cadence, next run, Pause, Run now, Skip, Emergency pause all, dead-letter queue, New workflow | Not built. The list is the runs the product has started, not a catalogue of schedules. The only schedule is the publish check every minute, which is not listed. Pause for publishing is on the Calendar |
| Retry of a publish send, Mark published or not published beside the run | Never from here: the screen explains the unknown outcome and the Calendar resolves it |
| Role versions, prompts as data, eval scores and thresholds, roll back, tool allow-list, model policy tiers, per-role budgets | Not built. A role's prompts stay in code; the screen shows purpose, allowed actions, model, spend and the switch |
| Motion designer, Claims and rights reviewer and the other roles of the 50 | Only the six roles of the product's call sites. Community manager covers the Inbox (classify and reply drafts); the analyst also covers Learn |

## 3. Not built at all

| Item | State |
|---|---|
| Leads module | No code, table, route or screen |
| Results beyond post numbers | Results holds per-post numbers, roll-ups and Learn only. The canvas's Funnel and revenue, Experiments, Competitors and Cost tabs, CTR/CPL against spend, hook rate and watch time are not built. Plan and Studio do not read accepted learnings yet: `results/index.ts` exports `acceptedLearnings(tx, brandId)` for them |
| Platform connectors beyond Meta | `manual`, `mock` and `meta` exist in `domain/publish/connectors/`; no route creates a mock channel. Meta has never run against Meta's real API (no app yet), and its app is not through review |
| Inbox against live Meta | `domain/inbox/meta.ts` is tested against a stubbed `fetch` only. Reading comments and Facebook messages and replying through the Graph API follow Meta's documentation; no call has reached Meta. Needs the permissions `pages_read_user_content`, `pages_manage_engagement` and, for messages, `pages_messaging` on the login configuration, and Meta's review for the last. Without Meta settings, or for a channel with no login, the fake source pulls nothing and the screen says so |
| A live run on the production model | `ai/registry.ts` lists `anthropic:claude-opus-5-5` and two models through OpenRouter's Anthropic-compatible endpoint. Only the free OpenRouter model has been run live (section 1); the Anthropic key path has never been called. `vitest.config.ts` and the e2e server force `AI_MODEL=mock`, so no test makes a paid call |
| A live picture from an image model | `ai/openrouter-images.ts` is tested against a stubbed `fetch` only; `vitest.config.ts` and the e2e server force `IMAGE_MODEL=mock`. No picture has been made through OpenRouter. The price of `openrouter:qwen/qwen-image-3` in `ai/registry.ts` (USD 0.03 a picture) was read from OpenRouter on 2026-12-13, and whether the answer's `usage.cost` is in USD is unverified. OpenRouter leaves the rights in an output to each model's own terms; Alibaba Cloud's terms for this model have not been read, so a picked picture's licence line does not claim commercial use. Read them before the pilot posts one |
| DeepSeek and OpenAI image providers | `ai/index.ts` (DeepSeek, through `@ai-sdk/deepseek`) and `ai/openai-images.ts` are written but have never been called with a real key; the image call is tested against a stubbed `fetch` only. Prices in `ai/registry.ts` (USD 0.14 / 0.28 per million for `deepseek-chat`, USD 0.042 a medium `gpt-image-1` picture) were read from search results on 2026-12-17 and sources disagreed on DeepSeek's peak-hour rates. OpenAI picks only three sizes, so 4:5 and 9:16 ask for 1024x1536 and the renderer crops. The output rights of both providers' terms have not been read, so a picked picture's licence line does not claim commercial use. Nepali quality from `deepseek-chat` is untested |
| A Serper key and a live search | `search/serper.ts` is tested against a stubbed `fetch` only; `vitest.config.ts` and the e2e server force `SEARCH_PROVIDER=mock`. No query has been sent to Serper, and the two prices in `ai/registry.ts` (`serper:web`, `serper:places`, each USD 1 per 1,000 queries) are placeholders until they are set from the account's rates |

## Roles in the screens

A 403 from the API carries `need` and `role`; `AccessDenied` (web/src/components/app/access.tsx) shows them wherever `Async`, `MutationError` or the brand scope meets one. `useRole`/`useCan`/`Can`/`WriteScope` read the person's role per brand from `/api/me` and hide or disable writes (Editor: Studio; Approver: Approve and Publish; Owner: settings, channels). A 401 anywhere goes to `/sign-in?next=<path>`. Rate limits key on `X-Real-IP` only (nginx sets it); `X-Forwarded-For` is ignored.

## Sign-in rollout

The public landing page stays at /. The app signs in at /sign-in. Owners manage invitations under People & roles. Account handles password changes, TOTP, backup codes and sessions. Brand roles are Viewer, Editor and Approver. An Owner may approve their own Studio version only after enabling it in that brand’s Approval settings.

1. Keep the existing BETTER_AUTH_SECRET. Record its purpose and rotation procedure in the server secrets inventory. Configure SMTP_URL, MAIL_FROM and PUBLIC_URL=https://pr.xenextech.com. For optional Google sign-in set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET and register https://pr.xenextech.com/api/auth/callback/google. Reload marketing-api with pm2 after configuration.
2. After deployment run pnpm owner:create --email <address> --name <name> in server and follow the emailed one-time link. Development mail goes to server/.outbox. The app does not need BETTER_AUTH_API_KEY. Revoke the exposed dashboard key.
3. Verify sign-in and recovery before removing auth_basic from both the installed site and deploy/vps/pr.xenextech.com.nginx. Run nginx -t before reloading nginx.

## 4. Before the server is exposed to the internet or to a second tenant

- **Extend rate limiting beyond sign-in.** Better Auth shares database rate limits across processes. Model-spending routes still rely on the monthly cap.
- **Real storage credentials.** The dev SeaweedFS accepts any key pair. With `NODE_ENV=production` the API refuses development storage and database values, but the bucket itself must be private; downloads and uploads use 15-minute presigned URLs.
- **Route `/api` on the same hostname** (nginx), as `docs/stack.md` describes; the API sets no CORS headers.
- **Check the shortcuts in section 5** that involve more than one process.

## 5. Known limits and shortcuts

Every comment of the form `shortcut:` in the code.

| File | Stated limit |
|---|---|
| `server/src/storage/index.ts` (`presignUpload`) | A presigned PUT cannot cap the size, so `completeUpload` checks the maximum on the stored object. Move to a presigned POST with `content-length-range` if large rejected uploads cost too much |
| `server/src/ai/estimate.ts` (`pdfPages`) | A PDF that hides its page objects in compressed object streams is estimated at one page per 50 KB. Parse with pdf.js if such estimates prove far off |
| `server/src/domain/research/watch/prompts.ts` | A page longer than 40,000 characters is cut for the model; the quote check still reads the whole text |
| `server/src/domain/brands/index.ts` (`uniqueSlug`) | Two brands created at the same instant with the same name can race to one slug; the unique index answers 409 and a retry succeeds |
| `server/src/domain/knowledge/import/prompt.ts` | One source's text is cut at about 100,000 tokens; split long documents if that bites |
| `server/src/ai/images.ts` (`generateImages`) | An image call that timed out or lost its connection may still have been charged by the provider, and is recorded at zero. Reconcile with the provider's usage, by generation id, if that gap proves real |
| `server/src/domain/knowledge/palette/colour.ts` | Named colours, `lab()`, `lch()` and `color-mix()` are skipped when reading a site's palette, and only the first 4 linked stylesheets are read |
| `server/src/domain/knowledge/import/site.ts` | An inline SVG logo and `og:image` are never logo candidates (no file, or usually a banner photo); a site whose logo is only inline SVG gets none, and the owner uploads it |
| `server/src/domain/sources/fetch.ts` (`politeWait`) | Per-host pacing is per-process memory, so several API processes each keep their own pace. Move it to a DBOS queue rate limit when fetching runs on more than one process |
| `server/src/domain/sources/fetch.ts` (`robotsCache`) | `robots.txt` is cached per process for an hour |
| `server/scripts/e2e-control.ts` | The fetch guard checks addresses, not ports, so every port on 127.0.0.1 opens. Only the throwaway e2e process does this |
| `server/src/domain/research/opportunities.ts` (`scanOpportunities`) | Two scans started at once each pay for a model call. The same title is stored once, the screen disables the button while a scan runs, and the monthly cap holds. Hold one scan per brand in a run table if it happens outside tests |

Approve (S14 of the design canvas, closed 2026-12-17):

- An approval binds to the destination: the publish channel and the exact time are in its hash and on its row. `validApproval(…, destination)` returns nothing for another account or another instant (an approval from before this has no destination and covers none). Rescheduling a job, even within its day, or switching its account, is refused by Publish until the draft is approved for the new destination (withdraw with Reject, then approve again). A moved job that already exists is blocked at send time. The preview picks the account (connected channels of the draft's platform) and the time in the brand's zone; a bulk approval takes one account and one time of day, each item on its own planned day.
- Request changes is its own decision (`changes_requested`), not a rejection: the draft goes back to draft in Studio at the same version, the note is on the decision and in the audit trail, and the item is waiting again once it is marked ready.
- The preview compares the current version with the one before (`GET …/queue/{draftId}/compare`: copy row by row, facts added and removed), the queue shows an Expires chip (the approval's expiry, or what an approval given now would get), and an approval of an older version shows a "void" banner pointing at the current version.
- Not built: a banner for an approval voided by a reschedule or account change (Approve does not read Publish jobs; Publish refuses and says why), and approving an already-approved version again for another destination without withdrawing first.

Studio checks (S10, S14; the claim, alt-text and voice checks of the roadmap):

- Claims in free text (`studio/checks.ts`, `claimsOf`): the caption, call to action, slide and scene text are read for numbers, prices and English words that claim something (superlatives, guarantees, health, finance, credentials). Each claim is backed or not. A word is backed when a fact the draft cites, approved today, holds the same word (folded, whole words); a number or price when a cited fact holds the number. An unbacked word claim is the blocking finding `unbacked_claim` (numbers and prices stay `unverified_number`, so nothing blocks twice). The draft view carries `claims`, and the editor lists them with the sentence and whether a fact backs them. Approve sees the same blocking findings through `approve/studio.ts`, so an approval cannot be given over one.
- Alt text: a slide has `alt`. A slide with a photograph and no alt text is the blocking finding `missing_alt`; a card with no photograph is read out as its own text (`cardAlt`). `POST …/studio/drafts/{id}/alt/suggest` asks the model through `extract` for a suggestion written from the slide text, the asset's name and tags and the picture brief (the model is not shown the photograph); nothing is saved until the owner saves the slide.
- Voice (`studio/advice.ts`): `POST …/studio/drafts/{id}/voice-check` reads the draft against the brand's approved voice facts (not the prohibited words, which are their own check) through `extract` and returns notes. It is advice, never a finding, is not stored, and makes no model call when the brand has no voice rules.
- The editor also shows each caption's length against the channel's limit (blocking over it, as before), and the list of versions with the current and the ready one.
- Not built: Nepali claim words (the lists are English; Nepali copy still gets the number and prohibited-word checks); judging a claim by meaning (the match is the same word, so a fact that says it in other words does not back it, and the owner cites it or rewrites); showing the claims inline in the text boxes (they are listed beside them); a master copy with channel variants and "Regenerate", "Shorter", "Warmer" and "Translate" actions (a draft is one channel, as the plan item is); a brief panel; opening an old version to compare or restore it from Studio (Approve compares two versions); voice notes kept on the version.

Limits the live run of 2026-11-30 found, which no check enforces:

| Where | Limit |
|---|---|
| Hashtags (`studio/generate.ts`, rule 11) | Only the prompt forbids a claim in a hashtag. The free model still wrote `#CollateralFree` with no fact behind it; numbers in hashtags are checked, words are not. The approver has to read them |
| The brand's name and the quality of Nepali (`studio/generate.ts`, rules 7 and 10) | Prompt rules only. The free model wrote weak Nepali (non-words, mixed forms) and once spelt the name in Devanagari; neither is checked |
| `prohibited_word` (`studio/checks.ts`) | It fires only when the copy repeats a prohibited claim word for word. The brand book now writes prohibited claims as whole sentences, so the check rarely fires; the claims still reach the model as voice rules |
| Pause all (`publish_settings.paused`) | While paused nothing is listed or claimed for sending, but scheduling still works. A post whose time passes while paused goes out on resume unless it is then over 24 hours late (then blocked). The spacing rule counts every job that is not cancelled, failed or blocked, across channels; the same draft on several channels is one post |
| An approval's life against the planned day | An approval lasts `maxAgeDays` (14 by default). A post planned for a later day cannot be scheduled until it is approved again; the scheduling form says so, and `/publish/schedulable` still lists the draft as fitting |
| The free model's quota | OpenRouter allows a free model a fixed number of requests a day (50 without credits). A week's plan and its drafts use about 8; the run fails with a plain message when the quota is used up and can be retried after 00:00 UTC |
| Estimates on a model that thinks | An estimate leaves out `thinkingTokens` (the `shortcut:` in `ai/index.ts`) and the live input was about 45% above the estimate. Both models that have a price have no thinking allowance, and the output cap is most of an estimate, so this matters only once a paid thinking model is added |
| A draft made before 2026-11-30 | Its slides have no `factIds`. Saving it unchanged adds an empty list, which makes a new version and sets it back to draft once |

Limits of Research that have no `shortcut:` comment:

| Where | Limit |
|---|---|
| Every estimate (`estimateDiscovery`, the watch run's `estimateRun`, `estimateOpportunities`) | It prices one model attempt per call. `extract` makes a second attempt when the first answer does not match the schema, so a run can cost more than the bound it showed; every attempt checks the monthly cap, so it never costs more than the cap. The estimate also leaves out the JSON schema `extract` adds to each system prompt and the tags around each block (well under 1% of a call) |
| The discovery estimate | With the default model and exchange rate it is about NPR 365 for one keyword and NPR 415 for fifteen (30 profile calls at their largest input and output are most of it). A run usually costs a fraction of that, but it cannot be confirmed while less than the estimate is left of the monthly cap |
| A search query that fails | It is recorded at zero cost. Serper may still have charged a query that timed out on our side after 15 seconds |
| A cancelled run's cost | `cancelRun` stores the sum of the run's cost rows at that moment. A model call still in flight counts at its reserved estimate; the cost ledger (`/costs`) has the settled amount |
| Retrying a discovery run | A retried profile step saves its page and its search-results text again; the first copies stay as unused `sources` rows (nothing is paid twice). A retry of an older run, after a newer run has finished, refreshes `new` candidates from the older run's search results |
| Cancelling a discovery run during its second search round | That round (it runs only after every query failed once) is one step, so it finishes its queries before the run stops |
| One record per business | A business is matched by its site, else its Maps listing, else its folded name. A business with no site that one run finds on Maps and another finds only by name gets two `new` rows; hidden and watched ones are also matched by name, so they are never described again |
| A watched candidate whose competitor is deleted | It stays `watched`: the compare table still says Watching and later runs skip it. Whether it should return to the table is the owner's decision |
| `retryWorkflow` | It forks from the first step that recorded an error. A workflow that throws outside any step would fork after its last step and stay `running`; the discovery and watch workflows throw only inside steps |

## 6. What a deployment must set

Read from `server/.env.example` and `server/src/config.ts`. With `NODE_ENV=production` the API refuses to start while a database URL, an S3 value or the model key is unset or a development value, or `AI_MODEL`, `SEARCH_PROVIDER` or `IMAGE_MODEL` is `mock`.

| Variable | For | Production |
|---|---|---|
| `ADS_CAP_CEILING_NPR` | The most an Owner can set a brand's ad spend cap to, in whole NPR (Paid) | Optional, default 100000; set it to what the business is willing to risk |
| `NODE_ENV` | `production` turns on the refusals above | Must set to `production` |
| `PORT` | The API's port, bound on 127.0.0.1 (default 8000) | Set to the port nginx proxies to |
| `DATABASE_URL` | The app role (`marketing_app`): no `BYPASSRLS`, no update or delete on `audit_events` or `approvals` | Must set; not a development password |
| `DATABASE_ADMIN_URL` | The owner role: `pnpm db:migrate`, test databases | Must set; not a development password |
| `DBOS_SYSTEM_DATABASE_URL` | Where DBOS keeps workflow state | Must set; not a development password |
| `S3_ENDPOINT`, `S3_BUCKET` | The S3-compatible store (SeaweedFS in development) | Must set (unset is refused); the bucket is created at start if missing |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Storage credentials | Must set; `dev` is refused |
| `AI_MODEL` | `mock`, or a model in `ai/registry.ts` (default `anthropic:claude-opus-5-5`) | `mock` is refused |
| `ANTHROPIC_API_KEY` | The provider key | Must set while `AI_MODEL` starts with `anthropic:` |
| `OPENROUTER_API_KEY` | The key for a model named `openrouter:…` | Must set while `AI_MODEL` or `IMAGE_MODEL` starts with `openrouter:` |
| `DEEPSEEK_API_KEY` | The key for `AI_MODEL=deepseek:deepseek-chat` | Must set while `AI_MODEL` starts with `deepseek:`. The price in `ai/registry.ts` is a list price read on 2026-12-17; set it from the account first |
| `OPENAI_API_KEY` | The key for `IMAGE_MODEL=openai:gpt-image-1` | Must set while `IMAGE_MODEL` starts with `openai:` |
| `IMAGE_MODEL` | The image model behind Studio's "Generate pictures", from `imageModels` in `ai/registry.ts` (`openrouter:qwen/qwen-image-3`, or `mock`) | Optional: unset turns picture generation off (the button says so, the routes answer 503). `mock` is refused. Pictures share `AI_MONTHLY_CAP_NPR` |
| `SEARCH_PROVIDER` | `serper` or `mock` (default `serper`) | `serper`; `mock` is refused |
| `SERPER_API_KEY` | Serper.dev key for competitor search | Needed to find competitors; without it starting a search answers 503 (suggesting keywords still works). Before the first live run, set the price of each endpoint in `server/src/ai/registry.ts` (`serper:web`, `serper:places`) from the account's rate: a Maps query may cost more credits than a web query |
| `AI_MONTHLY_CAP_NPR` | The tenant's AI spend cap per calendar month (UTC); default 5000 | Set deliberately |
| `USD_NPR` | The exchange rate used to price calls; default 155.08 | Set to the current rate |
| `TENANT_SLUG` | The one tenant (default `xenextech`); `pnpm seed` creates it | Seed it once with `pnpm seed` |
| `NODE_APP_INSTANCE` | Names this process's DBOS executor | Must be set for each process; see below |
| `RESEARCH_RUN_CAP_NPR` | The most one scheduled competitor check may spend; default 150. Read directly from the environment, not by `config.ts` | Optional |
| `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID` | The Meta app and its Facebook Login for Business configuration | Optional, but all three or none: once any `META_*` is set, production refuses to start without the rest, `PUBLIC_URL` and `SECRETS_KEY`. Unset, the Connect button says "Meta is not set up on this server yet" and the API answers 503 `meta_unavailable` |
| `PUBLIC_URL` | Where the web app is reached. The redirect URI to register in the Meta app is `${PUBLIC_URL}/api/publish/meta/callback` | Needed with the Meta settings |
| `SECRETS_KEY` | Base64 of 32 bytes (see `server/.env.example`). Seals the stored Page tokens | Needed with the Meta settings. Changing it makes every stored token unreadable, so every Meta channel must be reconnected |
| `LOG_LEVEL` | pino level; default `info` | Optional |

**Meta insights (Results).** The same five settings turn on the daily fetch of post numbers; no new variable. The Page token needs the insights permission: add `read_insights` (Facebook Pages) and, for Instagram, `instagram_manage_insights` to the Facebook Login for Business configuration, then reconnect each channel (a channel connected earlier lacks them, and its fetch records "Meta has not granted the insights permission" on the Results screen). Insights are a read, so a failed fetch never duplicates anything. A Page or Instagram account in development mode returns insights for the app's testers only. The metric names are in `server/src/domain/results/meta-source.ts`; the Graph version is the one pinned in `publish/connectors/graph.ts`.
**Inbox.** Comments and messages are read every ten minutes by the `inbox-pull` schedule, which pays nothing; "Sync and classify" on the Inbox screen reads and then classifies new items (one model call per 20, checked against the monthly cap). A reply is one model call when drafted. Add the permissions above to the Meta login configuration and reconnect the channel for them to apply.

**Meta.** Meta fetches media from presigned storage links (valid 15 minutes), so production storage must answer presigned GETs from the internet. Instagram images are converted to JPEG next to the render (`<key>.ig.jpg`). A send waits at most 5 minutes in total for Meta to process a video. The Graph API version is pinned in `server/src/domain/publish/connectors/graph.ts` (`GRAPH_VERSION`).

The owner's rollout steps, outside the code:

1. Create a Meta app (Business type) with Facebook Login for Business and the Instagram Graph API, add the redirect URI above, and add the owner as a tester.
2. Set the settings above. Storage must answer presigned GETs from the internet.
3. Make a Facebook Login for Business configuration with a user access token and the permissions `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `business_management`, `instagram_basic` and `instagram_content_publish`. Its id is `META_CONFIG_ID`.
4. While the app is in development mode, it posts to Pages and accounts of the app's admins and testers. Meta may show those posts only to people with a role on the app: check this with the first test post before the pilot counts on it. Posting for client brands, and public posts if the above holds, needs Live mode: business verification, app review with a screencast of the login flow, a privacy policy URL and a data deletion URL.

**Reconcile caveat.** After a timeout the job goes `unknown` and the connector looks through the account's 25 most recent posts for the same text. A post with the same text made by hand within those 25 counts as found. A timeout or any error is never "not found": a Facebook video shows up only after Meta processes it, so an early miss would send it twice. The owner settles such a job with the resolve-unknown action.

Also needed on the host: `ffmpeg` on the PATH for video drafts (without it a video render fails with `RenderUnavailable`). No migration uses the pgvector extension, though the dev compose file runs the pgvector image.

**Executor IDs.** Production runs the API as more than one process, and DBOS recovers unfinished workflows by executor ID, so two processes must never share one: each would recover, and run again, the workflows the other is running. `executorId()` in `server/src/workflows/index.ts` gives `api-<NODE_APP_INSTANCE>` when the variable is set and `local` when it is not. pm2 sets `NODE_APP_INSTANCE` (0, 1, …) for each cluster instance, so under pm2 cluster mode nothing more is needed; any other way of running two processes must set it by hand. `config.ts` accepts digits only. After lowering the instance count, recover the removed IDs' workflows with `DBOS.recoverWorkflows`. `APPLICATION_VERSION` is fixed at `'1'` so a restarted process recovers its predecessor's runs; bump it only with a deliberate migration of in-flight runs.

Migrations: run `pnpm db:migrate` as the owner role (it applies `src/db/migrations`, creates the app role from the password in `DATABASE_URL`, and applies the grants in `src/db/setup.ts`). Deploy `server/` before `web/` when the API changes (`docs/stack.md`).

## Posts from uploaded media

Studio → New post or Assets → Make a post starts an own draft. Pick up to ten photos or one H.264 MP4 or MOV (300 MB maximum). Both ffprobe and ffmpeg must be installed. Approval and publishing use the uploaded files. Live Meta verification is pending.

## Research briefs

Research confirmation queues a DBOS workflow. Cancel while running discards the answer. A call already sent can still cost money.

## Slide pictures

Plan shot prices a text run for the saved slide. It ranks usable library photos from metadata and suggests up to three. With no photos it skips ranking. Each shot is saved with its draft version and slide number. Saving a new draft version requires a fresh plan. A completed Generate keeps the edited spec for the next refinement. Edit it or refine it with feedback before confirming one image. Generated pictures retain the exact prompt and reference the run containing the edited shot. OpenAI gpt-image-1 uses medium quality. Real provider costs, Nepali output and live Meta delivery still need owner review.
