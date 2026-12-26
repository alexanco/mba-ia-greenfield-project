import { randomUUID } from 'node:crypto';
import { type AddressInfo, connect, createServer, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { ProcessingUnavailableException } from '../common/exceptions/domain.exception';
import queueConfig from '../config/queue.config';
import { VIDEO_PROCESSING_QUEUE } from '../queue/queue.constants';
import type { ProcessVideoPayload } from '../queue/queue.constants';
import { VideoProcessingProducerModule } from './video-processing-producer.module';
import { VideoProcessingProducer } from './video-processing.producer';

const createModule = (): Promise<TestingModule> =>
  Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
      VideoProcessingProducerModule,
    ],
  }).compile();

describe('VideoProcessingProducer (integration)', () => {
  let module: TestingModule;
  let producer: VideoProcessingProducer;
  let queue: Queue<ProcessVideoPayload>;

  beforeAll(async () => {
    module = await createModule();
    producer = module.get(VideoProcessingProducer);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  it('should store the job with its payload and options under the prefix', async () => {
    const videoId = randomUUID();
    await producer.enqueue(videoId);

    const job = await queue.getJob(`video-${videoId}`);
    expect(job?.name).toBe('process-video');
    expect(job?.data).toEqual({ videoId });
    expect(job?.opts).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: true,
      removeOnFail: true,
    });

    const redis = await queue.client;
    await expect(
      redis.hexists(
        `streamtube-test:video-processing:video-${videoId}`,
        'data',
      ),
    ).resolves.toBe(1);
  });

  it('should keep a single job when the same video is enqueued twice', async () => {
    const videoId = randomUUID();
    await producer.enqueue(videoId);
    await producer.enqueue(videoId);

    await expect(queue.getWaitingCount()).resolves.toBe(1);
  });

  it('should fail fast while Redis is unreachable and recover afterwards', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(console, 'error').mockImplementation();
    const sockets = new Set<Socket>();
    const proxy = createServer((client) => {
      const upstream = connect(
        Number(process.env.REDIS_PORT ?? 6379),
        process.env.REDIS_HOST ?? 'redis',
      );
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on('error', () => socket.destroy());
      }
      client.pipe(upstream).pipe(client);
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));

    const previous = {
      REDIS_HOST: process.env.REDIS_HOST,
      REDIS_PORT: process.env.REDIS_PORT,
    };
    process.env.REDIS_HOST = '127.0.0.1';
    const { port } = proxy.address() as AddressInfo;
    process.env.REDIS_PORT = String(port);
    const proxied = await createModule();
    Object.assign(process.env, previous);

    const proxiedProducer = proxied.get(VideoProcessingProducer);
    await proxiedProducer.enqueue(randomUUID());

    const closed = new Promise((resolve) => proxy.close(resolve));
    sockets.forEach((socket) => socket.destroy());
    await closed;

    const startedAt = Date.now();
    await expect(proxiedProducer.enqueue(randomUUID())).rejects.toBeInstanceOf(
      ProcessingUnavailableException,
    );
    expect(Date.now() - startedAt).toBeLessThan(5000);

    await new Promise<void>((resolve) =>
      proxy.listen(port, '127.0.0.1', resolve),
    );
    const videoId = randomUUID();
    let recovered = false;
    for (let attempt = 0; attempt < 50 && !recovered; attempt++) {
      try {
        await proxiedProducer.enqueue(videoId);
        recovered = true;
      } catch {
        await delay(100);
      }
    }
    expect(recovered).toBe(true);
    await expect(queue.getJob(`video-${videoId}`)).resolves.toBeDefined();

    await proxied.close();
    sockets.forEach((socket) => socket.destroy());
    await new Promise((resolve) => proxy.close(resolve));
    jest.restoreAllMocks();
  }, 20000);
});
