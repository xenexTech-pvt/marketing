# Generated pictures for Studio slides: design

For the developer who builds it. This extends Studio (module 4, [studio design](2026-11-27-studio-design.md)), whose first build left AI-generated images out. Requirements come from `docs/AI_Marketing_Operating_System_specs.md` §7.3 (V11), §7.7, §7.8 and §7.9. The owner approved the design in conversation on 2026-12-13; the calls marked "designer's call" were made while writing it up and are open to correction.

## 1. Intent

A static or carousel post today is its words on the brand's colours, or its words over a photo the owner uploaded with a licence. A brand without photos of its own gets only text cards. This adds a picture made by an image model behind a slide's words, when the owner asks for one, at a price shown first. Prachaar still draws every word, so Nepali renders correctly and every number is still checked against a fact.

```
Draft made (copy run)  ->  each slide gets a picture brief written by the model (editable)
                                   |
Owner presses "Generate pictures" on a slide -> price and budget left -> confirm
                                   |
Image model makes 3 options (no text, no product, no real people) -> stored, cost recorded
                                   |
Owner picks one -> it becomes a brand asset (AI-generated, licence from the model's terms)
                -> the slide uses it like an uploaded photo -> render -> checks -> ready -> approve
```

## 2. Goals, non-goals, anti-goals

Goals:

- Each slide of a static or carousel draft gets a picture brief from the model when the draft is made; the owner can edit it.
- The owner generates options for one slide at a time, sees the price before anything is spent, and picks one.
- A picked picture is a brand asset: reusable on later posts at no cost, marked AI-generated, with its brief, provider, model and cost recorded.
- The approval screen shows that a post has an AI-generated picture.

Non-goals for this build:

| Left out | Why |
|---|---|
| Pictures for video scenes | A video's cards stay text cards; one thing at a time |
| Editing a picture (inpainting, upscaling) or making one from a reference image such as a product photo | Many models accept reference images, but a product shown wrongly is a hard fail (§7.9); worth its own design |
| Pictures in "Draft all", or on any schedule | Paid generation only for slides the owner picks (§7.8) |
| An automatic check that a picture has no text, logo, screen or face | A vision model could do it at a cost; the owner sees every option before picking and the approver sees the result |
| Providers other than OpenRouter | One endpoint there reaches many image models; another provider is one more adapter file |
| Local diffusion (ComfyUI on a GPU) | `docs/stack.md` keeps it optional until a GPU benchmark justifies it |

Anti-goals (a failure even if the feature works):

- A picture that shows the product, its screens, its logo or its packaging. A generated picture cannot show a real app or product correctly, and the pilot brands are xenextech's own software products.
- A picture of a real or recognisable person, or a face standing in for a customer.
- Words, prices or claims inside a picture, where no check can read them.
- Spending without the owner seeing the price first, or past the monthly cap.

## 3. Approaches

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | The image model makes the picture; the existing templates draw the words over it, through the photo slot the `headline` and `offer` templates already have | The layouts bound what a picture can do, and its quality depends on the model | **Picked** |
| B | The image model makes the whole post, words included | Image models garble text, Devanagari worst; a number inside pixels cannot be checked against a fact; the logo would be redrawn, which the brand rules forbid | Rejected |
| C | Local diffusion on a GPU box | No GPU box exists; `docs/stack.md` defers it until a benchmark justifies it | Rejected for now; the adapter leaves room |

Provider (designer's call): OpenRouter's image endpoint (`POST https://openrouter.ai/api/v1/images`). The server already has an `OPENROUTER_API_KEY` for text, and one endpoint reaches dozens of image models. The first model is `qwen/qwen-image-3`: on 2026-12-13 OpenRouter listed it at USD 0.03 a picture at 1K or 2K, with up to 6 pictures a call, so three options are one call (about NPR 14 at the default exchange rate). Other models it lists at a flat price per picture: Recraft V4.1 at 0.035, Seedream 5.0 Pro at 0.045 and Flux 3 at 0.048 at 1K, one picture a call. Gemini and GPT Image are priced per output token, so their price per picture is not fixed. Changing the model is one setting once its registry entry exists.

## 4. What the owner sees

In the draft editor, under each slide of a static or carousel draft:

```
Slide 2  [Headline] [Subline] [Badge]
Picture brief  [ Morning light over terraced tea gardens, mist in the valley, calm, room at the bottom ]
[Generate pictures]   [Choose a photo]
  Options for this slide (newest first)
  [ img ] [ img ] [ img ]        <- cropped as the slide's first size shows them
  Use this picture   Use this picture   Use this picture
```

- **Picture brief.** Filled in by the model when the draft is made. A draft made before this feature has an empty brief, which the owner writes. Generating needs a brief.
- **Generate pictures.** It opens the existing cost confirmation: how many pictures, their price and what is left of the month's budget. Confirming starts a run, which shows progress like other Studio runs. The options appear under the slide.
- **Use this picture.** It makes the picture a brand asset, then puts it on the slide in the form, exactly as "Choose a photo" does today. Saving makes the new version, and the draft then needs a render, as after any photo change. (Designer's call: the server does not write the version itself, so unsaved edits in the form are never lost.) Earlier options stay listed for that slide and can be picked later at no cost. "Generate pictures" again makes three more, priced again.
- **Choose a photo** lists every picked AI picture with an "AI-generated" tag, so it can go on another slide or post for free.
- **Quote slides** (the `quote` template, used for proof posts) have no Generate button. Their photo is drawn as the avatar of the person quoted, so a generated face would be a fake customer. The editor says so in one line.
- **Not set up.** When the server has no image model set, the button is disabled and says picture generation is not set up on this server.

On the approval screen, a slide with a generated picture shows a non-blocking check: "Slide 2 has an AI-generated picture".

## 5. Rules

**Cost.**

- Each picture's price comes from its model's entry in `ai/registry.ts`. As with search, one input "token" is one picture.
- The estimate is the number of pictures times that price. It is shown before the run starts, and a run that would go past the monthly cap is refused (402).
- Every call to the provider checks the shared monthly cap, under the tenant lock, and writes a cost row that reserves its price. The row is then settled: at the list price when pictures come back, at zero when the call fails. This is the same as `search` in `server/src/search`. The run type is `studio_picture`.
- The provider's own reported cost (`usage.cost`) is stored with each picture, so the registry price can be checked against the bill.
- When the model takes several pictures a call, the run makes one call for all of them. Otherwise it makes one call per picture, each its own step.

**No blind retries.**

- A paid call is never repeated automatically.
- A call that fails or times out fails its run. The owner can retry the run, which asks only for the pictures that have not arrived and is priced again.
- A call that timed out on our side may still have been charged. The status doc lists this limit, as it does for search.

**Every model call goes through `server/src/ai`.**

- The image function lives there, beside `extract` (for example `server/src/ai/images.ts`). It has a mock that tests use, and no test calls a paid provider.
- Update the "Models" rule in `CLAUDE.md` to name it.

**The prompt is built by the server.** It has three parts:

- the slide's brief;
- the brand's approved `photo_style` fact, when there is one;
- fixed rules: no text, letters, numbers, logos, watermarks, signs, screens or user interfaces, and no real or recognisable people (anyone in the picture is small, at a distance or seen from behind). It also asks for calm space where the template puts the words.

Only these go to OpenRouter and the image provider: never the brand's other facts, its customers' data or another brand's data.

**The brief is written by the model in the copy run.**

- Rule 12 of the copy prompt (`studio/generate.ts`) gains a picture brief for each slide of a static or carousel draft. The brief is at most 300 characters and describes a scene, its light and its mood.
- The brief names no product, screen, logo, brand name, text or real person, and makes no claim.
- The brief is never published, so the claim and number checks do not read it. It is cleaned and cut like other model text.

**Rights.**

- Each image model's registry entry carries a licence line, written by whoever adds the model after reading its terms. A model without one cannot be set as the image model.
- When a picture is picked, its asset gets that line as its licence, `commercialUse: true` and no expiry, so the `no_rights` check passes. If the licence is removed later, `no_rights` blocks as it does for any asset.

**Size.**

- A picture is generated at the draft's size that is furthest from square: 4:5 for Instagram, 9:16 for stories and TikTok, 16:9 for YouTube, otherwise 1:1. Each other size of the draft crops from it, as an uploaded photo is cropped today.
- The resolution asked for is set per model in its registry entry (2K for `qwen/qwen-image-3`, which costs the same as 1K).

**What is stored.**

- Every option that comes back is decoded with `sharp` to prove it is an image, then stored under the brand's prefix, `objectKey(tenant, brand, 'asset', uuid, ext)`.
- A response that is not an image counts as a failed picture.

**Disclosure.**

- Each slide whose photo is a generated asset adds a non-blocking check, `ai_picture`. The editor and the approval screen show it.
- The approval already covers every rendered file's checksum. So swapping the picture after approval needs a new approval, with no new code.

## 6. Data

Make the schema changes in `server/src/db/schema/` and generate the migration with `pnpm db:generate`.

| Change | Detail |
|---|---|
| New table `studio_pictures` | Brand-scoped, with `brandPolicies`. Columns: `draft_id`, `slide` (index), `run_id`, `brief` and `prompt` (as sent), `provider`, `model`, `generation_id`, `provider_cost_usd` (nullable), `object_key`, `sha256`, `width`, `height`, `mime`, `asset_id` (null until picked), `created_at` |
| `studio_runs.kind` | Gains `picture`. Targets are `[draftId]`. Its `counts` record which slide it is for, how many pictures it asked for and how many arrived (`slide`, `asked`, `pictures`), so no new column is needed |
| `sources` | No new kind (designer's call, following site logos, which are `upload` sources with `meta.foundOnSite`). A picked picture becomes a ready `upload` source with `trust: owner` and `meta.generated` holding the provider, model, generation id, picture id and run id |
| `assets` | No new column. A picked picture is `kind: photo`, `variant: generated`, made through `createAsset` |
| `StoredSlide` | Gains `picture?: string`, the brief. Editing it is a content edit like any other, so it makes a new version (designer's call: the brief belongs to the slide, and keeping it in the content keeps it in the version history) |
| `ai/registry.ts` | Image model entries: provider, model id, price per picture, the most pictures per call, resolution and licence line |
| Config | `IMAGE_MODEL`: unset turns pictures off, and the routes answer 503 `images_unavailable`. `mock` is for tests and is refused in production. A model named `openrouter:…` needs `OPENROUTER_API_KEY` |

## 7. API

Every route goes in `server/src/isolation.int.test.ts`. Regenerate `server/openapi.json` and `web/src/lib/api/schema.d.ts`.

| Route | Does | Refuses |
|---|---|---|
| `POST /brands/{brandId}/studio/drafts/{id}/pictures/estimate` `{ slide, count? }` | Price and budget left. `count` defaults to 3 and can be 1 to 4 | 404 for another brand's draft; 409 when the slide cannot have one; 503 when not set up |
| `POST /brands/{brandId}/studio/drafts/{id}/pictures` `{ slide, count? }` | Starts a `picture` run (201) | 402 over the cap; 409 for a text post, a video, a quote slide, an empty brief, or a picture run already running for that slide; 503 when not set up |
| `GET /brands/{brandId}/studio/drafts/{id}/pictures` | The draft's options per slide, newest first, with presigned URLs and whether each is in use | 404 |
| `POST /brands/{brandId}/studio/drafts/{id}/pictures/{pictureId}/asset` | Makes the picture an asset (once; asking again returns the same asset) and returns it. The editor then sets the slide's photo as "Choose a photo" does | 404 for a picture of another draft or brand; 409 when that slide no longer exists |
| `GET /brands/{brandId}/studio/templates` (existing) | Gains `pictures: { available, perPicture }`, so the editor can say when generation is not set up and what one picture costs | |

Run state, cancel and retry use the existing `/studio/runs/{id}` routes.

## 8. Acceptance

- A copy run on a static plan item stores a picture brief on its slide. The copy prompt forbids products, screens, logos, text and real people in a brief.
- The estimate for 3 pictures is 3 times the registry price. Starting is refused with 402 over the cap, and with 409 on a quote slide, a text post or an empty brief.
- With the mock provider, a run stores 3 pictures under the brand's prefix and writes its cost rows. It changes nothing on the slide.
- Making a picture an asset creates one asset with `source.meta.generated` and the model's licence line. Asking twice creates no second asset. Saving the slide with it makes a new version and puts a ready draft back to draft, as any photo change does.
- A rendered slide with a generated picture passes `no_rights` and shows the non-blocking `ai_picture` check.
- Brand B cannot list, generate or use brand A's pictures (isolation test).
- With `IMAGE_MODEL` unset, the routes answer 503 and the editor says picture generation is not set up. Production refuses `IMAGE_MODEL=mock`.
- No test calls a paid provider.

## 9. Left to the builder

- The exact wording of the fixed prompt rules, and the composition hint for each template (the `headline` photo fills the slide and fades under the words; the `offer` photo is a framed panel).
- Whether stored options are re-encoded (JPEG or WebP) to save space.
- How OpenRouter's errors map to messages the owner can act on: 402 out of credits, 429 busy, 502 not completed (not charged), and a moderation refusal.
- How the options sit inside the editor's slide panel, following its existing patterns.

## 10. Rollout

- Set `IMAGE_MODEL=openrouter:qwen/qwen-image-3`; the OpenRouter key is already set where the text model uses it. Check the registry price against OpenRouter's model page first.
- Before the pilot, generate options from a few briefs on one brand with two or three models, and keep the one that looks best. That costs a few rupees.
- Update `docs/status.md` (Studio's "left out" row, the deployment settings), `docs/architecture.md` (cost section) and `CLAUDE.md` (the "Models" rule) when this ships.
