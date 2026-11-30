import { describe, expect, it } from 'vitest';
import { F1, F2, fact } from '../../../test/fixtures/plan/facts.ts';
import { composeCopy, composeScenes, composeSlides, kindFor, planCta, withoutClosingCta } from './compose.ts';

describe('composeCopy', () => {
  it('leaves out a claim citing an unknown fact, keeps a non-claim, and joins only kept sentences in order', () => {
    const r = composeCopy({
      facts: [fact(F1)],
      sentences: [
        { text: 'Warm pashmina.', claim: true, factIds: [F1, F2] },
        { text: 'Lowest price in Kathmandu.', claim: true, factIds: [F2] },
        { text: 'Come and see.', claim: false },
        { text: 'Unproven.', claim: true },
      ],
    });
    expect(r.leftOut).toEqual([
      { text: 'Lowest price in Kathmandu.', reason: 'the fact it cites is not one of the approved facts' },
      { text: 'Unproven.', reason: 'no approved fact' },
    ]);
    expect(r.sentences).toEqual([{ text: 'Warm pashmina.', claim: true, factIds: [F1] }, { text: 'Come and see.', claim: false, factIds: [] }]);
    expect(r.caption).toBe('Warm pashmina. Come and see.');
  });
});

describe('composeSlides and composeScenes', () => {
  it('apply the caption rule to each card and list a left-out card with where it was', () => {
    const slides = composeSlides([
      { headline: 'Apply from your phone', claim: true, factIds: [F1, F2] },
      { headline: 'No collateral', subline: 'Ever', claim: true, factIds: [] },
      { headline: 'Who can apply?' },
      { headline: 'Approved by NRB', claim: true, factIds: [F2] },
    ], [fact(F1)]);
    expect(slides.kept).toEqual([{ headline: 'Apply from your phone', claim: true, factIds: [F1] }, { headline: 'Who can apply?', factIds: [] }]);
    expect(slides.leftOut).toEqual([
      { text: 'No collateral Ever', where: 'slide 2', reason: 'no approved fact' },
      { text: 'Approved by NRB', where: 'slide 4', reason: 'the fact it cites is not one of the approved facts' },
    ]);
    const scenes = composeScenes([{ onScreenText: 'Loan in 4 days', voiceover: 'Guaranteed.', shot: 's', seconds: 2, claim: true }], [fact(F1)]);
    expect(scenes).toEqual({ kept: [], leftOut: [{ text: 'Loan in 4 days Guaranteed.', where: 'scene 1', reason: 'no approved fact' }] });
  });
});

describe('planCta', () => {
  it("fills only the one brand language written in the plan item's CTA's script", () => {
    expect(['en', 'ne'].map((l) => planCta('Check your eligibility at unnatiapp.com/loan', l, ['en', 'ne']))).toEqual(['Check your eligibility at unnatiapp.com/loan', '']);
    expect(['en', 'ne'].map((l) => planCta('unnatiapp.com/loan मा योग्यता जाँच्नुहोस्', l, ['en', 'ne']))).toEqual(['', 'unnatiapp.com/loan मा योग्यता जाँच्नुहोस्']);
    expect(planCta('योग्यता जाँच्नुहोस्', 'ne', ['ne', 'hi'])).toBe(''); // two languages share the script: which one is unknown
    expect(planCta('Visit us', 'xx', ['xx'])).toBe(''); // a language whose script is unknown
  });
});

describe('withoutClosingCta', () => {
  it('drops a closing sentence that says the call to action again, however it is cased, spaced or ended', () => {
    const s = (...texts: string[]) => texts.map((text) => ({ text }));
    expect(withoutClosingCta(s('Fees go to the college.', 'Start your​ application  from your Phone.'), 'Start your application from your phone')).toEqual(s('Fees go to the college.'));
    expect(withoutClosingCta(s('शुल्क कलेजमा जान्छ।', 'फोनबाट आवेदन सुरु गर्नुहोस्।'), 'फोनबाट आवेदन सुरु गर्नुहोस्')).toEqual(s('शुल्क कलेजमा जान्छ।'));
    expect(withoutClosingCta(s('Start​ now.', 'Fees go to the college.'), 'Start now')).toEqual(s('Start​ now.', 'Fees go to the college.'));
    expect(withoutClosingCta(s('Start now.'), '')).toEqual(s('Start now.'));
  });
});

describe('kindFor', () => {
  it('maps formats to kinds', () => {
    expect(['carousel', 'short_video', 'image', 'text', 'blog', null].map(kindFor)).toEqual(['carousel', 'video', 'static', 'post', 'post', 'post']);
  });
});
