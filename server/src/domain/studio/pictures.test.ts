import { describe, expect, it } from 'vitest';
import { picturePrompt, pictureRatio } from './pictures.ts';

describe('pictureRatio', () => {
  it('picks the size furthest from square, so the others crop from it', () => {
    expect(pictureRatio(['1:1', '4:5'])).toBe('4:5');
    expect(pictureRatio(['9:16'])).toBe('9:16');
    expect(pictureRatio(['16:9'])).toBe('16:9');
    expect(pictureRatio(['1:1'])).toBe('1:1');
    expect(pictureRatio(['1:1', '16:9', '4:5'])).toBe('16:9');
  });
});

describe('picturePrompt', () => {
  it('puts the brief, the photo style and the fixed rules together', () => {
    const p = picturePrompt({ brief: 'Tea gardens at dawn', photoStyle: 'Natural daylight, hands at work', template: 'headline' });
    expect(p).toContain('Tea gardens at dawn');
    expect(p).toContain('Style: Natural daylight, hands at work');
    expect(p).toContain('no text, letters, numbers, logos');
    expect(p).toContain('No real or recognisable people');
    expect(p).toContain('lower half');
    expect(picturePrompt({ brief: 'A loom', template: 'offer' })).toContain('framed panel');
    expect(picturePrompt({ brief: 'A loom', template: 'offer' })).not.toContain('Style:');
  });
});
