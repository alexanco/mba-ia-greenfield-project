import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import queueConfig from '../../config/queue.config';
import storageConfig from '../../config/storage.config';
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
import { VideoProcessingService } from './video-processing.service';

describe('VideoProcessingService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let storage: StorageService;
  let service: VideoProcessingService;
  let video: ReturnType<typeof buildVideo>;
  let thumbnailKey: string;

  // Not initialized on purpose: no worker consumes the queue in this suite.
  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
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
    dataSource = module.get(DataSource);
    storage = module.get(StorageService, { strict: false });
    service = module.get(VideoProcessingService);
  }, 30000);

  afterAll(async () => {
    jest.restoreAllMocks();
    await cleanAllTables(dataSource);
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const channel = await createChannel(dataSource);
    const content = createMp4();
    video = buildVideo(channel.id, {
      status: 'processing',
      size_bytes: content.length,
    });
    thumbnailKey = `videos/${video.id}/thumbnail.jpg`;
    await dataSource.getRepository(Video).insert(video);
    await storage.putObject(video.storage_key, content, 'video/mp4');
  });

  afterEach(async () => {
    await storage.deleteObject(video.storage_key);
    await storage.deleteObject(thumbnailKey);
  });

  const reload = () =>
    dataSource.getRepository(Video).findOneByOrFail({ id: video.id });

  it('should make the video ready with metadata and thumbnail', async () => {
    await service.process(video.id);

    const processed = await reload();
    expect(processed).toMatchObject({
      status: 'ready',
      error_reason: null,
      thumbnail_key: thumbnailKey,
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
    });
    expect(processed.duration_seconds).toBeCloseTo(1, 1);
    await expect(storage.getObjectSize(thumbnailKey)).resolves.toBeGreaterThan(
      0,
    );
  });

  it('should not change a ready video when the job is repeated', async () => {
    await service.process(video.id);
    const before = await reload();

    await service.process(video.id);
    await expect(reload()).resolves.toEqual(before);
  });

  it('should ignore a video that already ended in error', async () => {
    await service.markAsFailed(video.id, 'INVALID_MEDIA');

    await service.process(video.id);

    await expect(reload()).resolves.toMatchObject({
      status: 'error',
      error_reason: 'INVALID_MEDIA',
    });
    await expect(storage.getObjectSize(thumbnailKey)).resolves.toBeNull();
  });

  it('should not mark a ready video as failed', async () => {
    await service.process(video.id);
    await service.markAsFailed(video.id, 'PROCESSING_FAILED');

    await expect(reload()).resolves.toMatchObject({
      status: 'ready',
      error_reason: null,
    });
  });
});
