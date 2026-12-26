import { randomBytes } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import storageConfig from '../config/storage.config';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  ALL_ENTITIES,
  buildVideo,
  createChannel,
} from '../test/video-fixtures';
import { Video } from './entities/video.entity';
import { VideosPersistenceModule } from './videos-persistence.module';
import { VideosService } from './videos.service';

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let storage: StorageService;
  let service: VideosService;
  let video: ReturnType<typeof buildVideo>;
  const content = randomBytes(5000);
  const thumbnail = randomBytes(300);

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        StorageModule,
        VideosPersistenceModule,
      ],
      providers: [VideosService],
    }).compile();
    dataSource = module.get(DataSource);
    storage = module.get(StorageService);
    service = module.get(VideosService);
  }, 30000);

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const channel = await createChannel(dataSource);
    video = buildVideo(channel.id, {
      title: 'Introdução',
      status: 'ready',
      size_bytes: content.length,
    });
    video.thumbnail_key = `videos/${video.id}/thumbnail.jpg`;
    await dataSource.getRepository(Video).insert(video);
    await storage.putObject(video.storage_key, content, 'video/mp4');
    await storage.putObject(video.thumbnail_key, thumbnail, 'image/jpeg');
  });

  afterEach(async () => {
    await storage.deleteObject(video.storage_key);
    await storage.deleteObject(video.thumbnail_key!);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await module.close();
  });

  const bytesOf = async (response: Response) =>
    Buffer.from(await response.arrayBuffer());

  it('should return a working thumbnail URL', async () => {
    const details = await service.getDetails(video.public_id);

    expect(details.size_bytes).toBe(5000);
    const response = await fetch(details.thumbnail_url!);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    await expect(bytesOf(response)).resolves.toEqual(thumbnail);
  });

  it('should return a stream URL that supports partial reads', async () => {
    const url = await service.getStreamUrl(video.public_id);

    const response = await fetch(url, {
      headers: { Range: 'bytes=2000-2999' },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 2000-2999/5000');
    await expect(bytesOf(response)).resolves.toEqual(
      content.subarray(2000, 3000),
    );
  });

  it('should return a download URL that sends the original file', async () => {
    const response = await fetch(await service.getDownloadUrl(video.public_id));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe(
      `attachment; filename="Introdu__o.mp4"; filename*=UTF-8''Introdu%C3%A7%C3%A3o.mp4`,
    );
    await expect(bytesOf(response)).resolves.toEqual(content);
  });
});
