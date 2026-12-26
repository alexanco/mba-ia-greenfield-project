import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import queueConfig from '../../config/queue.config';
import storageConfig from '../../config/storage.config';
import { MediaUnavailableError } from '../../media/media.errors';
import { MediaService } from '../../media/media.service';
import {
  PROCESS_VIDEO_JOB,
  PROCESS_VIDEO_JOB_OPTIONS,
  processVideoJobId,
  VIDEO_PROCESSING_QUEUE,
} from '../../queue/queue.constants';
import type { ProcessVideoPayload } from '../../queue/queue.constants';
import { StorageService } from '../../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { createMp4 } from '../../test/media-fixtures';
import {
  ALL_ENTITIES,
  buildVideo,
  createChannel,
} from '../../test/video-fixtures';
import { Video } from '../entities/video.entity';
import { VideoProcessingModule } from './video-processing.module';

const createQueue = (prefix: string) =>
  new Queue<ProcessVideoPayload>(VIDEO_PROCESSING_QUEUE, {
    connection: {
      host: process.env.REDIS_HOST ?? 'redis',
      port: Number(process.env.REDIS_PORT ?? 6379),
    },
    prefix,
  });

describe('VideoProcessingConsumer (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let storage: StorageService;
  let media: MediaService;
  let queue: Queue<ProcessVideoPayload>;
  let videos: Video[];

  beforeAll(async () => {
    queue = createQueue('streamtube-test');
    await queue.obliterate({ force: true });
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, storageConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideoProcessingModule,
      ],
    }).compile();
    await module.init();
    dataSource = module.get(DataSource);
    storage = module.get(StorageService, { strict: false });
    media = module.get(MediaService, { strict: false });
  }, 30000);

  afterAll(async () => {
    await module.close();
    await queue.obliterate({ force: true });
    await queue.close();
  });

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await cleanAllTables(dataSource);
    videos = [];
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    for (const video of videos) {
      await storage.deleteObject(video.storage_key);
      await storage.deleteObject(`videos/${video.id}/thumbnail.jpg`);
    }
    await cleanAllTables(dataSource);
  });

  async function givenVideo(content: Buffer): Promise<Video> {
    const channel = await createChannel(dataSource);
    const video = buildVideo(channel.id, { status: 'processing' }) as Video;
    await dataSource.getRepository(Video).insert(video);
    await storage.putObject(video.storage_key, content, 'video/mp4');
    videos.push(video);
    return video;
  }

  const enqueue = (target: Queue<ProcessVideoPayload>, videoId: string) =>
    target.add(
      PROCESS_VIDEO_JOB,
      { videoId },
      { ...PROCESS_VIDEO_JOB_OPTIONS, jobId: processVideoJobId(videoId) },
    );

  async function waitUntilFinished(id: string): Promise<Video> {
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id });
      if (video.status !== 'processing') return video;
      await delay(50);
    }
    throw new Error(`Video ${id} is still in processing`);
  }

  it('should process a real job', async () => {
    const { id } = await givenVideo(createMp4());
    await enqueue(queue, id);

    const video = await waitUntilFinished(id);
    expect(video).toMatchObject({ status: 'ready', width: 320 });
    await expect(
      storage.getObjectSize(video.thumbnail_key!),
    ).resolves.toBeGreaterThan(0);
  }, 15000);

  it('should fail an invalid file at the first attempt and keep it', async () => {
    const probe = jest.spyOn(media, 'probe');
    const { id } = await givenVideo(Buffer.alloc(5000, 'not a video '));
    await enqueue(queue, id);

    const video = await waitUntilFinished(id);
    expect(video).toMatchObject({
      status: 'error',
      error_reason: 'INVALID_MEDIA',
    });
    expect(probe).toHaveBeenCalledTimes(1);
    await expect(storage.getObjectSize(video.storage_key)).resolves.toBe(5000);
  }, 15000);

  it('should recover from a transient failure', async () => {
    const probe = jest
      .spyOn(media, 'probe')
      .mockRejectedValueOnce(new MediaUnavailableError('storage is down'));
    const { id } = await givenVideo(createMp4());
    await enqueue(queue, id);

    await expect(waitUntilFinished(id)).resolves.toMatchObject({
      status: 'ready',
      error_reason: null,
    });
    expect(probe).toHaveBeenCalledTimes(2);
  }, 15000);

  it('should give up after three transient failures', async () => {
    const probe = jest
      .spyOn(media, 'probe')
      .mockRejectedValue(new MediaUnavailableError('storage is down'));
    const { id } = await givenVideo(createMp4());
    await enqueue(queue, id);

    await expect(waitUntilFinished(id)).resolves.toMatchObject({
      status: 'error',
      error_reason: 'PROCESSING_FAILED',
    });
    expect(probe).toHaveBeenCalledTimes(3);
  }, 20000);

  it('should fail the video of a repeatedly stalled job', async () => {
    const probe = jest.spyOn(media, 'probe');
    const { id } = await givenVideo(createMp4());
    const redis = await queue.client;
    await queue.pause();
    await enqueue(queue, id);
    // Same mark BullMQ leaves on a job that stalled more than allowed.
    await redis.hset(queue.toKey(processVideoJobId(id)), {
      defa: 'job stalled more than allowable limit',
    });
    await queue.resume();

    await expect(waitUntilFinished(id)).resolves.toMatchObject({
      status: 'error',
      error_reason: 'PROCESSING_FAILED',
    });
    expect(probe).not.toHaveBeenCalled();
  }, 15000);

  it('should not consume jobs of another prefix', async () => {
    const other = createQueue('streamtube-test-other');
    try {
      const { id } = await givenVideo(createMp4());
      await enqueue(other, id);
      await delay(1000);

      await expect(other.getWaitingCount()).resolves.toBe(1);
      await expect(
        dataSource.getRepository(Video).findOneByOrFail({ id }),
      ).resolves.toMatchObject({ status: 'processing' });
    } finally {
      await other.obliterate({ force: true });
      await other.close();
    }
  }, 15000);
});
