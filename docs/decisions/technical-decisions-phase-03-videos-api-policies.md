---
scope_type: ad-hoc
related_phases: [3]
status: decided
date: 2026-12-26
scope_description: "Complementary policies for the Phase 03 video API: rate limiting and part URL batching, draft title, video data and thumbnail delivery, upload-side failures, and queue isolation between the worker and the test suite."
---

# Technical Decisions — Complementary Policies for the Video API

_Subprojects in scope:_

- `nestjs-project/` — receives the endpoint limits, the draft and upload rules, the video data endpoint, and the queue prefix configuration.
- `next-frontend/` — no open decision: the video interface is outside Phase 03. The `Cross-layer` TDs below fix the contract a future frontend phase will consume.

_Origin:_ closes issues MD-1, AMB-1, AMB-2, AMB-3 and OQ-1 of `docs/phases/phase-03-videos/validation.md`. Complements `phase-03-videos` and changes none of its chosen options.

_Decision authorship:_ on 2026-12-26 the user (Alexandre Costa) instructed that these recommendations be adopted as decisions, naming the chosen direction for each topic. Specific values and refinements within each direction (such as batch size, limits and URL validity) are the researcher's and are covered by the same delegation.

---

## TD-01: Rate Limiting and Part URL Batching for Video Endpoints

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** `phase-02-auth/TD-08` intended throttling for `AuthModule` only, but the guard is registered with `APP_GUARD` and so covers every route. The default is 10 requests per minute, counted separately for each route and client IP. A 10GB upload needs up to 160 part URLs (`phase-03-videos/TD-03`). The backend sets the limits, and the client must request URLs in a way that respects them.

**Options:**

### Option A: Sign in batches, with a higher limit for video routes
- Backend: one request signs several part URLs, and the video controller overrides the default limit with `@Throttle`. Client: asks for the next batch as parts finish.
- **Pros:** Few requests per upload. Keeps abuse protection. Auth limits stay as they are.
- **Cons:** The client must track batches. One more set of limits to maintain.

### Option B: Exempt video routes from throttling
- Backend: `@SkipThrottle` on the video controller. Client: no restriction.
- **Pros:** Simplest on both sides.
- **Cons:** Leaves draft creation and URL signing open to abuse.

### Option C: Keep the default limit and sign every part in one request
- Backend: a single response carries all the URLs. Client: stores up to 160 URLs.
- **Pros:** No new limit.
- **Cons:** All URLs start expiring together, so slow uploads must request them again. The player's calls remain capped at 10 per minute.

**Recommendation:** **Option A (batches with a higher limit)** — It lets a full upload fit comfortably within the limit without removing protection. Parameters:
- **Batch size:** up to 20 part numbers per request, so 160 parts take 8 requests.
- **Limit:** 60 requests per minute on each video route.
- **Client identification:** by user on authenticated routes and by IP on public ones. Requests relayed by the frontend's server share one IP, which would otherwise make all users share one quota.

**Decision:** A (batches of up to 20, 60 requests per minute per video route) (delegated)

---

## TD-02: Video Title at Draft Creation

**Scope:** Cross-layer

**Capability:** Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** The draft is created when the upload starts and needs a title, but title editing only arrives in Phase 04. The backend stores the value and the client decides whether to send it.

**Options:**

### Option A: Optional title, falling back to the file name
- Backend: uses the title when sent; otherwise uses the file name without its extension. Client: always sends the file name and may send a title.
- **Pros:** The upload starts without extra input, and the title can still be chosen. Never empty.
- **Cons:** Titles taken from files can be poor, such as `VID_2026`.

### Option B: Required title
- Backend: rejects a request without a title. Client: must ask for it before uploading.
- **Pros:** Every title is intentional.
- **Cons:** Adds a step before the upload, against the idea of an automatic draft.

### Option C: Always the file name
- Backend: ignores any title. Client: sends only the file name.
- **Pros:** Smallest contract.
- **Cons:** The title cannot be corrected until Phase 04 exists.

**Recommendation:** **Option A** — Keeps the draft automatic, as the capability asks, without forcing a bad title on users who want to set one. The original file name is used only for this fallback and never becomes part of the storage key (`phase-03-videos/TD-05`).

**Decision:** A (optional title, file name as default) (delegated)

---

## TD-03: Video Data and Thumbnail Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Geração automática de thumbnail a partir de um frame do vídeo", "Processamento automático do vídeo após upload (extração de duração e metadados)", "URL única por vídeo, sem conflito com outros vídeos"

**Context:** Depends on `phase-03-videos/TD-05` (private bucket) and `phase-03-videos/TD-17` (access rule). Nothing yet defines how a client gets the thumbnail, follows the processing status or reads the extracted metadata.

**Options:**

### Option A: Video data endpoint that includes a temporary thumbnail URL
- Backend: `GET` by the video's unique identifier returns its data and a presigned thumbnail URL. Client: one call provides everything needed to show the video or follow its status.
- **Pros:** One request. Makes status, duration and thumbnail verifiable from outside. Applies the access rule in one place.
- **Cons:** The thumbnail URL expires and changes, which limits browser caching. The route is public but must recognise the owner when a token is sent, which the current guard does not do on public routes.

### Option B: Data endpoint plus a thumbnail endpoint answering `302`
- Backend: a separate route redirects to the thumbnail. Client: uses a stable image address.
- **Pros:** Stable address, consistent with streaming.
- **Cons:** One extra API call per image, costly in future listings.

### Option C: Generate and store only
- Backend: exposes nothing until Phase 04. Client: cannot show the thumbnail.
- **Pros:** Less work now.
- **Cons:** The result of processing cannot be checked through the API, and the owner cannot follow the status.

**Recommendation:** **Option A** — One response covers status, metadata and thumbnail, and the frontend can consume it as is. Rules:
- **Access:** a `ready` video is visible to anyone; in any other status only the owner gets it, and everyone else receives "not found".
- **Contents:** storage keys are never returned. The error reason is returned only to the owner.
- **Thumbnail URL:** valid for 1 hour; empty until the thumbnail exists.

**Decision:** A (data endpoint with a temporary thumbnail URL) (delegated)

---

## TD-04: Upload-Side Failures

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload"

**Context:** Incomplete uploads expire after 7 days (`phase-03-videos/TD-07`), and the real size is checked at completion (`phase-03-videos/TD-03`). What happens to the video in each case is undefined; `phase-03-videos/TD-14` covers processing failures only.

**Options:**

### Option A: Expired stays `draft`; size mismatch goes to `error`
- Backend: resuming or completing an expired upload returns a domain error and leaves the draft. A size mismatch deletes the stored data, sets `error` and stores the reason. Client: starts a new upload in both cases.
- **Pros:** An abandoned upload is not presented as a failure. A file that breaks the declared contract is not kept or processed.
- **Cons:** Expired drafts accumulate until Phase 04 lets users manage them.

### Option B: Both go to `error`
- Backend: one outcome for any upload failure. Client: handles a single state.
- **Pros:** Uniform.
- **Cons:** Expiry happens in storage, so the status would change only when someone tries to resume, or would need a periodic job.

### Option C: Both delete the record
- Backend: removes the video. Client: finds nothing afterwards.
- **Pros:** No leftover drafts.
- **Cons:** The unique URL stops existing with no explanation to the owner.

**Recommendation:** **Option A** — Treats each case for what it is and needs no periodic job. Details:
- **Missing parts are not a mismatch:** completing before every part has arrived returns a domain error and keeps the `draft`, so one lost part does not discard a 10GB upload.
- **Mismatch:** every expected part is present, but the total differs from the declared size.
- **Status:** this adds the transition `draft` → `error` to the lifecycle in `phase-03-videos/TD-13`, whose set of states does not change.

**Decision:** A (expired stays `draft` with a domain error; mismatch deletes the data and sets `error`) (delegated)

---

## TD-05: Queue Isolation Between the Worker and the Test Suite

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** `phase-03-videos/TD-08` requires that the running worker not consume jobs created by tests. Both use the same Redis, and the worker starts with the rest of the Compose stack. The choice spans configuration, the environment files and the test setup.

**Options:**

### Option A: Configurable queue prefix, with its own value in tests
- BullMQ namespaces its Redis keys by `prefix`. The value comes from an environment variable, and the test setup replaces it.
- **Pros:** The worker can stay running. One setting covers queues and workers. In a check with two prefixes on one Redis, a worker did not touch the other prefix's job.
- **Cons:** Queue and worker must use the same value, or jobs wait forever without an error.

### Option B: Separate Redis database number for tests
- Tests connect to another logical database.
- **Pros:** Also isolates any other Redis data.
- **Cons:** Redis Cluster supports only database 0, so the setting would not carry over to every production setup.

### Option C: Stop the worker before running tests
- The person or script running tests stops the container first.
- **Pros:** No code or configuration.
- **Cons:** Easy to forget, and the resulting failures are intermittent and hard to trace.

**Recommendation:** **Option A (configurable prefix)** — Isolation becomes automatic, so `npm test` works with the whole stack up. The prefix is set once at the root of the queue module, shared by producer and consumer. Tests clean their own prefix between cases.

**Decision:** A (configurable prefix, with a dedicated value in tests) (delegated)

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|----------------|--------|
| TD-01 | Cross-layer | Rate Limiting and Part URL Batching | Batches of up to 20; 60 requests per minute per video route | A — delegated |
| TD-02 | Cross-layer | Video Title at Draft Creation | Optional title, file name as default | A — delegated |
| TD-03 | Cross-layer | Video Data and Thumbnail Delivery | Data endpoint with a temporary thumbnail URL | A — delegated |
| TD-04 | Cross-layer | Upload-Side Failures | Expired stays `draft`; mismatch goes to `error` | A — delegated |
| TD-05 | Backend | Queue Isolation in Tests | Configurable queue prefix | A — delegated |

## References

- [NestJS Throttler](https://github.com/nestjs/throttler) — per-route overrides and client identification, checked in the installed version (6.5.0)
- [BullMQ: key prefix](https://docs.bullmq.io/api/interfaces/v6.KeyPrefixOptions.html)
- [NestJS BullMQ module](https://github.com/nestjs/bull) — root options shared by queues and workers
