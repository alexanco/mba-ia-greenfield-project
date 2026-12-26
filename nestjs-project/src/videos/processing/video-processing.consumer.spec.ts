import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Job, UnrecoverableError } from 'bullmq';
import {
  InvalidMediaError,
  MediaUnavailableError,
} from '../../media/media.errors';
import type { ProcessVideoPayload } from '../../queue/queue.constants';
import {
  UnprocessableVideoError,
  VideoProcessingConsumer,
} from './video-processing.consumer';
import { VideoProcessingService } from './video-processing.service';

const makeJob = (attemptsMade: number) =>
  ({
    data: { videoId: 'video-1' },
    attemptsMade,
    opts: { attempts: 3 },
  }) as Job<ProcessVideoPayload>;

describe('VideoProcessingConsumer', () => {
  const service = { process: jest.fn(), markAsFailed: jest.fn() };
  let consumer: VideoProcessingConsumer;

  beforeEach(async () => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingConsumer,
        { provide: VideoProcessingService, useValue: service },
      ],
    }).compile();
    consumer = module.get(VideoProcessingConsumer);
  });

  describe('process', () => {
    it('should not retry an invalid file', async () => {
      service.process.mockRejectedValue(
        new InvalidMediaError('INVALID_MEDIA', 'Unreadable file'),
      );

      const failure = consumer.process(makeJob(0));
      await expect(failure).rejects.toBeInstanceOf(UnrecoverableError);
      await expect(failure).rejects.toMatchObject({ reason: 'INVALID_MEDIA' });
    });

    it('should let a transient failure be retried', async () => {
      const error = new MediaUnavailableError('storage is down');
      service.process.mockRejectedValue(error);

      await expect(consumer.process(makeJob(0))).rejects.toBe(error);
    });
  });

  describe('onFailed', () => {
    const transient = new MediaUnavailableError('storage is down');

    it.each([1, 2])(
      'should keep the video in processing after attempt %i',
      async (attempt) => {
        await consumer.onFailed(makeJob(attempt), transient);
        expect(service.markAsFailed).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['the last attempt', 3, transient, 'PROCESSING_FAILED'],
      [
        'an invalid file',
        1,
        new UnprocessableVideoError('UNSUPPORTED_FORMAT', 'mkv'),
        'UNSUPPORTED_FORMAT',
      ],
      [
        'a repeatedly stalled job',
        0,
        new UnrecoverableError('job stalled more than allowable limit'),
        'PROCESSING_FAILED',
      ],
    ])(
      'should mark the video after %s',
      async (_case, attempts, error, reason) => {
        await consumer.onFailed(makeJob(attempts), error);
        expect(service.markAsFailed).toHaveBeenCalledWith('video-1', reason);
      },
    );

    it('should not throw when the video cannot be updated', async () => {
      service.markAsFailed.mockRejectedValue(new Error('database is down'));

      await expect(
        consumer.onFailed(makeJob(3), transient),
      ).resolves.toBeUndefined();
    });

    it('should ignore an event without a job', async () => {
      await consumer.onFailed(undefined, transient);
      expect(service.markAsFailed).not.toHaveBeenCalled();
    });
  });
});
