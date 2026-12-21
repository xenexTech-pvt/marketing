import { expect, test } from './signed';

// SEO and GEO against a stubbed API. Bodies follow server/openapi.json.
const B = 'brand-1';
const NOW = '2026-12-15T06:00:00.000Z';
const brand = { id: B, name: 'Pahad Tea Co.', slug: 'pahad', website: 'https://pahad.example', country: 'NP', timezone: 'Asia/Kathmandu', currency: 'NPR', defaultLanguage: 'en', languages: ['en'], status: 'active', createdAt: NOW };
const money = { usd: '0.0100', npr: '1.40' };

const page = (o: object = {}) => ({
  url: 'https://pahad.example/', finalUrl: 'https://pahad.example/', status: 200, ms: 180, bytes: 24_000, blocked: null, title: 'Pahad Tea', description: null, h1: ['Pahad Tea'], headings: 3,
  images: 4, imagesWithoutAlt: 2, imagesWithoutSize: 0, blockingScripts: 0, canonical: null, viewport: true, structuredData: [], ...o,
});
const audit = {
  id: 'a1', siteUrl: 'https://pahad.example', pageCap: 25, state: 'completed', error: null, startedAt: NOW, finishedAt: '2026-12-14T06:00:00.000Z', createdAt: NOW,
  estimate: { usd: '0.0000', npr: '0.00' }, actual: { usd: '0.0000', npr: '0.00' },
  counts: { pages: 2, blocked: 0, links: 3, brokenLinks: 1, issues: 2, high: 1, medium: 1, low: 0 },
  issues: [
    { key: 'broken_link:/old:/about', url: '/about', kind: 'broken_link:/old', severity: 'high', issue: 'Broken link', evidence: 'Links to /old, which answers 404', fix: 'Fix the link, or restore or redirect the page', owner: 'Content' },
    { key: 'description_missing:/', url: '/', kind: 'description_missing', severity: 'medium', issue: 'No meta description', evidence: 'The page has no meta description', fix: 'Write a summary', owner: 'Content' },
  ],
  pages: [page(), page({ url: 'https://pahad.example/about', finalUrl: 'https://pahad.example/about', ms: 320 })],
  brokenLinks: [{ from: 'https://pahad.example/about', to: 'https://pahad.example/old', status: 404 }],
};
const score = { relevance: 5, intent: 5, feasibility: 4, conversion: 4, evidence: 2, effort: 'M', score: 5.1 };
const topic = (o: object = {}) => ({
  id: 't1', topic: 'ilam tea delivery pokhara', intent: 'transactional', rationale: 'The site says it delivers to Pokhara', factIds: ['f1'], opportunity: null, searchVolume: null, score,
  status: 'proposed', createdAt: NOW, brief: null, ...o,
});
const overview = (o: object = {}) => ({
  site: 'https://pahad.example', staleAfterDays: 14, lastCompletedAt: '2026-12-14T06:00:00.000Z', stale: false, audit,
  scoreFormula: 'score = relevance × intent × feasibility × conversion × evidence ÷ 3125 × 10 ÷ effort weight (S 1, M 1.5, L 2)', volumeSource: null,
  prices: { topics: money, geo: money, brief: money }, topics: [topic()],
  geo: { check: null, answers: [], shares: { answers: 0, mentioned: 0, cited: 0, judged: 0, accurate: 0 } }, ...o,
});

test('SEO and GEO: the audit issues with their evidence, the scored topics, a brief sent to Studio, and a logged AI answer', async ({ page }) => {
  let state = overview();
  const posts: string[] = [];
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const send = (data: unknown, st = 200) => route.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/api/brands') return send([brand]);
    if (path === `/api/brands/${B}`) return send(brand);
    if (path === `/api/brands/${B}/seo`) return send(state);
    if (req.method() === 'POST') posts.push(`${path.replace(`/api/brands/${B}/seo`, '')}${req.postData() ? ` ${req.postData()}` : ''}`);
    if (path === `/api/brands/${B}/seo/briefs/b1/studio`) {
      state = overview({ topics: [topic({ brief: { id: 'b1', title: 'Ilam tea delivered to Pokhara', audience: 'Home buyers in Pokhara', sections: [{ heading: 'How delivery works', points: ['Delivery takes 3 to 5 days'] }], draftId: 'd1' } })] });
      return send({ brief: {}, draftId: 'd1' });
    }
    if (path === `/api/brands/${B}/seo/answers`) {
      state = overview({ geo: { check: null, answers: [{ id: 'n1', engine: 'Engine A', prompt: 'Where to buy Ilam tea?', answer: '<b>Try Pahad Tea</b>', mentioned: true, citedUrls: ['https://pahad.example/x'], accurate: 'yes', note: null, answeredOn: '2026-12-15', author: 'owner', createdAt: NOW }], shares: { answers: 1, mentioned: 1, cited: 1, judged: 1, accurate: 1 } } });
      return send(state.geo.answers[0], 201);
    }
    return send({ error: { code: 'not_stubbed', message: path } }, 404);
  });
  await page.goto(`/app/b/${B}/seo`);

  // Technical SEO: what was measured, worst first.
  await expect(page.getByRole('heading', { name: 'Technical issues, by priority' })).toBeVisible();
  const first = page.getByRole('row').filter({ hasText: 'Broken link' });
  await expect(first).toContainText('Links to /old, which answers 404');
  await expect(first).toContainText('High');
  await expect(page.getByRole('row').filter({ hasText: '/about' }).filter({ hasText: '320 ms' })).toBeVisible();

  // Topics: every score part is shown and the volume is unknown, never invented.
  await page.getByRole('tab', { name: 'Keywords and content' }).click();
  const row = page.getByRole('row').filter({ hasText: 'ilam tea delivery pokhara' });
  await expect(row).toContainText('Unknown');
  await expect(row).toContainText('5.1');

  // The brief goes to Studio once, and the topic then links to its draft.
  state = overview({ topics: [topic({ brief: { id: 'b1', title: 'Ilam tea delivered to Pokhara', audience: 'Home buyers in Pokhara', sections: [{ heading: 'How delivery works', points: ['Delivery takes 3 to 5 days'] }], draftId: null } })] });
  await page.reload();
  await page.getByRole('tab', { name: 'Keywords and content' }).click();
  await page.getByRole('button', { name: 'Send to Studio' }).click();
  await expect(page.getByRole('link', { name: 'Open in Studio' })).toHaveAttribute('href', `/app/b/${B}/studio/drafts/d1`);
  expect(posts).toContain('/briefs/b1/studio');

  // AI visibility: a pasted answer is logged with its engine and date, shown as text.
  await page.getByRole('tab', { name: 'AI search visibility' }).click();
  await page.getByLabel('Engine').fill('Engine A');
  await page.getByLabel('Question you asked').fill('Where to buy Ilam tea?');
  await page.getByLabel('Answer you got (paste it)').fill('<b>Try Pahad Tea</b>');
  await page.getByLabel('The answer mentions the brand').check();
  await page.getByRole('button', { name: 'Log the answer' }).click();
  await expect(page.getByText('<b>Try Pahad Tea</b>')).toBeVisible();
  await expect(page.locator('b', { hasText: 'Try Pahad Tea' })).toHaveCount(0);
  expect(posts.find((p) => p.startsWith('/answers'))).toContain('"engine":"Engine A"');
  await expect(page.getByLabel('Counted apart')).toContainText('Mention share');
});
