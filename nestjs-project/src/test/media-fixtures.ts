import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function runFfmpeg(args: string[], extension: string): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'media-fixture-'));
  const file = join(dir, `out.${extension}`);
  try {
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args, file], {
      stdio: 'pipe',
    });
    return readFileSync(file);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const picture = (size: string, seconds: number) => [
  '-f',
  'lavfi',
  '-i',
  `testsrc=duration=${seconds}:size=${size}:rate=10`,
];
const sound = (seconds: number) => [
  '-f',
  'lavfi',
  '-i',
  `sine=duration=${seconds}`,
];
const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];

/** H.264/AAC MP4. */
export const createMp4 = (size = '320x240', seconds = 1): Buffer =>
  runFfmpeg(
    [...picture(size, seconds), ...sound(seconds), ...H264, '-c:a', 'aac'],
    'mp4',
  );

/** VP8 WebM as recorded live: the header has no duration. */
export const createLiveWebm = (): Buffer =>
  runFfmpeg([...picture('320x240', 1), '-c:v', 'libvpx', '-live', '1'], 'webm');

export const createH264Mkv = (): Buffer =>
  runFfmpeg([...picture('320x240', 1), ...H264], 'mkv');

export const createMpegTs = (): Buffer =>
  runFfmpeg([...picture('320x240', 1), ...H264], 'ts');

export const createAudioMp4 = (): Buffer =>
  runFfmpeg([...sound(1), '-c:a', 'aac'], 'mp4');

/** Width and height of a JPEG, from its SOF marker. */
export function jpegSize(image: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset < image.length) {
    const marker = image[offset + 1];
    if (marker >= 0xc0 && marker <= 0xc3) {
      return {
        height: image.readUInt16BE(offset + 5),
        width: image.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + image.readUInt16BE(offset + 2);
  }
  throw new Error('Not a JPEG image');
}
