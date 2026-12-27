import { isDeepStrictEqual } from 'node:util';
import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm';
import type { ApprovedFact } from '../../contracts/common.ts';
import {
  studioDrafts, studioPictures, studioRuns, studioVersions, type DraftContent, type DraftKind, type LeftOut, type RenderRecord, type StoredMedia, type StoredSlide,
} from '../../db/schema/studio.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../http/errors.ts';
import { audit } from '../audit/index.ts';
import { currentBrief, getCampaign, getItem, getPlan } from '../plan/index.ts';
import { captionLimit, hashtagLimit, checkDraft, citedIds, claimsOf, prohibitedOf, type Claim, type Finding } from './checks.ts';
import { composeCopy, composeScenes, composeSlides, kindFor } from './compose.ts';
import { ownRenders } from './own.ts';
import { loadEnv, normLang, type Env } from './env.ts';
import { currentActor } from '../../auth/context.ts';

export type BriefView = {
  item: { idea: string; cta: string; day: string; channel: string; format: string | null; pillar: string | null; funnel: string | null; intent: string | null };
  campaign: { id: string; name: string; objective: string | null } | null;
  brief: { version: number; status: 'approved' | 'draft'; sections: { section: string; statements: { text: string; factIds: string[] }[] }[] } | null;
};
export type Draft = typeof studioDrafts.$inferSelect;
export type StudioRunRow = typeof studioRuns.$inferSelect;

export type DraftView = {
  author?:string|null; id: string; planItemId: string | null; kind: DraftKind; status: 'draft' | 'ready'; currentVersion: number; readyVersion: number | null; readyAt: Date | null; createdAt: Date;
  channel: string;
  /** The platforms the draft may go to: the plan item's channel, or an own post's picks. */
  channels: string[];
  /** The plan item's date, YYYY-MM-DD (the draft's creation date if the item was deleted). */
  day: string; pillar: string | null; campaignId: string | null;
  content: DraftContent; leftOut: LeftOut[]; findings: Finding[];
  /** Every claim in the free text, backed by a cited approved fact or not. */
  claims: Claim[];
  /** The channel's caption limit in characters, or null. */
  captionLimit: number | null;
  /** Each channel the draft may go to, with its own caption and hashtag limits (null: none stated). */
  limits: { channel: string; captionLimit: number | null; hashtagLimit: number | null }[];
  /** What the draft came from: its plan item and, when it has one, the campaign's brief. Only when asked for. */
  brief?: BriefView | null;
  /** Every render of the current version; sha256 is the hex SHA-256 of the stored file, taken when it was stored. */
  renders: RenderRecord[];
  /** Every fact id the current version cites, approved today or not. */
  factIds: string[];
  /** Every brand asset the current version uses. */
  assetIds: string[];
  version: { version: number; origin: 'model' | 'owner'; createdAt: Date };
  versions: { version: number; origin: 'model' | 'owner'; createdAt: Date }[];
  planItem: { id: string; day: string; channel: string; format: string | null; idea: string; cta: string; kind: DraftKind } | null;
  planApproved: boolean;
  /** The first day of the plan item's week, or null when the item was deleted. */
  weekStart: string | null;
  languages: string[]; missingLanguages: string[];
  /** The cited facts that are approved today. */
  facts: ApprovedFact[]; blockingCount: number; canMarkReady: boolean; cannotMarkReadyReason: string | null;
};

export async function getDraftRow(tx: Tx, brandId: string, draftId: string, lock = false): Promise<Draft> {
  const q = tx.select().from(studioDrafts).where(and(eq(studioDrafts.id, draftId), eq(studioDrafts.brandId, brandId)));
  const [row] = isUuid(draftId) ? await (lock ? q.for('update') : q) : [];
  if (!row) throw new NotFoundError('studio_draft', draftId);
  return row;
}

export const versionRow = async (tx: Tx, draftId: string, version: number) => {
  const [v] = await tx.select().from(studioVersions).where(and(eq(studioVersions.draftId, draftId), eq(studioVersions.version, version)));
  return v!;
};

const assetIdsOf = (c: DraftContent) => [...new Set([...c.slides.flatMap((s) => (s.photoAssetId ? [s.photoAssetId] : [])), ...(c.media ?? []).map((m) => m.assetId)])];

/** The plan item and campaign brief a draft came from, read through Plan's index. Null for an own post or a deleted item. */
async function briefOf(tx: Tx, brandId: string, itemId: string | null): Promise<BriefView | null> {
  if (!itemId) return null;
  let item: Awaited<ReturnType<typeof getItem>>;
  try { item = await getItem(tx, brandId, itemId); } catch (e) { if (e instanceof NotFoundError) return null; throw e; }
  let campaign: BriefView['campaign'] = null;
  let brief: BriefView['brief'] = null;
  if (item.campaignId) {
    try {
      const c = await getCampaign(tx, brandId, item.campaignId);
      campaign = { id: c.id, name: c.name, objective: c.objective ?? null };
      const { approved, draft } = await currentBrief(tx, brandId, c.id);
      const b = approved ?? draft;
      if (b) brief = { version: b.version, status: approved ? 'approved' : 'draft', sections: Object.entries(b.body as Record<string, { text: string; factIds?: string[] }[]>).filter(([, st]) => st.length).map(([section, st]) => ({ section, statements: st.map((x) => ({ text: x.text, factIds: x.factIds ?? [] })) })) };
    } catch (e) { if (!(e instanceof NotFoundError)) throw e; }
  }
  return { item: { idea: item.idea, cta: item.cta, day: item.day, channel: item.channel, format: item.format, pillar: item.pillar, funnel: item.funnel, intent: item.intent }, campaign, brief };
}

export async function buildView(tx: Tx, brandId: string, d: Draft, facts: ApprovedFact[], env: Env, withBrief = false): Promise<DraftView> {
  const v = await versionRow(tx, d.id, d.currentVersion);
  const all = await tx.select({ version: studioVersions.version, origin: studioVersions.origin, createdAt: studioVersions.createdAt }).from(studioVersions)
    .where(eq(studioVersions.draftId, d.id)).orderBy(desc(studioVersions.version));
  let item: Awaited<ReturnType<typeof getItem>> | null = null;
  try {
    item = d.planItemId ? await getItem(tx, brandId, d.planItemId) : null;
  } catch (e) {
    if (!(e instanceof NotFoundError)) throw e; // the item was deleted: the draft stays readable
  }
  const plan = item ? await getPlan(tx, brandId, item.weekPlanId) : null;
  const planApproved = plan?.status === 'approved';
  const channel = item?.channel ?? v.content.channel;
  const channels = d.kind === 'own' ? (v.content.channels?.length ? v.content.channels : [channel]) : [channel];
  const findings = checkDraft({
    kind: d.kind, channel, content: v.content, renders: v.renders, version: v.version, facts, prohibited: prohibitedOf(facts),
    assetsWithRights: new Set(env.usable.keys()), kit: env.kit, generatedAssets: env.generated,
  });
  const blocking = findings.filter((f) => f.blocking);
  const cited = new Set(citedIds(v.content));
  return {
    author:v.author, id: d.id, planItemId: d.planItemId, kind: d.kind, status: d.status, currentVersion: d.currentVersion, readyVersion: d.readyVersion, readyAt: d.readyAt, createdAt: d.createdAt,
    channel, channels, day: item?.day ?? d.createdAt.toISOString().slice(0, 10), pillar: item?.pillar ?? null, campaignId: item?.campaignId ?? null,
    content: v.content, leftOut: v.leftOut, findings, claims: claimsOf(v.content, facts), captionLimit: Math.min(...channels.map((c) => captionLimit(c) ?? Infinity)) === Infinity ? null : Math.min(...channels.map((c) => captionLimit(c) ?? Infinity)), renders: v.renders, factIds: [...cited],
    limits: channels.map((ch) => ({ channel: ch, captionLimit: captionLimit(ch), hashtagLimit: hashtagLimit(ch) })),
    ...(withBrief ? { brief: await briefOf(tx, brandId, d.planItemId) } : {}),
    assetIds: [...new Set([...assetIdsOf(v.content), ...v.renders.flatMap((r) => (r.logoAssetId ? [r.logoAssetId] : []))])],
    version: { version: v.version, origin: v.origin, createdAt: v.createdAt }, versions: all,
    planItem: item && { id: item.id, day: item.day, channel: item.channel, format: item.format, idea: item.idea, cta: item.cta, kind: kindFor(item.format) },
    planApproved, weekStart: plan?.weekStart ?? null, languages: env.languages, missingLanguages: env.languages.filter((l) => !v.content.copies.some((c) => c.language === l)),
    facts: facts.filter((f) => cited.has(f.id)), blockingCount: blocking.length,
    canMarkReady: d.status === 'draft' && !blocking.length,
    cannotMarkReadyReason: d.status === 'ready' ? 'Already marked ready' : blocking.length ? `${blocking.length} blocking ${blocking.length === 1 ? 'issue' : 'issues'}: ${blocking[0]!.message}` : null,
  };
}

export async function getDraft(tx: Tx, brandId: string, draftId: string, facts: ApprovedFact[], withBrief = false): Promise<DraftView> {
  return buildView(tx, brandId, await getDraftRow(tx, brandId, draftId), facts, await loadEnv(tx, brandId), withBrief);
}

/** The brand's drafts, newest first, each as getDraft shows it. */
export async function listDrafts(tx: Tx, brandId: string, facts: ApprovedFact[], filter?: { status?: 'draft' | 'ready' }): Promise<DraftView[]> {
  const rows = await tx.select().from(studioDrafts)
    .where(and(eq(studioDrafts.brandId, brandId), filter?.status ? eq(studioDrafts.status, filter.status) : undefined))
    .orderBy(desc(studioDrafts.createdAt), asc(studioDrafts.id));
  const env = await loadEnv(tx, brandId);
  const out: DraftView[] = [];
  for (const d of rows) out.push(await buildView(tx, brandId, d, facts, env));
  return out;
}

/** A ready draft goes back to draft the moment its version or its files change. */
export async function invalidateReady(tx: Tx, brandId: string, d: Draft, reason: string): Promise<void> {
  if (d.status !== 'ready') return;
  await tx.update(studioDrafts).set({ status: 'draft', readyVersion: null, readyAt: null }).where(eq(studioDrafts.id, d.id));
  await audit(tx, { brandId, actor: currentActor(), action: 'approval_invalidated', objectType: 'studio_draft', objectId: d.id, objectVersion: d.readyVersion ?? d.currentVersion, result: 'ok', reason });
}

type Edit = Partial<Pick<DraftContent, 'copies' | 'scenes' | 'template' | 'ratios' | 'variants' | 'options'>> & { media?: StoredMedia[]; channels?: string[]; slides?: (StoredSlide & { from?: number })[]; baseVersion?: number };

/** An owner edit: a new version with no renders. Copy, slides and scenes go through the caption's rule, so an unknown fact id is stripped and an unbacked claim is left out. */
export async function editDraft(tx: Tx, brandId: string, draftId: string, edit: Edit, facts: ApprovedFact[]): Promise<Draft> {
  const d = await getDraftRow(tx, brandId, draftId, true);
  if (edit.baseVersion !== undefined && edit.baseVersion !== d.currentVersion) throw new ConflictError(`This draft is at version ${d.currentVersion}; reload before editing`);
  const env = await loadEnv(tx, brandId);
  const cur = await versionRow(tx, d.id, d.currentVersion);
  const next: DraftContent = structuredClone(cur.content);
  let leftOut = cur.leftOut;
  let leftNow = 0; // what this edit itself left out
  // A draft has slides or scenes, never both, so new cards replace every left-out card. Cards are in the first language, as the editor shows them.
  const cardsLeftOut = (l: { text: string; where?: string; reason: string }[]) => [...leftOut.filter((x) => !x.where || x.where.startsWith('@')), ...l.map((x) => ({ ...x, language: env.languages[0] ?? '' }))];

  if (edit.copies) {
    const langs = edit.copies.map((c) => normLang(c.language));
    for (const l of langs) if (!env.languages.includes(l)) throw new ValidationError(`${l} is not one of the brand languages (${env.languages.join(', ')})`);
    if (new Set(langs).size !== langs.length) throw new ValidationError('A language is listed twice');
    leftOut = leftOut.filter((x) => x.where || !langs.includes(x.language));
    edit.copies.forEach((c, n) => {
      const language = langs[n]!;
      const r = composeCopy({ facts, sentences: c.sentences });
      leftNow += r.leftOut.length;
      leftOut.push(...r.leftOut.map((x) => ({ ...x, language })));
      const copy = { language, sentences: r.sentences, hashtags: [...new Set(c.hashtags.map((h) => h.replace(/^#+/, '').replace(/\s+/g, '')).filter(Boolean))], cta: c.cta };
      const at = next.copies.findIndex((x) => x.language === language);
      if (at >= 0) next.copies[at] = copy;
      else next.copies.push(copy);
    });
  }
  // Where each slide of the current version goes in the new one (old index → new index, or null when removed), so the
  // picture options made for a slide follow it.
  let moved: Map<number, number | null> | null = null;
  if (edit.slides) {
    if (d.kind !== 'static' && d.kind !== 'carousel') throw new ValidationError(`A ${d.kind} draft has no slides`);
    if (d.kind === 'static' && edit.slides.length > 1) throw new ValidationError('A static draft has one slide');
    if (d.kind === 'carousel' && edit.slides.length < 2) throw new ValidationError('A carousel has 2 to 10 slides');
    for (const s of edit.slides) if (s.photoAssetId && !env.assetIds.has(s.photoAssetId)) throw new NotFoundError('asset', s.photoAssetId);
    const froms = edit.slides.flatMap((s) => (s.from === undefined ? [] : [s.from]));
    if (froms.some((f) => f >= cur.content.slides.length) || new Set(froms).size !== froms.length) throw new ValidationError("A slide's from is not a slide of the base version");
    const r = composeSlides(edit.slides, facts);
    next.slides = r.kept.map(({ from: _from, ...s }) => s);
    const old = cur.content.slides.length;
    // With positions, a kept slide's pictures go where it went; without any, only a save that keeps the count keeps them.
    moved = new Map(Array.from({ length: old }, (_, i) => [i, froms.length ? null : r.kept.length === old ? i : null]));
    r.kept.forEach((s, j) => { if (s.from !== undefined) moved!.set(s.from, j); });
    leftNow += r.leftOut.length;
    leftOut = cardsLeftOut(r.leftOut);
  }
  if (edit.scenes) {
    if (d.kind !== 'video') throw new ValidationError(`A ${d.kind} draft has no scenes`);
    if (!edit.scenes.length) throw new ValidationError('A video needs at least one scene');
    const r = composeScenes(edit.scenes, facts);
    next.scenes = r.kept;
    leftNow += r.leftOut.length;
    leftOut = cardsLeftOut(r.leftOut);
  }
  let renders: RenderRecord[] = [];
  if (d.kind === 'own') {
    // An own post keeps its files: they are the uploaded media, not drawn by a render, so an edit of the copy changes none of them.
    renders = cur.renders;
    if (edit.slides?.length || edit.scenes?.length) throw new ValidationError('An own post has photos or a video, not slides or scenes');
    if (edit.media) {
      if (!edit.media.length) throw new ValidationError('Choose 1 to 10 photos or one video');
      renders = await ownRenders(tx, brandId, env, edit.media);
      next.media = edit.media.map((m) => ({ assetId: m.assetId, ...(m.alt?.trim() ? { alt: m.alt.trim() } : {}) }));
    }
    if (edit.channels) {
      if (!edit.channels.length) throw new ValidationError('Choose at least one channel');
      next.channels = [...new Set(edit.channels)];
      next.channel = next.channels[0]!;
      if (next.variants) next.variants = next.variants.filter((v) => next.channels!.includes(v.channel));
    }
    if (edit.options) next.options = edit.options;
  } else if (edit.media || edit.channels || edit.options) throw new ValidationError(`A ${d.kind} draft takes its media from its plan item`);
  if (edit.variants) {
    // The whole set of variants is sent: each is a copy written for one channel the draft goes to, under the caption's rule.
    const allowed = d.kind === 'own' && next.channels?.length ? next.channels : [next.channel];
    const keys = new Set<string>();
    leftOut = leftOut.filter((x) => !x.where?.startsWith('@'));
    const variants: NonNullable<DraftContent['variants']> = [];
    for (const v of edit.variants) {
      const language = normLang(v.language);
      if (!allowed.includes(v.channel)) throw new ValidationError(`${v.channel} is not a channel of this draft (${allowed.join(', ')})`);
      if (!env.languages.includes(language)) throw new ValidationError(`${language} is not one of the brand languages (${env.languages.join(', ')})`);
      if (keys.has(`${v.channel}|${language}`)) throw new ValidationError(`${v.channel} has two variants in ${language}`);
      keys.add(`${v.channel}|${language}`);
      const r = composeCopy({ facts, sentences: v.sentences });
      leftNow += r.leftOut.length;
      leftOut.push(...r.leftOut.map((x) => ({ ...x, language, where: `@${v.channel}` })));
      variants.push({ channel: v.channel, language, sentences: r.sentences, hashtags: [...new Set(v.hashtags.map((h) => h.replace(/^#+/, '').replace(/\s+/g, '')).filter(Boolean))], cta: v.cta });
    }
    if (variants.length) next.variants = variants;
    else delete next.variants;
  }
  if (edit.template) next.template = edit.template;
  if (edit.ratios) next.ratios = [...new Set(edit.ratios)];

  // Compared as values, not as JSON text: Postgres returns jsonb keys in its own order, so the text of an unchanged draft differs.
  const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
  // Sending back the kept text leaves nothing out, which would empty the stored list: such a save changes nothing.
  if (isDeepStrictEqual(plain(next), plain(cur.content)) && isDeepStrictEqual(plain(renders), plain(d.kind === 'own' ? cur.renders : [])) && (!leftNow || isDeepStrictEqual(plain(leftOut), plain(cur.leftOut)))) return d;
  const shifts = moved ? [...moved].filter(([i, j]) => i !== j) : [];
  if (shifts.length) {
    // A picture run reads its slide by index when each call starts; moving slides under it would make pictures for another one.
    const running = await tx.select({ targets: studioRuns.targets }).from(studioRuns)
      .where(and(eq(studioRuns.brandId, brandId), eq(studioRuns.kind, 'picture'), eq(studioRuns.state, 'running')));
    if (running.some((r) => r.targets.includes(d.id))) throw new ConflictError('Pictures are being made for this draft; wait for that run before removing a slide');
    const cases = sql.join(shifts.map(([i, j]) => sql`when ${i}::int then ${j}::int`), sql` `);
    await tx.update(studioPictures).set({ slide: sql`case ${studioPictures.slide} ${cases} else ${studioPictures.slide} end` })
      .where(and(eq(studioPictures.brandId, brandId), eq(studioPictures.draftId, d.id), isNotNull(studioPictures.slide)));
  }
  const version = d.currentVersion + 1;
  await tx.insert(studioVersions).values({ brandId, draftId: d.id, version, author:currentActor(), origin: 'owner', content: next, leftOut, renders });
  await tx.update(studioDrafts).set({ currentVersion: version }).where(eq(studioDrafts.id, d.id));
  await invalidateReady(tx, brandId, d, 'draft edited');
  await audit(tx, { brandId, actor: currentActor(), action: 'studio.draft.edit', objectType: 'studio_draft', objectId: d.id, objectVersion: version, result: 'ok' });
  return getDraftRow(tx, brandId, d.id);
}

/** Refused with a ConflictError while any blocking finding exists, judged against today's facts and rights. */
export async function markReady(tx: Tx, brandId: string, draftId: string, facts: ApprovedFact[]): Promise<Draft> {
  const d = await getDraftRow(tx, brandId, draftId, true);
  if (d.status === 'ready') return d;
  const v = await buildView(tx, brandId, d, facts, await loadEnv(tx, brandId));
  if (v.blockingCount) throw new ConflictError(v.cannotMarkReadyReason!);
  await tx.update(studioDrafts).set({ status: 'ready', readyVersion: d.currentVersion, readyBy:currentActor(), readyAt: new Date() }).where(eq(studioDrafts.id, d.id));
  await audit(tx, { brandId, actor: currentActor(), action: 'studio.draft.ready', objectType: 'studio_draft', objectId: d.id, objectVersion: d.currentVersion, result: 'ok' });
  return getDraftRow(tx, brandId, d.id);
}


/** The newest version below `before`: its copy and the facts it cites, for comparing with the current one. Null when there is none. */
export async function previousVersion(tx: Tx, brandId: string, draftId: string, before: number): Promise<{ version: number; content: DraftContent; factIds: string[] } | null> {
  const d = await getDraftRow(tx, brandId, draftId);
  const [v] = await tx.select().from(studioVersions)
    .where(and(eq(studioVersions.draftId, d.id), sql`${studioVersions.version} < ${before}`)).orderBy(desc(studioVersions.version)).limit(1);
  return v ? { version: v.version, content: v.content, factIds: [...citedIds(v.content)] } : null;
}

/** A reviewer asks for changes: a ready draft goes back to draft at the same version, so it must be marked ready (or edited) again. */
export async function sendBack(tx: Tx, brandId: string, draftId: string, reason: string): Promise<void> {
  const d = await getDraftRow(tx, brandId, draftId, true);
  if (d.status !== 'ready') throw new ConflictError('The draft is not ready');
  await invalidateReady(tx, brandId, d, reason);
}
