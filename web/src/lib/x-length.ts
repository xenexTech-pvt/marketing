// X counts its own way: a link is 23 characters, an emoji 2, Devanagari 1 a code point. The same rule as server/src/platforms/text.ts, which decides.

/** What X turns into a link, "brand.com" included: counted as 23 characters whatever its length, and billed as a post with a link. */
const X_LINK = /(?:https?:\/\/[^\s]+)|(?<![\p{L}\p{N}@._-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com\.np|org\.np|edu\.np|gov\.np|net\.np|com|net|org|edu|gov|info|biz|io|co|ai|app|dev|me|tv|shop|store|online|site|np|in|uk|us|au|ca|de|fr|jp|xyz)(?![\p{L}\p{N}-])(?:\/[^\s]*)?/giu;
export const xLinks = (text: string): string[] => text.match(X_LINK) ?? [];

// twitter-text's v3 configuration: these ranges weigh 1 (Devanagari is in the first), everything else 2, an emoji 2 whatever it is made of.
const light = (c: number) => c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247);
const EMOJI = new RegExp('\\p{RGI_Emoji}', 'gv'); // written as text: the compiler's target is older than the flag

/** A text's length as X counts it, against its 280. */
export function xLength(text: string): number {
  let n = 0;
  let rest = text.normalize('NFC').replace(X_LINK, () => { n += 23; return ''; });
  rest = rest.replace(EMOJI, () => { n += 2; return ''; });
  for (const ch of rest) n += light(ch.codePointAt(0)!) ? 1 : 2;
  return n;
}

