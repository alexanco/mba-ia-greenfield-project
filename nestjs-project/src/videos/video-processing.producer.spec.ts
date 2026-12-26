import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ProcessingUnavailableException } from '../common/exceptions/domain.exception';
import { VIDEO_PROCESSING_QUEUE } from '../queue/queue.constants';
import { VideoProcessingProducer } from './video-processing.producer';

describe('VideoProcessingProducer', () => {
  const add = jest.fn();
  let producer: VideoProcessingProducer;

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingProducer,
        { provide: getQueueToken(VIDEO_PROCESSING_QUEUE), useValue: { add } },
      ],
    }).compile();
    producer = module.get(VideoProcessingProducer);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    add.mockReset();
  });

  it('should turn a Redis failure into ProcessingUnavailableException', async () => {
    add.mockRejectedValue(new Error('Connection is closed.'));

    await expect(producer.enqueue('id')).rejects.toBeInstanceOf(
      ProcessingUnavailableException,
    );
  });

  it('should stop waiting when Redis never answers', async () => {
    add.mockReturnValue(new Promise(() => {}));
    const startedAt = Date.now();

    await expect(producer.enqueue('id')).rejects.toBeInstanceOf(
      ProcessingUnavailableException,
    );
    expect(Date.now() - startedAt).toBeLessThan(5000);
  }, 6000);
});
