import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { Channel } from '../../src/channels/entities/channel.entity';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../../src/common/filters/validation-exception.filter';
import { MailService } from '../../src/mail/mail.service';
import {
  type ProcessVideoPayload,
  VIDEO_PROCESSING_QUEUE,
} from '../../src/queue/queue.constants';
import { StorageService } from '../../src/storage/storage.service';
import { cleanAllTables } from '../../src/test/create-test-data-source';
import { buildVideo } from '../../src/test/video-fixtures';
import { Video } from '../../src/videos/entities/video.entity';

export interface TestUser {
  token: string;
  channel: Channel;
}

/** Full application for the video suites, with real DB, MinIO and Redis. */
export class VideosTestApp {
  owner: TestUser;

  private constructor(
    readonly app: INestApplication<App>,
    readonly dataSource: DataSource,
    readonly storage: StorageService,
    readonly queue: Queue<ProcessVideoPayload>,
    private readonly throttlerStorage: ThrottlerStorageService,
  ) {}

  static async create(): Promise<VideosTestApp> {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = module.createNestApplication<INestApplication<App>>();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new DomainExceptionFilter(),
      new ValidationExceptionFilter(),
    );
    await app.init();
    return new VideosTestApp(
      app,
      module.get(DataSource),
      // Global lookup: these providers belong to modules AppModule imports.
      module.get(StorageService, { strict: false }),
      module.get(getQueueToken(VIDEO_PROCESSING_QUEUE), { strict: false }),
      module.get(ThrottlerStorage),
    );
  }

  /** For `beforeEach`. */
  async reset(): Promise<void> {
    await cleanAllTables(this.dataSource);
    this.throttlerStorage.storage.clear();
    await this.queue.obliterate({ force: true });
    this.owner = await this.createUser();
  }

  /** For `afterEach`: removes from the storage only what the test created. */
  async cleanStorage(): Promise<void> {
    jest.restoreAllMocks();
    for (const video of await this.videos.find()) {
      await this.storage.abortMultipartUpload(
        video.storage_key,
        video.upload_id,
      );
      await this.storage.deleteObject(video.storage_key);
      if (video.thumbnail_key) {
        await this.storage.deleteObject(video.thumbnail_key);
      }
    }
  }

  async close(): Promise<void> {
    await cleanAllTables(this.dataSource);
    await this.queue.obliterate({ force: true });
    await this.app.close();
  }

  get videos() {
    return this.dataSource.getRepository(Video);
  }

  get http() {
    return request(this.app.getHttpServer());
  }

  findVideo(publicId: string): Promise<Video> {
    return this.videos.findOneByOrFail({ public_id: publicId });
  }

  /** Registers, confirms and logs in through the API. */
  async createUser(): Promise<TestUser> {
    const email = `u${randomBytes(6).toString('hex')}@example.com`;
    const password = 'password123';
    let confirmation = '';
    jest
      .spyOn(this.app.get(MailService), 'sendConfirmationEmail')
      .mockImplementationOnce(
        (_email: string, _name: string, token: string) => {
          confirmation = token;
          return Promise.resolve();
        },
      );
    const registered = await this.http
      .post('/auth/register')
      .send({ email, password })
      .expect(201);
    await this.http
      .get('/auth/confirm-email')
      .query({ token: confirmation })
      .expect(204);
    const login = await this.http
      .post('/auth/login')
      .send({ email, password })
      .expect(200);
    return {
      token: (login.body as { access_token: string }).access_token,
      channel: await this.dataSource.getRepository(Channel).findOneByOrFail({
        user_id: (registered.body as { id: string }).id,
      }),
    };
  }

  post(path: string, user: TestUser | null = this.owner) {
    const req = this.http.post(path);
    return user ? req.auth(user.token, { type: 'bearer' }) : req;
  }

  get(path: string, user: TestUser | null = null) {
    const req = this.http.get(path);
    return user ? req.auth(user.token, { type: 'bearer' }) : req;
  }

  /** Writes a video of the owner straight to the database. */
  async givenVideo(overrides: Partial<Video> = {}): Promise<Video> {
    const video = buildVideo(this.owner.channel.id, overrides);
    await this.videos.insert(video);
    return this.findVideo(video.public_id);
  }

  /** Writes a ready video and its file, without depending on the worker. */
  async givenReadyVideo(
    content: Buffer,
    overrides: Partial<Video> = {},
  ): Promise<Video> {
    const video = await this.givenVideo({
      status: 'ready',
      size_bytes: content.length,
      ...overrides,
    });
    await this.storage.putObject(
      video.storage_key,
      content,
      'application/octet-stream',
    );
    return video;
  }

  /** Starts an upload through the API and returns its public_id. */
  async startUpload(sizeBytes: number, user = this.owner): Promise<string> {
    const res = await this.post('/videos', user)
      .send({
        file_name: 'aula.mp4',
        content_type: 'video/mp4',
        size_bytes: sizeBytes,
      })
      .expect(201);
    return (res.body as { public_id: string }).public_id;
  }

  /** Signs one part through the API and sends its bytes to the storage. */
  async uploadPart(
    publicId: string,
    partNumber: number,
    body: Buffer,
  ): Promise<Response> {
    const res = await this.post(`/videos/${publicId}/upload/part-urls`)
      .send({ part_numbers: [partNumber] })
      .expect(200);
    const { parts } = res.body as { parts: { url: string }[] };
    return fetch(parts[0].url, { method: 'PUT', body: new Uint8Array(body) });
  }
}

export const PART_SIZE = 64 * 1024 * 1024;
