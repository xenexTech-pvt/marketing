# Studio Pictures Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner generates AI pictures for a static or carousel slide, priced first, picks one, and it sits behind the slide's words as a brand asset marked AI-generated.

**Architecture:** A second paid gateway, `server/src/ai/images.ts`, sits beside `extract`. It uses the same monthly cap and cost rows, with an OpenRouter adapter and a mock. Studio gains a `picture` run kind and a `studio_pictures` table for the options. The copy run writes a brief per slide. Picking an option makes it an asset (a source with `meta.generated`, as site logos carry `meta.foundOnSite`). The editor puts the asset on the slide the way "Choose a photo" does. The existing templates draw the words over it.

**Tech Stack:** Hono + zod-openapi, Drizzle on Postgres with RLS, DBOS workflows, sharp, Vitest; Next.js 16 + TanStack Query, Playwright stub specs.

**Spec:** `docs/superpowers/specs/2026-12-13-studio-pictures-design.md`

## Global Constraints

- Node 24 or later, pnpm 12.11.2. Run every command inside `server/` or `web/`.
- Every query on a brand-owned table runs inside `withBrand(brandId, tx => …)`. A new brand-owned table declares `brandPolicies`.
- Migrations are generated: change `server/src/db/schema/`, then `pnpm db:generate`. Never write one by hand, never use `drizzle-kit push`.
- Regenerate, never merge: `server/openapi.json` (`pnpm openapi`), `web/src/lib/api/schema.d.ts` (`pnpm api:types`).
- Every new route needs an entry in `server/src/isolation.int.test.ts`.
- Every model or image call goes through `server/src/ai`. No test calls a paid provider: `vitest.config.ts` forces `IMAGE_MODEL=mock`.
- A brand outside the tenant, or another brand's draft, answers 404 before any 503 or 409.
- Commit messages carry no Claude or AI attribution line.
- UI copy says "picture". Colours come only from theme tokens. Nothing new animates.
- Price of `qwen/qwen-image-3`: USD 0.03 a picture (OpenRouter, 2026-12-13), up to 6 a call, resolution `2K`.
- Picture count: default 3, from 1 to 4. A brief is at most 300 characters.

## Review Focus

- The owner edits a brief and presses Generate before saving. Generating uses the saved brief, so the button is disabled with "Save your changes first" (Task 6 stub test).
- Slides are removed after pictures were made, so a picture's slide index no longer exists. Making it an asset answers 409, never a photo on the wrong slide (Task 4 test).
- The provider returns fewer pictures than asked, or bytes that are not an image. The cost row settles for what came back, the run completes with `pictures < asked`, and a retry asks only for the rest (Task 4 test).
- Generate is clicked twice, or in two tabs. The second start answers 409 while a picture run for that slide is running (Task 4 test).
- The monthly cap runs out mid-run on a one-picture-a-call model. Later calls are refused, the run fails retryably and keeps the pictures already made (Task 4 test).

---

### Task 1: Image gateway in `server/src/ai`

**Files:**
- Create: `server/src/ai/images.ts`, `server/src/ai/images-mock.ts`, `server/src/ai/openrouter-images.ts`
- Modify: `server/src/ai/registry.ts`, `server/src/ai/index.ts` (re-export), `server/src/config.ts`, `server/vitest.config.ts`, `server/.env.example`
- Test: `server/src/ai/openrouter-images.test.ts`, `server/src/ai/images.int.test.ts`, `server/src/config.test.ts`

**Interfaces:**
- Produces:
  - `type ImageModelEntry = { provider: 'openrouter' | 'mock'; modelId: string; maxPerCall: number; resolution?: string; licence: string; costKey: string }`
  - `imageModelEntry(name: string): ImageModelEntry` in `registry.ts`. It throws on an unknown name.
  - `type Ratio` is reused from `server/src/render/index.ts`.
  - `type GeneratedImage = { bytes: Uint8Array; mime: string; generationId: string | null }`
  - `class ImagesUnavailable extends HttpError` (503, `images_unavailable`, `'Picture generation is not set up on this server: set IMAGE_MODEL'`)
  - `imagesReady(): ImageModelEntry` throws `ImagesUnavailable` when `IMAGE_MODEL` is unset, or names an `openrouter:` model without `OPENROUTER_API_KEY`.
  - `picturePrice(count: number): Money`
  - `generateImages(o: { brandId: string; runType: string; runId: string; prompt: string; aspectRatio: Ratio; count: number }): Promise<{ images: GeneratedImage[]; providerCostUsd: string | null; model: string }>`
  - `mockImages` = `{ queue(...r: (GeneratedImage[] | Error)[]): void; calls: { prompt: string; aspectRatio: Ratio; count: number }[]; reset(): void }`. With nothing queued, it answers `count` valid 8×8 PNGs.
  - `openrouterImages(o: { apiKey: string; modelId: string; prompt: string; aspectRatio: Ratio; count: number; resolution?: string }, fetchFn?: typeof fetch): Promise<{ images: GeneratedImage[]; costUsd: string | null }>`

- [ ] **Step 1: Write the failing adapter tests** in `openrouter-images.test.ts`, with a stubbed `fetchFn`, as in `search/serper.test.ts`:
  - `posts model, prompt, n, aspect_ratio and resolution to /api/v1/images`: asserts the URL is `https://openrouter.ai/api/v1/images`, the `Authorization: Bearer k` header, and the body `{ model: 'qwen/qwen-image-3', prompt: 'p', n: 3, aspect_ratio: '4:5', resolution: '2K' }`.
  - `decodes data[].b64_json with its media_type and reads usage.cost`: from `{ data: [{ b64_json: <png>, media_type: 'image/png' }], usage: { cost: 0.09 } }` it returns one image of those bytes and `costUsd: '0.09'`.
  - `maps 402, 429 and 502 to AiError messages the owner can act on`: 402 gives "OpenRouter credits are used up", retryable. 429 gives "busy", retryable. 502 gives "did not finish", retryable. A 400 is not retryable and carries `error.message`.
- [ ] **Step 2: Run** `pnpm exec vitest run src/ai/openrouter-images.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `openrouterImages`.** Use `AbortSignal.timeout(120_000)`, and wrap the provider error with no `cause`, as `callModel` does.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Registry and config.**
  - In `registry.ts`, add these to `models`: `'image:openrouter:qwen/qwen-image-3'` (`inUsdPerM: '30000'`, `outUsdPerM: '0'`), `'image:mock'` and `'image:mock-single'` (the same price). One input "token" is one picture.
  - Add an `imageModels` map keyed by the `IMAGE_MODEL` value: `openrouter:qwen/qwen-image-3` (maxPerCall 6, resolution `2K`), `mock` (maxPerCall 4) and `mock-single` (maxPerCall 1). Each `costKey` is `image:<name>`.
  - Write the qwen `licence` line from what OpenRouter's terms and the model's page on openrouter.ai say about commercial use of outputs. Read them first and quote nothing you have not read.
  - In `config.ts`, add `IMAGE_MODEL: z.string().optional()`. In production, refuse any value starting with `mock`, and require `OPENROUTER_API_KEY` for `openrouter:`.
  - In `vitest.config.ts`, add `IMAGE_MODEL: 'mock'` and `env.IMAGE_MODEL = 'mock'`.
  - In `.env.example`, add `IMAGE_MODEL=` with a one-line comment.
- [ ] **Step 6: Write the failing gateway tests** in `images.int.test.ts`, shaped like `search/search.int.test.ts`:
  - `records one cost row per call, priced per picture`: 3 pictures with `mock` make 1 row, `input_tokens: 3`, `ok: true`, `cost_usd` 0.09.
  - `splits a count over maxPerCall`: 3 with `mock-single` make 3 calls and 3 rows.
  - `refuses over the monthly cap before calling the provider`: `AI_MONTHLY_CAP_NPR='0'` throws `BudgetError`, and `mockImages.calls` stays empty.
  - `settles a failed call at zero`: a queued `Error` leaves a row with `ok: false` and `cost_usd` 0.
  - `settles for the pictures that came back`: a queued answer of 2 images for a count of 3 gives `input_tokens: 2`.
  - `imagesReady throws ImagesUnavailable when IMAGE_MODEL is unset`.
  - In `config.test.ts`, add `production refuses IMAGE_MODEL=mock`.
- [ ] **Step 7: Run** `pnpm exec vitest run src/ai/images.int.test.ts src/config.test.ts`. Expected: FAIL.
- [ ] **Step 8: Implement `generateImages`, `imagesReady`, `picturePrice` and `mockImages`.**
  - Per call: take the tenant advisory lock, check `remainingMonthlyCap`, and reserve a row of `count` pictures at `costKey`. Then call the provider and settle the row: images returned and `ok: true`, or 0 and `ok: false` on a throw. This is `search()` line for line.
  - `providerCostUsd` is the sum of the calls' `costUsd`, or null when none reported one.
- [ ] **Step 9: Run** the tests from Step 7, plus `pnpm typecheck`. Expected: PASS.
- [ ] **Step 10: Commit** `git commit -m "Add the image gateway: OpenRouter images under the monthly cap, with a mock"`.

### Task 2: Data, the `ai_picture` check and the brief on a slide

**Files:**
- Modify: `server/src/db/schema/studio.ts`, `server/src/domain/studio/env.ts`, `server/src/domain/studio/checks.ts`, `server/src/domain/studio/drafts.ts` (pass `generatedAssets` to `checkDraft`), `server/src/contracts/studio.ts`
- Create: the generated migration in `server/src/db/migrations/`
- Test: `server/src/domain/studio/checks.test.ts`, `server/src/domain/studio/schema.int.test.ts`

**Interfaces:**
- Produces:
  - `StoredSlide.picture?: string`
  - `studioRuns.kind` enum `['generate', 'render', 'picture']`
  - `StudioCounts` gains `slide?: number; asked?: number; pictures?: number`
  - Table `studioPictures` with: `draftId`, `slide`, `runId`, `brief`, `prompt`, `provider`, `model`, `generationId` (nullable), `providerCostUsd` (numeric, nullable), `objectKey`, `sha256`, `width`, `height`, `mime`, `assetId` (nullable), `createdAt`. Index `(brand_id, draft_id)`, plus `brandPolicies('studio_pictures')`.
  - `Env.generated: Set<string>`: asset ids whose source has `meta.generated`.
  - The `checkDraft` input gains `generatedAssets: Set<string>`.
  - `Finding['check']` and the contract's `Check` enum gain `'ai_picture'`.
  - `SlideText` gains `picture: z.string().trim().max(300).optional()`, described as "The brief an image model is given for this slide's picture. Never published."

- [ ] **Step 1: Write the failing tests.**
  - In `checks.test.ts`, `ai_picture is advice only, once per slide whose photo is generated`: with a slide whose `photoAssetId` is in both `assetsWithRights` and `generatedAssets`, the findings include `{ check: 'ai_picture', blocking: false, where: 'slide 1', message: 'Slide 1 has an AI-generated picture' }` and no `no_rights`.
  - In `schema.int.test.ts`, `studio_pictures is brand-scoped`: a row inserted for brand A is invisible inside `withBrand(B)`.
- [ ] **Step 2: Run** `pnpm exec vitest run src/domain/studio/checks.test.ts src/domain/studio/schema.int.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the schema, `Env.generated`, the check and the contract fields.** Then run `pnpm db:generate` and read the migration it wrote.
- [ ] **Step 4: Run** those tests, `src/domain/studio/drafts.int.test.ts` and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Store picture options, mark AI-generated slide photos, keep a brief on each slide"`.

### Task 3: The copy run writes a picture brief

**Files:**
- Modify: `server/src/domain/studio/generate.ts`
- Test: `server/src/domain/studio/drafts.int.test.ts`

**Interfaces:**
- Consumes: `StoredSlide.picture` (Task 2)
- Produces: drafts made by the model carry `content.slides[n].picture` when the model gave one.

- [ ] **Step 1: Write the failing test** `stores the model's picture brief on each slide, cut to 300 characters, and tells the model the brief rules`.
  - The queued answer's slides have `picture: 'Tea gardens at dawn'` and one of 400 characters.
  - The stored slides carry them, the second cut to 300.
  - `mockAi.calls[0].system` contains `never name or show a product`.
  - A video draft's scenes get no `picture`.
- [ ] **Step 2: Run** `pnpm exec vitest run src/domain/studio/drafts.int.test.ts -t "picture brief"`. Expected: FAIL.
- [ ] **Step 3: Implement it in `generate.ts`.**
  - `Answer.slides[]` gains `picture: z.string().nullish()`.
  - `buildContent` keeps `optional(s.picture, 300)`.
  - Append to rule 12 of `SYSTEM`, exactly: `For each slide also give picture: a brief of at most 300 characters for a photograph to sit behind the slide's words, saying the scene, its light and its mood. In a brief never name or show a product, an app or a screen, a logo, the brand's name, any text or a real person, and make no claim.`
- [ ] **Step 4: Run** the whole `drafts.int.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Have the copy run write a picture brief for each slide"`.

### Task 4: Picture runs: estimate, generate, list, make an asset

**Files:**
- Create: `server/src/domain/studio/pictures.ts`
- Modify: `server/src/domain/studio/runs.ts` (start and retry the `picture` kind), `server/src/workflows/studio-run.ts` (a `studioPictureWorkflow`), `server/src/domain/knowledge/assets.ts` (`createAsset` accepts a ready `upload` source carrying `meta.generated`; it already does, so add a test), `server/src/domain/studio/index.ts`
- Test: `server/src/domain/studio/pictures.int.test.ts`, `server/src/domain/studio/pictures.test.ts`

**Interfaces:**
- Consumes: `generateImages`, `imagesReady`, `picturePrice`, `imageModelEntry` (Task 1); `studioPictures` and `StudioCounts` (Task 2); `createAsset` (knowledge).
- Produces:
  - `PICTURE_COUNT = { default: 3, min: 1, max: 4 }`
  - `pictureRatio(ratios: Ratio[]): Ratio`: 9:16 if present, else 16:9, else 4:5, else 1:1.
  - `picturePrompt(i: { brief: string; photoStyle?: string; template: 'headline' | 'offer' }): string`
  - `estimatePictures(brandId: string, draftId: string, slide: number, count: number): Promise<Money>`
  - `startPictures(brandId: string, draftId: string, slide: number, count: number, facts: ApprovedFact[]): Promise<{ runId: string }>`
  - `makePictures(brandId: string, runId: string, draftId: string, slide: number, count: number, photoStyle: string | undefined, call: number): Promise<{ made: number }>`, the body of one workflow step.
  - `type PictureView = { id: string; slide: number; width: number; height: number; assetId: string | null; createdAt: Date; objectKey: string }`
  - `listPictures(tx: Tx, brandId: string, draftId: string): Promise<PictureView[]>`, newest first.
  - `pictureAsset(tx: Tx, brandId: string, draftId: string, pictureId: string): Promise<AssetOut>`

- [ ] **Step 1: Write the failing unit tests** in `pictures.test.ts`:
  - `pictureRatio picks the size furthest from square`: `['1:1','4:5']` gives 4:5, `['9:16']` gives 9:16, `['16:9']` gives 16:9, `['1:1']` gives 1:1.
  - `picturePrompt puts the brief, the photo style and the fixed rules together`: the result contains the brief, `Style: Natural daylight`, `no text, letters, numbers, logos`, `No real or recognisable people`. With `headline` it contains `lower half`; with `offer`, `framed panel`.
- [ ] **Step 2: Write the failing integration tests** in `pictures.int.test.ts`, using `studioBrand`, `launchTestWorkflows` and a `wait` helper as in `drafts.int.test.ts`:
  - `estimate is count times the picture price, and start runs the mock and stores the options under the brand prefix`: 3 rows in `studio_pictures`, each `object_key` starting with the brand prefix and decodable by sharp. The run is `completed` with `counts: { slide: 0, asked: 3, pictures: 3 }`. The slide's `photoAssetId` is unchanged.
  - `refuses a text post, a video, a quote slide and an empty brief with 409, and another brand's draft with 404`.
  - `refuses a second start for the same slide while one is running` (409). Hold the first with a `mockImages` answer that waits.
  - `keeps what came back and retries only the rest`: queue 2 images for 3. The run completes with `pictures: 2`. `retryRun` asks for 1, and `counts.pictures` becomes 3.
  - `fails retryably and keeps the pictures made when the cap runs out mid-run`: with `IMAGE_MODEL='mock-single'`, set the cap so that 1 picture fits. The run is `failed_retryable` with 1 picture stored.
  - `pictureAsset makes one asset with the model's licence and a generated source, and reuses it`:
    - The asset is `kind: 'photo'`, `variant: 'generated'`, and `licensed: true`.
    - `source.kind` is `'upload'`, and `source.meta.generated` holds the provider, model, picture id and run id.
    - `source.meta.filename` ends `.png`.
    - Calling it twice returns the same asset id.
  - `pictureAsset answers 409 when the picture's slide no longer exists` (after an edit leaves fewer slides).
  - `answers 503 when IMAGE_MODEL is unset, after the brand check`.
- [ ] **Step 3: Run** `pnpm exec vitest run src/domain/studio/pictures.test.ts src/domain/studio/pictures.int.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement `pictures.ts`, the workflow and the run plumbing.**
  - **Checks before anything is spent.** `assertPicturable` checks in this order: the draft is in this brand (404); its kind is `static` or `carousel` and the slide exists (409); the template is not `quote` (409, "A quote's photo is the person quoted, so it can't be generated"); the saved brief is not empty (409); then `imagesReady()` (503).
  - **Start.** `startPictures` reuses `begin()` from `runs.ts`, with the `picture` kind, `targets: [draftId]`, `counts: { slide, asked: count, pictures: 0 }` and the estimate. Its check refuses a running picture run whose `counts.slide` is the same slide. It reads `photo_style` from `facts` (`field === 'photo_style'`) and passes it to the workflow.
  - **Workflow.** `studioPictureWorkflow(brandId, runId, draftId, slide, count, photoStyle)` runs one `makePictures` step per provider call, `ceil(count / maxPerCall)` of them. A finish step sets the run state through the existing `setRunState`: `completed` when any picture was made, else failed by `isFinal`.
  - **One step.** `makePictures` calls `generateImages` with `runType: 'studio_picture'`. It decodes each image with `sharp().metadata()` and drops one that fails. It stores each with `putObject(objectKey(tenant, brand, 'asset', pictureId, ext))`, inserts the `studio_pictures` row, and adds the count to `counts.pictures`.
  - **Retry.** `retryRun` for `picture` starts the workflow for `asked - pictures`.
  - **Make an asset.** `pictureAsset` inserts a `sources` row: `kind: 'upload'`, `trust: 'owner'`, `uri: generated/<pictureId>`, the picture's key, mime and checksum, and `meta: { status: 'ready', filename: 'AI picture <n>.<ext>', bytes, generated: { provider, model, generationId, pictureId, runId } }`. It then calls `createAsset` with `kind: 'photo'`, `variant: 'generated'` and `rights: { licence: entry.licence, commercialUse: true }`, and sets `asset_id`.
- [ ] **Step 5: Run** the Step 3 tests, `src/domain/studio/*.int.test.ts` and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "Generate picture options for a slide in a priced run and make a picked one an asset"`.

### Task 5: Routes, contracts, isolation, generated files

**Files:**
- Modify: `server/src/domain/studio/routes.ts`, `server/src/contracts/studio.ts`, `server/src/isolation.int.test.ts`, `server/openapi.json` (generated), `web/src/lib/api/schema.d.ts` (generated)
- Test: `server/src/domain/studio/routes.int.test.ts`, `server/src/isolation.int.test.ts`

**Interfaces:**
- Consumes: Task 4's functions.
- Produces these routes (the contract names in brackets):
  - `POST /brands/{brandId}/studio/drafts/{id}/pictures/estimate`: body `PictureRequest { slide: int ≥ 0, count?: int 1–4 }`, returns `StudioEstimate`.
  - `POST /brands/{brandId}/studio/drafts/{id}/pictures`: body `PictureRequest`, returns 201 `StudioRun`. Errors: 402, 404, 409, 503.
  - `GET /brands/{brandId}/studio/drafts/{id}/pictures`: returns `PictureList { pictures: { id, slide, width, height, url, inUse: boolean, assetId: string | null, createdAt }[] }`.
  - `POST /brands/{brandId}/studio/drafts/{id}/pictures/{pictureId}/asset`: returns 200 `Asset`.
  - `StudioRun.kind` gains `'picture'`, and its counts gain `slide`, `asked` and `pictures`.
  - `TemplateList` gains `pictures: { available: boolean; perPicture: StudioMoney | null }`.

- [ ] **Step 1: Write the failing route tests** in `routes.int.test.ts`:
  - `estimate, start, list and asset round trip`: the estimate's `count` is 3. Start answers 201 with kind `picture`. The list has 3 entries with presigned `url`s. The asset answers 200 with `variant: 'generated'`.
  - `templates says whether pictures are available`.
- [ ] **Step 2: Add the isolation entries.**
  - `BODY`: `'POST /api/brands/:brandId/studio/drafts/:id/pictures/estimate': { slide: 0 }` and the same body for `…/pictures`.
  - `KIND`: `pictures: 'picture'`.
  - Seeding: a `studio_pictures` row for the seeded draft, beside the `studio_versions` insert, as `ids.picture`.
- [ ] **Step 3: Run** `pnpm exec vitest run src/domain/studio/routes.int.test.ts src/isolation.int.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement the routes and contract schemas.** Presign each picture's key in the route only after `underPrefix(brandPrefix(...), key)` holds.
- [ ] **Step 5: Regenerate** with `pnpm openapi` in `server/`, then `pnpm api:types` in `web/`. Run the Step 3 tests, `pnpm openapi:check` and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "Expose picture estimate, run, list and asset routes"`.

### Task 6: The editor: brief, Generate, options, use

**Files:**
- Create: `web/src/components/studio/pictures.tsx`
- Modify: `web/src/components/studio/editor.tsx`, `web/src/components/studio/lib.tsx`
- Test: `web/e2e/studio.stub.spec.ts`

**Interfaces:**
- Consumes: the Task 5 routes, through `api` from `@/lib/api/client`.
- Produces:
  - `usePictures(b: string, draftId: string)`
  - `CHECK_LABEL.ai_picture = 'AI-generated picture'`
  - `SlidePictures({ brandId, draftId, slide, template, brief, dirty, pictures, onUse }: { …; pictures: Schemas['StudioTemplateList']['pictures']; onUse: (assetId: string) => void })`

- [ ] **Step 1: Write the failing stub tests.** Add stub routes for the four paths, plus `pictures` in the templates answer. Then:
  - `generates pictures for a slide: price first, then options, and the chosen one goes in the form`:
    - Fill the "Picture brief" for slide 1 and save. Press "Generate pictures".
    - "Confirm the cost" shows the estimate. Confirm. The run finishes and three options appear.
    - "Use this picture" on the second makes the form dirty, and "Photo for slide 1" names `AI picture 2.png`.
    - The PATCH on save carries that `photoAssetId`.
  - `Generate waits for a saved brief`: after typing in the brief, the button is disabled and the text says "Save your changes first".
  - `a quote slide offers no Generate and says why`.
  - `says when picture generation is not set up`: with `pictures.available: false`, the button is disabled with that sentence.
  - `the photo picker tags an AI-generated asset`.
- [ ] **Step 2: Run** `pnpm exec playwright test e2e/studio.stub.spec.ts` in `web/`. Expected: FAIL.
- [ ] **Step 3: Implement the editor changes.**
  - **Brief.** A "Picture brief" `Area` sits under each slide's badge, written in the first language.
  - **SlidePictures.** It sits under `PhotoPick`. It uses `CostConfirm` with "Making 3 pictures for slide N", and `RunProgress` labelled "Making pictures". It invalidates the pictures and assets queries when the run settles. Its options grid uses `aspect-ratio` from the picture's width and height, with alt text "Option N for slide M". "Use this picture" calls the asset route, then `onUse`. `EditForm` sets `photoAssetId` exactly as `PhotoPick.onChange` does.
  - **Photo picker.** `PhotoPick` shows "AI-generated" when `a.source.meta.generated`.
- [ ] **Step 4: Run** the stub spec, `e2e/a11y.stub.spec.ts`, `pnpm exec tsc --noEmit` and `pnpm build`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Generate and pick slide pictures in the draft editor"`.

### Task 7: Docs

**Files:**
- Modify: `docs/status.md`, `docs/architecture.md`, `CLAUDE.md`

- [ ] **Step 1: Write the doc changes.**
  - **`status.md`.** Rewrite Studio's "AI-generated images" row: pictures for slides are built, while video pictures, edits and reference images are not. Add `IMAGE_MODEL` to section 6. Add two limits to section 5: a timed-out image call may have been charged but is recorded at zero, and a paid step is not repeated automatically.
  - **`architecture.md`.** Add a line on the image gateway to "How cost is controlled".
  - **`CLAUDE.md`.** Change the "Models" rule to "every model call goes through `extract`, and every image call through `generateImages`, in `server/src/ai`".
- [ ] **Step 2: Verify** with `pnpm test` and `pnpm typecheck` in `server/`, and `pnpm exec tsc --noEmit` in `web/`. Expected: PASS.
- [ ] **Step 3: Commit** `git commit -m "Document picture generation"`.
