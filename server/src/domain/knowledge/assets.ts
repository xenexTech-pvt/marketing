import { and, asc, eq, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { AssetLibraryOut, AssetOut } from '../../contracts/knowledge.ts';
import { sources } from '../../db/schema/core.ts';
import { assets, type AssetRights, type assetFolders, type assetKinds } from '../../db/schema/knowledge.ts';
import { isUuid, type Tx } from '../../db/tenant.ts';
import { NotFoundError, ValidationError } from '../../http/errors.ts';
import { presignDownload } from '../../storage/index.ts';
import { foldText } from '../../text/normalise.ts';
import { audit } from '../audit/index.ts';
import { getSource, posterKeyOf, VIDEO_TYPES } from '../sources/index.ts';
import { rightsOf } from './rights.ts';
import { currentActor } from '../../auth/context.ts';

type Kind = (typeof assetKinds)[number];
type Folder = (typeof assetFolders)[number];
type Row = AssetOut & { objectKey: string };

const licensed = (r: AssetRights) => typeof r.licence === 'string' && r.licence.trim().length > 0;
const fileName = (meta: Record<string, unknown>) => (typeof meta.filename === 'string' ? meta.filename : null);

async function selectAssets(tx: Tx, brandId: string, o: { id?: string; archived?: 'no' | 'only' | 'all'; now?: Date } = {}): Promise<Row[]> {
  const proof = alias(sources, 'proof');
  const archived = o.archived ?? 'no';
  const rows = await tx
    .select({
      a: assets,
      s: { id: sources.id, mime: sources.mime, kind: sources.kind, uri: sources.uri, meta: sources.meta, objectKey: sources.objectKey },
      p: { id: proof.id, meta: proof.meta, objectKey: proof.objectKey },
    })
    .from(assets)
    .innerJoin(sources, eq(sources.id, assets.sourceId))
    .leftJoin(proof, eq(proof.id, assets.proofSourceId))
    .where(and(eq(assets.brandId, brandId), o.id ? eq(assets.id, o.id) : undefined, archived === 'no' ? isNull(assets.archivedAt) : undefined))
    .orderBy(asc(assets.id));
  return Promise.all(
    rows
      .filter(({ a }) => archived !== 'only' || a.archivedAt !== null)
      .map(async ({ a, s, p }) => ({
        id: a.id, sourceId: a.sourceId, kind: a.kind, variant: a.variant,
        name: a.name ?? fileName(s.meta) ?? a.variant ?? 'Untitled asset', folder: a.folder, tags: a.tags,
        rights: a.rights, rightsView: rightsOf(a.rights, o.now), licensed: licensed(a.rights),
        source: { id: s.id, kind: s.kind, uri: s.uri, meta: s.meta, downloadUrl: await presignDownload(s.objectKey) },
        proof: p?.id ? { id: p.id, filename: fileName(p.meta) ?? 'Proof file', downloadUrl: await presignDownload(p.objectKey) } : null,
        posterUrl: VIDEO_TYPES.includes(s.mime) && (s.meta.video as { poster?: boolean } | undefined)?.poster ? await presignDownload(posterKeyOf(s.objectKey)) : null,
        archivedAt: a.archivedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(), objectKey: s.objectKey,
      })),
  );
}

const out = ({ objectKey: _key, ...a }: Row): AssetOut => a;

/** The brand's live assets (archived ones only with `archived: 'all'`), oldest first. */
export async function listAssets(tx: Tx, brandId: string, o: { archived?: 'all' } = {}): Promise<AssetOut[]> {
  return (await selectAssets(tx, brandId, o)).map(out);
}

/**
 * The assets a post may use now, with the end of each licence (null: none). Archived, unlicensed, unconsented and
 * expired assets are left out. Approve reads this instead of the table.
 */
export async function usableAssets(tx: Tx, brandId: string, now: Date = new Date()): Promise<Map<string, Date | null>> {
  const usable = new Map<string, Date | null>();
  for (const a of await selectAssets(tx, brandId, { now })) {
    if (!a.rightsView.blocked) usable.set(a.id, a.rightsView.expiresAt ? new Date(a.rightsView.expiresAt) : null);
  }
  return usable;
}

/** The library: filtered assets plus the counts the filters show, which cover every live asset. */
export async function libraryAssets(
  tx: Tx, brandId: string, f: { q?: string; folder?: Folder; state?: string; archived?: 'no' | 'only' }, now: Date = new Date(),
): Promise<AssetLibraryOut> {
  const all = await selectAssets(tx, brandId, { archived: 'all', now });
  const live = all.filter((a) => !a.archivedAt);
  const byState: Record<string, number> = {};
  const byFolder: Record<string, number> = {};
  for (const a of live) {
    byState[a.rightsView.state] = (byState[a.rightsView.state] ?? 0) + 1;
    if (a.folder) byFolder[a.folder] = (byFolder[a.folder] ?? 0) + 1;
  }
  const q = f.q ? foldText(f.q) : '';
  const haystack = (a: Row) =>
    foldText([a.name, fileName(a.source.meta), a.variant, a.rights.owner, a.rights.licence, ...a.tags].filter(Boolean).join(' '));
  const items = (f.archived === 'only' ? all.filter((a) => a.archivedAt) : live)
    .filter((a) => (!f.folder || a.folder === f.folder) && (!f.state || a.rightsView.state === f.state) && (!q || haystack(a).includes(q)))
    .map(out);
  return { items, counts: { total: live.length, archived: all.length - live.length, byState, byFolder } };
}

/** The object keys of the brand's logo files, for the palette. */
export async function logoKeys(tx: Tx, brandId: string): Promise<string[]> {
  return (await selectAssets(tx, brandId)).filter((a) => a.kind === 'logo').map((a) => a.objectKey);
}

export async function getAsset(tx: Tx, brandId: string, id: string): Promise<AssetOut> {
  const [a] = isUuid(id) ? await selectAssets(tx, brandId, { id, archived: 'all' }) : [];
  if (!a) throw new NotFoundError('asset', id);
  return out(a);
}

type Details = { name?: string | null; folder?: Folder | null; tags?: string[] };

/** The tags as stored: trimmed, one of each by folded text. */
function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>();
  return tags.map((t) => t.trim()).filter((t) => t && !seen.has(foldText(t)) && seen.add(foldText(t)));
}

/** A video file is a `video` asset and nothing else is: the kind says what the library and an own post may do with it. */
function checkKind(kind: Kind, mime: string): void {
  const isVideo = VIDEO_TYPES.includes(mime);
  if (kind === 'video' && !isVideo) throw new ValidationError('Only an MP4 or MOV upload can be a video asset');
  if (kind !== 'video' && isVideo) throw new ValidationError('A video file must be a video asset');
}

/** Registers a completed upload of this brand as an asset, with its rights. */
export async function createAsset(
  tx: Tx, brandId: string, i: { sourceId: string; kind: Kind; variant?: string | null; rights?: AssetRights } & Details,
): Promise<AssetOut> {
  const source = await getSource(tx, brandId, i.sourceId);
  if (source.kind !== 'upload' || source.meta.status !== 'ready') throw new ValidationError('Only a completed upload can be an asset');
  checkKind(i.kind, source.mime);
  const [row] = await tx
    .insert(assets)
    .values({
      brandId, sourceId: source.id, kind: i.kind, variant: i.variant ?? null, rights: i.rights ?? {},
      name: i.name?.trim() || null, folder: i.folder ?? null, tags: cleanTags(i.tags ?? []),
    })
    .returning({ id: assets.id });
  await audit(tx, { brandId, actor: currentActor(), action: 'asset.create', objectType: 'asset', objectId: row!.id, result: 'ok' });
  return out((await selectAssets(tx, brandId, { id: row!.id }))[0]!);
}

export async function updateAsset(
  tx: Tx, brandId: string, id: string, patch: { kind?: Kind; variant?: string | null; rights?: AssetRights } & Details,
): Promise<AssetOut> {
  const where = and(eq(assets.id, id), eq(assets.brandId, brandId));
  if (patch.kind) checkKind(patch.kind, (await getSource(tx, brandId, (await getAsset(tx, brandId, id)).sourceId)).mime);
  const { tags, name, ...rest } = patch;
  const set = Object.fromEntries(
    Object.entries({ ...rest, ...(tags ? { tags: cleanTags(tags) } : {}), ...(name !== undefined ? { name: name?.trim() || null } : {}) }).filter(([, v]) => v !== undefined),
  );
  const [row] = !isUuid(id) ? []
    : Object.keys(set).length ? await tx.update(assets).set(set).where(where).returning({ id: assets.id })
    : await tx.select({ id: assets.id }).from(assets).where(where);
  if (!row) throw new NotFoundError('asset', id);
  await audit(tx, { brandId, actor: currentActor(), action: 'asset.update', objectType: 'asset', objectId: id, result: 'ok' });
  return out((await selectAssets(tx, brandId, { id, archived: 'all' }))[0]!);
}

/**
 * Attaches a completed upload as the asset's proof (a consent or licence file). On a photo that shows people
 * (`modelRelease` is false) the proof is the consent, so it records the release.
 */
export async function attachProof(tx: Tx, brandId: string, id: string, sourceId: string): Promise<AssetOut> {
  const asset = await getAsset(tx, brandId, id);
  const proof = await getSource(tx, brandId, sourceId);
  if (proof.kind !== 'upload' || proof.meta.status !== 'ready') throw new ValidationError('The proof must be a completed upload');
  if (proof.id === asset.sourceId) throw new ValidationError('The asset itself cannot be its own proof');
  const rights = asset.rights.modelRelease === false ? { ...asset.rights, modelRelease: true } : asset.rights;
  await tx.update(assets).set({ proofSourceId: proof.id, rights }).where(and(eq(assets.id, id), eq(assets.brandId, brandId)));
  await audit(tx, { brandId, actor: currentActor(), action: 'asset.proof', objectType: 'asset', objectId: id, result: 'ok' });
  return getAsset(tx, brandId, id);
}

/** Takes an asset out of use. It stays on record, and drafts that cite it are blocked until they drop it. */
export async function setArchived(tx: Tx, brandId: string, id: string, archived: boolean): Promise<AssetOut> {
  await getAsset(tx, brandId, id);
  await tx.update(assets).set({ archivedAt: archived ? new Date() : null }).where(and(eq(assets.id, id), eq(assets.brandId, brandId)));
  await audit(tx, { brandId, actor: currentActor(), action: archived ? 'asset.archive' : 'asset.restore', objectType: 'asset', objectId: id, result: 'ok' });
  return getAsset(tx, brandId, id);
}
