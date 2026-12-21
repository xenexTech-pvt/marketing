import { describe, expect, it } from 'vitest';
import { mediaProblem, nearestRatio } from './media.ts';

const photo = (width: number, height: number) => ({ kind: 'image' as const, width, height });
const video = (width: number, height: number, seconds: number) => ({ kind: 'video' as const, width, height, seconds });

describe('mediaProblem', () => {
  it('takes 1 to 10 photos or one video, never both', () => {
    expect(mediaProblem('facebook', [photo(1080, 1080)])).toBeNull();
    expect(mediaProblem('facebook', Array.from({ length: 10 }, () => photo(1080, 1080)))).toBeNull();
    expect(mediaProblem('facebook', Array.from({ length: 11 }, () => photo(1080, 1080)))).toMatch(/at most 10/);
    expect(mediaProblem('facebook', [video(1920, 1080, 20), photo(1080, 1080)])).toMatch(/one video on its own/);
  });
  it('Instagram needs media and takes photos from 4:5 to 1.91:1', () => {
    expect(mediaProblem('instagram', [])).toMatch(/needs a photo or a video/);
    expect(mediaProblem('facebook', [])).toBeNull();
    expect(mediaProblem('instagram', [photo(1080, 1350)])).toBeNull();
    expect(mediaProblem('instagram', [photo(1910, 1000)])).toBeNull();
    expect(mediaProblem('instagram', [photo(1080, 1920)])).toMatch(/4:5/);
    expect(mediaProblem('instagram', [photo(3000, 1000)])).toMatch(/1.91:1/);
    expect(mediaProblem('facebook', [photo(1080, 1920)])).toBeNull();
  });
  it('Instagram takes a Reel of 3 seconds to 15 minutes in 9:16 to 1.91:1', () => {
    expect(mediaProblem('instagram', [video(1080, 1920, 30)])).toBeNull();
    expect(mediaProblem('instagram', [video(1080, 1920, 2)])).toMatch(/at least 3/);
    expect(mediaProblem('instagram', [video(1080, 1920, 16 * 60)])).toMatch(/at most 15:00/);
    expect(mediaProblem('instagram', [video(1000, 3000, 30)])).toMatch(/9:16 to 1.91:1/);
    expect(mediaProblem('facebook', [video(1000, 3000, 30)])).toBeNull();
  });
  it('a platform with no recorded limit takes the media as they are', () => {
    expect(mediaProblem('linkedin', [photo(100, 3000)])).toBeNull();
  });
});

describe('nearestRatio', () => {
  it('names the closest of the four shapes', () => {
    expect(nearestRatio(1000, 1000)).toBe('1:1');
    expect(nearestRatio(1080, 1350)).toBe('4:5');
    expect(nearestRatio(1080, 1920)).toBe('9:16');
    expect(nearestRatio(3840, 2160)).toBe('16:9');
    expect(nearestRatio(3000, 2000)).toBe('16:9');
  });
});
