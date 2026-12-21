import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RenderUnavailable } from './video.ts';

export type VideoInfo = { seconds: number; width: number; height: number; codec: string; audioCodec: string | null; hasAudio: boolean };

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 10 * 1024 * 1024, timeout: 60_000 }, (e, stdout, stderr) => {
      if (!e) return resolve(stdout);
      const code = (e as NodeJS.ErrnoException).code;
      reject(code === 'ENOENT' ? new RenderUnavailable(`${cmd} is not on the PATH`) : new Error(`${cmd} failed: ${String(stderr).slice(-500)}`));
    }),
  );
}

/** Reads a video's length, size and codecs with ffprobe (no shell). Throws RenderUnavailable without ffprobe, Error for a file it cannot read. */
export async function probeVideo(bytes: Uint8Array): Promise<VideoInfo> {
  const dir = await mkdtemp(join(tmpdir(), 'probe-'));
  try {
    const file = join(dir, 'in');
    await writeFile(file, bytes);
    const out = JSON.parse(await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]));
    const streams: { codec_type?: string; codec_name?: string; width?: number; height?: number; duration?: string; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[] }[] = out.streams ?? [];
    const v = streams.find((s) => s.codec_type === 'video');
    if (!v?.width || !v.height || !v.codec_name) throw new Error('The file has no video stream');
    const a = streams.find((s) => s.codec_type === 'audio');
    // A phone video is often stored sideways with a rotation flag: the shape people see is the rotated one.
    const turn = Math.abs(Number(v.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation ?? v.tags?.rotate ?? 0)) % 180 === 90;
    const seconds = Number(out.format?.duration ?? v.duration);
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('The video has no length');
    return { seconds, width: turn ? v.height : v.width, height: turn ? v.width : v.height, codec: v.codec_name, audioCodec: a?.codec_name ?? null, hasAudio: !!a };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** One frame near the start as a JPEG, for a thumbnail. Throws RenderUnavailable without ffmpeg. */
export async function posterFrame(bytes: Uint8Array, seconds: number): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), 'poster-'));
  try {
    const file = join(dir, 'in');
    await writeFile(file, bytes);
    const out = join(dir, 'poster.jpg');
    await run('ffmpeg', ['-v', 'error', '-ss', String(Math.min(1, seconds / 2)), '-i', file, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', '-y', out]);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
