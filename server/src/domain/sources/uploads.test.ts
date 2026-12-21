import { describe, expect, it } from 'vitest';
import { bytesMatch, maxBytesOf, sniff, UPLOAD_TYPES } from './uploads.ts';

const box = (brand: string) => new Uint8Array([0, 0, 0, 0x20, ...[...'ftyp'].map((c) => c.charCodeAt(0)), ...[...brand].map((c) => c.charCodeAt(0)), 0, 0, 0, 0]);

describe('video uploads', () => {
  it('takes MP4 and MOV, named by their bytes: the ftyp box, not the declared type', () => {
    expect(UPLOAD_TYPES['video/mp4']).toBe('mp4');
    expect(UPLOAD_TYPES['video/quicktime']).toBe('mov');
    expect(sniff(box('isom'))).toBe('video/mp4');
    expect(sniff(box('mp42'))).toBe('video/mp4');
    expect(sniff(box('qt  '))).toBe('video/quicktime');
    expect(bytesMatch('video/mp4', box('isom'))).toBe(true);
    expect(bytesMatch('video/quicktime', box('qt  '))).toBe(true);
    expect(bytesMatch('video/mp4', box('qt  '))).toBe(false);
    expect(bytesMatch('video/mp4', new TextEncoder().encode('just text, not a video'))).toBe(false);
    expect(bytesMatch('image/png', box('isom'))).toBe(false);
  });
  it('allows 300 MB for a video and 25 MB for anything else', () => {
    expect(maxBytesOf('video/mp4')).toBe(300 * 1024 * 1024);
    expect(maxBytesOf('image/png')).toBe(25 * 1024 * 1024);
  });
});
