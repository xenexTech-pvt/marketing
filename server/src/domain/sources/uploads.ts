import { MAX_VIDEO_BYTES } from '../../platforms/media.ts';
import { DOCX, JSON_MIME } from './extract-text.ts';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const VIDEO_TYPES = ['video/mp4', 'video/quicktime'];
/** The largest file of this type: 25 MB, or 300 MB for a video. */
export const maxBytesOf = (mime: string) => (VIDEO_TYPES.includes(mime) ? MAX_VIDEO_BYTES : MAX_UPLOAD_BYTES);

/** Allowed upload types and the extension their object key gets. */
export const UPLOAD_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  [DOCX]: 'docx',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  [JSON_MIME]: 'json',
};

const TEXT_TYPES = new Set(['text/plain', 'text/markdown', 'text/csv', JSON_MIME]);
const SVG = /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/i;

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** The type the bytes really are, by magic bytes; 'text' for valid UTF-8 without NUL; null otherwise. */
export function sniff(b: Uint8Array): string | null {
  if (startsWith(b, ascii('%PDF-'))) return 'application/pdf';
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8)) return 'image/webp';
  // An MP4 or MOV starts with a "ftyp" box: 4 bytes of size, "ftyp", then the brand ("qt  " is QuickTime).
  if (startsWith(b, ascii('ftyp'), 4)) return startsWith(b, ascii('qt  '), 8) ? 'video/quicktime' : 'video/mp4';
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04])) {
    // A DOCX is a zip whose entry names are stored in plain bytes.
    return Buffer.from(b).includes('word/document.xml') ? DOCX : null;
  }
  if (b.includes(0)) return null;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return null;
  }
  return SVG.test(text) ? 'image/svg+xml' : 'text';
}

/** True when the bytes are the declared type. TXT, MD, CSV and JSON share one byte signature: valid UTF-8 text. */
export function bytesMatch(declared: string, bytes: Uint8Array): boolean {
  const actual = sniff(bytes);
  if (TEXT_TYPES.has(declared)) return actual === 'text' || actual === 'image/svg+xml';
  return actual === declared;
}
