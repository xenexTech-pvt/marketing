import { parse } from 'node-html-parser';

const DROPPED = 'script, style, nav, noscript, template, svg, iframe';

/** Cloudflare's email protection: the first byte is a key, each later byte XOR the key is a character. Null unless it decodes to an address. */
function decodeEmail(hex: string): string | null {
  if (!/^(?:[0-9a-f]{2}){2,}$/i.test(hex)) return null;
  const bytes = hex.match(/../g)!.map((h) => parseInt(h, 16));
  const address = String.fromCharCode(...bytes.slice(1).map((b) => b ^ bytes[0]!));
  // The address is parsed as HTML when it replaces the placeholder: an entity (&#32;) would turn into a space or a line.
  return /^[\w.%+-]+@[\w-]+(?:\.[\w-]+)+$/.test(address) ? address : null;
}

/** The readable text of a page: no script, style or nav; one line per block; whitespace collapsed. */
export function htmlText(html: string): string {
  const root = parse(html);
  for (const el of root.querySelectorAll(DROPPED)) el.remove();
  for (const el of root.querySelectorAll('[data-cfemail], a[href*="/cdn-cgi/l/email-protection#"]')) {
    const hex = el.getAttribute('data-cfemail') ?? el.getAttribute('href')!.split('#')[1]!;
    const address = decodeEmail(hex);
    // An element with its own words ("Contact us") keeps them; only the placeholder is swapped.
    if (address && /^\[email\s*protected\]$/.test(el.text.replace(/\s+/g, ' ').trim())) el.replaceWith(address);
  }
  const body = root.querySelector('body') ?? root;
  return body.structuredText
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export function htmlTitle(html: string): string {
  return parse(html).querySelector('title')?.text.replace(/\s+/g, ' ').trim() ?? '';
}
