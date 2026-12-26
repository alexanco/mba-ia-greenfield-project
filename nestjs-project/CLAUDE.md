# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, etc.) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG`
- **MinIO:** `curl -f http://localhost:9000/minio/health/live` — expect exit code 0

`video-worker` starts together with the infrastructure. `minio-init` creates the bucket and exits, so it does not stay `running`.

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only; video-worker waits for it)
docker compose exec nestjs-api npm install

# Create or update the database tables
docker compose exec nestjs-api npm run migration:run

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `mailpit` — captures e-mails, SMTP port `1025`, UI port `8025`
- `redis` — Redis 8, BullMQ queue, reachable only inside the Docker network
- `minio` — S3-compatible storage, API port `9000`, console port `9001`, user/password `streamtube`
- `minio-init` — creates the private bucket `streamtube` and exits
- `video-worker` — processes videos (`src/worker.ts`); no hot-reload, so run `docker compose restart video-worker` after changing code it uses

Copy `.env.example` to `.env` before the first start. An `.env` from an earlier phase needs the `STORAGE_*`, `REDIS_*` and `QUEUE_PREFIX` variables.

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build
npm run start:worker                     # Run the compiled video worker
npm run start:worker:dev                 # Run the video worker from the sources
npm run migration:run                    # Apply pending migrations
npm run openapi:export                   # Regenerate openapi.json

npm test                                 # Unit tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (always with --runInBand)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database. They **must** be run with `--runInBand`:

```bash
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e   # already configured
```

They also need `redis` and `minio` running, and the media tests use the FFmpeg installed in the image. `src/test/setup-env.ts` gives the tests their own queue prefix (`streamtube-test`), so `video-worker` can stay up without consuming test jobs.

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config"]` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## Videos

Video files never pass through the API: clients send them to the storage and read them from it with signed URLs.

### Modules

| Path | Responsibility |
|------|----------------|
| `src/videos/videos.module.ts` | HTTP: `VideosController`, `VideoUploadsService` (upload), `VideosService` (details, stream, download) |
| `src/videos/videos-persistence.module.ts` | `Video` entity and `VideosRepository`, shared by the API and the worker |
| `src/videos/video-processing-producer.module.ts` | `VideoProcessingProducer`, which enqueues the job |
| `src/videos/processing/` | Worker side: `VideoProcessingConsumer` and `VideoProcessingService` |
| `src/media/` | `MediaService`: runs `ffprobe` and `ffmpeg` |
| `src/storage/` | `StorageService`: S3 operations and signed URLs |
| `src/queue/` | BullMQ connection and job options |

`src/config/root-imports.ts` holds the configuration and database setup used by both `AppModule` and `WorkerModule`.

### Endpoints

| Route | Access | Result |
|-------|--------|--------|
| `POST /videos` | Authenticated | `201`: creates the draft and starts the multipart upload |
| `POST /videos/{publicId}/upload/part-urls` | Owner | `200`: signs up to 20 part URLs, valid for 1 hour |
| `POST /videos/{publicId}/upload/complete` | Owner | `202`: joins the parts and enqueues the processing; can be repeated |
| `GET /videos/{publicId}` | Public when `ready`, otherwise owner | `200`: status, metadata and thumbnail URL |
| `GET /videos/{publicId}/stream` | Public, only `ready` | `302` to a URL valid for 6 hours; the storage answers `Range` with `206` |
| `GET /videos/{publicId}/download` | Public, only `ready` | `302` to a URL valid for 1 hour, sent as an attachment |

- Limits live in `src/videos/videos.constants.ts`: 10 GiB per file, 64 MiB parts, MP4, WebM and MOV.
- Each video route accepts 60 requests per minute, by user on the authenticated routes and by IP on the public ones (`src/videos/videos-throttle.decorator.ts`).
- `@OptionalAuth()` accepts requests without a token, but an invalid token still gets `401`.
- Never return the internal `id`, `upload_id` or storage keys as response fields; clients use `public_id`. A video the viewer may not see is a `404 VIDEO_NOT_FOUND`.

### Status

```
draft ──complete──> processing ──worker──> ready
  └──size differs──> error <──failure──┘
```

- Change the status only with `VideosRepository.transition()`, which checks the current status in the same `UPDATE`.
- `error_reason` is `UPLOAD_SIZE_MISMATCH`, `UNSUPPORTED_FORMAT`, `INVALID_MEDIA` or `PROCESSING_FAILED`.
- An expired upload stays in `draft`, and resuming it answers `410 UPLOAD_EXPIRED`. MinIO discards abandoned uploads after 7 days (`MINIO_API_STALE_UPLOADS_EXPIRY` in `compose.yaml`).

### Queue and worker

- Queue `video-processing` with one job per video, carrying only the `videoId`. Three attempts with exponential backoff; an invalid file fails without retrying.
- The worker reads the file through a signed URL, without downloading it whole, and saves the metadata and a JPEG thumbnail.
- If the queue is down, `complete` answers `503 PROCESSING_UNAVAILABLE` and the video stays in `processing`; repeating the call enqueues the job.
- A module with a `@Processor` must also call `BullModule.registerQueue()`; without it `@nestjs/bullmq` creates no worker and gives no warning.

### Storage

- Private bucket. The original goes to `videos/{id}/original` and the thumbnail to `videos/{id}/thumbnail.jpg`.
- `STORAGE_ENDPOINT` is used inside the Docker network; `STORAGE_PUBLIC_ENDPOINT` is the host in the URLs given to clients.

### Trying the whole flow

`scripts/verify-large-upload.ts` uploads a local MP4 through the running API and waits for its processing. The script header documents its arguments.

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
