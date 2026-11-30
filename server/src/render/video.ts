import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export class RenderUnavailable extends Error {}

const FPS = 30;
const FADE = 0.4;

function run(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    p.on('error', (e: NodeJS.ErrnoException) =>
      reject(e.code === 'ENOENT' ? new RenderUnavailable('ffmpeg is not on the PATH') : e),
    );
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${err}`))));
  });
}

/**
 * Joins PNG frames into an H.264 yuv420p 30 fps MP4, each frame held for its seconds. Each cut is a short crossfade
 * centred on it, so every scene keeps its seconds and the length is their sum.
 */
export async function renderVideo(i: {
  frames: Uint8Array[];
  secondsEach: number[];
}): Promise<{ mp4: Uint8Array; seconds: number }> {
  if (!i.frames.length || i.frames.length !== i.secondsEach.length) throw new Error('frames and secondsEach must match');
  const dir = await mkdtemp(join(tmpdir(), 'render-'));
  try {
    const seconds = i.secondsEach.reduce((a, b) => a + b, 0);
    const fade = Math.min(FADE, ...i.secondsEach);
    const inputs: string[] = [];
    const graph: string[] = [];
    let start = 0; // where this scene's cut falls
    for (const [n, f] of i.frames.entries()) {
      await writeFile(join(dir, `f${n}.png`), f);
      // each still runs a fade longer than its scene: half a fade goes to the crossfade on either side
      inputs.push('-loop', '1', '-framerate', String(FPS), '-t', String(i.secondsEach[n]! + fade), '-i', join(dir, `f${n}.png`));
      // Even dimensions are required by yuv420p. The default conversion is BT.601 and untagged, which players read as
      // BT.709 for HD, shifting every brand colour (#1c9a68 shows as #118b68); convert to BT.709 and say so.
      graph.push(`[${n}:v]scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv[s${n}]`);
      if (n) graph.push(`[${n === 1 ? 's0' : `x${n - 1}`}][s${n}]xfade=transition=fade:duration=${fade}:offset=${start - fade / 2}[x${n}]`);
      start += i.secondsEach[n]!;
    }
    await run([
      '-y', ...inputs, '-filter_complex', graph.join(';'), '-map', `[${i.frames.length > 1 ? `x${i.frames.length - 1}` : 's0'}]`,
      '-t', String(seconds), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart',
      join(dir, 'out.mp4'),
    ]);
    return { mp4: await readFile(join(dir, 'out.mp4')), seconds };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
