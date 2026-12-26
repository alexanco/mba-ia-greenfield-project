---
libs:
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/bull"
    fetched_at: "2026-12-26T16:09:03-04:00"
  bullmq:
    version: "^5.81.6"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-26T16:09:03-04:00"
  "@aws-sdk/client-s3":
    version: "^3.1197.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-26T16:09:03-04:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1197.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-26T16:09:03-04:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-26T16:08:25-04:00"
---

# phase-03-videos — Library References

Distilled docs for the libraries decided in this phase, limited to what its decisions use. Source: Context7, unless a line says "tested" (checked in a temporary container on 2026-12-26).

### @nestjs/bullmq

For `phase-03-videos/TD-01`, `TD-08` and `phase-03-videos-api-policies/TD-05`.

**Version:** stay on 11.x. Version 12 is ESM and failed to load in the project's Jest; 11.0.5 loaded (tested). Its peer range accepts `bullmq` 3 to 6 and NestJS 10 or 11. Context7 does not serve these docs per version, so confirm signatures against the installed types.

**Root registration.** `forRootAsync` accepts every `QueueOptions` field, including `connection` and `prefix`. Queues and workers registered under it inherit those values; options given to `registerQueue` win over the root ones.

```typescript
BullModule.forRootAsync({
  inject: [queueConfig.KEY],
  useFactory: (config: ConfigType<typeof queueConfig>) => ({
    connection: { host: config.host, port: config.port },
    prefix: config.prefix,
  }),
});
```

**Consumer.** Extend `WorkerHost` and implement `process`. A thrown error fails the attempt and triggers the retry policy.

```typescript
@Processor('video-processing')
export class VideoProcessingConsumer extends WorkerHost {
  async process(job: Job<{ videoId: string }>): Promise<void> {
    /* ... */
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error) {
    /* ... */
  }
}
```

- The consumer class must be a provider only in the worker's module. Any application that registers it starts consuming jobs.
- On shutdown, workers close first and let running jobs finish, then queues close. This depends on NestJS shutdown hooks being enabled in the entrypoint.
- Inject the producer's queue with `@InjectQueue('video-processing')`; in tests, get it with `getQueueToken('video-processing')`.

### bullmq

For `phase-03-videos/TD-01`, `TD-02`, `TD-14` and `phase-03-videos-api-policies/TD-05`.

**Version:** 5.x. It depends on `ioredis` directly, so no Redis client is installed separately. In 6.x, `ioredis` is an optional peer dependency.

**Retries.** `attempts` is the total number of tries, including the first.

```typescript
await queue.add(
  'process-video',
  { videoId },
  {
    jobId: `video-${videoId}`,
    attempts: 3,
    backoff: { type: 'exponential', delay: 1000 },
  },
);
```

- **Permanent failure:** throw `UnrecoverableError` to skip the remaining attempts.
- **Custom `jobId`:** adding an id that already exists in the queue is ignored, which makes repeated enqueueing safe. The id cannot contain `:` or consist only of digits. This applies only while the job exists: `removeOnComplete` and `removeOnFail` free the id. A failed job that is kept also blocks a new one with the same id, which matters for any future reprocessing.
- **Redis down:** by default, `queue.add()` waits for the reconnection instead of failing. The API's queue needs `enableOfflineQueue: false` in its connection for the request to fail fast, which TD-02 relies on. Do not set it for the worker, which should wait. Redis must be online when the queue is created.
- **Stalled jobs:** the lock lasts 30 seconds by default and is renewed while the event loop is free, so FFmpeg must run asynchronously (`spawn` or `execFile`, never the `Sync` variants). After `maxStalledCount` recoveries (default 1), the job fails permanently, so the video's move to `error` cannot depend only on code inside `process`.
- **Prefix:** namespaces all of a queue's Redis keys (default `bull`). Queue and worker must use the same value. With two prefixes on one Redis, a worker did not touch the other prefix's job (tested).

### @aws-sdk/client-s3

For `phase-03-videos/TD-03`, `TD-04`, `TD-05`, `TD-06` and `phase-03-videos-api-policies/TD-04`.

```typescript
new S3Client({
  endpoint,
  region,
  forcePathStyle: true, // MinIO: bucket in the path
  credentials: { accessKeyId, secretAccessKey },
  requestChecksumCalculation: 'WHEN_REQUIRED',
});
```

- **Checksums:** the default is `WHEN_SUPPORTED`, which adds CRC32 parameters to presigned part URLs. `WHEN_REQUIRED` removes them (tested).
- **Two endpoints:** the host is part of the signature, so use one client per endpoint: the internal one for operations and for URLs the worker reads, the public one only to sign URLs for outside clients.
- **Multipart sequence** (tested against the chosen image): `CreateMultipartUploadCommand` → presigned `UploadPartCommand` → `ListPartsCommand` → `CompleteMultipartUploadCommand`, passing the `PartNumber` and `ETag` of each listed part. `paginateListParts` is available for paged listings.
- **Real size:** sum the listed parts' `Size` before completing, or read `ContentLength` with `HeadObjectCommand` afterwards.
- **Missing upload:** `NoSuchUpload` is an exported error class. S3 no longer has the upload after it expires, but also after it completes. Before reporting "expired", check with `HeadObjectCommand` whether the object already exists, or a retry after a database failure would discard a complete upload.
- **Cleanup:** on a size mismatch, use `AbortMultipartUploadCommand` before completion or `DeleteObjectCommand` after it.

### @aws-sdk/s3-request-presigner

For `phase-03-videos/TD-03`, `TD-10`, `TD-16` and `phase-03-videos-api-policies/TD-03`. Keep it on the same version as `@aws-sdk/client-s3`.

```typescript
const url = await getSignedUrl(
  publicClient,
  new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }),
  { expiresIn: 3600 },
);
```

- `expiresIn` is in seconds; the default is 900 and the maximum is 604800 (7 days).
- Signing makes no request to storage, so a signed URL does not prove that the object exists.
- **Download:** set `ResponseContentDisposition` on `GetObjectCommand` to force an attachment and its file name (tested).
- **Streaming:** `Range` requests on a signed `GetObjectCommand` URL answer `206` with `Content-Range` (tested).
