import type { JobsOptions } from 'bullmq';

export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const PROCESS_VIDEO_JOB = 'process-video';

export interface ProcessVideoPayload {
  videoId: string;
}

export const PROCESS_VIDEO_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1000 },
  // A finished job that is kept would block a new one with the same id.
  removeOnComplete: true,
  removeOnFail: true,
} as const satisfies JobsOptions;

/** Same id for the same video, so enqueueing twice keeps a single job. */
export const processVideoJobId = (videoId: string): string =>
  `video-${videoId}`;
