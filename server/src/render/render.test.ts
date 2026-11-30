import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { RenderUnavailable, renderSlide, renderVideo, SIZES, type BrandKit, type Ratio, type Slide } from './index.ts';
import { fitText } from './templates/kit.ts';
import { renderDraftVideo } from '../domain/studio/rendering.ts';

const colours = { primary: '#0f5257', text: '#141414', background: '#f4efe6', accent: '#c6a46a' };
const solid = (w: number, h: number, c: string) =>
  sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer();
const ratios = Object.keys(SIZES) as Ratio[];
const templates = ['headline', 'offer', 'quote'] as const;
const slide = (template: Slide['template'], headline = 'हिमाल पश्मिना — १५% छुट'): Slide => ({ template, headline, subline: 'Handwoven in Bhaktapur', badge: '१५% छुट' });
const px = async (png: Uint8Array) => sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });

describe('renderSlide', () => {
  for (const t of templates)
    it(`${t}: exact size at every ratio`, async () => {
      for (const r of ratios) {
        const out = await renderSlide(slide(t), { colours }, r);
        const meta = await sharp(out.png).metadata();
        expect([meta.width, meta.height, out.width, out.height]).toEqual([SIZES[r].width, SIZES[r].height, SIZES[r].width, SIZES[r].height]);
      }
    });

  it('corner is the background and text pixels are present', async () => {
    const { png } = await renderSlide(slide('headline'), { colours }, '1:1');
    const { data, info } = await px(png);
    expect([...data.subarray(0, 3)]).toEqual([0xf4, 0xef, 0xe6]);
    let dark = 0;
    for (let i = 0; i < data.length; i += info.channels) if (data[i]! < 40 && data[i + 1]! < 40 && data[i + 2]! < 40) dark++;
    expect(dark).toBeGreaterThan(1000);
  });

  it('long text reports overflow without throwing', { timeout: 120000 }, async () => {
    for (const t of templates) {
      expect((await renderSlide(slide(t, 'शब्द '.repeat(100)), { colours }, '1:1')).overflow).toBe(true);
      expect((await renderSlide(slide(t, 'x'.repeat(80)), { colours }, '9:16')).overflow).toBe(true);
      expect((await renderSlide(slide(t, 'Twenty characters ok'), { colours }, '16:9')).overflow).toBe(false);
    }
  });

  it('a headline of one word too long for the card reports overflow without throwing', { timeout: 120000 }, async () => {
    for (const t of templates) expect([t, (await renderSlide({ template: t, headline: 'x'.repeat(600) }, { colours }, '1:1')).overflow]).toEqual([t, true]);
  });

  it('wide, tall and absent logos stay inside the box and absence leaves no mark', async () => {
    for (const [w, h] of [[600, 100], [100, 600]] as const) {
      const kit: BrandKit = { colours, logo: await solid(w, h, '#ff0000') };
      const { data, info } = await px((await renderSlide(slide('headline'), kit, '1:1')).png);
      let [x0, y0, x1, y1] = [info.width, info.height, 0, 0];
      for (let i = 0; i < data.length; i += 3) {
        if (!(data[i]! > 200 && data[i + 1]! < 60 && data[i + 2]! < 60)) continue; // the logo's red
        const [x, y] = [(i / 3) % info.width, Math.floor(i / 3 / info.width)];
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
      expect(x1).toBeGreaterThan(x0);
      expect(x0).toBeGreaterThanOrEqual(86);
      expect(y0).toBeGreaterThanOrEqual(86);
      expect(x1).toBeLessThanOrEqual(86 + 324);
      expect(y1).toBeLessThanOrEqual(86 + 98);
      expect((x1 - x0 + 1) / (y1 - y0 + 1)).toBeCloseTo(w / h, 0); // not stretched
    }
    expect((await renderSlide(slide('quote'), { colours }, '4:5')).width).toBe(1080);
  });

  it('a long headline that has room on a tall card is neither flagged nor cut', async () => {
    const long = 'Our Bhaktapur weavers spent the whole monsoon preparing a new collection of handwoven pashmina shawls, scarves and blankets in twelve colours, and every piece is now ready in our Thamel store for winter';
    for (const t of templates)
      for (const r of ['4:5', '9:16'] as const) expect([t, r, (await renderSlide(slide(t, long), { colours }, r)).overflow]).toEqual([t, r, false]);
  });

  it('a web address breaks at its slashes without counting as overflow', async () => {
    for (const t of templates)
      expect([t, (await renderSlide(slide(t, 'Order online at https://himalpashmina.com.np/collections/winter-2026 today'), { colours }, '1:1')).overflow]).toEqual([t, false]);
  });

  it('a price stays on one line with its currency', async () => {
    const cases = [
      ['headline', 'Dashain offer: हिमाल पश्मिना shawls now रु १,४९९ only', 'रु'],
      ['offer', 'Handwoven pashmina shawls now only Rs. 1,499 this week', 'Rs.'],
      ['headline', 'शुद्ध पश्मिना सल अब जम्मा रु. १,४९९ मा', 'रु.'],
    ] as const;
    for (const [t, h, cur] of cases) {
      const { png } = await renderSlide({ template: t, headline: h }, { colours }, '1:1');
      const bound = await renderSlide({ template: t, headline: h.replace(`${cur} `, `${cur}\u00A0`) }, { colours }, '1:1');
      expect([h, Buffer.from(png).equals(Buffer.from(bound.png))]).toEqual([h, true]);
    }
  });

  it('text that does not fit is cut between lines, never through one', async () => {
    const long = 'Our Bhaktapur weavers spent the whole monsoon preparing a new collection of handwoven pashmina shawls, scarves and blankets in twelve colours, and every piece is now ready in our Thamel store for winter';
    const o = { size: 65, min: 65, width: 908, color: '#000000', bold: true, leading: 0.02 };
    const full = await fitText(long, { ...o, maxH: 5000 });
    const alpha = async (b: Buffer) => sharp(b).ensureAlpha().extractChannel(3).raw().toBuffer();
    const fa = await alpha(full.input);
    for (const maxH of [300, 400, 500]) {
      const cut = await fitText(long, { ...o, maxH });
      expect(cut.overflow).toBe(true);
      expect(cut.h).toBeLessThanOrEqual(maxH);
      expect((await alpha(cut.input)).equals(fa.subarray(0, cut.w * cut.h))).toBe(true); // the top of the full text
      expect(fa.subarray(cut.w * cut.h, cut.w * (cut.h + 1)).every((a) => a === 0)).toBe(true); // and the full text has a gap right below the cut
    }
  });

  it('text is drawn in the bundled Noto Sans, not a system face', async () => {
    // "Handwoven" in Noto Sans Bold at 100 px is 578 px of ink; Helvetica, the macOS fallback, is 549
    const t = await fitText('Handwoven', { size: 100, min: 100, width: 3000, maxH: 1000, color: '#000000', bold: true });
    expect(Math.abs(t.w - 578)).toBeLessThanOrEqual(4);
  });

  it('a full-bleed photo is faded behind the top line of a long headline', async () => {
    const photo = await solid(1600, 1000, '#000000');
    const kit: BrandKit = { colours: { primary: '#0f5257', text: '#c00000', background: '#ffffff', accent: '#c00000' } };
    const headline = 'Handwoven pashmina shawls from Bhaktapur, now in twelve new winter colours';
    for (const r of ['1:1', '4:5', '9:16'] as const) {
      const { data, info } = await px((await renderSlide({ template: 'headline', headline, subline: 'Handwoven in Bhaktapur', photo }, kit, r)).png);
      const red = (i: number) => data[i]! > 150 && data[i + 1]! < 60 && data[i + 2]! < 60;
      let top = 0;
      while (![...Array(info.width).keys()].some((x) => red((top * info.width + x) * 3))) top++; // the accent bar above the headline
      expect([r, data[(top * info.width + info.width - 5) * 3]! > 200]).toEqual([r, true]); // the faded photo beside it is near the white background
    }
  });

  it("a quote's attribution stays readable when the primary colour is close to the background", async () => {
    const kit: BrandKit = { colours: { primary: '#ece4d6', text: '#141414', background: '#f4efe6' } };
    const dark = async (s: Slide) => {
      const { data } = await px((await renderSlide(s, kit, '1:1')).png);
      let n = 0;
      for (let i = 0; i < data.length; i += 3) if (data[i]! + data[i + 1]! + data[i + 2]! < 300) n++;
      return n;
    };
    const quote: Slide = { template: 'quote', headline: 'Winter sale' };
    expect((await dark({ ...quote, subline: 'Maya Gurung, Lalitpur' })) - (await dark(quote))).toBeGreaterThan(2000);
  });

  it('a logo made for dark backgrounds gets a plate on a light card; one that shows gets none', async () => {
    // a white wordmark with a small green mark, on transparency (like a "logo-dark-bg.svg")
    const svg = (fill: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="100"><rect width="80" height="100" fill="#1c9a68"/><rect x="120" y="10" width="480" height="80" fill="${fill}"/></svg>`);
    const darkInBox = async (fill: string) => {
      const { data, info } = await px((await renderSlide(slide('headline'), { colours: { ...colours, background: '#ffffff' }, logo: svg(fill) }, '1:1')).png);
      let n = 0;
      for (let y = 70; y < 200; y++) for (let x = 70; x < 430; x++) {
        const i = (y * info.width + x) * 3;
        if (data[i]! + data[i + 1]! + data[i + 2]! < 150) n++;
      }
      return n;
    };
    expect(await darkInBox('#ffffff')).toBeGreaterThan(10000); // the white wordmark sits on a plate of the text colour
    expect(await darkInBox('#c00000')).toBe(0); // a red wordmark shows as it is
  });

  it('every template draws the badge, and a long badge fits at every ratio', async () => {
    const kit: BrandKit = { colours: { ...colours, accent: '#c00000' } };
    const red = async (s: Slide, r: Ratio) => {
      const out = await renderSlide(s, kit, r);
      const { data } = await px(out.png);
      let n = 0;
      for (let i = 0; i < data.length; i += 3) if (data[i]! > 150 && data[i + 1]! < 60 && data[i + 2]! < 60) n++;
      return { n, overflow: out.overflow };
    };
    for (const t of templates)
      for (const r of ratios) {
        const base: Slide = { template: t, headline: 'Fees to college', subline: 'Fee goes to the college' };
        const plain = await red(base, r);
        const tagged = await red({ ...base, badge: 'Fees reach the college, not the household' }, r);
        expect([t, r, tagged.n - plain.n > 20000, tagged.overflow]).toEqual([t, r, true, false]); // the accent pill is there
      }
  });

  it("a badge's text stays inside its pill when it wraps", async () => {
    const kit: BrandKit = { colours: { primary: '#0f5257', text: '#000000', background: '#ffffff', accent: '#f2b33d' } };
    for (const r of ['1:1', '16:9'] as const) {
      const { data, info } = await px((await renderSlide({ template: 'offer', headline: 'Fees to college', badge: 'Fees reach the college, not the household, every single term' }, kit, r)).png);
      const at = (x: number, y: number) => (y * info.width + x) * 3;
      const fill = (x: number, y: number) => data[at(x, y)]! > 220 && data[at(x, y) + 1]! > 150 && data[at(x, y) + 1]! < 200 && data[at(x, y) + 2]! < 90;
      let [x0, y0, x1, y1] = [info.width, info.height, 0, 0];
      for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (fill(x, y)) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      let outside = 0; // text pixels with no pill on one side of them in their row
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const i = at(x, y);
          if (data[i]! + data[i + 1]! + data[i + 2]! > 200) continue;
          let [l, rt] = [false, false];
          for (let u = x0; u < x && !l; u++) l = fill(u, y);
          for (let u = x + 1; u <= x1 && !rt; u++) rt = fill(u, y);
          if (!l || !rt) outside++;
        }
      expect([r, outside]).toEqual([r, 0]);
    }
  });

  it('a photo renders for every template', async () => {
    const photo = await solid(400, 300, '#336699');
    for (const t of templates) expect((await renderSlide({ ...slide(t), photo }, { colours }, '16:9')).width).toBe(1920);
  });
});

const ffmpegHere = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

describe('renderVideo', () => {
  it.skipIf(!ffmpegHere)('joins frames into an H.264 MP4 of the right length', async () => {
    const frames = await Promise.all(['#ff0000', '#00ff00', '#0000ff'].map((c) => solid(320, 180, c)));
    // Its own temp root: the shared one also holds other renders running at the same time, so counting it races.
    const root = mkdtempSync(join(tmpdir(), 'video-test-'));
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = root;
    let out: Awaited<ReturnType<typeof renderVideo>>;
    try {
      expect(tmpdir()).toBe(root);
      out = await renderVideo({ frames, secondsEach: [2, 2, 2] });
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
    }
    const { mp4, seconds } = out;
    expect(seconds).toBe(6);
    expect(readdirSync(root)).toEqual([]); // the render's working folder is gone
    const f = join(mkdtempSync(join(tmpdir(), 'probe-')), 'v.mp4');
    writeFileSync(f, mp4);
    const p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,pix_fmt,r_frame_rate:format=duration', '-of', 'json', f]).toString());
    expect(p.streams[0]).toMatchObject({ codec_name: 'h264', width: 320, height: 180, pix_fmt: 'yuv420p', r_frame_rate: '30/1' });
    expect(Math.abs(Number(p.format.duration) - 6)).toBeLessThan(0.2);
  });

  it.skipIf(!ffmpegHere)('keeps brand colours: BT.709, tagged, as players assume for HD video', async () => {
    const { mp4 } = await renderVideo({ frames: [await solid(1080, 1920, '#1c9a68')], secondsEach: [1] });
    const f = join(mkdtempSync(join(tmpdir(), 'probe-')), 'v.mp4');
    writeFileSync(f, mp4);
    const p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_space,color_primaries,color_transfer', '-of', 'json', f]).toString());
    expect(p.streams[0]).toMatchObject({ color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709' });
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', 'scale=in_color_matrix=bt709:in_range=tv,format=rgb24', '-frames:v', '1', '-f', 'rawvideo', '-'], { maxBuffer: 1e8 });
    const at = (960 * 1080 + 540) * 3;
    for (const [i, want] of [0x1c, 0x9a, 0x68].entries()) expect(Math.abs(rgb[at + i]! - want)).toBeLessThanOrEqual(3);
  });

  it.skipIf(!ffmpegHere)("a draft's video ends on a card with the logo and the call to action, held 2 seconds", async () => {
    const kit: BrandKit = { colours, logo: await solid(300, 100, '#ff0000') };
    const scene = [await sharp({ create: { width: 1080, height: 1920, channels: 4, background: '#0000ff' } }).png().toBuffer()]; // RGBA, as cards are
    const video = (cta: string) => renderDraftVideo({ renderSlide, renderVideo }, { frames: scene, secondsEach: [1], cta, kit, ratio: '9:16' });
    const v = await video('Order today at our Thamel store');
    expect([v.seconds, v.overflow]).toEqual([3, false]);
    const f = join(mkdtempSync(join(tmpdir(), 'probe-')), 'v.mp4');
    writeFileSync(f, v.mp4);
    expect(Math.abs(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString()) - 3)).toBeLessThan(0.1);
    const frame = (t: number) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', f, '-vf', 'scale=in_color_matrix=bt709:in_range=tv,format=rgb24', '-frames:v', '1', '-f', 'rawvideo', '-'], { maxBuffer: 1e8 });
    const rgb = (b: Buffer, x: number, y: number) => [...b.subarray((y * 1080 + x) * 3, (y * 1080 + x) * 3 + 3)];
    expect(rgb(frame(0.5), 5, 5)).toEqual([expect.closeTo(0, -1), expect.closeTo(0, -1), expect.closeTo(255, -1)]); // the scene
    const end = frame(2.5);
    expect(rgb(end, 5, 5).map((v, i) => Math.abs(v - [0xf4, 0xef, 0xe6][i]!) <= 4)).toEqual([true, true, true]); // the card's background
    expect(rgb(end, 86 + 150, 86 + 45)[0]).toBeGreaterThan(200); // the logo
    expect((await video('  ')).seconds).toBe(1); // no call to action, no closing card
    expect((await video('x'.repeat(80))).overflow).toBe(true);
  });

  it.skipIf(!ffmpegHere)('crossfades between scenes at the cuts without changing the length, whatever the PNG format', async () => {
    const red = await solid(320, 180, '#ff0000'); // RGB
    const blue = await sharp({ create: { width: 320, height: 180, channels: 4, background: '#0000ff' } }).png().toBuffer(); // RGBA
    const { mp4 } = await renderVideo({ frames: [red, blue, red], secondsEach: [1, 2, 1] });
    const f = join(mkdtempSync(join(tmpdir(), 'probe-')), 'v.mp4');
    writeFileSync(f, mp4);
    expect(Math.abs(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString()) - 4)).toBeLessThan(0.05);
    const at = (t: number) => {
      const b = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', f, '-vf', 'scale=in_color_matrix=bt709:in_range=tv,format=rgb24', '-frames:v', '1', '-f', 'rawvideo', '-']);
      const [r, , bl] = b.subarray((90 * 320 + 160) * 3);
      return r! > 200 && bl! < 60 ? 'red' : bl! > 200 && r! < 60 ? 'blue' : r! > 60 && bl! > 60 ? 'mix' : 'other';
    };
    expect([0.5, 1, 2, 3, 3.6].map(at)).toEqual(['red', 'mix', 'blue', 'mix', 'red']);
  });

  it('throws RenderUnavailable when ffmpeg is not on the PATH', async () => {
    const saved = process.env.PATH;
    process.env.PATH = '';
    try {
      await expect(renderVideo({ frames: [await solid(64, 64, '#fff')], secondsEach: [1] })).rejects.toBeInstanceOf(RenderUnavailable);
    } finally {
      process.env.PATH = saved;
    }
  });
});
