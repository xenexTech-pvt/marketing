import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../http/errors.ts';
import { extractText, jsonLine, readJson } from './extract-text.ts';
import { bytesMatch, UPLOAD_TYPES } from './uploads.ts';

const file = (name: string) => new Uint8Array(readFileSync(new URL(`../../../test/fixtures/base/files/${name}`, import.meta.url)));

describe('extractText', () => {
  it('reads a PDF text layer and counts its pages', async () => {
    const r = await extractText(file('text.pdf'), 'application/pdf');
    expect(r.text).toContain('Himal Tea House sells hand-rolled green tea since 1998.');
    expect(r.pages).toBe(1);
  });

  it('gives null text for a PDF with no text layer', async () => {
    expect(await extractText(file('scan.pdf'), 'application/pdf')).toEqual({ text: null, pages: 1 });
  });

  it('reads a DOCX', async () => {
    const r = await extractText(file('guide.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect(r.text).toContain('Brand guide: our tone is warm and plain.');
    expect(r.text).toContain('हिमाल पश्मिना');
  });

  describe('DOCX zip limits', () => {
    const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const patch = (fn: (v: DataView, cd: number, eocd: number) => void) => {
      const b = file('guide.docx');
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      let eocd = b.length - 22;
      while (v.getUint32(eocd, true) !== 0x06054b50) eocd--;
      fn(v, v.getUint32(eocd + 16, true), eocd);
      return b;
    };
    it('refuses a central directory that declares over 100 MB', async () => {
      const b = patch((v, cd) => v.setUint32(cd + 24, 101 * 1024 * 1024, true));
      await expect(extractText(b, DOCX)).rejects.toThrow(/uncompress/i);
    });
    it('refuses more than 2,000 entries and Zip64', async () => {
      await expect(extractText(patch((v, _cd, e) => v.setUint16(e + 10, 2001, true)), DOCX)).rejects.toThrow(/entries/i);
      await expect(extractText(patch((v, _cd, e) => v.setUint16(e + 10, 0xffff, true)), DOCX)).rejects.toThrow(/Zip64/i);
    });
  });

  it('gives null text for an image', async () => {
    expect((await extractText(file('logo.png'), 'image/png')).text).toBeNull();
  });

  describe('JSON', () => {
    const bytes = (s: string) => new TextEncoder().encode(s);
    const read = (s: string) => extractText(bytes(s), 'application/json');

    it('stores one line per value, with its key path and the value as written, and leaves out empty values', async () => {
      const doc = { a: { label: 'Trading name', value: 'Ilam Leaf Co. "Tea" \\ Ltd.' }, list: ['Warm', '', 'Plain'], n: 1200, none: null, blank: '  ' };
      const { text } = await read(JSON.stringify(doc));
      expect(text!.split('\n')).toEqual(['a.label: Trading name', 'a.value: Ilam Leaf Co. "Tea" \\ Ltd.', 'list.0: Warm', 'list.2: Plain', 'n: 1200']);
      expect(jsonLine(['a', 'value'], doc.a.value)).toBe('a.value: Ilam Leaf Co. "Tea" \\ Ltd.');
    });

    it('reads a file saved with a byte order mark', async () => {
      expect((await read('﻿{"a":"b"}')).text).toBe('a: b');
    });

    it('cleans control characters out of values and keys, so the text can be stored', async () => {
      const { text } = await read('{"na\\u0000me":"Ilam\\u0000 Leaf\\u0007\\u202e"}');
      expect(text).toBe('name: Ilam Leaf');
    });

    it('refuses a file over 1 MB, an array, a bare value, broken JSON and deep nesting', async () => {
      await expect(read(`{"a":"${'x'.repeat(5 * 1024 * 1024)}"}`)).rejects.toThrow(/1 MB/);
      await expect(read('[{"a":"b"}]')).rejects.toThrow(/one object/);
      await expect(read('"Ilam"')).rejects.toThrow(/one object/);
      await expect(read('null')).rejects.toThrow(/one object/);
      await expect(read('{"a":')).rejects.toThrow(/not valid JSON/);
      await expect(read(`{"a":${'['.repeat(30)}"x"${']'.repeat(30)}}`)).rejects.toThrow(/deeper/);
      await expect(read(`{"a":${'['.repeat(200_000)}${']'.repeat(200_000)}}`)).rejects.toThrow(ValidationError);
    });

    it('accepts JSON as text, and refuses bytes that are not text', () => {
      expect(UPLOAD_TYPES['application/json']).toBe('json');
      expect(bytesMatch('application/json', bytes('{"a":1}'))).toBe(true);
      expect(bytesMatch('application/json', new Uint8Array([0x7b, 0, 0x7d]))).toBe(false);
      expect(bytesMatch('application/json', file('text.pdf'))).toBe(false);
    });

    it('reads the JSON object back for the importer', () => {
      expect(readJson(bytes('{"brand_book":{}}'))).toEqual({ brand_book: {} });
    });
  });
});
