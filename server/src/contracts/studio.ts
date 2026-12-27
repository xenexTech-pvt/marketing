// Request and response schemas of /api/brands/{brandId}/studio/…
import { z } from '@hono/zod-openapi';
import { namedMoney, orNull } from './common.ts';
import { channels, formats } from '../domain/plan/enums.ts';
import { YOUTUBE_TITLE_MAX } from '../platforms/options.ts';
import { draftKinds, ratios, templates } from '../db/schema/studio.ts';

const iso = z.string().openapi({ example: '2026-11-27T06:00:00.000Z', description: 'ISO 8601 timestamp' });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).openapi({ example: '2026-11-29', description: 'A calendar date, YYYY-MM-DD' });
const StudioMoney = namedMoney('StudioMoney');

export const Kind = z.enum(draftKinds).openapi('StudioKind', { description: 'post: copy only. static: one image. carousel: 2 to 10 slides. video: a script and a rendered video. own: the owner\'s own photos or one video, posted as uploaded; no plan item, no model.' });
export const Ratio = z.enum(ratios).openapi('StudioRatio');
export const Template = z.enum(templates).openapi('StudioTemplate');
export const DraftStatus = z.enum(['draft', 'ready']).openapi('StudioDraftStatus');

// ---------- content
export const Sentence = z
  .object({
    text: z.string().trim().min(1).max(1000),
    claim: z.boolean().openapi({ description: 'A claim is kept only while it cites at least one approved fact.' }),
    factIds: z.array(z.string()).max(20).default([]),
  })
  .openapi('StudioSentence');
export const Copy = z
  .object({
    language: z.string().trim().min(1).max(10).openapi({ description: 'One of the brand languages.' }),
    sentences: z.array(Sentence).max(30).openapi({ description: 'The caption is these joined with spaces.' }),
    hashtags: z.array(z.string().trim().min(1).max(60)).max(30).default([]).openapi({ description: 'Without the leading #.' }),
    cta: z.string().trim().max(300).default(''),
  })
  .openapi('StudioCopy');
export const Variant = Copy.extend({ channel: z.enum(channels).openapi({ description: 'A channel of the draft. The variant replaces the master copy of its language when the draft goes there.' }) })
  .openapi('StudioVariant', { description: 'A copy written for one channel, under that channel\'s limits. At most one per channel and language.' });
// A slide or scene is judged as a whole by a sentence's rule. Absent on cards stored before they were recorded.
const cardBacking = {
  claim: z.boolean().optional().openapi({ description: 'As on a sentence: a card marked claim is kept only while it cites at least one approved fact.' }),
  factIds: z.array(z.string()).max(20).optional(),
};
export const SlideText = z
  .object({
    headline: z.string().trim().min(1).max(600),
    subline: z.string().trim().max(600).optional(),
    badge: z.string().trim().max(100).optional(),
    photoAssetId: z.string().optional().openapi({ description: 'An asset of this brand with a licence recorded; any other id is refused with 404.' }),
    alt: z.string().trim().max(500).optional().openapi({ description: 'Alt text of the photograph. A slide with a photograph and no alt text blocks Ready. A card with no photograph is read out as its own text.' }),
    picture: z.string().trim().max(300).optional().openapi({ description: "The brief an image model is given for this slide's picture. Never published." }),
    ...cardBacking,
  })
  .openapi('StudioSlideText');
export const Scene = z
  .object({
    onScreenText: z.string().trim().min(1).max(600), voiceover: z.string().trim().max(1000), shot: z.string().trim().max(500),
    seconds: z.number().min(1).max(15),
    ...cardBacking,
  })
  .openapi('StudioScene', { description: 'Each scene becomes one card of the video. There is no voice: voiceover is script text only.' });
export const OwnMedia = z
  .object({ assetId: z.string(), alt: z.string().trim().max(500).optional().openapi({ description: 'Alt text of a photo: what a screen reader says for it. Optional; a photo without it gets a finding that does not block. A video has none.' }) })
  .openapi('StudioOwnMedia');
export const PostOptions = z
  .object({
    youtube: z.object({
      title: z.string().trim().min(1).max(YOUTUBE_TITLE_MAX).regex(/^[^<>]*$/, 'A YouTube title cannot hold < or >'),
      visibility: z.enum(['public', 'unlisted', 'private']),
      madeForKids: z.boolean().openapi({ description: 'The person\'s own answer to YouTube\'s "made for kids" question.' }),
    }),
    tiktok: z.object({
      comments: z.boolean(), duet: z.boolean(), stitch: z.boolean(),
      ownBrand: z.boolean().openapi({ description: 'It promotes the brand itself: TikTok labels it "Promotional content".' }),
      paidPartnership: z.boolean().openapi({ description: 'It promotes someone else for payment: TikTok labels it "Paid partnership".' }),
    }),
  })
  .partial()
  .openapi('StudioPostOptions', { description: 'What the person chose for one platform. Part of the post, so the approval covers it.' });
export const Content = z
  .object({
    copies: z.array(Copy), slides: z.array(SlideText).openapi({ description: 'static and carousel drafts. Empty for others.' }),
    scenes: z.array(Scene).openapi({ description: 'video drafts. Empty for others.' }), template: Template, ratios: z.array(Ratio),
    media: z.array(OwnMedia).optional().openapi({ description: 'own drafts: the library assets posted, in order.' }),
    channels: z.array(z.enum(channels)).optional().openapi({ description: 'own drafts: the platforms picked.' }),
    variants: z.array(Variant).optional().openapi({ description: 'Per-channel variants of the master copies.' }),
    options: PostOptions.optional().openapi({ description: 'own drafts: the choices made for one platform.' }),
  })
  .openapi('StudioContent');
export const ContentPatch = z
  .object({
    copies: z.array(Copy).max(10).openapi({ description: 'Replaces the copy of each language listed; languages not listed are kept.' }),
    slides: z.array(SlideText.extend({
      from: z.number().int().min(0).optional().openapi({ description: "The slide's index in baseVersion, so its picture options follow it when slides are removed. Leave out for a new slide. Not stored." }),
    })).max(10),
    scenes: z.array(Scene).max(10), template: Template, ratios: z.array(Ratio).min(1).max(4),
    media: z.array(OwnMedia).max(10).optional().openapi({ description: 'own drafts only: replaces the media and their order. One video, or 1 to 10 photos.' }),
    channels: z.array(z.enum(channels)).min(1).max(10).optional().openapi({ description: 'own drafts only: replaces the platforms.' }),
    options: PostOptions.optional().openapi({ description: 'own drafts only: replaces every platform choice.' }),
    variants: z.array(Variant).max(30).optional().openapi({ description: 'Replaces the whole set of per-channel variants (an empty list removes them). Each channel must be one of the draft\'s channels.' }),
    baseVersion: z.number().int().optional().openapi({ description: 'The version the editor started from; a different current version answers 409 so an edit never overwrites a newer one.' }),
  })
  .partial()
  .openapi('StudioContentPatch', {
    description: 'Every change makes a new version (origin owner), clears the renders of the new version and sets a ready draft back to draft. Claims citing no approved fact move to leftOut.',
  });

// ---------- facts, checks, renders
export const FactRef = z
  .object({ id: z.string(), section: z.string(), subjectName: z.string().nullable(), field: z.string(), value: z.unknown(), unit: z.string().nullable(), expiresAt: z.string().nullable().optional() })
  .openapi('StudioFactRef', { description: 'An approved fact that the draft cites. A cited id missing from the list is not approved today.' });
export const LeftOut = z
  .object({
    language: z.string(), text: z.string(),
    reason: z.string().openapi({ description: '"no approved fact" for a claim that cited nothing; "the fact it cites is not one of the approved facts" for one whose every cited id is unknown.' }),
    where: z.string().optional().openapi({ description: 'The slide or scene it was, such as "slide 2"; absent for a caption sentence.' }),
  })
  .openapi('StudioLeftOut');
export const Check = z
  .enum(['unverified_number', 'prohibited_word', 'too_long', 'missing_cta', 'expired_fact', 'no_rights', 'text_overflow', 'not_rendered', 'low_contrast', 'many_hashtags', 'ai_picture', 'unbacked_claim', 'missing_alt', 'platform_fit'])
  .openapi('StudioCheck');
export const Finding = z
  .object({ check: Check, blocking: z.boolean(), where: z.string().openapi({ example: 'caption en' }), message: z.string() })
  .openapi('StudioFinding');
export const Claim = z
  .object({
    where: z.string().openapi({ example: 'caption en' }),
    kind: z.enum(['number', 'price', 'superlative', 'guarantee', 'health', 'finance', 'credential']),
    text: z.string().openapi({ description: 'The words (or the number) that make it a claim.' }),
    sentence: z.string().openapi({ description: 'The sentence they are in.' }),
    backed: z.boolean().openapi({ description: 'A cited fact that is approved today holds the same word or number. An unbacked word claim blocks Ready.' }),
    factId: z.string().nullable(),
  })
  .openapi('StudioClaim');
export const Render = z
  .object({
    ratio: Ratio, width: z.number().int(), height: z.number().int(), overflow: z.boolean(),
    index: z.number().int().openapi({ description: 'The slide or scene number, from 0. A video is index 0.' }),
    type: z.enum(['image', 'video']), url: z.string().openapi({ description: 'Presigned download URL, valid for about 15 minutes. Images open inline; a video is an attachment.' }),
  })
  .openapi('StudioRender');

// ---------- runs
export const RunState = z.enum(['running', 'awaiting_approval', 'completed', 'failed_retryable', 'failed_final', 'cancelled']).openapi('StudioRunState');
export const StudioRun = z
  .object({
    id: z.string(), kind: z.enum(['generate', 'render', 'picture', 'picture_plan']), targets: z.array(z.string()).openapi({ description: 'Plan item ids (generate), or the draft id (render, picture).' }),
    state: RunState,
    error: z.string().nullable().openapi({ description: 'On a failed run its reason. A completed render run can carry a plain note, such as the video engine being unavailable while the images were kept.' }),
    startedAt: iso.nullable(), finishedAt: iso.nullable(), estimate: orNull(StudioMoney), actual: orNull(StudioMoney),
    counts: z
      .object({
        drafted: z.number().int().optional(), failed: z.number().int().optional(), rendered: z.number().int().optional(),
        failures: z.array(z.object({ planItemId: z.string(), message: z.string() })).optional().openapi({ description: 'Items whose model call failed; retry redoes only these.' }),
        missingLanguages: z.array(z.object({ planItemId: z.string(), languages: z.array(z.string()) })).optional().openapi({ description: 'Brand languages the model returned no copy for; the draft is still stored.' }),
        slide: z.number().int().optional().openapi({ description: 'A picture run: the slide, from 0, the pictures are for.' }),
        asked: z.number().int().optional().openapi({ description: 'A picture run: how many pictures were asked for.' }),
        pictures: z.number().int().optional().openapi({ description: 'A picture run: how many arrived. Retry asks for the rest.' }),
      })
      .openapi('StudioRunCounts'),
    createdAt: iso,
  })
  .openapi('StudioRun');
export const Estimate = z
  .object({ estimate: StudioMoney, remaining: StudioMoney.openapi({ description: 'What the tenant may still spend this month.' }), count: z.number().int() })
  .openapi('StudioEstimate', { description: 'The most the copy for these items can cost. Show it before starting. Rendering costs NPR 0.' });

// ---------- overview
export const PlanItemRef = z
  .object({
    id: z.string(), day, channel: z.enum(channels), format: orNull(z.enum(formats)), idea: z.string(), cta: z.string(),
    kind: Kind.openapi({ description: 'The kind of draft this item gets.' }),
  })
  .openapi('StudioPlanItem');
export const DraftCard = z
  .object({
    id: z.string(), kind: Kind, status: DraftStatus, currentVersion: z.number().int(),
    blockingCount: z.number().int().openapi({ description: 'Blocking findings today; a draft with 0 can be marked ready.' }),
    thumbnailUrl: z.string().nullable().openapi({ description: 'First rendered image, or null before the first render.' }),
  })
  .openapi('StudioDraftCard');
export const OwnCard = DraftCard.extend({
  channels: z.array(z.string()), excerpt: z.string().openapi({ description: "The first language's caption, cut to a line." }),
  mediaCount: z.number().int(), hasVideo: z.boolean(), createdAt: iso,
}).openapi('StudioOwnCard');
export const OverviewItem = z.object({ item: PlanItemRef, draft: orNull(DraftCard).openapi({ description: 'null until drafted.' }) }).openapi('StudioOverviewItem');
export const OverviewQuery = z.object({
  weekStart: day.optional().openapi({ description: 'The first day of a brand week. Default: the current week. Another day answers 400.' }),
});
export const Overview = z
  .object({
    weekStart: day,
    planApproved: z.boolean().openapi({ description: 'False when the week has no approved plan: items is then empty and the screen links to the Plan calendar.' }),
    items: z.array(OverviewItem).openapi({ description: 'The approved plan items, by day then position.' }),
    own: z.array(OwnCard).openapi({ description: "The brand's own posts (photos or a video made outside Prachaar), newest first. They belong to no week." }),
    ready: z.object({ facts: z.boolean().openapi({ description: 'The brand has an approved fact. Drafting needs it.' }) }).openapi('StudioReady'),
    latestRun: orNull(StudioRun).openapi({ description: 'The newest generate run that touched one of these items, so a screen can resume RunProgress.' }),
    monthCost: StudioMoney.openapi({ description: "This month's (UTC) AI spend on Studio." }),
  })
  .openapi('StudioOverview');

// ---------- drafts
export const OwnCopy = z
  .object({
    language: z.string().trim().min(1).max(10).openapi({ description: 'One of the brand languages.' }),
    caption: z.string().max(6000).default(''),
    hashtags: z.array(z.string().trim().min(1).max(60)).max(30).default([]).openapi({ description: 'Without the leading #.' }),
    cta: z.string().trim().max(300).default(''),
    factIds: z.array(z.string()).max(20).default([]).openapi({ description: 'Approved facts the caption relies on: a number or claim in it passes its check only if one of them says it.' }),
  })
  .openapi('StudioOwnCopy');
export const OwnCreate = z
  .object({
    media: z.array(OwnMedia).min(1).max(10).openapi({ description: 'Library assets: 1 to 10 photos (PNG, JPEG, WebP) or exactly one video (MP4, MOV). Each must have usable rights.' }),
    channels: z.array(z.enum(channels)).min(1).max(10),
    copies: z.array(OwnCopy).min(1).max(10),
    options: PostOptions.optional(),
  })
  .openapi('StudioOwnCreate', { description: 'Makes a draft of kind `own` with no plan item and no model call. The media go out as uploaded.' });
export const DraftCreate = z
  .object({ planItemIds: z.array(z.string()).min(1).max(50) })
  .openapi('StudioDraftCreate', { description: 'Items of this brand whose week is approved and that have no draft yet. Another brand, an unapproved week or an item that already has a draft is refused (404, 409).' });
export const DraftView = z
  .object({
    draft: z.object({
      id: z.string(), planItemId: z.string().nullable().openapi({ description: 'null for an own post.' }), kind: Kind, status: DraftStatus, currentVersion: z.number().int(),
      readyVersion: z.number().int().nullable(), readyAt: iso.nullable(), createdAt: iso,
    }),
    version: z.object({ version: z.number().int(), origin: z.enum(['model', 'owner']), createdAt: iso }),
    versions: z.array(z.object({ version: z.number().int(), origin: z.enum(['model', 'owner']), createdAt: iso })).openapi({ description: 'Newest first.' }),
    planItem: orNull(PlanItemRef).openapi({ description: 'null when the plan item was deleted; the draft stays readable.' }),
    planApproved: z.boolean().openapi({ description: 'False when the item was deleted or its week went back to draft: the draft is stale, readable, and cannot be regenerated.' }),
    weekStart: orNull(day).openapi({ description: "The first day of the plan item's week, so a screen can link back to it; null when the item was deleted." }),
    channel: z.string(), channels: z.array(z.string()).openapi({ description: 'The platforms the draft may go to: its plan item\'s channel, or an own post\'s picks.' }),
    languages: z.array(z.string()).openapi({ description: 'The brand languages.' }),
    missingLanguages: z.array(z.string()).openapi({ description: 'Brand languages with no copy in this version.' }),
    content: Content,
    leftOut: z.array(LeftOut).openapi({ description: 'Claims removed for lack of an approved fact.' }),
    facts: z.array(FactRef), findings: z.array(Finding).openapi({ description: 'Blocking first. Computed on every read against today\'s facts and rights.' }),
    claims: z.array(Claim).openapi({ description: 'Every claim found in the caption, call to action, slide and scene text, each backed or not.' }),
    captionLimit: z.number().int().nullable().openapi({ description: "The channel's caption limit in characters; null when it has none." }),
    limits: z.array(z.object({ channel: z.string(), captionLimit: z.number().int().nullable(), hashtagLimit: z.number().int().nullable() })).openapi({ description: "Each channel the draft may go to with its own limits, from Publish's capabilities." }),
    brief: z.object({
      item: z.object({ idea: z.string(), cta: z.string(), day: z.string(), channel: z.string(), format: z.string().nullable(), pillar: z.string().nullable(), funnel: z.string().nullable(), intent: z.string().nullable() }),
      campaign: z.object({ id: z.string(), name: z.string(), objective: z.string().nullable() }).nullable(),
      brief: z.object({
        version: z.number().int(), status: z.enum(['approved', 'draft']),
        sections: z.array(z.object({ section: z.string(), statements: z.array(z.object({ text: z.string(), factIds: z.array(z.string()) })) })),
      }).nullable(),
    }).nullable().openapi({ description: 'What the draft came from: its plan item and the campaign brief (the approved one, else the newest draft). null for an own post.' }),
    blockingCount: z.number().int(), renders: z.array(Render).openapi({ description: 'Of the current version only.' }),
    canMarkReady: z.boolean(), cannotMarkReadyReason: z.string().nullable(),
    latestRun: orNull(StudioRun).openapi({ description: 'The newest run of this draft (its generate run or a render run).' }),
  })
  .openapi('StudioDraftView');

export const TemplateList = z
  .object({
    templates: z.array(z.object({ name: Template, label: z.string(), description: z.string() })),
    ratios: z.array(z.object({ ratio: Ratio, width: z.number().int(), height: z.number().int(), label: z.string() })),
    pictures: z
      .object({ available: z.boolean(), perPicture: orNull(StudioMoney) })
      .openapi({ description: 'Whether this server can generate pictures (IMAGE_MODEL is set), and the price of one.' }),
  })
  .openapi('StudioTemplateList');

// ---------- pictures
const field=z.string().trim().min(1).max(600);
export const Shot=z.object({subject:field,setting:field,composition:field,light:field,mood:field,palette:field,camera:field,avoid:field}).openapi('ShotSpec');
export const Suggestions=z.object({suggestions:z.array(z.object({assetId:z.string(),reason:field})).max(3)});
export const PictureRequest = z
  .object({
    slide: z.number().int().min(0).openapi({ description: 'The slide, from 0. Its saved picture brief is what the model is given.' }),
    plan:z.boolean().optional(), shot:Shot.optional(), feedback:z.string().trim().max(1000).optional(),
  })
  .strict().openapi('StudioPictureRequest');
export const PictureList = z
  .object({
    plans:z.array(Suggestions.extend({slide:z.number(),shot:Shot})),
    pictures: z.array(z.object({
      id: z.string(), slide: z.number().int().nullable().openapi({ description: 'The slide, from 0, in the current version; null when the slide it was made for is gone.' }), width: z.number().int(), height: z.number().int(),
      url: z.string().openapi({ description: 'A presigned download URL.' }),
      assetId: z.string().nullable().openapi({ description: 'The asset made from it when it was picked.' }),
      inUse: z.boolean().openapi({ description: "True when the draft's current version shows it on a slide." }),
      createdAt: iso,
    })).openapi({ description: 'Newest first.' }),
  })
  .openapi('StudioPictureList');

// ---------- advice (model checks that never block)
export const AltSuggestRequest = z.object({ slide: z.number().int().min(0).openapi({ description: 'The slide, from 0. It must have a photograph.' }) }).openapi('StudioAltRequest');
export const AltSuggestion = z
  .object({ alt: z.string(), cost: StudioMoney })
  .openapi('StudioAltSuggestion', { description: 'A suggestion written from the slide text, the asset name and tags and the picture brief (the model is not shown the photograph). Nothing is saved: put it on the slide with PATCH.' });
export const VoiceCheck = z
  .object({
    notes: z.array(z.object({ where: z.string(), note: z.string() })),
    skipped: z.string().nullable().openapi({ description: 'Why no model call was made (no approved voice rules, or no text yet); null when it ran.' }),
    cost: orNull(StudioMoney),
  })
  .openapi('StudioVoiceCheck', { description: 'Advice on how the draft departs from the brand voice. It never blocks Ready.' });

// ---------- rewrite actions
export const RewriteRequest = z
  .object({
    action: z.enum(['regenerate', 'shorter', 'warmer', 'translate']),
    language: z.string().trim().min(1).max(10).openapi({ description: 'The brand language of the copy to rewrite; for translate, the language to translate into.' }),
    channel: z.enum(channels).optional().openapi({ description: 'Rewrite the variant for this channel; leave out for the master copy.' }),
    from: z.string().trim().min(1).max(10).optional().openapi({ description: 'translate only: the language to translate from. Default: the first other language with a copy.' }),
    baseVersion: z.number().int().optional(),
  })
  .openapi('StudioRewriteRequest');
export const RewriteProposal = z
  .object({
    action: z.enum(['regenerate', 'shorter', 'warmer', 'translate']),
    baseVersion: z.number().int().openapi({ description: 'The version the proposal was made from. Accepting it is a PATCH on that version; a newer current version answers 409.' }),
    channel: z.string().nullable(), language: z.string(),
    proposal: Copy,
    before: orNull(Copy).openapi({ description: 'The copy it would replace, if there is one.' }),
    leftOut: z.array(z.object({ text: z.string(), reason: z.string() })).openapi({ description: 'Claims the model wrote with no approved fact behind them; they are not in the proposal.' }),
    claims: z.array(Claim).openapi({ description: 'The claims of the proposed text, backed or not, judged as the draft would be.' }),
    captionLimit: z.number().int().nullable(), hashtagLimit: z.number().int().nullable(),
    cost: StudioMoney,
  })
  .openapi('StudioRewriteProposal', { description: 'Nothing is saved. The owner accepts a proposal by sending it as a PATCH (copies, or variants for a channel) and discards it by doing nothing; accepting makes a new version through the same claim rules as any edit.' });
