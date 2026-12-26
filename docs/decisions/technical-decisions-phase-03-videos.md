---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-26
scope_description: "Backend foundation for video upload and processing: job queue, 10GB direct-to-storage upload, S3/MinIO usage, video worker with FFmpeg, status lifecycle and failure handling, unique video URL, streaming, and download."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — receives the videos module, the storage and queue integrations, the video worker, the migration, and the new Compose services (object storage, queue, worker).
- `next-frontend/` — no open decision: the video interface is outside this phase's scope. The `Cross-layer` TDs below fix the contract a future frontend phase will consume; nothing is implemented there now.

_Decision authorship:_

- **Delegated** — the user (Alexandre Costa) instructed on 2026-12-26 that the recommendations of this research be adopted as decisions. Every TD marked `(delegated)` was decided that way: the user did not review each one individually.
- **User's choice** — TD-07, TD-12 and TD-17 cover points the phase brief leaves undefined. They were asked directly, and the user picked the option recorded.

_Fixed inputs, not reopened here:_ object storage is S3-compatible, with MinIO locally; the frontend is out of scope; config uses `registerAs` + Joi (`phase-01-configuracao-base/TD-02`, `TD-03`); errors use the domain exception envelope (`phase-02-auth/TD-07`); request validation uses class-validator (`phase-02-auth/TD-06`).

_Evidence marked "spike":_ checked on 2026-12-26 in throwaway containers, using `pgsty/minio:RELEASE.2026-08-04T00-00-00Z`, `@aws-sdk/client-s3` 3.1197.0 and a 15 MB generated MP4. The 10GB case itself was not exercised.

---

## TD-01: Job Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram leaves the message queue as "TBD". The workload is low-volume, long-running jobs that need retries and crash recovery. The project runs Jest 30.3 in CommonJS mode, so ESM-only packages do not load in tests without extra configuration. The phase also requires a real queue service running in Compose.

**Options:**

### Option A: BullMQ + Redis (`@nestjs/bullmq`)
- Redis-backed queue with an official NestJS module (`@Processor`, `WorkerHost`). Workers hold a renewable lock per job; if a worker dies, the stalled check returns the job to the queue.
- **Pros:** Official NestJS integration. Retries, backoff, custom job ids and stalled-job recovery are built in. Redis is BullMQ's default and most battle-tested backend. Gives the diagram its dedicated queue container.
- **Cons:** Adds Redis to the stack. Enqueueing cannot join a PostgreSQL transaction (see TD-02). `@nestjs/bullmq` 12 is ESM and failed to load in the project's Jest (spike); 11.0.5 loaded.

### Option B: BullMQ on its PostgreSQL backend
- Same BullMQ API, storing jobs in PostgreSQL. Available in BullMQ 6.
- **Pros:** No Redis. Jobs live beside the relational data.
- **Cons:** Newer backend; the docs point to Redis as the more proven one. No separate queue service, unlike the target architecture and the phase requirement.

### Option C: pg-boss
- PostgreSQL job queue. `send()` accepts a `db` adapter, so a job can be created inside an application transaction.
- **Pros:** Solves the dual write outright. No new infrastructure.
- **Cons:** No official NestJS module. Version 12 is ESM and failed to load in the project's Jest (spike). Same missing queue service as Option B.

### Option D: RabbitMQ
- Dedicated AMQP broker with acknowledgements and dead-letter exchanges.
- **Pros:** Mature, language-agnostic broker with rich routing.
- **Cons:** Retry with backoff must be assembled from dead-letter queues and TTLs. Long jobs need acknowledgement-timeout tuning. Routing features have no use with a single job type.

**Recommendation:** **Option A (BullMQ + Redis)** — It delivers retries, backoff and crash recovery through an official NestJS module and matches the dedicated queue in the architecture. The cost is one more service and the loss of transactional enqueueing, which pg-boss would have provided. Stay on the `@nestjs/bullmq` 11.x line while the project's tests run as CommonJS.

**Decision:** A (BullMQ + Redis) (delegated)
**Libraries:** @nestjs/bullmq, bullmq
**Revisions:**
- 2026-12-26 — Versions set to `@nestjs/bullmq` ^11.0.5 and `bullmq` ^5.81.6. Rationale: this pair loaded in the project's CommonJS Jest, and `bullmq` 5 brings its own `ioredis`, while version 6 requires installing a Redis client separately. Delegated by the user.

---

## TD-02: Consistency Between Database State and Enqueued Job

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Depends on TD-01. Finishing an upload changes the video status in PostgreSQL and adds a job in Redis. The two writes are not atomic: a failure between them could leave a video in `processing` with no job.

**Options:**

### Option A: Commit first, then enqueue, with an idempotent completion endpoint
- The status is committed, then the job is added with an id derived from the video id. If enqueueing fails, the request fails and the client repeats it; a repeat on a `processing` video adds the job again, and BullMQ ignores an id that already exists.
- **Pros:** No extra table or process. Safe under client retries and double clicks.
- **Cons:** If the client never retries, the video stays in `processing`. Failed jobs that are kept also hold their id.

### Option B: Transactional outbox
- The same transaction writes the status and an outbox row; a relay publishes pending rows to Redis.
- **Pros:** Recovers without the client's help.
- **Cons:** Adds a table, a relay loop and its monitoring for a single event type.

### Option C: Enqueue before committing
- The job is added inside the transaction callback, before commit.
- **Pros:** Never commits a status without a job.
- **Cons:** The worker can start before the commit is visible, and a rollback leaves an orphan job.

**Recommendation:** **Option A** — The client always sees the failure and can repeat the call, so the outbox's extra machinery is not justified for one event. The accepted risk is a video stuck in `processing` when enqueueing fails and the client gives up.

**Decision:** A (commit, then enqueue; idempotent completion) (delegated)

---

## TD-03: Upload Protocol for Files up to 10GB

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload"

**Context:** The API must not carry the file, and the project plan asks for uploads that can resume after a connection failure. S3 limits a single PUT to 5 GB; multipart allows up to 10,000 parts of 5 MiB to 5 GiB. Both sides are affected: the backend issues and closes the upload, and the client splits the file and sends the parts.

**Options:**

### Option A: S3 multipart upload with presigned part URLs
- Backend: starting an upload creates the draft and the multipart upload; other endpoints sign part URLs, list the parts received, and complete the upload. Client: sends each part by PUT straight to storage and asks for the missing parts when resuming.
- **Pros:** No file bytes pass through the API. Resumes per part and allows parallel parts. Same API on MinIO and S3.
- **Cons:** The client must implement splitting and retries. More endpoints than a single upload. Incomplete parts use storage until aborted.

### Option B: Single presigned PUT
- Backend signs one URL; the client sends the whole file.
- **Pros:** Simplest contract on both sides.
- **Cons:** Capped at 5 GB, below the requirement. Any failure restarts from zero.

### Option C: tus protocol, server embedded in the API
- Backend mounts `@tus/server` with its S3 store; the client uses a tus library.
- **Pros:** Standard resumable protocol with ready-made clients.
- **Cons:** Every byte passes through the API process, and the S3 store writes chunks to temporary files. This is the load the phase forbids.

**Recommendation:** **Option A (presigned multipart)** — It is the only option that reaches 10GB while keeping the file out of the API. Parameters:
- **Limit:** 10 GiB (10,737,418,240 bytes). The declared size is checked at the start and the real size is checked in storage at completion.
- **Part size:** 64 MiB, which gives at most 160 parts.
- **Part URL validity:** 1 hour, renewable by requesting the URL again.
- **Completion:** the backend gets the part ETags from storage (`ListParts`), so the client does not need to read or send them.

**Decision:** A (S3 multipart with presigned part URLs) (delegated)

---

## TD-04: S3 Client Library

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The API and the worker both need an S3 client that works with MinIO locally and S3 in production, including presigning individual multipart parts.

**Options:**

### Option A: AWS SDK v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`)
- Official modular SDK; `getSignedUrl` signs any command, including `UploadPartCommand`.
- **Pros:** Reference client for production S3. Worked against the MinIO image for the operations this phase needs (spike). Loads as CommonJS.
- **Cons:** Verbose command API. Recent versions add checksum parameters to signed URLs by default; `requestChecksumCalculation: 'WHEN_REQUIRED'` turns that off.

### Option B: MinIO JavaScript client (`minio`)
- Client library from the MinIO project, usable with S3-compatible services.
- **Pros:** Compact API.
- **Cons:** The MinIO server project it belongs to is archived. Production targets S3, where the AWS SDK is the reference.

**Recommendation:** **Option A (AWS SDK v3)** — Moving from MinIO to S3 becomes a configuration change, with no dependency on the MinIO project's future.

**Decision:** A (AWS SDK v3) (delegated)
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner
**Revisions:**
- 2026-12-26 — Versions set to ^3.1197.0 for both packages, kept on the same version. Rationale: this is the version tested against the chosen MinIO image. Delegated by the user.

---

## TD-05: Bucket and Object Key Organization

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The API, the worker and the database must agree on where each file lives. The layout also determines who can read files directly.

**Options:**

### Option A: One private bucket, one prefix per video
- Keys `videos/{videoId}/original` and `videos/{videoId}/thumbnail.jpg`, built from the internal UUID. All reads use presigned URLs.
- **Pros:** One bucket to create and configure. A video's files sit together. The user's file name never enters the key.
- **Cons:** Videos and thumbnails share bucket-level policies. Thumbnails also need signed URLs, which limits caching.

### Option B: Two buckets, private videos and public thumbnails
- Separate buckets, with anonymous reads on thumbnails.
- **Pros:** Stable, cacheable thumbnail URLs. Independent policies.
- **Cons:** Thumbnails of unpublished videos become public to anyone with the URL. More infrastructure to configure.

**Recommendation:** **Option A (one private bucket)** — Phase 04 introduces visibility rules, and starting private keeps them enforceable. If listings later need cacheable thumbnails, a prefix policy or CDN can be added without moving files.

**Decision:** A (one private bucket, prefix per video) (delegated)

---

## TD-06: Storage Endpoint Used in Presigned URLs

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** The signature covers the host. Containers reach MinIO by its Compose service name, but a browser on the host machine cannot resolve that name, and rewriting the host after signing invalidates the URL. This affects the backend's configuration and every URL the client receives.

**Options:**

### Option A: Two endpoints, internal and public
- Service-to-service calls use an internal endpoint (the Compose service name). URLs for clients are signed with a separate public endpoint. Both are environment variables.
- **Pros:** Follows the project's Docker networking rule for container traffic. In production both can hold the same value.
- **Cons:** One more variable to keep in line. Tests inside the container must point the public endpoint at an address they can reach.

### Option B: One endpoint, with a hosts entry on each developer machine
- Everything uses the service name, mapped to `127.0.0.1` in the host's `/etc/hosts`.
- **Pros:** One variable, one signing client.
- **Cons:** Requires a manual change on every machine, including the evaluator's.

**Recommendation:** **Option A (two endpoints)** — It works after `docker compose up` with no machine setup. `localhost` appears only in the public endpoint, which is an address for clients outside Docker and never a connection between containers.

**Decision:** A (separate internal and public endpoints) (delegated)

---

## TD-07: Container Image for Local MinIO

**Scope:** Repo-wide

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The brief names MinIO, but its official image can no longer be pulled: `minio/minio` denies access on Docker Hub, the tags tested on quay.io do not exist, and the upstream repository was archived in April 2026. This image is for local development and tests only.

**Options:**

### Option A: `pgsty/minio`
- Community-maintained MinIO fork (project "Silo"), published with dated release tags.
- **Pros:** Fixed tags make the environment reproducible. The operations this phase needs passed on it (spike). Includes the `mc` client.
- **Cons:** Depends on a third-party maintainer. Rejected the `AbortIncompleteMultipartUpload` lifecycle rule (spike).

### Option B: `cgr.dev/chainguard/minio`
- MinIO build published by Chainguard.
- **Pros:** Published by a security-focused company.
- **Cons:** Only the `latest` tag was confirmed available; a fixed version would need a digest.

### Option C: SeaweedFS
- A different S3-compatible server, still published on Docker Hub.
- **Pros:** Actively published by its own project.
- **Cons:** Departs from the brief, which names MinIO. Compatibility with this phase's operations was not tested.

**Recommendation:** **Option A (`pgsty/minio`)**, pinned to `RELEASE.2026-08-04T00-00-00Z` — It remains MinIO and can be fixed to a version. Because the lifecycle rule is rejected, abandoned uploads are expired by the server setting `MINIO_API_STALE_UPLOADS_EXPIRY`, raised from the 24h default to 7 days so slow uploads can still resume. In production S3, the equivalent is the lifecycle rule.

**Decision:** A (`pgsty/minio`, pinned release tag) (user's choice)

---

## TD-08: Video Worker Runtime

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** Depends on TD-01. The architecture shows the worker as its own container. It needs the video entity, the storage client and the configuration already present in the backend.

**Options:**

### Option A: Same codebase, second entrypoint, own container
- A worker entrypoint starts a NestJS application context without an HTTP server. Compose runs it as a separate service from the same image.
- **Pros:** Reuses entities, config and storage code. A crash or CPU spike does not take down the API. Can be scaled separately.
- **Cons:** The shared image carries FFmpeg for the API too. Module boundaries must keep the job consumer out of the API process.

### Option B: BullMQ sandboxed processor inside the API container
- The API process spawns child processes for jobs.
- **Pros:** No new service.
- **Cons:** Competes with the API for the container's CPU and memory. Contradicts the architecture and the requirement for a worker service.

### Option C: Separate project
- A new subproject with its own dependencies.
- **Pros:** Full isolation and a smaller API image.
- **Cons:** Duplicates entities and config, or requires a shared-package setup the repository does not have.

**Recommendation:** **Option A** — It isolates the load without duplicating the data model. Sharing the image also gives the test container FFmpeg, so processing can be tested for real. The plan must prevent the running worker from consuming jobs created by the test suite.

**Decision:** A (same codebase, separate entrypoint and container) (delegated)

---

## TD-09: FFmpeg Integration

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** Depends on TD-08. The worker must run `ffprobe` for metadata and `ffmpeg` for the thumbnail.

**Options:**

### Option A: System binaries called through `child_process`
- FFmpeg is installed from the image's Debian packages. A small service runs the binaries with an argument array and parses `ffprobe`'s JSON output.
- **Pros:** No npm dependency. Security updates come from the distribution. Full control over timeouts and exit codes.
- **Cons:** The project owns argument building and output parsing. The version follows Debian (5.1.x on the current image).

### Option B: `fluent-ffmpeg`
- Fluent wrapper over the same binaries.
- **Pros:** Readable API with helpers for probing and screenshots.
- **Cons:** Marked on npm as no longer supported. Still needs the binaries.

### Option C: Binaries shipped through npm (`ffmpeg-static` and similar)
- Packages that download prebuilt binaries at install time.
- **Pros:** No image change.
- **Cons:** Relies on third-party builds and install-time downloads. `ffprobe` needs a second package.

**Recommendation:** **Option A** — Only two commands are needed, which does not justify a discontinued wrapper. Arguments go as an array, never through a shell.

**Decision:** A (system binaries via `child_process`) (delegated)

---

## TD-10: How the Worker Reads the Source Video

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** Depends on TD-09. Files can reach 10GB, but reading metadata and one frame needs only a small part of them.

**Options:**

### Option A: Pass a presigned internal URL to FFmpeg
- FFmpeg reads over HTTP and requests only the ranges it needs.
- **Pros:** No 10GB temporary file. Work does not grow in proportion to file size. Both commands worked this way against MinIO (spike).
- **Cons:** Depends on the network during processing. Unusual files may cause many requests.

### Option B: Download to local disk first
- The worker saves the object to a temporary file and processes it.
- **Pros:** Fast, predictable seeking once downloaded.
- **Cons:** Needs up to 10GB of disk per concurrent job, plus cleanup after crashes. Copies the whole file to read a fraction of it.

**Recommendation:** **Option A** — Nothing in this phase needs the complete file. If a later phase adds transcoding, this should be revisited.

**Decision:** A (presigned internal URL with range reads) (delegated)

---

## TD-11: Thumbnail Frame Selection

**Scope:** Backend

**Capability:** Geração automática de thumbnail a partir de um frame do vídeo

**Context:** Depends on TD-09 and TD-10. The requirement asks for a frame of the video but not which one.

**Options:**

### Option A: Frame at 10% of the duration
- Seek to 10% of the probed duration and extract one frame.
- **Pros:** Skips most black openings and fades. Input seeking avoids decoding what comes before.
- **Cons:** The frame can still be a poor one.

### Option B: First frame
- Extract the frame at zero.
- **Pros:** Simplest; no duration needed.
- **Cons:** Often black or a fade-in.

### Option C: FFmpeg `thumbnail` filter
- FFmpeg analyses a batch of frames and picks the most representative.
- **Pros:** Usually a better frame.
- **Cons:** Decodes many frames, costly for high-resolution video read over the network.

**Recommendation:** **Option A** — Good results at a fixed cost, and Phase 04 lets the user replace the thumbnail. Output is JPEG, up to 1280 px wide, keeping the aspect ratio.

**Decision:** A (frame at 10% of the duration) (delegated)

---

## TD-12: Accepted Video Formats

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Reprodução via streaming (sem necessidade de download completo)"

**Context:** The phase does not include transcoding, so the file is played as uploaded. The accepted list is a contract: the backend enforces it and the client must filter by it.

**Options:**

### Option A: MP4, WebM and MOV
- `video/mp4`, `video/webm` and `video/quicktime` are accepted; anything else is refused before the upload starts.
- **Pros:** Covers common web and phone recordings. Fails early for the rest.
- **Cons:** MOV playback depends on the codec and the browser.

### Option B: MP4 and WebM only
- Same mechanism with a shorter list.
- **Pros:** Safest for browser playback.
- **Cons:** Refuses recordings in MOV, common on iPhones.

### Option C: Any video `ffprobe` recognises
- No list at the start; validity is decided in processing.
- **Pros:** Most permissive.
- **Cons:** Videos such as MKV or AVI can become `ready` and not play. An invalid file is found only after 10GB were sent.

**Recommendation:** **Option A** — Balances reach and playback without transcoding. The declared type is checked at the start, and the worker confirms the real content with `ffprobe`. Limitation: `ffprobe` reports MKV and WebM as the same container family, so the worker must also check that WebM files use VP8, VP9 or AV1.

**Decision:** A (MP4, WebM and MOV) (user's choice)

---

## TD-13: Video Status Lifecycle

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The status is written by the API and the worker and read by clients. Phase 04 will add a draft → published flow, so the meaning of "draft" here must not block it.

**Options:**

### Option A: One status column with `draft`, `processing`, `ready` and `error`
- `draft` when the upload starts, `processing` when it is completed, then `ready` or `error` by the worker.
- **Pros:** Matches the lifecycle in the brief. Few transitions to protect and test.
- **Cons:** `draft` does not say whether an upload is in progress or abandoned.

### Option B: Finer states (`uploading`, `uploaded`, `queued`, `processing`...)
- One state per technical step.
- **Pros:** More detail for diagnosis.
- **Cons:** More transitions, with no requirement that uses them. Upload progress is already available from storage, and queue state from BullMQ.

### Option C: Separate upload and processing columns
- Two independent status fields.
- **Pros:** Each field has a single meaning.
- **Cons:** Allows contradictory combinations that must be prevented.

**Recommendation:** **Option A** — It carries exactly the states required. Transitions are conditional on the current status, so a repeated job or request cannot move a video backwards. This column describes file readiness only; publication and visibility belong to Phase 04 and should use their own field.

**Decision:** A (`draft` → `processing` → `ready` | `error`) (delegated)

---

## TD-14: Processing Failure Policy

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Depends on TD-01 and TD-13. Some failures are temporary (storage or database unavailable) and others are permanent (corrupt file, no video stream).

**Options:**

### Option A: Automatic retries for temporary failures, immediate `error` for permanent ones
- Temporary failures use BullMQ attempts with exponential backoff. Permanent ones raise `UnrecoverableError`. The video becomes `error`, with a reason stored, only when no attempt remains.
- **Pros:** Recovers from outages alone and does not waste attempts on bad files. The owner can see why it failed.
- **Cons:** Failures must be classified. After a long outage the only path is a new upload.

### Option B: Option A plus a manual reprocess endpoint
- The owner can request processing again for a video in `error`.
- **Pros:** Avoids sending 10GB again after a long outage.
- **Cons:** Adds an endpoint and a transition that no capability asks for.

### Option C: No retries
- Any failure sets `error`.
- **Pros:** Simplest.
- **Cons:** A brief storage failure forces a new upload.

**Recommendation:** **Option A** — 3 attempts with exponential backoff cover short outages. The original file is kept in `error`, so manual reprocessing can be added later. Jobs must be idempotent, since BullMQ can run a stalled job twice: outputs use fixed keys and status changes are conditional.

**Decision:** A (3 attempts with backoff; permanent failures go straight to `error`) (delegated)

---

## TD-15: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** The project plan asks for a short, unique URL that never conflicts. The identifier appears in API routes and in the frontend's future watch page.

**Options:**

### Option A: 11 random characters from Node's `crypto`, with a unique constraint
- 8 random bytes encoded as base64url. The database constraint guarantees uniqueness, and a collision triggers a new attempt.
- **Pros:** Short, not guessable in sequence, no dependency. Same retry pattern the project uses for channel nicknames.
- **Cons:** Needs a second identifier besides the UUID, and the retry code.

### Option B: `nanoid`
- Small library for random URL-safe ids.
- **Pros:** Configurable alphabet and length.
- **Cons:** Version 6 is ESM, failed to load in the project's Jest (spike), and does not list Node 25, used by the project, as supported. Adds a dependency for one line of code.

### Option C: Use the primary key UUID
- Expose the existing id.
- **Pros:** Nothing to build.
- **Cons:** 36 characters, against the "short URL" requirement. Exposes the internal key.

**Recommendation:** **Option A** — 64 random bits make collisions very unlikely, and the constraint makes them impossible to persist. The identifier is created with the draft and never changes, including when the title does.

**Decision:** A (11-character base64url id with unique constraint) (delegated)

---

## TD-16: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Depends on TD-05 and TD-06. The bucket is private, and the architecture has the frontend streaming directly from storage. Players need range requests answered with `206 Partial Content`.

**Options:**

### Option A: API authorizes and redirects to a presigned URL
- Backend: `stream` and `download` endpoints check access and answer `302` to a short-lived storage URL; download adds an attachment `Content-Disposition`. Client: uses a stable address and follows the redirect; storage answers ranges.
- **Pros:** No video bytes pass through the API. Range support comes from storage; `206` and the attachment header were confirmed (spike). Keeps one stable URL per video.
- **Cons:** A signed URL can be shared until it expires. A seek after expiry fails until the player reloads the stable address.

### Option B: API proxies the bytes
- The API reads ranges from storage and relays them.
- **Pros:** Access is checked on every request, and storage stays hidden.
- **Cons:** All playback traffic crosses the API, contradicting the architecture and the goal of protecting its performance.

### Option C: HLS with segments
- The worker produces segments and playlists for adaptive playback.
- **Pros:** Adapts quality to the connection.
- **Cons:** Requires transcoding and much more storage and processing. Not among the phase capabilities.

**Recommendation:** **Option A** — It meets streaming and download with storage doing the heavy work. Stream URLs last 6 hours, to cover long viewing sessions; download URLs last 1 hour, since a download already in progress continues after expiry.

**Decision:** A (`302` to a presigned URL) (delegated)

---

## TD-17: Access to Videos Before the Publication Flow Exists

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Depends on TD-13 and TD-16. Publication and public/unlisted visibility arrive only in Phase 04, and the brief does not say who can watch until then.

**Options:**

### Option A: Anyone with the URL, once the video is `ready`
- Streaming and download need no login for `ready` videos. In any other status, only the channel owner can see the video's data.
- **Pros:** In line with the project's anonymous viewing. Testable end to end without Phase 04.
- **Cons:** A video becomes accessible by link as soon as processing ends, with no publish step.

### Option B: Owner only
- Streaming and download require the owner's login.
- **Pros:** Nothing is exposed before publication exists.
- **Cons:** Phase 04 or 05 must reopen the routes and their contract.

### Option C: Anonymous streaming, authenticated download
- Watching is open; downloading requires any logged-in user.
- **Pros:** Some control over copies.
- **Cons:** Weak protection, because the streaming URL already delivers the same file.

**Recommendation:** **Option A** — Follows the anonymous access principle, and the random identifier (TD-15) keeps videos undiscoverable without the link. Phase 04 adds visibility on top of this rule. Requests for a video that is not `ready` receive the same "not found" response as a nonexistent one.

**Decision:** A (anyone with the URL when `ready`; otherwise owner only) (user's choice)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|----------------|--------|
| TD-01 | Backend | Job Queue Technology | BullMQ + Redis | A (BullMQ + Redis) — delegated |
| TD-02 | Backend | Database and Job Consistency | Commit, then enqueue; idempotent completion | A — delegated |
| TD-03 | Cross-layer | Upload Protocol up to 10GB | S3 multipart with presigned part URLs | A — delegated |
| TD-04 | Backend | S3 Client Library | AWS SDK v3 | A (AWS SDK v3) — delegated |
| TD-05 | Backend | Bucket and Key Organization | One private bucket, prefix per video | A — delegated |
| TD-06 | Cross-layer | Endpoint in Presigned URLs | Separate internal and public endpoints | A — delegated |
| TD-07 | Repo-wide | Local MinIO Image | `pgsty/minio`, pinned | A (`pgsty/minio`) — user's choice |
| TD-08 | Backend | Video Worker Runtime | Same codebase, own entrypoint and container | A — delegated |
| TD-09 | Backend | FFmpeg Integration | System binaries via `child_process` | A — delegated |
| TD-10 | Backend | Worker Access to Source Video | Presigned internal URL with range reads | A — delegated |
| TD-11 | Backend | Thumbnail Frame Selection | Frame at 10% of the duration | A — delegated |
| TD-12 | Cross-layer | Accepted Video Formats | MP4, WebM and MOV | A — user's choice |
| TD-13 | Cross-layer | Video Status Lifecycle | `draft` → `processing` → `ready` or `error` | A — delegated |
| TD-14 | Backend | Processing Failure Policy | 3 attempts with backoff, then `error` | A — delegated |
| TD-15 | Cross-layer | Unique Video URL Identifier | 11-character base64url id | A — delegated |
| TD-16 | Cross-layer | Streaming and Download Delivery | `302` to a presigned URL | A — delegated |
| TD-17 | Cross-layer | Access Before Publication Exists | Anyone with the URL when `ready` | A — user's choice |

## References

- [Amazon S3 multipart upload limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html)
- [Amazon S3: uploading objects](https://docs.aws.amazon.com/AmazonS3/latest/userguide/upload-objects.html) — 5 GB limit for a single PUT
- [Amazon S3: presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) — expiry behavior
- [Amazon S3: multipart upload overview](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html) — incomplete uploads
- [BullMQ: PostgreSQL backend](https://docs.bullmq.io/guide/postgresql), [job ids](https://docs.bullmq.io/guide/jobs/job-ids), [stalled jobs](https://docs.bullmq.io/guide/jobs/stalled), [retries](https://docs.bullmq.io/guide/retrying-failing-jobs)
- [pg-boss: transaction adapters](https://github.com/timgit/pg-boss/blob/master/docs/api/adapters.md)
- [tus Node server](https://github.com/tus/tus-node-server)
- [FFmpeg documentation](https://ffmpeg.org/ffmpeg-all.html)
- [MinIO repository (archived)](https://github.com/minio/minio), [`pgsty/minio` fork](https://github.com/pgsty/silo)
