// What a draft is checked and rendered against today: the brand's languages, palette and licensed assets.
import { getObject } from '../../storage/index.ts';
import type { Tx } from '../../db/tenant.ts';
import { getBrand } from '../brands/index.ts';
import { getPalette, listAssets, rightsOf } from '../knowledge/index.ts';
import { getSource } from '../sources/index.ts';
import type { BrandKit } from '../../render/index.ts';

export type Env = {
  name: string; languages: string[]; kit: BrandKit;
  /** Assets that may be used now: not a font, a licence recorded, and not past the licence's expiry. */
  usable: Map<string, { kind: string; sourceId: string }>;
  /** Every asset id of the brand, usable or not. */
  assetIds: Set<string>;
  /** Assets made from a picture an image model generated (their source carries meta.generated). */
  generated: Set<string>;
};

export const normLang = (l: string) => l.trim().toLowerCase();

export async function loadEnv(tx: Tx, brandId: string, now = new Date()): Promise<Env> {
  const brand = await getBrand(tx, brandId);
  const { colours } = await getPalette(tx, brandId);
  const role = (r: string) => colours.find((c) => c.role === r)?.hex;
  const accent = role('accent');
  // Every asset, archived ones too: a draft may still cite one, and the checks then say why it cannot be used.
  const assets = await listAssets(tx, brandId, { archived: 'all' });
  const live = (a: (typeof assets)[number]) => {
    const view = rightsOf(a.rights, now);
    return !a.archivedAt && !view.blocked && a.kind !== 'font';
  };
  return {
    name: brand.name,
    languages: [...new Set(brand.languages.map(normLang))],
    kit: { colours: { primary: role('primary') ?? '#1f2937', text: role('text') ?? '#141414', background: role('background') ?? '#ffffff', ...(accent ? { accent } : {}) } },
    usable: new Map(assets.filter(live).map((a) => [a.id, { kind: a.kind, sourceId: a.sourceId }])),
    assetIds: new Set(assets.map((a) => a.id)),
    generated: new Set(assets.filter((a) => !!a.source.meta.generated).map((a) => a.id)),
  };
}

/** The bytes of a usable asset of this brand (the source is looked up inside the brand's scope). */
export async function assetBytes(tx: Tx, brandId: string, env: Env, assetId: string): Promise<Uint8Array | undefined> {
  const a = env.usable.get(assetId);
  if (!a) return undefined;
  return getObject((await getSource(tx, brandId, a.sourceId)).objectKey);
}

/** The first usable logo, or undefined: a missing or unreadable logo leaves the render without one. */
export async function loadLogo(tx: Tx, brandId: string, env: Env): Promise<{ assetId: string; bytes: Uint8Array } | undefined> {
  for (const [id, a] of env.usable)
    if (a.kind === 'logo') return assetBytes(tx, brandId, env, id).then((bytes) => bytes && { assetId: id, bytes }).catch(() => undefined);
  return undefined;
}
