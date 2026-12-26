---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-26T15:11:51-04:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-26T16:08:25-04:00"
  docs/decisions/technical-decisions-phase-03-videos-api-policies.md: "2026-12-26T16:04:40-04:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-26T15:11:51-04:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-26T15:11:51-04:00"
  docs/phases/phase-02-auth/context.md: "2026-12-26T15:11:51-04:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-26T15:11:51-04:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-26T16:09:03-04:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-26T15:11:51-04:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified in `docs/project-plan.md`._ The decisions doc records the video interface (`next-frontend/`) as outside this phase.

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/` _(from the decisions doc; the project plan names none)_

**Deferred subprojects:** `next-frontend/` _(from the decisions doc)_

**Sequencing notes:** Depende de: Fase 01, Fase 02

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta (Depende de: Fase 01)
- **Phase 04:** Gerenciamento de Vídeos e Canal (Depende de: Fase 02, Fase 03)

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Job Queue Technology | decided | A (BullMQ + Redis) | @nestjs/bullmq, bullmq |
|     └─ Last revision: 2026-12-26 — Versions set to `@nestjs/bullmq` ^11.0.5 and `bullmq` ^5.81.6 | | | | | | |
| phase-03-videos/TD-02 | phase | Backend | Consistency Between Database State and Enqueued Job | decided | A (commit, then enqueue; idempotent completion) | — |
| phase-03-videos/TD-03 | phase | Cross-layer | Upload Protocol for Files up to 10GB | decided | A (S3 multipart with presigned part URLs) | — |
| phase-03-videos/TD-04 | phase | Backend | S3 Client Library | decided | A (AWS SDK v3) | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-26 — Versions set to ^3.1197.0 for both packages, kept on the same version | | | | | | |
| phase-03-videos/TD-05 | phase | Backend | Bucket and Object Key Organization | decided | A (one private bucket, prefix per video) | — |
| phase-03-videos/TD-06 | phase | Cross-layer | Storage Endpoint Used in Presigned URLs | decided | A (separate internal and public endpoints) | — |
| phase-03-videos/TD-07 | phase | Repo-wide | Container Image for Local MinIO | decided | A (`pgsty/minio`, pinned release tag) | — |
| phase-03-videos/TD-08 | phase | Backend | Video Worker Runtime | decided | A (same codebase, separate entrypoint and container) | — |
| phase-03-videos/TD-09 | phase | Backend | FFmpeg Integration | decided | A (system binaries via `child_process`) | — |
| phase-03-videos/TD-10 | phase | Backend | How the Worker Reads the Source Video | decided | A (presigned internal URL with range reads) | — |
| phase-03-videos/TD-11 | phase | Backend | Thumbnail Frame Selection | decided | A (frame at 10% of the duration) | — |
| phase-03-videos/TD-12 | phase | Cross-layer | Accepted Video Formats | decided | A (MP4, WebM and MOV) | — |
| phase-03-videos/TD-13 | phase | Cross-layer | Video Status Lifecycle | decided | A (`draft` → `processing` → `ready` or `error`) | — |
| phase-03-videos/TD-14 | phase | Backend | Processing Failure Policy | decided | A (3 attempts with backoff; permanent failures go straight to `error`) | — |
| phase-03-videos/TD-15 | phase | Cross-layer | Unique Video URL Identifier | decided | A (11-character base64url id with unique constraint) | — |
| phase-03-videos/TD-16 | phase | Cross-layer | Streaming and Download Delivery | decided | A (`302` to a presigned URL) | — |
| phase-03-videos/TD-17 | phase | Cross-layer | Access to Videos Before the Publication Flow Exists | decided | A (anyone with the URL when `ready`; otherwise owner only) | — |
| phase-03-videos-api-policies/TD-01 | ad-hoc | Cross-layer | Rate Limiting and Part URL Batching for Video Endpoints | decided | A (batches of up to 20, 60 requests per minute per video route) | — |
| phase-03-videos-api-policies/TD-02 | ad-hoc | Cross-layer | Video Title at Draft Creation | decided | A (optional title, file name as default) | — |
| phase-03-videos-api-policies/TD-03 | ad-hoc | Cross-layer | Video Data and Thumbnail Delivery | decided | A (data endpoint with a temporary thumbnail URL) | — |
| phase-03-videos-api-policies/TD-04 | ad-hoc | Cross-layer | Upload-Side Failures | decided | A (expired stays `draft` with a domain error; mismatch deletes the data and sets `error`) | — |
| phase-03-videos-api-policies/TD-05 | ad-hoc | Backend | Queue Isolation Between the Worker and the Test Suite | decided | A (configurable prefix, with a dedicated value in tests) | — |

_Source files:_

- phase-03-videos — docs/decisions/technical-decisions-phase-03-videos.md (scope_type: phase, related_phases: [3])
- phase-03-videos-api-policies — docs/decisions/technical-decisions-phase-03-videos-api-policies.md (scope_type: ad-hoc, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-07 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-08, phase-03-videos-api-policies/TD-05 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-03, phase-03-videos/TD-06, phase-03-videos/TD-12, phase-03-videos-api-policies/TD-01, phase-03-videos-api-policies/TD-04 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-03, phase-03-videos/TD-13, phase-03-videos-api-policies/TD-02, phase-03-videos-api-policies/TD-04 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-02, phase-03-videos/TD-08, phase-03-videos/TD-09, phase-03-videos/TD-10, phase-03-videos/TD-13, phase-03-videos/TD-14, phase-03-videos-api-policies/TD-03 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-09, phase-03-videos/TD-10, phase-03-videos/TD-11, phase-03-videos-api-policies/TD-03 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-15, phase-03-videos-api-policies/TD-03 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-06, phase-03-videos/TD-12, phase-03-videos/TD-16, phase-03-videos/TD-17, phase-03-videos-api-policies/TD-01 |
| Download do vídeo pelo usuário | phase-03-videos/TD-06, phase-03-videos/TD-16, phase-03-videos/TD-17, phase-03-videos-api-policies/TD-01 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** It delivers retries, backoff and crash recovery through an official NestJS module and matches the dedicated queue in the architecture. The cost is one more service and the loss of transactional enqueueing, which pg-boss would have provided. Stay on the `@nestjs/bullmq` 11.x line while the project's tests run as CommonJS.
**Libraries:** @nestjs/bullmq, bullmq

**Revisions:**
- 2026-12-26 — Versions set to `@nestjs/bullmq` ^11.0.5 and `bullmq` ^5.81.6. Rationale: this pair loaded in the project's CommonJS Jest, and `bullmq` 5 brings its own `ioredis`, while version 6 requires installing a Redis client separately. Delegated by the user.

### phase-03-videos/TD-02

**Recommendation:** The client always sees the failure and can repeat the call, so the outbox's extra machinery is not justified for one event. The accepted risk is a video stuck in `processing` when enqueueing fails and the client gives up.
**Libraries:** —

### phase-03-videos/TD-03

**Recommendation:** It is the only option that reaches 10GB while keeping the file out of the API. Parameters:
- **Limit:** 10 GiB (10,737,418,240 bytes). The declared size is checked at the start and the real size is checked in storage at completion.
- **Part size:** 64 MiB, which gives at most 160 parts.
- **Part URL validity:** 1 hour, renewable by requesting the URL again.
- **Completion:** the backend gets the part ETags from storage (`ListParts`), so the client does not need to read or send them.

**Libraries:** —

### phase-03-videos/TD-04

**Recommendation:** Moving from MinIO to S3 becomes a configuration change, with no dependency on the MinIO project's future.
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-26 — Versions set to ^3.1197.0 for both packages, kept on the same version. Rationale: this is the version tested against the chosen MinIO image. Delegated by the user.

### phase-03-videos/TD-05

**Recommendation:** Phase 04 introduces visibility rules, and starting private keeps them enforceable. If listings later need cacheable thumbnails, a prefix policy or CDN can be added without moving files.
**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** It works after `docker compose up` with no machine setup. `localhost` appears only in the public endpoint, which is an address for clients outside Docker and never a connection between containers.
**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** `pgsty/minio`, pinned to `RELEASE.2026-08-04T00-00-00Z` — It remains MinIO and can be fixed to a version. Because the lifecycle rule is rejected, abandoned uploads are expired by the server setting `MINIO_API_STALE_UPLOADS_EXPIRY`, raised from the 24h default to 7 days so slow uploads can still resume. In production S3, the equivalent is the lifecycle rule.
**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** It isolates the load without duplicating the data model. Sharing the image also gives the test container FFmpeg, so processing can be tested for real. The plan must prevent the running worker from consuming jobs created by the test suite.
**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** Only two commands are needed, which does not justify a discontinued wrapper. Arguments go as an array, never through a shell.
**Libraries:** —

### phase-03-videos/TD-10

**Recommendation:** Nothing in this phase needs the complete file. If a later phase adds transcoding, this should be revisited.
**Libraries:** —

### phase-03-videos/TD-11

**Recommendation:** Good results at a fixed cost, and Phase 04 lets the user replace the thumbnail. Output is JPEG, up to 1280 px wide, keeping the aspect ratio.
**Libraries:** —

### phase-03-videos/TD-12

**Recommendation:** Balances reach and playback without transcoding. The declared type is checked at the start, and the worker confirms the real content with `ffprobe`. Limitation: `ffprobe` reports MKV and WebM as the same container family, so the worker must also check that WebM files use VP8, VP9 or AV1.
**Libraries:** —

### phase-03-videos/TD-13

**Recommendation:** It carries exactly the states required. Transitions are conditional on the current status, so a repeated job or request cannot move a video backwards. This column describes file readiness only; publication and visibility belong to Phase 04 and should use their own field.
**Libraries:** —

### phase-03-videos/TD-14

**Recommendation:** 3 attempts with exponential backoff cover short outages. The original file is kept in `error`, so manual reprocessing can be added later. Jobs must be idempotent, since BullMQ can run a stalled job twice: outputs use fixed keys and status changes are conditional.
**Libraries:** —

### phase-03-videos/TD-15

**Recommendation:** 64 random bits make collisions very unlikely, and the constraint makes them impossible to persist. The identifier is created with the draft and never changes, including when the title does.
**Libraries:** —

### phase-03-videos/TD-16

**Recommendation:** It meets streaming and download with storage doing the heavy work. Stream URLs last 6 hours, to cover long viewing sessions; download URLs last 1 hour, since a download already in progress continues after expiry.
**Libraries:** —

### phase-03-videos/TD-17

**Recommendation:** Follows the anonymous access principle, and the random identifier (TD-15) keeps videos undiscoverable without the link. Phase 04 adds visibility on top of this rule. Requests for a video that is not `ready` receive the same "not found" response as a nonexistent one.
**Libraries:** —

### phase-03-videos-api-policies/TD-01

**Recommendation:** It lets a full upload fit comfortably within the limit without removing protection. Parameters:
- **Batch size:** up to 20 part numbers per request, so 160 parts take 8 requests.
- **Limit:** 60 requests per minute on each video route.
- **Client identification:** by user on authenticated routes and by IP on public ones. Requests relayed by the frontend's server share one IP, which would otherwise make all users share one quota.

**Libraries:** —

### phase-03-videos-api-policies/TD-02

**Recommendation:** Keeps the draft automatic, as the capability asks, without forcing a bad title on users who want to set one. The original file name is used only for this fallback and never becomes part of the storage key (`phase-03-videos/TD-05`).
**Libraries:** —

### phase-03-videos-api-policies/TD-03

**Recommendation:** One response covers status, metadata and thumbnail, and the frontend can consume it as is. Rules:
- **Access:** a `ready` video is visible to anyone; in any other status only the owner gets it, and everyone else receives "not found".
- **Contents:** storage keys are never returned. The error reason is returned only to the owner.
- **Thumbnail URL:** valid for 1 hour; empty until the thumbnail exists.

**Libraries:** —

### phase-03-videos-api-policies/TD-04

**Recommendation:** Treats each case for what it is and needs no periodic job. Details:
- **Missing parts are not a mismatch:** completing before every part has arrived returns a domain error and keeps the `draft`, so one lost part does not discard a 10GB upload.
- **Mismatch:** every expected part is present, but the total differs from the declared size.
- **Status:** this adds the transition `draft` → `error` to the lifecycle in `phase-03-videos/TD-13`, whose set of states does not change.

**Libraries:** —

### phase-03-videos-api-policies/TD-05

**Recommendation:** Isolation becomes automatic, so `npm test` works with the whole stack up. The prefix is set once at the root of the queue module, shared by producer and consumer. Tests clean their own prefix between cases.
**Libraries:** —

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** **Option A (`@nestjs/swagger`)** — é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.
**Libraries:** @nestjs/swagger
**Revisions:**

- 2026-05-12 — Esclarece que o CLI plugin (`classValidatorShim: true`) cobre apenas inferência de schemas de DTOs a partir de `class-validator`; documentação de operações, respostas tipadas por status code, contratos de erro (alinhados ao envelope de phase-02-auth/TD-07) e exemplos exigem decoradores explícitos (`@ApiOperation`, `@ApiResponse`, `@ApiBody`, `@ApiParam`, `@ApiQuery`, `@ApiExtraModels`). _Rationale:_ openapi.json gerado pelo bootstrap atual está genérico — sem detalhes de parâmetros, schemas de retorno por status, nem contratos de erro — porque a base instalada se apoiou só na introspecção automática. Esta revisão fixa que enriquecimento via decoradores explícitos faz parte da Option A escolhida, não é trabalho fora do escopo do TD.

### openapi-docs-nestjs/TD-02

**Recommendation:** **Option C (Ambos)** — o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** **Option B (Apenas em dev/staging)** — alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.
**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by the Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot` as `validationSchema`. _(from phase 01)_
- Config is injected via `ConfigType<typeof xxxConfig>` + `@Inject(xxxConfig.KEY)`; the factory is also callable as a plain function outside DI. _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'`, then calls the `databaseConfig` factory as a plain function. _(from phase 01)_
- Database connection parameters come from the single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used, never `forRoot`, with `autoLoadEntities: true` and `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — do NOT write unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Guard (simple, delegates to Passport) | E2E only |
| Strategy (Passport) | E2E via guard |
| Pipe (custom transformation/validation) | Unit |
| Interceptor (response transform, logging) | Unit and/or E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |

### next-frontend

_Outside this phase's scope — no testing requirements apply._
