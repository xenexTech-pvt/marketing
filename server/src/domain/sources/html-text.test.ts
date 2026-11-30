import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { htmlText, htmlTitle } from './html-text.ts';

const nepali = readFileSync(new URL('../../../test/fixtures/base/site/nepali.html', import.meta.url), 'utf8');

describe('htmlText', () => {
  it('drops script, style and nav and keeps Devanagari intact', () => {
    const text = htmlText(nepali);
    expect(text).toContain('हिमाल पश्मिना');
    expect(text).toContain('हामी १९९८ देखि हातले बुनेको पश्मिना बनाउँछौं।');
    expect(text).toContain('Prices from NPR 4,500 & up.');
    expect(text).not.toContain('tracker');
    expect(text).not.toContain('color: red');
    expect(text).not.toContain('हाम्रो बारेमा');
  });

  const encode = (key: number, s: string) => key.toString(16).padStart(2, '0') + [...s].map((c) => (c.charCodeAt(0) ^ key).toString(16).padStart(2, '0')).join('');

  it('puts the decoded address where Cloudflare email protection hid it', () => {
    const hex = encode(0x2a, 'a@b.co');
    const text = htmlText(
      `<body><p>Write to <a class="__cf_email__" href="/cdn-cgi/l/email-protection" data-cfemail="${hex}">[email&#160;protected]</a> today.</p></body>`,
    );
    expect(text).toBe('Write to a@b.co today.');
  });

  it('leaves the placeholder when the hex is odd, not hex, or not an address', () => {
    for (const hex of ['2a4', 'zz11', encode(0x2a, 'hello')]) {
      expect(htmlText(`<body><a data-cfemail="${hex}">[email&#160;protected]</a></body>`)).toBe('[email protected]');
    }
  });

  it('never lets the decoder put words in the text that a reader does not see', () => {
    // Entities in the decoded value would be read as markup and become spaces and line breaks.
    const sentence = encode(0x2a, 'We&#32;are&#32;licensed&#32;by&#32;NRB.&#10;Rates&#32;from&#32;1%@x.co');
    expect(htmlText(`<body><a data-cfemail="${sentence}">[email&#160;protected]</a></body>`)).toBe('[email protected]');
    // An element that shows its own words keeps them.
    const address = encode(0x2a, 'a@b.co');
    expect(htmlText(`<body><p data-cfemail="${address}">We are not licensed by anyone.</p></body>`)).toBe('We are not licensed by anyone.');
  });

  it('reads the title', () => {
    expect(htmlTitle(nepali)).toBe('हिमाल पश्मिना');
  });
});
