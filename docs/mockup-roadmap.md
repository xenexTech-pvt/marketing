# Roadmap against the product walkthrough canvas

Source: the "AI Marketing OS product walkthrough" design canvas (27 screens, S01 to S27, plus flows G1 to G5). Compared with the build on 2026-12-17 by reading the screens as text; the numbered sticky notes were skimmed, not read in full. `docs/status.md` stays the record of what is built. This file is the order to close the gaps.

Rules for every phase: follow `CLAUDE.md` (brand data inside `withBrand`, model calls through `extract` and `generateImages`, publishing only through `validApproval`, migrations generated). Each new screen needs the mockup's ready, loading, empty, error and (once roles exist) denied states, and a Playwright spec. Mockup screens carry numbered notes: read them with the screen and copy the rules into the module's design doc.

## Sign-in and access

S01 and S27 now use invitation-only Better Auth with an Owner per tenant, brand roles and optional TOTP. See the rollout in docs/status.md.

## Progress

Built and merged to the working branch: S25 Cost, S26 Audit, S11 Asset library, S14 approval bound to account and time with Request changes and compare, S13 Pause all, spacing, quiet days and month view, DeepSeek and OpenAI providers. Results and Learn (per-post numbers, roll-ups, accepted learnings; Plan and Studio do not read them yet) are built on `wave2-results`. S07 Research workspace, S23/S24 AI setup, the Inbox (S15), S08 Strategy with the S09 campaign workspace and the Studio claim, alt-text and voice checks are merged too. Still to do in Phase 1: Meta live.

## Implemented locally — posts from uploaded media

The owner wants to post media made outside Prachaar (designs and videos made locally) through the platform, so the path from upload to a live post on Facebook and Instagram is proven before AI content relies on it.

- **Upload:** photos (PNG, JPEG, WebP) and videos (MP4 or MOV, H.264, within Meta's size and length limits) into the Asset library with their rights. Videos are a new asset kind, `video`, checked by their bytes as images are and probed with ffprobe for length, size and codec.
- **Compose:** a new draft kind, `own`, made without a plan item and without a model: pick 1 to 10 photos or one video from the library, write the caption, hashtags and call to action per language, and pick channels. Media go out as uploaded, with no template drawn over them. Platform fit (Instagram needs media, carousel counts, aspect ratios and video length) is checked when the post is saved and again at scheduling, through the existing `fit.ts`.
- **Same rules as every post:** the existing checks run (unverified numbers against approved facts, prohibited words, rights of every asset), the owner approves it on Approve (approval bound to the channel and time), and Publish sends it through `validApproval`, as "Post now" or at a scheduled time, by the Meta connector or the manual channel.
- **Needs from the owner:** a Meta app (the rollout steps in `docs/status.md`, section on Meta) and the `META_*`, `PUBLIC_URL` and `SECRETS_KEY` settings. Until then, the manual channel proves everything except the Meta send.

## Phase 1: close the MVP loop

The MVP is Meta live, live models, Results, Learn and a comment inbox (decided 2026-12-13). Items marked (MVP) come from that scope; the rest are mockup gaps that sit inside the same loop.

| Item | Screen | Work |
|---|---|---|
| Cost and usage | S25 | Web screen on `GET /brands/{id}/costs`: by run, role, model; estimated vs actual; daily series; cap shown on Today. Cap editable with an audit row |
| Audit | S26 | Web screen on `GET /brands/{id}/audit`: filters, date range, export, chain verification result |
| Asset library | S11 | Library screen, upload with rights fields (owner, licence, territory, channels, paid use, term), attach proof, archive. Photo and product assets, not only logo and fonts |
| Approval binding | S14 | Bind destination account and exact scheduled time into the approval hash. Add Request changes, version compare, expiry chip, link from a voided approval to the new version |
| Publish controls | S13 | Month view, Pause all, 60-minute spacing and quiet days, Add a slot |
| Checks | S10, S14 | Check free-text claims against approved facts; alt-text check; voice check |
| Meta live (MVP) | S24 | Run against a real Meta app; show scopes and expiry; per-connection Test |
| Live models (MVP) | S23 | First paid runs on DeepSeek and OpenAI (providers added 2026-12-17); confirm prices; Nepali review |
| Results (MVP) | S20 | Results module: post metrics from Meta, a Results screen, publishing reliability |
| Learn (MVP) | S20, S08 | Results feed the next plan (fatigue index, what worked); Plan reads Results through its index |
| Comment inbox (MVP) | S15 | Meta comments and reply drafts; human-only cases for complaints, legal, privacy, crisis; approval before any reply |
| Research workspace | S07 | Research brief with question and budget cap, findings with confidence, source register, assumptions, turn into campaign brief |
| Strategy | S08 | Objective and KPI tree, positioning, offer and margin floor, budget, plan approval that sends the plan back to draft when the budget changes |

Done when: one post goes brief, draft, check, approve, publish on a real Meta page, its result comes back, and the next week's plan reads it, all on a live model, with cost and audit visible in the product.

## Phase 2: tighten the screens already built

| Screen | Gap |
|---|---|
| S03 Today | Built 2026-12-21: KPI strip, readiness, unresolved external actions, recent activity. Left: per-item cost and owner, campaign health, leads tile (no source) |
| S05 Knowledge | Built 2026-12-21: fact table, filters, used in, re-verify, mark expired, change history. Left: voice rules tab inside this screen, stable fact numbers |
| S09 Campaign | Assets, Timeline, Audience, Approvals and Results tabs, task graph, cost panel with cap enforcement, pause and resume |
| S10 Studio | Built 2026-12-21: master copy with per-channel variants, inline claim highlighting, Regenerate, Shorter, Warmer, Translate (proposals the owner accepts), brief panel. Left: slide and scene variants, a price before a rewrite, version compare and restore in Studio |
| S02, S04 | Built 2026-12-21: wizard, readiness stages (drafting, approving, publishing) with fix links, product and price table with approved-price rule, audience segments. Left: per-brand readiness and role on the brand list, open-unknowns list, segment evidence and funnel stage |
| S06 | Built 2026-12-21: tags per competitor with a filter on the overview, Changed today (observations of the last 24 hours), a required reason when dismissing an opportunity, kept and shown in the Dismissed list. Left: Add competitor and Run pulse from this screen's header, source-stale banner, Contributor-style denied state (the shared one is used), confidence with source counts |
| S20 | Built 2026-12-21: Funnel and revenue, Experiments, Competitors and Cost tabs on Results. Left: Channels, Content and Campaigns tabs as separate tabs (the Overview holds the roll-ups), weekly report and CSV export, reach-by-week chart, hook rate and watch time, ad spend (paid media is not built), CTR/CPL against ad spend |

## Phase 3: platform

Built on `ui-platform` (migration 0013): S21 recurring jobs (cadence, last and next run, per-brand Pause, Resume, Skip next, Run now), Owner Emergency pause all and a dead-letter list; S22 versioned role prompts with roll back and per-role NPR budgets; S23 Owner-editable monthly cap and the key-missing fallback note; S24 secrets vault (names only) and Meta login end date and permissions per channel. Not built from those screens: "New workflow" and the workflow catalogue, Edit cadence, Mark as published / not published from the run panel (that stays in the Calendar), replay of a dead letter after a final failure, prompt diff between versions and test-run of a prompt, privacy tiers T0 to T4, local models, per-task caps, adding a provider, key rotation from the screen (the Owner changes the key on the server and marks it rotated), and OAuth for providers beyond Meta.

Before the API is exposed or a second tenant exists (`docs/status.md` section 4):

1. Sign-in, Account and People & roles implemented locally.
2. Workflows (S21): one list of runs across modules, pause, resume, emergency pause.
3. Models (S23): routing and privacy tiers, per-brand choice. AI roles and prompts as data with versions (S22).
4. Integrations (S24) beyond Meta, secrets vault.

## Phase 4: growth modules

CRM and leads (S16) is built (contacts, consent, score, import and export; see `docs/status.md`). Journeys with consent (S17) is built (email only; see `docs/status.md`). Each needs its own design before code: SEO and GEO (S18), Paid media with spend limits (S19, built 2026-12-21 without a real ad platform: plans, caps, approval, manual launch record, results; see docs/status.md for what is left). Analytics (S20) grows beyond Results here. SEO and GEO (S18) is built (audit, topic plan, GEO check and answer log, briefs to Studio; see `docs/status.md`).

## Decisions the canvas leaves open

DEC-02 pilot brand, DEC-03 language and Nepali scope, DEC-06 social accounts and API access, DEC-08 approval policy, DEC-10 access model, DEC-12 budget authority. Phase 3 item 1 cannot start before DEC-10, and Strategy (S08) budget rules need DEC-12.

## Out of scope on purpose

S12 Video and UGC studio, the Creative Studio and Video/Audio navigation groups, WF-006 and the NPR 300 video cost target.

## Research and Studio follow-up

Briefs run in DBOS and support cancellation while running. Studio plans one slide at a time, suggests usable library photos, supports feedback and asks for confirmation before each image. The owner can approve an uploaded post for the selected time or choose Approve and post now. Publishing windows, spacing and the approval gate apply to both.
