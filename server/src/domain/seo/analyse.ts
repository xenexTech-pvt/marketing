// What a fetched page says about its own SEO, and the issues a crawl's pages add up to. Pure functions over text the
// fetcher already holds: nothing here touches the network or the database, and nothing is estimated by a model.
import { parse } from 'node-html-parser';
import type { SeoIssue, SeoLink, SeoPage } from '../../db/schema/seo.ts';
import { foldText, plainText } from '../../text/normalise.ts';

export const TITLE_MAX = 60;
export const TITLE_MIN = 15;
export const DESCRIPTION_MAX = 160;
export const DESCRIPTION_MIN = 70;
export const SLOW_MS = 1500;
export const HEAVY_BYTES = 500_000;
export const BLOCKING_SCRIPTS_MAX = 3;

const siteOf = (u: string) => new URL(u).host.replace(/^www\./, '');
const NOT_A_PAGE = /\.(pdf|jpe?g|png|gif|webp|svg|ico|zip|docx?|xlsx?|pptx?|csv|mp[34]|mov|css|js|json|xml|txt)$/i;

/** Every `@type` in the page's JSON-LD blocks, deduplicated. A block that does not parse says nothing. */
function structuredTypes(root: ReturnType<typeof parse>): string[] {
  const found = new Set<string>();
  const walk = (v: unknown, depth: number): void => {
    if (depth > 6 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    const o = v as Record<string, unknown>;
    for (const t of Array.isArray(o['@type']) ? o['@type'] : [o['@type']]) if (typeof t === 'string') found.add(t);
    for (const x of Object.values(o)) walk(x, depth + 1);
  };
  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      walk(JSON.parse(s.text), 0);
    } catch {
      // A broken block says nothing.
    }
  }
  return [...found].slice(0, 12);
}

/** The same-site pages a page links to, as absolute URLs without the fragment, in page order, at most 60. */
export function internalLinks(html: string, base: string): string[] {
  const out = new Set<string>();
  const site = siteOf(base);
  for (const a of parse(html).querySelectorAll('a[href]')) {
    try {
      const u = new URL(a.getAttribute('href')!.trim(), base);
      if (!/^https?:$/.test(u.protocol) || siteOf(u.href) !== site || NOT_A_PAGE.test(u.pathname)) continue;
      u.hash = '';
      out.add(u.href);
    } catch {
      // Not a URL.
    }
  }
  return [...out].slice(0, 60);
}

const text = (e: { text: string } | null | undefined) => plainText(e?.text ?? '') || null;

/** What a page's markup shows: title, description, headings, images, blocking scripts, canonical, viewport, structured data. */
export function readPage(html: string, finalUrl: string): Pick<SeoPage, 'title' | 'description' | 'h1' | 'headings' | 'images' | 'imagesWithoutAlt' | 'imagesWithoutSize' | 'blockingScripts' | 'canonical' | 'viewport' | 'structuredData' | 'links'> {
  const root = parse(html);
  const description = root.querySelector('meta[name="description" i]')?.getAttribute('content');
  const imgs = root.querySelectorAll('img');
  // An empty alt is deliberate (a decorative image); a missing one is the problem.
  const noAlt = imgs.filter((i) => i.getAttribute('alt') === undefined);
  const noSize = imgs.filter((i) => !(i.getAttribute('width') && i.getAttribute('height')));
  const blocking = root.querySelectorAll('head script[src]').filter((s) => s.getAttribute('async') === undefined && s.getAttribute('defer') === undefined && s.getAttribute('type') !== 'module');
  return {
    title: text(root.querySelector('title')),
    description: description ? plainText(description) || null : null,
    h1: root.querySelectorAll('h1').map((h) => plainText(h.text)).filter(Boolean),
    headings: root.querySelectorAll('h1,h2,h3,h4,h5,h6').length,
    images: imgs.length, imagesWithoutAlt: noAlt.length, imagesWithoutSize: noSize.length, blockingScripts: blocking.length,
    canonical: root.querySelector('link[rel="canonical" i]')?.getAttribute('href') ?? null,
    viewport: !!root.querySelector('meta[name="viewport" i]'),
    structuredData: structuredTypes(root),
    links: internalLinks(html, finalUrl),
  };
}

const path = (u: string) => {
  const p = new URL(u);
  return `${p.pathname}${p.search}` || '/';
};

type Add = (page: string, kind: string, severity: SeoIssue['severity'], issue: string, evidence: string, fix: string, owner: SeoIssue['owner']) => void;
const rank = { high: 0, medium: 1, low: 2 } as const;

/**
 * The issues the audited pages and the checked links add up to, most severe first. Each carries the evidence it was found
 * from (a measured value or the text itself) and a fix. `sitemap` is whether /sitemap.xml answered.
 */
export function findIssues(pages: SeoPage[], links: SeoLink[], sitemap: boolean): SeoIssue[] {
  const out: SeoIssue[] = [];
  const add: Add = (page, kind, severity, issue, evidence, fix, owner) =>
    out.push({ key: `${kind}:${page}`, url: path(page), kind, severity, issue, evidence, fix, owner });
  const read = pages.filter((p) => !p.blocked && p.status >= 200 && p.status < 300);

  for (const p of pages) {
    if (p.blocked) continue;
    if (p.status >= 400) add(p.url, 'page_error', 'high', `The page answers ${p.status}`, `HTTP ${p.status}`, 'Fix the page, or redirect it to the page that replaced it', 'Website');
  }
  for (const p of read) {
    const u = p.finalUrl;
    if (!p.title) add(u, 'title_missing', 'high', 'No title', 'The page has no <title>', 'Write a title that says what the page is, with the brand name', 'Content');
    else if (p.title.length > TITLE_MAX) add(u, 'title_long', 'low', 'Title too long', `${p.title.length} characters (search shows about ${TITLE_MAX}): "${p.title}"`, `Shorten it to ${TITLE_MAX} characters or fewer`, 'Content');
    else if (p.title.length < TITLE_MIN) add(u, 'title_short', 'low', 'Title too short', `${p.title.length} characters: "${p.title}"`, 'Say what the page offers in the title', 'Content');
    if (!p.description) add(u, 'description_missing', 'medium', 'No meta description', 'The page has no meta description', `Write a summary of ${DESCRIPTION_MIN} to ${DESCRIPTION_MAX} characters from facts the brand has approved`, 'Content');
    else if (p.description.length > DESCRIPTION_MAX) add(u, 'description_long', 'low', 'Meta description too long', `${p.description.length} characters (search shows about ${DESCRIPTION_MAX})`, `Shorten it to ${DESCRIPTION_MAX} characters or fewer`, 'Content');
    else if (p.description.length < DESCRIPTION_MIN) add(u, 'description_short', 'low', 'Meta description too short', `${p.description.length} characters`, 'Say more about what the page offers', 'Content');
    if (!p.h1.length) add(u, 'h1_missing', 'medium', 'No main heading', 'The page has no <h1>', 'Give the page one <h1> that names its subject', 'Content');
    else if (p.h1.length > 1) add(u, 'h1_many', 'low', 'More than one main heading', `${p.h1.length} <h1> elements`, 'Keep one <h1>; make the others <h2>', 'Content');
    if (p.imagesWithoutAlt) add(u, 'alt_missing', 'medium', 'Images without alt text', `${p.imagesWithoutAlt} of ${p.images} images have no alt attribute`, 'Describe each image in its alt text; leave alt="" only for decoration', 'Content');
    if (!p.viewport) add(u, 'viewport_missing', 'medium', 'No mobile viewport', 'The page has no <meta name="viewport">', 'Add the viewport tag so phones do not show a shrunken desktop page', 'Website');
    if (!p.canonical) add(u, 'canonical_missing', 'low', 'No canonical link', 'The page has no <link rel="canonical">', 'Add the canonical address so duplicates are not counted as separate pages', 'Website');
    if (p.ms > SLOW_MS) add(u, 'slow_response', 'medium', 'Slow server response', `The page took ${p.ms} ms to arrive (over ${SLOW_MS} ms)`, 'Look at hosting, caching and what the server does before it answers', 'Website');
    if (p.bytes > HEAVY_BYTES) add(u, 'heavy_page', 'low', 'Heavy page', `The HTML alone is ${Math.round(p.bytes / 1000)} KB (over ${HEAVY_BYTES / 1000} KB)`, 'Cut inline scripts, styles and repeated markup', 'Website');
    if (p.blockingScripts > BLOCKING_SCRIPTS_MAX) add(u, 'blocking_scripts', 'low', 'Scripts that block rendering', `${p.blockingScripts} scripts in <head> without async or defer`, 'Add defer or async, or move them to the end of the page', 'Website');
    if (p.imagesWithoutSize > 3) add(u, 'image_size_missing', 'low', 'Images without width and height', `${p.imagesWithoutSize} of ${p.images} images lack their size, so the page jumps as they load`, 'Set width and height on each image', 'Website');
  }
  // The same title on several pages.
  const byTitle = new Map<string, SeoPage[]>();
  for (const p of read) if (p.title) byTitle.set(foldText(p.title), [...(byTitle.get(foldText(p.title)) ?? []), p]);
  for (const same of byTitle.values())
    if (same.length > 1) for (const p of same) add(p.finalUrl, 'title_duplicate', 'medium', 'Same title as another page', `${same.length} pages are titled "${p.title}"`, 'Give each page a title of its own', 'Content');
  // Structured data is a site-wide question: one finding, on the home page.
  if (read.length && !read.some((p) => p.structuredData.length))
    add(read[0]!.finalUrl, 'structured_data_missing', 'medium', 'No structured data', 'None of the audited pages carries JSON-LD', 'Add Organization (and Product, where it applies) markup built from approved facts, so search and AI assistants read the brand correctly', 'Website');
  for (const l of links.filter((x) => x.status === 0 || x.status >= 400))
    add(l.from, `broken_link:${path(l.to)}`, 'high', 'Broken link', `Links to ${path(l.to)}, which ${l.status ? `answers ${l.status}` : 'could not be reached'}`, 'Fix the link, or restore or redirect the page', 'Content');
  if (!sitemap && pages.length) add(pages[0]!.finalUrl, 'sitemap_missing', 'low', 'No sitemap.xml', '/sitemap.xml did not answer', 'Publish a sitemap so search engines find every page', 'Website');
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || a.url.localeCompare(b.url) || a.kind.localeCompare(b.kind));
}
