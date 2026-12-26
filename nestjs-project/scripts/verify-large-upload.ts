/**
 * Uploads a file through the real API and waits for its processing.
 *
 *   npx ts-node scripts/verify-large-upload.ts <file> <access token>
 *
 * FILE and TOKEN may be given as environment variables instead. API_URL
 * defaults to http://localhost:3000. The storage URLs are signed for
 * STORAGE_PUBLIC_ENDPOINT, so run it where that address is reachable.
 */
import { open, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const API_URL = process.env.API_URL ?? 'http://localhost:3000';
const BATCH_SIZE = 20;
const PARALLEL_PARTS = 4;

interface Draft {
  public_id: string;
  part_size_bytes: number;
  part_count: number;
}
interface PartUrls {
  parts: { part_number: number; url: string }[];
}
interface VideoStatus {
  status: string;
  error_reason?: string | null;
}

async function call<T>(token: string, path: string, body?: object): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(
      `${path} answered ${response.status}: ${await response.text()}`,
    );
  }
  return (await response.json()) as T;
}

/** Measures GET / while the upload runs. */
async function watchApi(signal: AbortSignal): Promise<number> {
  let slowest = 0;
  while (!signal.aborted) {
    const startedAt = performance.now();
    const response = await fetch(API_URL);
    if (!response.ok) throw new Error(`GET / answered ${response.status}`);
    slowest = Math.max(slowest, performance.now() - startedAt);
    // The global limit is 10 requests per minute per route.
    await delay(7000, undefined, { signal }).catch(() => undefined);
  }
  return Math.round(slowest);
}

async function uploadParts(
  filePath: string,
  size: number,
  draft: Draft,
  token: string,
): Promise<void> {
  const file = await open(filePath);
  try {
    for (let first = 1; first <= draft.part_count; first += BATCH_SIZE) {
      const count = Math.min(BATCH_SIZE, draft.part_count - first + 1);
      const { parts } = await call<PartUrls>(
        token,
        `/videos/${draft.public_id}/upload/part-urls`,
        { part_numbers: Array.from({ length: count }, (_, i) => first + i) },
      );
      const sendNext = async (): Promise<void> => {
        for (let part = parts.shift(); part; part = parts.shift()) {
          const start = (part.part_number - 1) * draft.part_size_bytes;
          const bytes = new Uint8Array(
            Math.min(draft.part_size_bytes, size - start),
          );
          await file.read(bytes, 0, bytes.length, start);
          const response = await fetch(part.url, {
            method: 'PUT',
            body: bytes,
          });
          if (!response.ok) {
            throw new Error(
              `Part ${part.part_number} answered ${response.status}`,
            );
          }
        }
      };
      await Promise.all(Array.from({ length: PARALLEL_PARTS }, sendNext));
      console.error(`${first + count - 1}/${draft.part_count} parts sent`);
    }
  } finally {
    await file.close();
  }
}

async function main(): Promise<void> {
  const filePath = process.argv[2] ?? process.env.FILE;
  const token = process.argv[3] ?? process.env.TOKEN;
  if (!filePath || !token) {
    throw new Error('Usage: verify-large-upload.ts <file> <access token>');
  }
  const { size } = await stat(filePath);
  const draft = await call<Draft>(token, '/videos', {
    file_name: basename(filePath),
    content_type: 'video/mp4',
    size_bytes: size,
  });

  const watcher = new AbortController();
  const slowestResponse = watchApi(watcher.signal);
  const uploadStartedAt = performance.now();
  await uploadParts(filePath, size, draft, token);
  const uploadedAt = performance.now();
  const path = `/videos/${draft.public_id}`;
  await call(token, `${path}/upload/complete`, {});
  const completedAt = performance.now();

  let video: VideoStatus;
  do {
    // Below the limit of 60 requests per minute.
    await delay(1100);
    video = await call<VideoStatus>(token, path);
  } while (video.status === 'processing');
  const processedAt = performance.now();
  watcher.abort();

  const seconds = (from: number, to: number) =>
    Number(((to - from) / 1000).toFixed(1));
  console.log(
    JSON.stringify(
      {
        size_bytes: size,
        part_count: draft.part_count,
        upload_seconds: seconds(uploadStartedAt, uploadedAt),
        complete_seconds: seconds(uploadedAt, completedAt),
        processing_seconds: seconds(completedAt, processedAt),
        slowest_get_root_ms: await slowestResponse,
        video,
      },
      null,
      2,
    ),
  );
  if (video.status !== 'ready') process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
