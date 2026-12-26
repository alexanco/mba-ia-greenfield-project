import { setTimeout as delay } from 'node:timers/promises';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { ProcessingUnavailableException } from '../common/exceptions/domain.exception';
import {
  PROCESS_VIDEO_JOB,
  PROCESS_VIDEO_JOB_OPTIONS,
  processVideoJobId,
  VIDEO_PROCESSING_QUEUE,
} from '../queue/queue.constants';
import type { ProcessVideoPayload } from '../queue/queue.constants';

const ENQUEUE_TIMEOUT_MS = 3000;

@Injectable()
export class VideoProcessingProducer {
  private readonly logger = new Logger(VideoProcessingProducer.name);

  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<ProcessVideoPayload>,
  ) {}

  async enqueue(videoId: string): Promise<void> {
    try {
      await this.addWithTimeout(videoId);
    } catch (error) {
      this.logger.error(`Could not enqueue video ${videoId}`, error);
      throw new ProcessingUnavailableException();
    }
  }

  /**
   * If Redis has been down since startup, `add` waits for the first connection
   * regardless of `enableOfflineQueue`, hence the time limit. A late write is
   * harmless: the job id is fixed and the consumer ignores repeated jobs.
   */
  private async addWithTimeout(videoId: string): Promise<void> {
    const timer = new AbortController();
    try {
      await Promise.race([
        this.queue.add(
          PROCESS_VIDEO_JOB,
          { videoId },
          { ...PROCESS_VIDEO_JOB_OPTIONS, jobId: processVideoJobId(videoId) },
        ),
        delay(ENQUEUE_TIMEOUT_MS, undefined, { signal: timer.signal }).then(
          () => {
            throw new Error('Timed out waiting for Redis');
          },
        ),
      ]);
    } finally {
      timer.abort();
    }
  }
}
