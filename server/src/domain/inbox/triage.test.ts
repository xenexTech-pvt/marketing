import { describe, expect, it } from 'vitest';
import type { ApprovedFact } from '../../contracts/common.ts';
import { humanOnlyOf, numbersIn, slaDue, slaMinutes, unbackedNumbers } from './triage.ts';

const fact = (value: unknown, unit: string | null = null): ApprovedFact => ({
  id: 'f1', section: 'offer', subjectType: 'product', subjectId: null, subjectName: 'Tea', field: 'delivery', value, unit, language: 'en', sourceId: null, verifiedAt: '2026-12-01T00:00:00Z', expiresAt: null,
});

describe('humanOnlyOf', () => {
  it('finds the topics no AI may answer, whatever the case or look-alike letters', () => {
    expect(humanOnlyOf('My daughter got a rash after drinking this tea')).toBe('safety');
    expect(humanOnlyOf('I will call my LAWYER')).toBe('legal');
    expect(humanOnlyOf('Please delete my data')).toBe('privacy');
    expect(humanOnlyOf('This is a scam')).toBe('crisis');
    // Cyrillic а and е in place of Latin letters, and a zero-width space inside the word
    expect(humanOnlyOf('got a r\u200bash, ill call my lаwуer')).toBe('safety');
  });
  it('leaves ordinary messages to the model and the owner', () => {
    expect(humanOnlyOf('Do you deliver to Pokhara and how long?')).toBeNull();
    expect(humanOnlyOf('Love the packaging, what a crash course in tea')).toBeNull();
  });
});

describe('sla', () => {
  it('is 60 minutes for urgent and human-only, 120 for a complaint, 240 for a question, none for spam', () => {
    expect(slaMinutes({ category: 'question', urgency: 'high', humanOnly: null })).toBe(60);
    expect(slaMinutes({ category: 'other', urgency: 'low', humanOnly: 'safety' })).toBe(60);
    expect(slaMinutes({ category: 'complaint', urgency: 'normal', humanOnly: null })).toBe(120);
    expect(slaMinutes({ category: 'question', urgency: 'normal', humanOnly: null })).toBe(240);
    expect(slaMinutes({ category: 'praise', urgency: 'low', humanOnly: null })).toBe(1440);
    expect(slaMinutes({ category: 'spam', urgency: 'low', humanOnly: null })).toBeNull();
    expect(slaDue(new Date('2026-12-01T00:00:00Z'), { category: 'complaint', urgency: 'normal', humanOnly: null })?.toISOString()).toBe('2026-12-01T02:00:00.000Z');
  });
});

describe('numbers', () => {
  it('reads digits of every script and drops thousands commas', () => {
    expect(numbersIn('Free over NPR 1,500 in 3 to 5 days')).toEqual(['1500', '3', '5']);
    expect(numbersIn('दुई ३ दिन')).toEqual(['3']);
  });
  it('flags a number that no cited fact and no word of the customer carries', () => {
    expect(unbackedNumbers('Delivery takes 3 to 5 days', [fact('3 to 5 days')], 'how long?')).toEqual([]);
    expect(unbackedNumbers('Delivery takes 7 days', [fact('3 to 5 days')], 'how long?')).toEqual(['7']);
    expect(unbackedNumbers('3 tins are NPR 900', [fact('NPR 300', 'per tin')], 'price for 3 tins?')).toEqual(['900']);
  });
});
