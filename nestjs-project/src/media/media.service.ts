import { execFile } from 'node:child_process';
import { Injectable } from '@nestjs/common';
import { InvalidMediaError, MediaUnavailableError } from './media.errors';

export interface MediaMetadata {
  durationSeconds: number | null;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string | null;
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  disposition?: { attached_pic?: number };
}

interface ProbeOutput {
  format?: { format_name?: string; duration?: string };
  streams?: ProbeStream[];
}

/**
 * Files come from users. Without these limits, an HLS playlist renamed to .mp4
 * makes FFmpeg open local files of the worker.
 */
const INPUT_RESTRICTIONS = [
  '-protocol_whitelist',
  'http,https,tcp,tls',
  '-format_whitelist',
  'mov,matroska',
];

const PROBE_TIMEOUT_MS = 60_000;
const THUMBNAIL_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;
const THUMBNAIL_POSITION = 0.1;
const THUMBNAIL_MAX_WIDTH = 1280;

const WEBM_TYPE = 'video/webm';
const WEBM_VIDEO_CODECS = ['vp8', 'vp9', 'av1'];

// Checked first: a dropped connection can also end in "Invalid data found".
const TRANSIENT_FAILURE =
  /Server returned|Connection|Failed to resolve|Input\/output error|timed out|Stream ends prematurely/i;
const FORMAT_REFUSED = /Format not on whitelist/i;
const UNREADABLE = /Invalid data found when processing input/i;

@Injectable()
export class MediaService {
  /** Reads the metadata and checks the content against the declared type. */
  async probe(url: string, declaredType: string): Promise<MediaMetadata> {
    const output = await this.run(
      'ffprobe',
      [
        '-v',
        'error',
        ...INPUT_RESTRICTIONS,
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        '-i',
        url,
      ],
      PROBE_TIMEOUT_MS,
    );
    const { format, streams = [] } = JSON.parse(
      output.toString('utf8'),
    ) as ProbeOutput;

    // Cover art is also reported as a video stream.
    const video = streams.find(
      (s) => s.codec_type === 'video' && !s.disposition?.attached_pic,
    );
    if (!video?.codec_name || !video.width || !video.height) {
      throw new InvalidMediaError('INVALID_MEDIA', 'No video stream found');
    }
    this.assertDeclaredType(
      declaredType,
      format?.format_name ?? '',
      video.codec_name,
    );

    const duration = Number(format?.duration);
    return {
      // Live recordings may not carry a duration.
      durationSeconds: duration > 0 ? duration : null,
      width: video.width,
      height: video.height,
      videoCodec: video.codec_name,
      audioCodec:
        streams.find((s) => s.codec_type === 'audio')?.codec_name ?? null,
    };
  }

  /** JPEG frame at 10% of the video, or its first frame without a duration. */
  async extractThumbnail(
    url: string,
    durationSeconds: number | null,
  ): Promise<Buffer> {
    const position = (durationSeconds ?? 0) * THUMBNAIL_POSITION;
    const image = await this.run(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        ...INPUT_RESTRICTIONS,
        '-ss',
        position.toFixed(3),
        '-i',
        url,
        '-map',
        '0:V:0',
        '-frames:v',
        '1',
        '-vf',
        `scale=w='min(${THUMBNAIL_MAX_WIDTH},iw)':h=-2`,
        '-c:v',
        'mjpeg',
        '-f',
        'image2pipe',
        'pipe:1',
      ],
      THUMBNAIL_TIMEOUT_MS,
    );
    if (image.length === 0) {
      throw new InvalidMediaError('INVALID_MEDIA', 'No frame could be decoded');
    }
    return image;
  }

  /** MP4 and MOV share one container family, so they are interchangeable. */
  private assertDeclaredType(
    declaredType: string,
    formatName: string,
    videoCodec: string,
  ): void {
    const formats = formatName.split(',');
    const matches =
      declaredType === WEBM_TYPE
        ? formats.includes('webm') && WEBM_VIDEO_CODECS.includes(videoCodec)
        : formats.includes('mov');
    if (!matches) {
      throw new InvalidMediaError(
        'UNSUPPORTED_FORMAT',
        `Declared as ${declaredType}, found ${formatName} (${videoCodec})`,
      );
    }
  }

  private run(
    command: string,
    args: string[],
    timeout: number,
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      execFile(
        command,
        args,
        {
          encoding: 'buffer',
          timeout,
          killSignal: 'SIGKILL',
          maxBuffer: MAX_OUTPUT_BYTES,
        },
        (error, stdout, stderr) => {
          if (error) reject(this.classify(command, error, stderr));
          else resolve(stdout);
        },
      );
    });
  }

  /** Never includes the FFmpeg output as is: it contains the signed URL. */
  private classify(
    command: string,
    error: Error & { killed?: boolean; code?: unknown },
    stderr: Buffer,
  ): Error {
    const output = stderr.toString('utf8');
    if (!error.killed && !TRANSIENT_FAILURE.test(output)) {
      if (FORMAT_REFUSED.test(output)) {
        return new InvalidMediaError('UNSUPPORTED_FORMAT', 'Format refused');
      }
      if (UNREADABLE.test(output)) {
        return new InvalidMediaError('INVALID_MEDIA', 'Unreadable file');
      }
    }
    const detail = output.replace(/https?:\/\/\S+/g, '<url>').trim();
    return new MediaUnavailableError(
      `${command} failed (${error.killed ? 'killed' : String(error.code)}): ${detail.slice(0, 500)}`,
    );
  }
}
