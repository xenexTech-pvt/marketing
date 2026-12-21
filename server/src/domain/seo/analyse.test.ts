import { describe, expect, it } from 'vitest';
import type { SeoPage } from '../../db/schema/seo.ts';
import { findIssues, readPage } from './analyse.ts';

const page = (html: string, o: Partial<SeoPage> = {}): SeoPage => ({
  url: 'https://s.example/', finalUrl: 'https://s.example/', status: 200, ms: 100, bytes: 1000, blocked: null, ...readPage(html, 'https://s.example/'), ...o,
});

describe('site audit rules', () => {
  it('reads titles, headings, alt text, structured data and same-site links from the markup', () => {
    const p = readPage(
      `<title>  A  tea shop </title><meta name="description" content="d"><h1>One</h1><h1>Two</h1><img src=a><img src=b alt=""><script type="application/ld+json">{"@type":"Organization"}</script><a href="/x#top">x</a><a href="https://other.example/">o</a><a href="/file.pdf">f</a>`,
      'https://s.example/',
    );
    expect(p).toMatchObject({ title: 'A tea shop', description: 'd', h1: ['One', 'Two'], images: 2, imagesWithoutAlt: 1, structuredData: ['Organization'], links: ['https://s.example/x'] });
  });

  it('turns measurements into issues with evidence, most severe first; an empty alt is not a problem', () => {
    const issues = findIssues([page('<title>Short</title><h1>H</h1><img src=a alt="">', { ms: 2400 })], [{ from: 'https://s.example/', to: 'https://s.example/old', status: 404 }], true);
    expect(issues.map((i) => i.kind)).toEqual(['broken_link:/old', 'description_missing', 'slow_response', 'structured_data_missing', 'viewport_missing', 'canonical_missing', 'title_short']);
    expect(issues.find((i) => i.kind === 'slow_response')!.evidence).toContain('2400 ms');
  });

  it('a page robots.txt kept us from reading raises no content issues', () => {
    expect(findIssues([page('', { blocked: 'robots.txt disallows /x', status: 0 })], [], true)).toEqual([]);
  });
});
