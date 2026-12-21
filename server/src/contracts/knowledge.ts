// Request and response schemas of /api/brands/{brandId}/knowledge.
import { z } from '@hono/zod-openapi';
import { Competitor } from './brands.ts';
import { Money, orNull } from './common.ts';

const id = z.string();
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/).openapi({ example: '#0f5257' });
const isoTime = z.iso.datetime({ offset: true }).openapi({ example: '2026-12-31T18:15:00Z' });

// ── Catalogue ──────────────────────────────────────────────────────────────

export const SectionKey = z
  .enum(['identity', 'business_model', 'products', 'audience', 'positioning', 'voice', 'visual', 'legal', 'goals'])
  .openapi('SectionKey');
export const SubjectType = z.enum(['brand', 'product', 'segment']).openapi('SubjectType');

export const FieldDef = z
  .object({
    key: z.string(),
    label: z.string(),
    type: z.enum(['text', 'longtext', 'number', 'money', 'enum', 'list', 'url', 'date']),
    multi: z.boolean().openapi({ description: 'Several facts may hold this field for one subject; they never conflict.' }),
    asksExpiry: z.boolean().optional().openapi({ description: 'Ask the owner for an expiry date (prices, offers).' }),
    options: z.array(z.string()).optional().openapi({ description: 'The allowed values of an enum field.' }),
    example: z.string().optional().openapi({ description: 'What a typical value looks like, shown to the owner as a hint.' }),
    question: z.string().optional().openapi({ description: 'The field asked as a plain question, for owners who do not know the term.' }),
    why: z.string().optional().openapi({ description: 'Why Prachaar needs the answer, in one line.' }),
    none: z
      .object({ label: z.string(), value: z.union([z.string(), z.array(z.string())]) })
      .optional()
      .openapi({ description: 'An answer meaning "we have none": a button with this label saves this value as the owner\'s.' }),
    draftable: z.boolean().optional().openapi({ description: 'POST knowledge/drafts can write a first draft of this field.' }),
  })
  .openapi('FieldDef');

export const SectionDef = z
  .object({ key: SectionKey, label: z.string(), subject: SubjectType, fields: z.array(FieldDef) })
  .openapi('SectionDef');

// ── Facts ──────────────────────────────────────────────────────────────────

export const FactStatus = z
  .enum(['approved', 'unverified', 'inferred', 'conflicting', 'expired', 'rejected'])
  .openapi('FactStatus', { description: '`expired` is computed: approved, with expiresAt in the past.' });

export const FactValue = z
  .union([z.string().min(1).max(10_000), z.number(), z.array(z.string().min(1).max(2000)).max(100)])
  .openapi('FactValue', {
    description:
      'text, longtext, url, date (YYYY-MM-DD) and enum fields hold a string; list fields an array of strings; '
      + 'number and money fields a number, or the source\'s own text (such as "रु ४,५००"), which is never parsed.',
  });

export const FactSource = z
  .object({
    id,
    kind: z.enum(['page', 'upload']),
    uri: z.string(),
    meta: z.record(z.string(), z.unknown()).openapi({ description: 'A page has `title`; an upload has `filename` and `pages`.' }),
    downloadUrl: z.string().openapi({ description: 'Short-lived. Anything but a raster image downloads as an attachment.' }),
  })
  .openapi('FactSource');

export const Fact = z
  .object({
    id: id.openapi({ description: 'This version. Approve, edit, reject and resolve each add a version with a new id.' }),
    section: SectionKey,
    subjectType: SubjectType,
    subjectId: z.string().nullable(),
    subjectName: z.string().nullable(),
    field: z.string(),
    fieldLabel: z.string(),
    value: FactValue,
    unit: z.string().nullable().openapi({ description: 'The currency of a money value, the unit of a number.' }),
    language: z.string(),
    status: FactStatus,
    origin: z.enum(['stated', 'inferred', 'owner']).openapi({ description: '`owner`: typed or edited by the owner.' }),
    confidence: z.number().nullable().openapi({ description: "The model's confidence, 0 to 1; null for the owner's input." }),
    source: orNull(FactSource).openapi({
      description: 'Set only when `quote` was found in this source\'s text. Null for inferred facts and owner input.',
    }),
    quote: z.string().nullable().openapi({ description: 'Verbatim from `source`, checked by the server.' }),
    page: z.number().int().nullable().openapi({ description: 'The page of an uploaded PDF the quote is on, as the model gave it.' }),
    warning: z.string().nullable().openapi({ example: 'quote not found in source' }),
    version: z.number().int(),
    supersedesId: z.string().nullable(),
    isCurrent: z.boolean().openapi({ description: 'False for an older version; acting on it answers 409.' }),
    verifiedBy: z.string().nullable(),
    verifiedAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
    importRunId: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi('Fact');

export const FactList = z
  .object({ items: z.array(Fact), next: z.string().nullable().openapi({ description: 'Pass as `cursor` for the next page.' }) })
  .openapi('FactList');

export const FactQuery = z.object({
  section: SectionKey.optional(),
  status: FactStatus.optional(),
  subjectId: z.string().optional(),
  expiring: z.enum(['true']).optional().openapi({ description: 'Only approved facts that end within 30 days.' }),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional().openapi({ description: 'Default 100.' }),
});

const subjectId = z.string().nullable().optional().openapi({
  description: 'Required for products and audience (a subject of that type); absent for the brand\'s own sections.',
});
const unit = z.string().trim().min(1).max(20).nullable().optional();
const expiresAt = isoTime.nullable().optional();

export const FactCreate = z
  .object({
    section: SectionKey,
    subjectId,
    field: z.string().min(1).max(64),
    value: FactValue,
    unit,
    language: z.string().min(2).max(10),
    expiresAt,
  })
  .openapi('FactCreate', { description: "The owner's own value: stored approved, origin owner." });

export const FactPatch = z
  .object({ value: FactValue, unit, expiresAt })
  .openapi('FactPatch', { description: 'Adds an approved version. Omitted unit or expiresAt keep theirs; null clears them.' });

export const FactCounts = z
  .object({
    all: z.number().int(), approved: z.number().int(), unverified: z.number().int(), inferred: z.number().int(), conflicting: z.number().int(),
    rejected: z.number().int(), expired: z.number().int(),
    expiringSoon: z.number().int().openapi({ description: 'Approved facts that end within 30 days.' }),
  })
  .openapi('FactCounts', { description: 'Current facts by state. `approved` leaves out expired facts.' });

export const FactExpire = z.object({ reason: z.string().trim().max(500).optional() }).openapi('FactExpire');
export const FactReverify = z
  .object({
    verifier: z.string().trim().min(1).max(100).openapi({ description: 'Who confirmed that the source is still true.' }),
    confirmed: z.literal(true).openapi({ description: 'Must be true: the verifier has confirmed the source.' }),
    expiresAt: isoTime.openapi({ description: 'The new end date; in the future.' }),
  })
  .openapi('FactReverify');
export const FactChange = z
  .object({
    id: z.string(), at: isoTime, actor: z.string(), action: z.string().openapi({ example: 'fact.reverify' }), reason: z.string().nullable(),
    factId: z.string(), version: z.number().int().nullable(), label: z.string(), value: FactValue.nullable(),
  })
  .openapi('FactChange');

export const FactReject = z.object({ reason: z.string().trim().max(500).optional() }).openapi('FactReject');

export const ApproveBatch = z
  .object({ ids: z.array(z.string()).min(1).max(500) })
  .openapi('ApproveBatch', {
    description: 'Approves quote-checked (`unverified`) facts only. Any other status, or an older version, refuses the whole batch (409).',
  });

export const ConflictResolve = z
  .union([
    z.object({ keepFactId: z.string() }).openapi('ConflictKeep'),
    z
      .object({ section: SectionKey, subjectId, field: z.string().min(1).max(64), value: FactValue, unit, language: z.string().min(2).max(10), expiresAt })
      .openapi('ConflictTypeValue'),
  ])
  .openapi('ConflictResolve', {
    description: 'Keep one fact, or type the right value. Every other current fact on that subject and field is rejected.',
  });

// ── Subjects ───────────────────────────────────────────────────────────────

export const Subject = z
  .object({ id, type: z.enum(['product', 'segment']), name: z.string(), createdAt: z.string() })
  .openapi('Subject');
export const SubjectCreate = z
  .object({ type: z.enum(['product', 'segment']), name: z.string().trim().min(1).max(200) })
  .openapi('SubjectCreate');
export const SubjectQuery = z.object({ type: z.enum(['product', 'segment']).optional() });

// ── Assets ─────────────────────────────────────────────────────────────────

export const AssetKind = z.enum(['logo', 'font', 'photo', 'video', 'other']).openapi('AssetKind', { description: 'video: an MP4 or MOV (H.264). Its source meta carries `video` {seconds, width, height, codec, audioCodec}; a photo of PNG, JPEG or WebP has `image` {width, height}.' });
export const AssetRights = z
  .object({
    owner: z.string().max(200).optional().openapi({ description: 'Creator or owner.' }),
    licence: z.string().max(500).optional().openapi({ description: 'Readiness needs this on every asset.' }),
    territory: z.string().max(200).optional(),
    channels: z.array(z.string().max(60)).max(30).optional(),
    commercialUse: z.boolean().optional(),
    paidUse: z.boolean().optional(),
    term: z.string().max(200).optional(),
    expiresAt: z.string().max(40).optional(),
    attribution: z.string().max(500).optional(),
    modelRelease: z.boolean().optional(),
  })
  .openapi('AssetRights');

const folders = ['brand_kit', 'product', 'campaigns', 'customer_content', 'licensed'] as const;
export const AssetFolder = z.enum(folders).openapi('AssetFolder');
/** A folder or none, built apart from AssetFolder so the named schema stays a plain enum. */
const MaybeFolder = z.enum(folders).nullable();
export const RightsState = z
  .enum(['ok', 'expiring', 'missing', 'no_consent', 'expired'])
  .openapi('RightsState', { description: 'missing, no_consent and expired block every use; expiring still allows it.' });
export const RightsView = z
  .object({
    state: RightsState,
    blocked: z.boolean(),
    reason: z.string().nullable(),
    expiresAt: z.string().nullable(),
    daysLeft: z.number().int().nullable(),
  })
  .openapi('RightsView');
const AssetTags = z.array(z.string().trim().min(1).max(40)).max(20);

export const Asset = z
  .object({
    id,
    sourceId: z.string(),
    kind: AssetKind,
    variant: z.string().nullable().openapi({ example: 'white on transparent' }),
    name: z.string().openapi({ description: 'The library name; the file name when none was given.' }),
    folder: MaybeFolder,
    tags: z.array(z.string()),
    rights: AssetRights,
    /** What the rights record allows today. Studio and Approve judge by this. */
    rightsView: RightsView,
    licensed: z.boolean().openapi({ description: 'True when rights.licence is filled in.' }),
    source: FactSource,
    /** The consent or licence file backing the rights, if one is attached. */
    proof: z.object({ id: z.string(), filename: z.string(), downloadUrl: z.string() }).nullable(),
    posterUrl: z.string().nullable().openapi({ description: "A video's poster frame (JPEG, short-lived URL); null for anything else." }),
    archivedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi('Asset');

export const AssetCreate = z
  .object({
    sourceId: z.string(), kind: AssetKind, variant: z.string().trim().max(200).nullable().optional(), rights: AssetRights.optional(),
    name: z.string().trim().min(1).max(200).optional(), folder: MaybeFolder.optional(), tags: AssetTags.optional(),
  })
  .openapi('AssetCreate', { description: 'Registers a completed upload as an asset.' });
export const AssetUpdate = z
  .object({
    kind: AssetKind.optional(), variant: z.string().trim().max(200).nullable().optional(), rights: AssetRights.optional(),
    name: z.string().trim().min(1).max(200).nullable().optional(), folder: MaybeFolder.optional(), tags: AssetTags.optional(),
  })
  .openapi('AssetUpdate', { description: '`rights` replaces the stored rights.' });
export const AssetProofAttach = z
  .object({ sourceId: z.string() })
  .openapi('AssetProofAttach', { description: 'Attaches a completed upload as the proof. On a photo of people it records the consent.' });

export const AssetLibraryQuery = z.object({
  q: z.string().trim().max(200).optional().openapi({ description: 'Matches name, tags, owner, licence and file name.' }),
  folder: AssetFolder.optional(),
  state: RightsState.optional(),
  archived: z.enum(['no', 'only']).optional().openapi({ description: 'Archived assets are left out unless this is `only`.' }),
});
export const AssetLibrary = z
  .object({
    items: z.array(Asset),
    counts: z
      .object({
        total: z.number().int(),
        archived: z.number().int(),
        byState: z.record(z.string(), z.number().int()),
        byFolder: z.record(z.string(), z.number().int()),
      })
      .openapi({ description: 'Over every live asset of the brand, whatever the filters.' }),
  })
  .openapi('AssetLibrary');

// ── Palette ────────────────────────────────────────────────────────────────

export const PaletteRole = z.enum(['primary', 'secondary', 'accent', 'text', 'background']).openapi('PaletteRole');

export const PaletteColour = z
  .object({
    id,
    hex: z.string().openapi({ example: '#0f5257' }),
    role: orNull(PaletteRole),
    suggestedRole: orNull(PaletteRole).openapi({ description: 'A guess for a colour without a role, filling only roles no colour holds yet. It is not the role until the owner saves it.' }),
    origin: z.enum(['logo', 'site', 'guide', 'owner']),
    share: z.number().nullable().openapi({ description: 'Share of the logo\'s opaque pixels, 0 to 1; null for site and owner colours.' }),
    rgb: z.object({ r: z.number().int(), g: z.number().int(), b: z.number().int() }),
    cmyk: z
      .object({ c: z.number().int(), m: z.number().int(), y: z.number().int(), k: z.number().int() })
      .openapi({ description: 'Percentages from a naive conversion: approximate, label it so.' }),
  })
  .openapi('PaletteColour');

export const Contrast = z
  .object({
    text: z.string(),
    background: z.string(),
    ratio: z.number().openapi({ description: 'WCAG 2 contrast ratio, 2 decimals.' }),
    aa: z.boolean().openapi({ description: 'At least 4.5: body text passes AA.' }),
    aaLarge: z.boolean().openapi({ description: 'At least 3: large text passes AA.' }),
  })
  .openapi('Contrast');

export const Palette = z
  .object({
    colours: z.array(PaletteColour),
    contrasts: z.array(Contrast).openapi({ description: 'Every colour with role text against every colour with role background.' }),
  })
  .openapi('Palette');

export const PaletteUpdate = z
  .object({
    colours: z.array(z.object({ hex, role: orNull(PaletteRole) })).max(32),
  })
  .openapi('PaletteUpdate', {
    description: 'The whole palette: listed colours keep their origin and share and take the given role; new ones are the owner\'s; unlisted ones are removed.',
  });

// ── Imports ────────────────────────────────────────────────────────────────

export const ImportStage = z.enum(['fetch', 'estimate', 'extract', 'verify', 'done']).openapi('ImportStage');

export const ImportCounts = z
  .object({
    pages: z.number().int().openapi({ description: 'Website pages read.' }),
    pagesFailed: z.number().int(),
    files: z.number().int().openapi({ description: 'Uploaded files in the run.' }),
    batches: z.number().int().openapi({ description: 'Model calls planned.' }),
    unverified: z.number().int().openapi({ description: 'Facts whose quote was found in the source.' }),
    inferred: z.number().int(),
    conflicts: z.number().int(),
    unchanged: z.number().int(),
    dropped: z.number().int().openapi({ description: 'Answers for fields not in the catalogue, or with an invalid value.' }),
    colours: z.number().int().openapi({ description: 'Palette colours added.' }),
    logos: z.number().int().openapi({ description: 'Logos found on the website and stored as files for the owner to confirm.' }),
  })
  .openapi('ImportCounts');

export const ImportRun = z
  .object({
    id,
    websiteUrl: z.string().nullable(),
    sourceIds: z.array(z.string()).openapi({ description: 'Every source the run reads: the pages fetched, then the uploads.' }),
    stage: ImportStage,
    state: z.enum(['running', 'awaiting_approval', 'completed', 'failed_retryable', 'failed_final', 'cancelled']),
    error: z.string().nullable().openapi({ example: 'could not read the website' }),
    blocked: z.string().nullable().openapi({ description: 'Set while awaiting approval when the estimate exceeds what is left of the monthly cap; confirm then answers 402.' }),
    estimate: orNull(Money).openapi({ description: 'The most the extraction can cost; set when the run reaches awaiting_approval.' }),
    actual: orNull(Money).openapi({ description: 'What the model calls cost, failed calls included.' }),
    remaining: Money.openapi({ description: "What the tenant may still spend this month, for CostConfirm." }),
    counts: ImportCounts,
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi('ImportRun');

export const ImportCreate = z
  .object({
    websiteUrl: z.url({ protocol: /^https?$/ }).max(2048).nullable().optional(),
    sourceIds: z.array(z.string()).max(50).optional().openapi({ description: 'Completed uploads to read.' }),
  })
  .openapi('ImportCreate', { description: 'A website, uploads, or both. The run fetches, estimates, then waits for confirm.' });

// ── Readiness and brand book ───────────────────────────────────────────────

const FixLink = z.string().openapi({ description: 'App path that fixes it, e.g. /app/b/{brandId}/brand/review?section=products' });

export const ReadinessAsk = z
  .object({
    section: SectionKey,
    fields: z.array(z.string()).min(1).openapi({ description: 'The fields still missing, in the order to ask them.' }),
    subjectId: z.string().nullable().openapi({ description: 'The product or segment to complete; null for the brand, or to create a new one.' }),
    subjectName: z.string().nullable(),
  })
  .openapi('ReadinessAsk', { description: 'What to ask the owner so this criterion passes, answered in place.' });

export const Readiness = z
  .object({
    score: z.number().int().openapi({ description: '0 to 100. Not rescaled: 70 is the most this sprint can reach.' }),
    band: z.enum(['blocked', 'draft_only', 'limited_pilot', 'automation']).openapi({ description: 'Any gate makes it blocked.' }),
    gates: z.array(z.object({ label: z.string(), fixPath: FixLink })).openapi({ description: 'Mandatory blockers; shown above the score.' }),
    stages: z
      .array(
        z.object({
          key: z.enum(['drafting', 'approving', 'publishing']),
          label: z.string(),
          blocked: z.boolean(),
          reasons: z.array(z.object({ label: z.string(), fixPath: FixLink })),
        }),
      )
      .openapi({ description: 'What each stage still needs from the brand, each reason linking to where it is fixed. Computed from the same data as the score.' }),
    dimensions: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        weight: z.number().int(),
        earned: z.number(),
        note: z.string().optional().openapi({ example: 'Set up with Publish' }),
        criteria: z.array(z.object({ label: z.string(), pass: z.boolean(), fixPath: FixLink, ask: orNull(ReadinessAsk) })),
      }),
    ),
  })
  .openapi('Readiness');

export const DraftCreate = z
  .object({ section: SectionKey, field: z.string().min(1).max(100) })
  .openapi('DraftCreate');

export const Draft = z
  .object({
    values: z.array(z.string()).openapi({
      description: 'One item for a single text field; one per value or list item otherwise. Empty when the material holds nothing to draft from.',
    }),
    cost: Money,
  })
  .openapi('Draft', { description: 'A suggestion only: nothing is saved until the owner adds it as a fact.' });

export const BrandBook = z
  .object({
    sections: z.array(z.object({ key: SectionKey, label: z.string(), facts: z.array(Fact) })).openapi({
      description: 'Every catalogue section, in catalogue order, with its current approved, unexpired facts.',
    }),
    palette: Palette,
    assets: z.array(Asset),
    competitors: z.array(Competitor),
    readiness: Readiness,
  })
  .openapi('BrandBook');

// ── Brand template ─────────────────────────────────────────────────────────

const TemplateField = z
  .object({
    label: z.string(),
    type: FieldDef.shape.type,
    several: z.boolean().optional().openapi({ description: 'The field takes several values, one per item of `value`.' }),
    options: z.array(z.string()).optional(),
    example: z.union([z.string(), z.array(z.string())]).optional().openapi({ description: 'Shows the format only; never imported.' }),
    unit: z.string().optional().openapi({ description: 'The currency of a money value.' }),
    value: z.union([z.null(), z.array(z.string())]).openapi({ description: "Where the owner writes the value: null, or [] for a list or a field that takes several." }),
  })
  .openapi('TemplateField');

export const BrandTemplate = z
  .object({
    format: z.literal('prachaar-brand-template'),
    version: z.literal(1),
    about: z.string(),
    brand_book: z
      .record(z.string(), z.object({
        label: z.string(),
        fields: z.record(z.string(), TemplateField).optional(),
        items: z.array(z.object({ name: TemplateField, fields: z.record(z.string(), TemplateField) })).optional(),
      }))
      .openapi({ description: 'Every catalogue section by its key: a brand section has `fields`, products and audience have `items`, one per product or segment.' }),
    colours: z.array(z.object({ role: PaletteRole, example: hex, hex: z.null() })),
  })
  .openapi('BrandTemplate', {
    description: 'The brand book and palette as a file to fill in and upload as a source. An import reads it without the model, and every value waits for review.',
  });

export type FactOut = z.infer<typeof Fact>;
export type BrandTemplateOut = z.infer<typeof BrandTemplate>;
export type FactSourceOut = z.infer<typeof FactSource>;
export type ImportRunOut = z.infer<typeof ImportRun>;
export type AssetOut = z.infer<typeof Asset>;
export type AssetLibraryOut = z.infer<typeof AssetLibrary>;
export type PaletteOut = z.infer<typeof Palette>;
export type ReadinessOut = z.infer<typeof Readiness>;
export type BrandBookOut = z.infer<typeof BrandBook>;


// ── Products with prices, audience segments ───────────────────────────────

export const PriceOffer = z
  .object({
    factId: z.string(),
    value: FactValue,
    unit: z.string().nullable(),
    status: FactStatus,
    origin: z.enum(['stated', 'inferred', 'owner']),
    verifiedBy: z.string().nullable(),
    verifiedAt: z.string().nullable(),
    expiresAt: z.string().nullable().openapi({ description: 'The end of the price\'s validity; null when it has none.' }),
    source: z.object({ id: z.string(), kind: z.enum(['page', 'upload']), uri: z.string(), title: z.string().nullable() }).nullable(),
    quote: z.string().nullable(),
    citable: z.boolean().openapi({ description: 'True only for an approved, unexpired price: the only kind a draft may quote.' }),
  })
  .openapi('PriceOffer');

export const ProductRow = z
  .object({
    id: z.string(),
    name: z.string(),
    sku: z.string().nullable(),
    description: z.string().nullable(),
    state: z.enum(['verified', 'unverified', 'conflict', 'expired', 'unknown']).openapi({
      description: '`unknown`: no price fact at all; the screen shows [ask owner]. `verified`: an approved, unexpired price.',
    }),
    price: orNull(PriceOffer).openapi({ description: 'The approved price, else the one waiting for approval or past its end; null when there is none.' }),
    rivals: z.array(PriceOffer).openapi({ description: 'The conflicting prices, while `state` is conflict.' }),
    claims: z.number().int().openapi({ description: 'Approved claims about the product.' }),
  })
  .openapi('ProductRow');

export const ProductCreate = z
  .object({
    name: z.string().trim().min(1).max(200),
    sku: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().min(1).max(10_000).optional(),
    language: z.string().min(2).max(10),
  })
  .openapi('ProductCreate', { description: 'A product and the owner\'s own name, SKU and description. A price is never part of this: set it with PUT products/{id}/price.' });

export const PriceSet = z
  .object({
    value: z.union([z.string().min(1).max(200), z.number()]),
    unit: z.string().trim().min(1).max(20),
    expiresAt: isoTime.nullable().optional().openapi({ description: 'When the price stops being valid; null for no end.' }),
    language: z.string().min(2).max(10),
  })
  .openapi('PriceSet', { description: 'Approver only. The price becomes an approved fact (origin owner) that drafts may cite.' });

export const Segment = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    pains: z.array(z.string()),
    channels: z.array(z.string()),
    problem: z.string().nullable(),
    desiredOutcome: z.string().nullable(),
    language: z.string().nullable(),
    factIds: z.array(z.string()).openapi({ description: 'The approved facts this segment is made of.' }),
  })
  .openapi('Segment');
export const SegmentList = z
  .object({
    items: z.array(Segment),
    waiting: z.number().int().openapi({ description: 'Segment facts still waiting for approval; they are not in `items`.' }),
  })
  .openapi('SegmentList', { description: 'Approved segments only: a segment without an approved fact is not listed.' });
export type PriceOfferOut = z.infer<typeof PriceOffer>;
export type ProductRowOut = z.infer<typeof ProductRow>;
export type SegmentListOut = z.infer<typeof SegmentList>;
