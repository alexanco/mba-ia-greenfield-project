import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import {
  InvalidMediaError,
  type InvalidMediaReason,
} from '../../media/media.errors';
import { VIDEO_PROCESSING_QUEUE } from '../../queue/queue.constants';
import type { ProcessVideoPayload } from '../../queue/queue.constants';
import { VIDEO_ERROR_REASON } from '../videos.constants';
import { VideoProcessingService } from './video-processing.service';

/** Tells BullMQ not to retry, and keeps the reason for the `failed` event. */
export class UnprocessableVideoError extends UnrecoverableError {
  constructor(
    readonly reason: InvalidMediaReason,
    message: string,
  ) {
    super(message);
  }
}

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessingConsumer extends WorkerHost {
  private readonly logger = new Logger(VideoProcessingConsumer.name);

  constructor(private readonly videoProcessingService: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoPayload>): Promise<void> {
    try {
      await this.videoProcessingService.process(job.data.videoId);
    } catch (error) {
      if (error instanceof InvalidMediaError) {
        throw new UnprocessableVideoError(error.reason, error.message);
      }
      throw error;
    }
  }

  /**
   * The only place that moves a video to `error` during processing: jobs that
   * stalled repeatedly arrive here without going through `process`.
   */
  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoPayload> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) {
      this.logger.error('A job without data has failed', error.stack);
      return;
    }
    const { videoId } = job.data;
    this.logger.warn(
      `Attempt ${job.attemptsMade} for video ${videoId} failed: ${error.message}`,
    );
    const isFinal =
      error instanceof UnrecoverableError ||
      job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!isFinal) return;

    try {
      await this.videoProcessingService.markAsFailed(
        videoId,
        error instanceof UnprocessableVideoError
          ? error.reason
          : VIDEO_ERROR_REASON.PROCESSING_FAILED,
      );
    } catch (failure) {
      // Nobody awaits an event handler. The owner can recover the video by
      // completing the upload again, which enqueues a new job.
      this.logger.error(`Could not mark video ${videoId} as failed`, failure);
    }
  }
}
