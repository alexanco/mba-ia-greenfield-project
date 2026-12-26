import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import type { Channel } from '../channels/entities/channel.entity';
import {
  UploadExpiredException,
  UploadIncompleteException,
  UploadSizeMismatchException,
} from '../common/exceptions/domain.exception';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import {
  type ProcessVideoPayload,
  VIDEO_PROCESSING_QUEUE,
} from '../queue/queue.constants';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { ALL_ENTITIES, createChannel } from '../test/video-fixtures';
import { Video } from './entities/video.entity';
import { VideoUploadsService } from './video-uploads.service';
import { VideosModule } from './videos.module';

describe('VideoUploadsService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let storage: StorageService;
  let service: VideoUploadsService;
  let queue: Queue<ProcessVideoPayload>;
  let channel: Channel;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, storageConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosModule,
      ],
    }).compile();
    dataSource = module.get(DataSource);
    storage = module.get(StorageService);
    service = module.get(VideoUploadsService);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE), {
      strict: false,
    });
  }, 30000);

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    channel = await createChannel(dataSource);
  });

  afterEach(async () => {
    for (const video of await dataSource.getRepository(Video).find()) {
      await storage.abortMultipartUpload(video.storage_key, video.upload_id);
      await storage.deleteObject(video.storage_key);
    }
    await cleanAllTables(dataSource);
  });

  const findVideo = (publicId: string) =>
    dataSource.getRepository(Video).findOneByOrFail({ public_id: publicId });

  const startUpload = async (sizeBytes: number) => {
    const { public_id } = await service.start(channel.user_id, {
      file_name: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: sizeBytes,
    });
    return findVideo(public_id);
  };

  const uploadPart = async (video: Video, partNumber: number, body: Buffer) => {
    const { parts } = await service.signParts(
      channel.user_id,
      video.public_id,
      [partNumber],
    );
    return fetch(parts[0].url, { method: 'PUT', body: new Uint8Array(body) });
  };

  describe('start', () => {
    it('should save a draft tied to an open multipart upload', async () => {
      const result = await service.start(channel.user_id, {
        file_name: 'aula.webm',
        content_type: 'video/webm',
        size_bytes: 64 * 1024 * 1024 + 1,
      });

      expect(result).toMatchObject({ title: 'aula', part_count: 2 });
      const video = await findVideo(result.public_id);
      expect(video).toMatchObject({
        channel_id: channel.id,
        status: 'draft',
        content_type: 'video/webm',
        storage_key: `videos/${video.id}/original`,
      });
      await expect(
        storage.listParts(video.storage_key, video.upload_id),
      ).resolves.toEqual([]);
    });
  });

  describe('signParts', () => {
    it('should return URLs that store the part', async () => {
      const video = await startUpload(1000);

      const response = await uploadPart(video, 1, Buffer.alloc(1000, 1));

      expect(response.status).toBe(200);
      const parts = await storage.listParts(video.storage_key, video.upload_id);
      expect(parts).toMatchObject([{ partNumber: 1, size: 1000 }]);
    });

    it('should refuse an upload that is gone from the storage', async () => {
      const video = await startUpload(1000);
      await storage.abortMultipartUpload(video.storage_key, video.upload_id);

      await expect(
        service.signParts(channel.user_id, video.public_id, [1]),
      ).rejects.toThrow(UploadExpiredException);
      await expect(findVideo(video.public_id)).resolves.toMatchObject({
        status: 'draft',
      });
    });
  });

  describe('complete', () => {
    const PART_SIZE = 64 * 1024 * 1024;

    it('should require both parts, then join them and enqueue once', async () => {
      const video = await startUpload(PART_SIZE + 10);
      await uploadPart(video, 1, Buffer.alloc(PART_SIZE));

      await expect(
        service.complete(channel.user_id, video.public_id),
      ).rejects.toThrow(UploadIncompleteException);
      await expect(findVideo(video.public_id)).resolves.toMatchObject({
        status: 'draft',
      });

      await uploadPart(video, 2, Buffer.alloc(10));
      const first = await service.complete(channel.user_id, video.public_id);
      const repeated = await service.complete(channel.user_id, video.public_id);

      expect(first).toEqual({
        public_id: video.public_id,
        status: 'processing',
      });
      expect(repeated).toEqual(first);
      await expect(storage.getObjectSize(video.storage_key)).resolves.toBe(
        PART_SIZE + 10,
      );
      const jobs = await queue.getJobs();
      expect(jobs.map((job) => job.data)).toEqual([{ videoId: video.id }]);
    }, 20000);

    it('should erase an upload whose size differs', async () => {
      const video = await startUpload(1000);
      await uploadPart(video, 1, Buffer.alloc(999));

      await expect(
        service.complete(channel.user_id, video.public_id),
      ).rejects.toThrow(UploadSizeMismatchException);

      await expect(findVideo(video.public_id)).resolves.toMatchObject({
        status: 'error',
        error_reason: 'UPLOAD_SIZE_MISMATCH',
      });
      await expect(
        storage.listParts(video.storage_key, video.upload_id),
      ).resolves.toBeNull();
      await expect(
        storage.getObjectSize(video.storage_key),
      ).resolves.toBeNull();
      await expect(queue.getJobs()).resolves.toEqual([]);
    });
  });
});
