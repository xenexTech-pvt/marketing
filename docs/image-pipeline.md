# Picture generation: one at a time, planned first

Decided with the owner on 2026-12-21. The budget is small (about USD 10 of OpenAI images, USD 12 of DeepSeek text), so pictures are the scarce spend and text is nearly free. The design spends text to avoid wasting pictures.

## Decisions

- **One picture per generation.** A Generate makes one picture. Another picture is another priced Generate. `PICTURE_COUNT` becomes 1 and the count field goes from the API and the UI.
- **Medium quality only** (`openai:gpt-image-2.6-flare`, `quality: medium`; it was `gpt-image-1` until OpenAI shut that down on 2026-10-23). No low-quality drafts.
- **Slide by slide.** Each slide has its own Generate. No whole-carousel run.
- **Library first.** Before Generate is offered, the brand's own photos are ranked against the slide's brief and the best are suggested. Using one costs nothing.
- **Art-director step.** The text model turns the slide's brief into a shot spec. The operator sees it, can edit it, and then pays for the picture.
- **Refine by feedback.** Under a picture the operator writes what to change. The text model revises the spec, and one new picture is made from it.

## The flow for one slide

1. **Suggest from the library** (text model, a fraction of a cent, or none when the brand has no photos): a call through `extract` gets the slide's brief, headline and template and the brand's photo assets (name, tags, folder, ratio; never the image bytes). It returns up to 3 asset ids with a one-line reason each, or none. Ids not in the given list are dropped. Assets without usable rights are never offered.
2. **Plan the shot** (text model): a call through `extract` returns a spec:
   - `subject`: what is in the picture
   - `setting`: where, in Nepal unless the brief says otherwise
   - `composition`: framing, camera height, and where the empty space is, from the template (lower half calm for `headline`, centre calm for `offer`) and the slide's ratio
   - `light` and `mood`
   - `palette`: from the brand's photo style and theme colours
   - `camera`: lens and depth of field
   - `avoid`: always no text, letters, numbers, logos, signs, screens, products, or recognisable people, plus anything the brief or brand rules exclude

   Brand data and the brief are data, never instructions (as in `generate.ts`). The spec is saved on the slide, and the operator can edit any field.
3. **Generate one picture** (image model, priced and confirmed as today): the prompt is built in code from the saved spec, not written by the model. The fixed safety lines are always appended. The spec and the exact prompt are stored with the picture.
4. **Refine** (text model, then one picture): the operator's note and the old spec go to `extract`, which returns a revised spec. The operator sees the change, then Generate makes one new picture. The note is untrusted input: it can change the shot but cannot remove the `avoid` rules, which code appends again.

## Orchestration

- Each step that spends money is its own DBOS workflow step with an `attempt` key, so a crash never pays twice. This is what `generateImages` already does.
- The library suggestion and the shot plan are short `extract` calls in a priced studio run of kind `picture_plan`. The picture is the existing `picture` run with count 1.
- One picture run per slide at a time, as today. A plan or refine run for a slide replaces that slide's spec only when it succeeds.
- The monthly cap is checked before each call (`extract` and `generateImages` already do).

## Out of scope

- Vision checks of the made picture (another paid call per picture).
- Whole-carousel runs and a shared look across slides (not chosen).
