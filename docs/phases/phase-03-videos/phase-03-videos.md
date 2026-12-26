---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-26T16:09:33-04:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-26T16:09:03-04:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-26T16:08:25-04:00"
  docs/decisions/technical-decisions-phase-03-videos-api-policies.md: "2026-12-26T16:04:40-04:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-26T15:11:51-04:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar o upload de vídeos de até 10GB direto ao object storage, com pré-cadastro automático como rascunho, processamento em segundo plano (duração, metadados e thumbnail), URL única por vídeo, reprodução via streaming e download.

---

## Step Implementations

### SI-03.1 — Infra: Redis, MinIO e FFmpeg no Docker

**Description:** Adiciona ao ambiente os serviços de fila e de object storage e instala o FFmpeg na imagem do backend. É a base das demais etapas; o container do worker entra no SI-03.12, quando existir código para ele executar.

**Technical actions:**

1. Adicionar `redis` ao `nestjs-project/compose.yaml` — imagem `redis:8.6-alpine`, `--appendonly yes`, `--maxmemory-policy noeviction` (exigido pelo BullMQ) e healthcheck com `redis-cli ping` (per `phase-03-videos/TD-01`)
2. Adicionar `minio` ao `compose.yaml` — imagem `pgsty/minio:RELEASE.2026-08-04T00-00-00Z`, portas 9000 (API) e 9001 (console), `MINIO_API_STALE_UPLOADS_EXPIRY=168h` e healthcheck (per `phase-03-videos/TD-07`)
3. Adicionar `minio-init` ao `compose.yaml` — serviço de execução única, com a mesma imagem e o `mc`, que cria o bucket privado `streamtube` com `--ignore-existing` depois que o `minio` estiver saudável (per `phase-03-videos/TD-05`)
4. Instalar `ffmpeg` no `Dockerfile.dev` e reconstruir a imagem (per `phase-03-videos/TD-09`)
5. Atualizar o `depends_on` de `nestjs-api` — `redis` e `minio` saudáveis, `minio-init` concluído com sucesso

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d` deixa `db`, `redis` e `minio` com status `healthy`, e `minio-init` encerrado com código 0
- Repetir `docker compose up -d` não falha por o bucket já existir
- Um `GET` anônimo a um objeto do bucket `streamtube` responde `403`
- `ffmpeg -version` e `ffprobe -version` funcionam dentro de `nestjs-api`
- O valor em vigor de expiração de uploads abandonados no MinIO é de 7 dias

---

### SI-03.2 — Dependências, configuração e isolamento dos testes

**Description:** Instala as bibliotecas da fase, cria as configurações `storage` e `queue` e garante que os testes usem um prefixo de fila próprio.

**Technical actions:**

1. Instalar `@nestjs/bullmq@^11.0.5`, `bullmq@^5.81.6`, `@aws-sdk/client-s3@^3.1197.0` e `@aws-sdk/s3-request-presigner@^3.1197.0` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-04`); não atualizar `@nestjs/bullmq` para a linha 12, que não carrega no Jest do projeto
2. Criar `src/config/storage.config.ts` — `registerAs('storage')` com `STORAGE_ENDPOINT` (padrão `http://minio:9000`), `STORAGE_PUBLIC_ENDPOINT` (padrão `http://localhost:9000`), `STORAGE_REGION` (padrão `us-east-1`), `STORAGE_BUCKET` (padrão `streamtube`), `STORAGE_ACCESS_KEY` e `STORAGE_SECRET_KEY` (per `phase-03-videos/TD-06`)
3. Criar `src/config/queue.config.ts` — `registerAs('queue')` com `REDIS_HOST` (padrão `redis`), `REDIS_PORT` (padrão `6379`) e `QUEUE_PREFIX` (padrão `streamtube`) (per `phase-03-videos-api-policies/TD-05`)
4. Atualizar `src/config/env.validation.ts` (`STORAGE_ACCESS_KEY` e `STORAGE_SECRET_KEY` obrigatórias, as demais com padrão), `.env.example`, o `.env` local e o `load` do `ConfigModule` em `src/app.module.ts`
5. Criar `src/test/setup-env.ts` e registrá-lo em `setupFiles`, depois de `dotenv/config`, no `package.json` e em `test/jest-e2e.json` — define `QUEUE_PREFIX=streamtube-test` e `STORAGE_PUBLIC_ENDPOINT` igual ao endpoint interno, porque nos testes o cliente roda dentro da rede do Docker

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Validação das novas variáveis: obrigatórias, padrões e URL inválida | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** SI-03.1 — os serviços precisam existir

**Acceptance criteria:**

- A aplicação não inicia sem `STORAGE_ACCESS_KEY` ou `STORAGE_SECRET_KEY` e informa qual variável falta
- Com o `.env.example` copiado para `.env`, a aplicação inicia e `GET /` responde `200`
- Nos testes unitários, de integração e e2e, o prefixo de fila em vigor é `streamtube-test`, mesmo com outro valor no `.env`

---

### SI-03.3 — Entidade Video, migration e repositório

**Description:** Cria a tabela de vídeos ligada ao canal e concentra em um repositório as mudanças de status condicionais, usadas pela API e pelo worker.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` — campos, relação e índices de `### Data Model` → `Video` — e `src/videos/videos.constants.ts` com status, motivos de erro, tipos aceitos e limites (per `phase-03-videos/TD-13`, `phase-03-videos/TD-15`)
2. Gerar a migration `CreateVideos` pela CLI do TypeORM e revisar o SQL, incluindo a remoção de `videos_status_enum` no `down`
3. Criar `src/videos/videos.repository.ts` — `insertDraft`, `findByPublicId` (com o canal), `findById` e `transition(id, from, to, changes)`, que atualiza somente se o status atual for `from` e informa se houve mudança
4. Criar `src/videos/videos-persistence.module.ts` — `TypeOrmModule.forFeature([Video])`, import de `UsersModule` (que registra `User` e traz `ChannelsModule`), exporta `VideosRepository`; é o que a API e o worker compartilham
5. Adaptar os testes existentes — `cleanAllTables` passa a limpar `videos` antes de `channels`, somente se a tabela existir, e `migrations.integration-spec.ts` passa a cobrir três migrations, a nova tabela e o novo enum

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: `public_id` único, padrão `draft`, enum, FK do canal, `size_bytes` como número | `src/videos/entities/video.entity.integration-spec.ts` |
| `VideosRepository` | Integration: transição válida, transição recusada, concorrência | `src/videos/videos.repository.integration-spec.ts` |
| `VideosPersistenceModule` | Unit: compilation test | `src/videos/videos-persistence.module.spec.ts` |
| Migrations | Integration: aplicar e reverter | `src/database/migrations.integration-spec.ts` |

**Dependencies:** SI-03.2 — configuração e ambiente de testes

**Acceptance criteria:**

- `npm run migration:run` cria `videos` com as colunas, restrições e índices do Data Model; `npm run migration:revert` remove a tabela e o enum
- Inserir dois vídeos com o mesmo `public_id` — o segundo falha por violação de unicidade
- Inserir vídeo com `channel_id` inexistente falha por violação de chave estrangeira
- Duas transições simultâneas `draft` → `processing` do mesmo vídeo — apenas uma altera o registro
- Pedir `processing` → `ready` para um vídeo em `error` não altera o registro

---

### SI-03.4 — StorageModule

**Description:** Encapsula o object storage em um serviço único, para que o restante do código não conheça o SDK.

**Technical actions:**

1. Criar `src/storage/storage.module.ts` — dois `S3Client` por tokens próprios, um para o endpoint interno e outro só para assinar URLs públicas, ambos com `forcePathStyle: true` e `requestChecksumCalculation: 'WHEN_REQUIRED'` (per `phase-03-videos/TD-04`, `phase-03-videos/TD-06`)
2. Criar `src/storage/storage.service.ts` com as operações de multipart — criar, listar partes com paginação (retorna `null` em `NoSuchUpload`), concluir e abortar (per `phase-03-videos/TD-03`)
3. Adicionar ao serviço as operações de objeto — gravar, apagar e consultar o tamanho com `HeadObjectCommand` (retorna `null` quando o objeto não existe)
4. Adicionar ao serviço as assinaturas — URL pública de parte, URL pública de leitura (com `ResponseContentDisposition` e `ResponseContentType` opcionais) e URL interna de leitura para o worker (per `phase-03-videos/TD-10`, `phase-03-videos/TD-16`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration com MinIO: multipart, upload inexistente, tamanho, `Range`, download | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilation test | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.2 — configuração `storage`

**Acceptance criteria:**

- Enviar partes com `PUT` às URLs assinadas e concluir o multipart produz um objeto com a soma dos tamanhos
- As URLs públicas usam o host de `STORAGE_PUBLIC_ENDPOINT`; as do worker, o de `STORAGE_ENDPOINT`
- `GET` com `Range: bytes=0-99` em uma URL assinada responde `206` com 100 bytes e `Content-Range`
- URL assinada para download responde com `Content-Disposition: attachment`, inclusive com acentos no nome do arquivo
- `GET` ao mesmo objeto sem assinatura responde `403`

---

### SI-03.5 — QueueModule e VideoProcessingProducer

**Description:** Configura a conexão com a fila e o produtor que a API usa para solicitar o processamento.

**Technical actions:**

1. Criar `src/queue/queue.module.ts` — `BullModule.forRootAsync` com a configuração `queue`; o prefixo é definido somente aqui, para produtor e consumidor (per `phase-03-videos-api-policies/TD-05`)
2. Criar `src/queue/queue.constants.ts` — nome da fila `video-processing`, nome do job `process-video`, tipo do payload e opções do job conforme `### Events/Messages` (per `phase-03-videos/TD-14`)
3. Criar `src/videos/video-processing.producer.ts` — `enqueue(videoId)` com `jobId` `video-{videoId}`; falha do Redis vira `ProcessingUnavailableException` (per `phase-03-videos/TD-02`)
4. Criar `src/videos/video-processing-producer.module.ts` — registra a fila com `enableOfflineQueue: false`, para a API falhar na hora quando o Redis cair; as opções de `registerQueue` prevalecem sobre as da raiz, e o worker não usa este módulo
5. Adicionar `ProcessingUnavailableException` (`PROCESSING_UNAVAILABLE`, 503) em `src/common/exceptions/domain.exception.ts`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingProducer` | Unit: erro do Redis convertido em exceção de domínio | `src/videos/video-processing.producer.spec.ts` |
| `VideoProcessingProducer` | Integration com Redis: payload, opções, prefixo e job repetido | `src/videos/video-processing.producer.integration-spec.ts` |
| `QueueModule` | Unit: compilation test | `src/queue/queue.module.spec.ts` |

**Dependencies:** SI-03.2 — configuração `queue`

**Acceptance criteria:**

- Enfileirar um vídeo grava um job com payload `{ "videoId": "<uuid>" }` sob o prefixo configurado
- Enfileirar duas vezes o mesmo vídeo, com o primeiro job ainda na fila, mantém um único job
- Com a conexão ao Redis perdida, o enfileiramento falha em menos de 5 segundos, em vez de ficar esperando

---

### SI-03.6 — Autenticação opcional e limite por usuário

**Description:** Prepara o que as rotas de vídeo exigem e a base atual não tem: reconhecer o dono em uma rota pública e contar requisições por usuário.

**Technical actions:**

1. Criar `src/auth/decorators/optional-auth.decorator.ts` e tratá-lo em `src/auth/guards/jwt-auth.guard.ts` — sem o cabeçalho `Authorization`, segue como anônimo; com o cabeçalho, valida como hoje e responde `401` se o token for inválido, o que permite ao cliente renovar a sessão (per `phase-03-videos-api-policies/TD-03`)
2. Criar `src/videos/videos-throttle.decorator.ts` — 60 requisições por 60 segundos por rota; `getTracker` usa o `sub` do usuário nas rotas autenticadas, e as públicas mantêm o IP (per `phase-03-videos-api-policies/TD-01`)
3. Adicionar em `src/common/exceptions/domain.exception.ts` as demais exceções de `### Error Catalog`: `VIDEO_NOT_FOUND`, `CHANNEL_NOT_FOUND`, `INVALID_PART_NUMBER`, `UPLOAD_NOT_IN_PROGRESS`, `UPLOAD_INCOMPLETE`, `UPLOAD_EXPIRED` e `UPLOAD_SIZE_MISMATCH`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `JwtAuthGuard` | Unit: rota opcional sem token, com token válido e com token inválido | `src/auth/guards/jwt-auth.guard.spec.ts` |
| `DomainExceptionFilter` | Unit: novos códigos e status | `src/common/filters/domain-exception.filter.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Em rota de autenticação opcional, requisição sem token é aceita e tratada como anônima
- Em rota de autenticação opcional, token expirado ou adulterado recebe `401`
- As rotas da Fase 02 mantêm o limite de 10 requisições por minuto e o comportamento de autenticação atual

---

### SI-03.7 — Endpoint POST /videos

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-create.plan.md`

**Description:** Inicia o upload: abre o multipart no storage e grava o rascunho com sua URL única.

**Technical actions:**

1. Extrair `isPgUniqueViolationOnColumn` de `src/channels/channels.service.ts` para `src/common/database/pg-errors.ts` e adicionar `ChannelsService.findByUserId`, que lança `CHANNEL_NOT_FOUND` quando não há canal
2. Criar `src/videos/public-id.util.ts` (8 bytes aleatórios em base64url) e `src/videos/video-title.util.ts` (título informado ou nome sem extensão; usa o nome inteiro se sobrar vazio) (per `phase-03-videos/TD-15`, `phase-03-videos-api-policies/TD-02`)
3. Criar `src/videos/video-uploads.service.ts` com `start` — gera o `id`, abre o multipart, insere o rascunho e tenta outro `public_id` em caso de colisão; se o insert falhar, aborta o multipart e propaga o erro (per `phase-03-videos/TD-03`)
4. Criar `src/videos/dto/create-video.dto.ts` e o DTO de resposta conforme `### API Contracts` → `POST /videos` (per `phase-03-videos/TD-12`)
5. Criar `src/videos/videos.controller.ts` com a rota, os decoradores OpenAPI e o limite do SI-03.6, e `src/videos/videos.module.ts`, registrado em `AppModule` (per `openapi-docs-nestjs/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `public-id.util` e `video-title.util` | Unit: formato do id, extensões, nome só com extensão | `src/videos/video-utils.spec.ts` |
| `VideoUploadsService` | Unit: colisão de `public_id`, compensação quando o insert falha | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService` | Integration com banco e MinIO: rascunho e multipart criados | `src/videos/video-uploads.service.integration-spec.ts` |
| `VideosModule` | Unit: compilation test | `src/videos/videos.module.spec.ts` |
| `ChannelsService.findByUserId` | Integration: canal encontrado e ausente | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** SI-03.3 — tabela e repositório; SI-03.4 — storage; SI-03.5 — módulo do produtor; SI-03.6 — limite e exceções

**Acceptance criteria:**

- `POST /videos` com `{ file_name: "aula.mp4", content_type: "video/mp4", size_bytes: 10737418240 }` retorna `201` com `public_id` de 11 caracteres, `title: "aula"`, `status: "draft"`, `part_size_bytes: 67108864` e `part_count: 160`
- `POST /videos` com `title` informado retorna `201` com esse título
- `POST /videos` com `size_bytes: 10737418241` retorna `400` com `error: "VALIDATION_ERROR"`
- `POST /videos` com `content_type: "video/x-matroska"` retorna `400` com `error: "VALIDATION_ERROR"`
- `POST /videos` sem token retorna `401`
- Iniciar o upload grava em `videos` um registro `draft` ligado ao canal do usuário
- Falha ao gravar o rascunho não deixa upload aberto no storage

---

### SI-03.8 — Endpoint POST /videos/{publicId}/upload/part-urls

**Route:** POST /videos/{publicId}/upload/part-urls
**Test Specs:** see `nestjs-project/specs/videos-upload-part-urls.plan.md`

**Description:** Entrega ao dono, em lotes, as URLs com que o cliente envia as partes direto ao storage.

**Technical actions:**

1. Criar `src/videos/dto/sign-part-urls.dto.ts` e o DTO de resposta conforme `### API Contracts` → `POST /videos/{publicId}/upload/part-urls`
2. Implementar `VideoUploadsService.signParts` — exige dono e status `draft`, valida os números contra o `part_count` e assina por 1 hora (per `phase-03-videos/TD-03`, `phase-03-videos-api-policies/TD-01`)
3. Antes de assinar, confirmar no storage que o upload ainda existe, pois assinar não faz essa checagem; se não existir, `UPLOAD_NOT_IN_PROGRESS` quando o objeto final já existe e `UPLOAD_EXPIRED` quando não existe (per `phase-03-videos-api-policies/TD-04`)
4. Adicionar a rota ao `VideosController`, com decoradores OpenAPI e limite por usuário

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService.signParts` | Unit: dono, status, faixa de partes, expirado e já concluído | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService.signParts` | Integration com MinIO: `PUT` real na URL e upload abortado | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.7 — rascunho e módulo de vídeos

**Acceptance criteria:**

- `POST /videos/{publicId}/upload/part-urls` com `{ part_numbers: [1, 2] }` retorna `200` com duas URLs e `expires_in: 3600`
- Um `PUT` com os bytes da parte na URL recebida responde `200` com `ETag`
- A mesma rota com 21 números retorna `400` com `error: "VALIDATION_ERROR"`
- A mesma rota com número acima do `part_count` retorna `400` com `error: "INVALID_PART_NUMBER"`
- A mesma rota chamada por outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`
- Com o upload expirado no storage, retorna `410` com `error: "UPLOAD_EXPIRED"` e o vídeo continua em `draft`
- A 61ª chamada do mesmo usuário em um minuto retorna `429`, sem afetar outro usuário no mesmo IP

---

### SI-03.9 — Endpoint POST /videos/{publicId}/upload/complete

**Route:** POST /videos/{publicId}/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-upload-complete.plan.md`

**Description:** Confere o arquivo recebido, conclui o upload e dispara o processamento, com repetição segura após qualquer falha.

**Technical actions:**

1. Implementar `VideoUploadsService.complete` para `draft` — lista as partes, exige todas (`UPLOAD_INCOMPLETE`), compara a soma com `size_bytes` e conclui o multipart (per `phase-03-videos/TD-03`)
2. Tratar tamanho divergente — `draft` → `error` com `UPLOAD_SIZE_MISMATCH`, depois aborta o upload ou apaga o objeto, e responde `422` (per `phase-03-videos-api-policies/TD-04`)
3. Tratar `NoSuchUpload` ao listar ou concluir — consulta o objeto final: se existe, confere o tamanho e segue como upload concluído; se não existe, `UPLOAD_EXPIRED`. Cobre a falha do banco depois da conclusão no storage
4. Gravar `draft` → `processing` e só depois enfileirar; em `processing`, enfileirar de novo; em `ready`, devolver o status atual; em `error`, `UPLOAD_NOT_IN_PROGRESS`; se a transição perder a corrida, reler o vídeo e aplicar as mesmas regras (per `phase-03-videos/TD-02`, `phase-03-videos/TD-13`)
5. Adicionar a rota ao `VideosController`, com decoradores OpenAPI e limite por usuário

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService.complete` | Unit: cada status, corrida perdida e falha ao enfileirar | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService.complete` | Integration com banco, MinIO e Redis: duas partes, parte faltando, tamanho divergente, conclusão repetida | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.5 — produtor da fila; SI-03.8 — partes enviadas

**Acceptance criteria:**

- `POST /videos/{publicId}/upload/complete` com todas as partes enviadas retorna `202` com `status: "processing"` e cria um job para o vídeo
- Com uma parte faltando, retorna `409` com `error: "UPLOAD_INCOMPLETE"`; depois de enviar a parte, a repetição retorna `202`
- Com soma diferente de `size_bytes`, retorna `422` com `error: "UPLOAD_SIZE_MISMATCH"`, o vídeo fica em `error` e nenhum dado do upload permanece no storage
- Com o arquivo já concluído no storage e o vídeo ainda em `draft`, a repetição retorna `202`, e não `410`
- Com o Redis fora do ar, retorna `503` com `error: "PROCESSING_UNAVAILABLE"`; quando ele volta, a repetição retorna `202` e cria o job
- Duas chamadas simultâneas retornam `202` e resultam em um único processamento
- A rota chamada por outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`

---

### SI-03.10 — MediaService: ffprobe e ffmpeg

**Description:** Isola a leitura de metadados e a extração do frame, com proteção contra arquivos maliciosos enviados por usuários.

**Technical actions:**

1. Criar `src/media/media.service.ts` com `probe(url)` — `ffprobe` com saída JSON, executado com `execFile` assíncrono, argumentos em array e tempo máximo, sem shell (per `phase-03-videos/TD-09`, `phase-03-videos/TD-10`)
2. Restringir a leitura com `-protocol_whitelist http,https,tcp,tls` e `-format_whitelist mov,matroska` em todas as execuções — sem isso, uma playlist HLS renomeada para `.mp4` faz o FFmpeg abrir arquivos locais do worker
3. Implementar a validação do conteúdo — MP4 e MOV pela família `mov`; `matroska` só com VP8, VP9 ou AV1; o tipo declarado precisa corresponder ao real (`UNSUPPORTED_FORMAT`); arquivo ilegível ou sem faixa de vídeo é `INVALID_MEDIA` (per `phase-03-videos/TD-12`)
4. Implementar `extractThumbnail(url, durationSeconds)` — frame a 10% da duração, ou no início quando ela é desconhecida, JPEG com até 1280 px de largura e proporção mantida (per `phase-03-videos/TD-11`)
5. Criar `src/media/media.errors.ts` e `src/media/media.module.ts` — separa falha permanente (conteúdo inválido ou formato fora da lista) de transitória (rede, storage ou tempo esgotado)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `MediaService` | Unit: interpretação do JSON, regras de formato e classificação de erros | `src/media/media.service.spec.ts` |
| `MediaService` | Integration com FFmpeg e MinIO reais; vídeos de teste gerados pelo próprio FFmpeg | `src/media/media.service.integration-spec.ts` |
| `MediaModule` | Unit: compilation test | `src/media/media.module.spec.ts` |

**Dependencies:** SI-03.1 — FFmpeg na imagem; SI-03.4 — URLs internas de leitura

**Acceptance criteria:**

- Um MP4 H.264/AAC de 5 segundos em 1920x1080 produz duração 5, dimensões 1920x1080 e codecs `h264` e `aac`
- A thumbnail desse vídeo é um JPEG de 1280x720; a de um vídeo de 320x240 mantém 320x240
- Um WebM VP8 sem duração informada é aceito, com duração nula e thumbnail gerada
- Um MKV H.264 declarado como `video/webm` é recusado com `UNSUPPORTED_FORMAT`
- Bytes aleatórios declarados como `video/mp4` são recusados com `INVALID_MEDIA`
- Uma playlist HLS que aponta para um arquivo local é recusada sem que esse arquivo seja lido
- Storage inacessível resulta em falha transitória, não permanente

---

### SI-03.11 — VideoProcessingService e VideoProcessingConsumer

**Description:** Consome os jobs e leva o vídeo de `processing` a `ready` ou `error`.

**Technical actions:**

1. Criar `src/videos/processing/video-processing.service.ts` — ignora vídeo fora de `processing`; assina a URL interna, lê os metadados, grava a thumbnail em `videos/{id}/thumbnail.jpg` e faz `processing` → `ready` com todos os campos em um único `UPDATE` (per `phase-03-videos/TD-10`, `phase-03-videos/TD-13`)
2. Criar `src/videos/processing/video-processing.consumer.ts` — `@Processor('video-processing')`; falha permanente vira `UnrecoverableError`, e falha transitória é propagada para nova tentativa (per `phase-03-videos/TD-14`)
3. Tratar o evento `failed` no consumidor — se a falha é definitiva (`UnrecoverableError` ou tentativas esgotadas), `processing` → `error` com o motivo; é o único ponto que grava `error`, pois também recebe os jobs travados que não passam por `process`; erros do próprio handler são registrados em log
4. Criar `src/videos/processing/video-processing.module.ts` — importa `QueueModule`, `VideosPersistenceModule`, `StorageModule` e `MediaModule`; nunca é importado por `AppModule`, para a API não consumir jobs (per `phase-03-videos/TD-08`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Integration com banco, MinIO e FFmpeg: sucesso, repetição e vídeo já encerrado | `src/videos/processing/video-processing.service.integration-spec.ts` |
| `VideoProcessingConsumer` | Unit: falha permanente, transitória, última tentativa e job travado | `src/videos/processing/video-processing.consumer.spec.ts` |
| `VideoProcessingConsumer` | Integration com Redis: job real consumido, novas tentativas e isolamento por prefixo | `src/videos/processing/video-processing.consumer.integration-spec.ts` |
| `VideoProcessingModule` | Unit: compilation test | `src/videos/processing/video-processing.module.spec.ts` |

**Dependencies:** SI-03.3 — repositório; SI-03.4 — storage; SI-03.5 — fila; SI-03.10 — mídia

**Acceptance criteria:**

- Um job de vídeo válido leva o registro a `ready`, com metadados e `thumbnail_key`, e a thumbnail existe no storage
- Um arquivo inválido leva a `error` com `INVALID_MEDIA` na primeira tentativa, e o original permanece no storage
- Uma falha transitória na primeira tentativa, seguida de sucesso, termina em `ready`
- Três falhas transitórias seguidas terminam em `error` com `PROCESSING_FAILED`
- Um job encerrado por travamento repetido leva o vídeo a `error` com `PROCESSING_FAILED`
- Um job repetido de vídeo já `ready` não altera o registro
- Um job criado com o prefixo de testes não é consumido por um worker com outro prefixo

---

### SI-03.12 — Worker: entrypoint e container

**Description:** Coloca o consumidor em um processo próprio, que sobe com o restante do ambiente.

**Technical actions:**

1. Criar `src/worker.module.ts` — `ConfigModule` e `TypeOrmModule` com as mesmas configurações da API, mais `VideoProcessingModule`; sem controllers (per `phase-03-videos/TD-08`)
2. Criar `src/worker.ts` — `NestFactory.createApplicationContext` com `enableShutdownHooks()`, para terminar o job em andamento ao encerrar
3. Adicionar ao `package.json` os scripts `start:worker` (`node dist/worker`) e `start:worker:dev` (via `ts-node`, como `openapi:export`) — o worker de desenvolvimento não usa `dist/`, que `start:dev` apaga e recria no mesmo volume
4. Adicionar `video-worker` ao `compose.yaml` — mesma imagem, build e volume de `nestjs-api`, `restart: unless-stopped`, espera `node_modules` existir antes de iniciar e depende de `db`, `redis` e `minio` saudáveis e de `minio-init` concluído

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Unit: compilation test | `src/worker.module.spec.ts` |

**Dependencies:** SI-03.11 — módulo de processamento

**Acceptance criteria:**

- `docker compose up -d` inicia `video-worker` junto com os demais serviços, sem a API estar em execução
- Com o worker no ar, um vídeo concluído pela API chega a `ready` sem outra ação
- Um job criado com o worker parado é processado quando ele volta
- `docker compose stop video-worker` durante um processamento não deixa o vídeo preso: ele termina ou é retomado na próxima inicialização
- `npm run build` seguido de `npm run start:worker` inicia o worker compilado
- `npm test` com `video-worker` em execução não tem jobs consumidos por ele

---

### SI-03.13 — Endpoint GET /videos/{publicId}

**Route:** GET /videos/{publicId}
**Test Specs:** see `nestjs-project/specs/videos-detail.plan.md`

**Description:** Expõe status, metadados e thumbnail do vídeo pela sua URL única.

**Technical actions:**

1. Criar `src/videos/videos.service.ts` com `getDetails(publicId, viewerUserId?)` — vídeo `ready` visível a todos, demais status só ao dono, e `VIDEO_NOT_FOUND` nos outros casos (per `phase-03-videos/TD-17`)
2. Criar `src/videos/dto/video-response.dto.ts` conforme `### API Contracts` → `GET /videos/{publicId}`, montado campo a campo para nunca incluir `id`, `upload_id` ou chaves de storage; `error_reason` só para o dono (per `phase-03-videos-api-policies/TD-03`)
3. Assinar `thumbnail_url` por 1 hora quando houver `thumbnail_key`; caso contrário, `null`
4. Adicionar a rota ao `VideosController` com a autenticação opcional do SI-03.6, decoradores OpenAPI e limite por IP

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getDetails` | Unit: visibilidade por status e por usuário, campos exclusivos do dono | `src/videos/videos.service.spec.ts` |
| `VideosService.getDetails` | Integration com banco e MinIO: thumbnail acessível pela URL | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.6 — autenticação opcional; SI-03.7 — módulo de vídeos

**Acceptance criteria:**

- `GET /videos/{publicId}` de vídeo `ready`, sem token, retorna `200` com metadados e `thumbnail_url`, sem o campo `error_reason`
- Um `GET` em `thumbnail_url` responde `200` com `Content-Type: image/jpeg`
- O dono de um vídeo em `draft` ou `processing` recebe `200` com o status e `thumbnail_url: null`
- O dono de um vídeo em `error` recebe `200` com `error_reason` preenchido
- Anônimo ou outro usuário consultando vídeo que não está `ready` recebe `404`, com o mesmo corpo de um vídeo inexistente
- Nenhuma resposta contém o `id` interno, `upload_id` ou chaves de storage

---

### SI-03.14 — Endpoint GET /videos/{publicId}/stream

**Route:** GET /videos/{publicId}/stream
**Test Specs:** see `nestjs-project/specs/videos-stream.plan.md`

**Description:** Permite reproduzir o vídeo aos poucos, com o tráfego servido pelo storage.

**Technical actions:**

1. Implementar `VideosService.getStreamUrl(publicId)` — exige `ready` e assina a leitura por 6 horas, com o `content_type` do vídeo (per `phase-03-videos/TD-16`)
2. Adicionar a rota pública ao `VideosController` — `302` com `Location`, decoradores OpenAPI e limite por IP

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getStreamUrl` | Unit: apenas `ready`, validade de 6 horas | `src/videos/videos.service.spec.ts` |
| `VideosService.getStreamUrl` | Integration com MinIO: leitura parcial | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.13 — `VideosService`

**Acceptance criteria:**

- `GET /videos/{publicId}/stream` de vídeo `ready`, sem token, retorna `302` com `Location` no endpoint público do storage
- Seguir o `Location` com `Range: bytes=0-1023` responde `206` com 1024 bytes e o `Content-Type` do vídeo
- Seguir o `Location` com um intervalo no meio do arquivo responde `206` com os bytes correspondentes do original
- `GET /videos/{publicId}/stream` de vídeo não `ready` retorna `404` com `error: "VIDEO_NOT_FOUND"`, inclusive para o dono

---

### SI-03.15 — Endpoint GET /videos/{publicId}/download

**Route:** GET /videos/{publicId}/download
**Test Specs:** see `nestjs-project/specs/videos-download.plan.md`

**Description:** Entrega o arquivo original para download, com um nome legível.

**Technical actions:**

1. Implementar `VideosService.getDownloadUrl(publicId)` — exige `ready`, assina por 1 hora e define `Content-Disposition: attachment` (per `phase-03-videos/TD-16`)
2. Montar o nome do arquivo com `title` e a extensão do `content_type`, removendo caracteres de controle e separadores de caminho e codificando acentos com `filename*`
3. Adicionar a rota pública ao `VideosController` — `302` com `Location`, decoradores OpenAPI e limite por IP

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.getDownloadUrl` | Unit: apenas `ready`, validade e nome do arquivo com aspas, acentos e quebras de linha | `src/videos/videos.service.spec.ts` |
| `VideosService.getDownloadUrl` | Integration com MinIO: arquivo idêntico ao enviado | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.13 — `VideosService`

**Acceptance criteria:**

- `GET /videos/{publicId}/download` de vídeo `ready`, sem token, retorna `302` com `Location` no endpoint público do storage
- Seguir o `Location` responde `200` com `Content-Disposition: attachment`, nome `{title}.mp4` para um MP4 e conteúdo idêntico ao enviado
- Um título com acentos, aspas ou quebras de linha não quebra o cabeçalho nem adiciona outros
- `GET /videos/{publicId}/download` de vídeo não `ready` retorna `404` com `error: "VIDEO_NOT_FOUND"`

---

### SI-03.16 — Verificação do fluxo completo e do limite de 10 GiB

**Description:** Comprova o entregável principal da fase no ambiente real do Compose, com um arquivo do tamanho máximo, algo que a suíte automatizada não cobre por tempo e espaço em disco.

**Technical actions:**

1. Criar `scripts/verify-large-upload.ts` — inicia o upload, pede as URLs em lotes de 20, envia as partes, conclui e acompanha o status até `ready` ou `error`; recebe o caminho do arquivo e o token por argumento ou variável de ambiente
2. Conferir o espaço livre em disco e gerar o arquivo de teste — MP4 válido completado com zeros até 10737418240 bytes, fora do repositório
3. Executar o script com a API e o `video-worker` em execução, medindo a memória do processo da API antes e durante o envio e o tempo de resposta de `GET /`
4. Verificar `stream` com `Range` no início e no fim do arquivo, e registrar no `progress.md` os tempos, a memória e o resultado
5. Apagar do storage e do disco apenas os arquivos criados por esta verificação

**Tests:** _(empty — verificação manual no ambiente do Compose; o resultado é registrado no progress.md)_

**Dependencies:** SI-03.9 — conclusão do upload; SI-03.12 — worker em execução; SI-03.14 — streaming

**Acceptance criteria:**

- Um arquivo de 10737418240 bytes percorre `draft` → `processing` → `ready`, com duração e thumbnail
- O envio completo não recebe nenhum `429`
- A memória do processo da API não cresce na proporção do arquivo, e `GET /` continua respondendo durante o envio
- `Range` nos últimos bytes do arquivo de 10 GiB responde `206`

---

### SI-03.17 — Documentação e contrato da API

**Description:** Alinha a documentação e o contrato exportado ao código entregue, para que nada cite arquivo ou comportamento inexistente.

**Technical actions:**

1. Regenerar `nestjs-project/openapi.json` com `npm run openapi:export` e acrescentar as rotas de vídeo a `api.http` (per `openapi-docs-nestjs/TD-02`)
2. Atualizar `nestjs-project/CLAUDE.md` — seção de vídeos com módulos, endpoints, ciclo de status, fila, worker e storage; novos serviços, portas e comandos; e a necessidade de `redis` e `minio` para os testes
3. Atualizar o `CLAUDE.md` da raiz — fila definida como BullMQ + Redis no lugar de "TBD" e os containers `video-worker`, `redis` e `minio`
4. Atualizar `docs/diagrams/software-arch.mermaid` com a tecnologia de fila escolhida
5. Conferir cada arquivo, comando, rota e variável citados contra o código

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `openapi.json` | Integration: rotas de vídeo com respostas de erro no envelope padrão | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.12 — worker; SI-03.13, SI-03.14 e SI-03.15 — contrato final; SI-03.16 — resultados da verificação

**Acceptance criteria:**

- `openapi.json` contém as seis rotas de vídeo, com todos os status de `### API Contracts`
- Todo arquivo, comando, rota e variável citado na seção de vídeos do `CLAUDE.md` existe no repositório
- Seguindo apenas o `CLAUDE.md`, um clone novo sobe o ambiente e processa um vídeo

---

## Technical Specifications

### Data Model

#### Video

Tabela `videos`.

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK; gerado pela aplicação antes do insert, pois compõe as chaves de storage |
| public_id | varchar(11) | unique, not null; 8 bytes aleatórios em base64url; imutável (per `phase-03-videos/TD-15`) |
| channel_id | uuid | FK → `channels.id`, not null |
| title | varchar(255) | not null; informado ou derivado do nome do arquivo (per `phase-03-videos-api-policies/TD-02`) |
| status | enum `videos_status_enum` (`draft`, `processing`, `ready`, `error`) | not null, default `draft` (per `phase-03-videos/TD-13`) |
| error_reason | varchar(50) | nullable; ver "Motivos de erro" em Error Catalog |
| content_type | varchar(50) | not null; `video/mp4`, `video/webm` ou `video/quicktime` |
| size_bytes | bigint | not null; tamanho declarado; convertido para `number` por transformer (o limite de 10 GiB cabe com folga em inteiro seguro) |
| upload_id | text | not null; identificador do multipart no storage; nunca exposto pela API |
| storage_key | varchar(255) | not null; `videos/{id}/original` (per `phase-03-videos/TD-05`) |
| thumbnail_key | varchar(255) | nullable; `videos/{id}/thumbnail.jpg` |
| duration_seconds | double precision | nullable; preenchido no processamento; continua nulo quando o arquivo não informa duração |
| width | integer | nullable |
| height | integer | nullable |
| video_codec | varchar(50) | nullable |
| audio_codec | varchar(50) | nullable; nulo quando não há áudio |
| created_at | timestamp | default now() |
| updated_at | timestamp | atualizado a cada alteração |

**Relations:** `Video` pertence a um `Channel` (many-to-one). O lado inverso fica para a Fase 04, que lista os vídeos do canal; é o mesmo formato de `RefreshToken` → `User`.
**Indexes:** unique em `public_id`; índice em `channel_id`.

**Transições de status** (cada uma é um `UPDATE ... WHERE id = :id AND status = :from`):

| De | Para | Quando |
|----|------|--------|
| — | `draft` | upload iniciado |
| `draft` | `processing` | upload concluído e tamanho conferido |
| `draft` | `error` | tamanho real diferente do declarado (per `phase-03-videos-api-policies/TD-04`) |
| `processing` | `ready` | metadados e thumbnail gravados |
| `processing` | `error` | falha permanente ou tentativas esgotadas (per `phase-03-videos/TD-14`) |

### API Contracts

`{publicId}` é sempre o `public_id` do vídeo; o `id` interno não aparece em nenhuma resposta. Campos em `snake_case`, como nos endpoints da Fase 02. Erros usam o envelope `{ statusCode, error, message }` (per `phase-02-auth/TD-07`). Todas as rotas podem responder `429` ao passar de 60 requisições por minuto (per `phase-03-videos-api-policies/TD-01`).

#### POST /videos (SI-03.7)

Inicia o upload e cria o rascunho.

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- file_name: string, required — 1 a 255 caracteres
- content_type: string, required — `video/mp4`, `video/webm` ou `video/quicktime`
- size_bytes: integer, required — 1 a 10737418240 (10 GiB)
- title: string, optional — 1 a 255 caracteres; ausente, usa `file_name` sem a extensão

**Response 201:**
- public_id: string (11 caracteres)
- title: string
- status: `draft`
- part_size_bytes: integer — 67108864 (64 MiB)
- part_count: integer — `ceil(size_bytes / part_size_bytes)`, no máximo 160

**Error responses:**
- 400 VALIDATION_ERROR: corpo inválido, formato não aceito ou tamanho acima do limite
- 401: token ausente ou inválido
- 404 CHANNEL_NOT_FOUND: o usuário do token não tem canal

---

#### POST /videos/{publicId}/upload/part-urls (SI-03.8)

Assina um lote de partes. O cliente envia cada parte com `PUT` direto ao storage. Repetir a chamada renova as URLs.

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1 a 20 itens, sem repetição, cada um entre 1 e 160

**Response 200:**
- expires_in: integer — 3600 (segundos)
- parts: array de `{ part_number: integer, url: string }`

**Error responses:**
- 400 VALIDATION_ERROR: lote vazio, com mais de 20 itens, repetido ou fora da faixa
- 400 INVALID_PART_NUMBER: número maior que o `part_count` do vídeo
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro usuário
- 409 UPLOAD_NOT_IN_PROGRESS: o vídeo não está em `draft`, ou o storage já concluiu o upload
- 410 UPLOAD_EXPIRED: o upload expirou no storage

---

#### POST /videos/{publicId}/upload/complete (SI-03.9)

Conclui o upload e inicia o processamento. Idempotente: pode ser repetida após qualquer falha (per `phase-03-videos/TD-02`).

**Request headers:**
- Authorization: Bearer {access_token}

**Request body:** nenhum — o backend obtém as partes do storage (per `phase-03-videos/TD-03`).

**Response 202:**
- public_id: string
- status: `processing`, ou `ready` quando a repetição chega depois do processamento

**Error responses:**
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou de outro usuário
- 409 UPLOAD_INCOMPLETE: faltam partes; o vídeo continua em `draft`
- 409 UPLOAD_NOT_IN_PROGRESS: o vídeo está em `error`
- 410 UPLOAD_EXPIRED: o upload expirou e o arquivo não existe; o vídeo continua em `draft`
- 422 UPLOAD_SIZE_MISMATCH: tamanho real diferente do declarado; os dados são apagados e o vídeo vai para `error`
- 503 PROCESSING_UNAVAILABLE: a fila está fora do ar; o vídeo fica em `processing` e repetir a chamada enfileira o job

---

#### GET /videos/{publicId} (SI-03.13)

Dados do vídeo (per `phase-03-videos-api-policies/TD-03`).

**Request headers:**
- Authorization: Bearer {access_token} — opcional; identifica o dono

**Response 200:**
- public_id: string
- title: string
- status: `draft` | `processing` | `ready` | `error`
- content_type: string
- size_bytes: integer
- duration_seconds: number | null
- width: integer | null
- height: integer | null
- video_codec: string | null
- audio_codec: string | null
- thumbnail_url: string | null — URL assinada válida por 1 hora
- error_reason: string | null — presente somente na resposta ao dono
- created_at: string (ISO 8601)

**Error responses:**
- 401: token enviado, mas inválido ou expirado
- 404 VIDEO_NOT_FOUND: vídeo inexistente, ou não `ready` para quem não é o dono

---

#### GET /videos/{publicId}/stream (SI-03.14)

**Response 302:** `Location` com URL assinada do storage, válida por 6 horas. O storage responde `206 Partial Content` às requisições com `Range` (per `phase-03-videos/TD-16`).

**Error responses:**
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou não `ready`

---

#### GET /videos/{publicId}/download (SI-03.15)

**Response 302:** `Location` com URL assinada válida por 1 hora; o storage responde com `Content-Disposition: attachment` e nome de arquivo `{title}.{mp4|webm|mov}`.

**Error responses:**
- 404 VIDEO_NOT_FOUND: vídeo inexistente ou não `ready`

### Authorization Matrix

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos | ✗ | ✓ | ✓ |
| POST /videos/{publicId}/upload/part-urls | ✗ | ✗ | ✓ |
| POST /videos/{publicId}/upload/complete | ✗ | ✗ | ✓ |
| GET /videos/{publicId} — vídeo `ready` | ✓ | ✓ | ✓ |
| GET /videos/{publicId} — demais status | ✗ | ✗ | ✓ |
| GET /videos/{publicId}/stream — vídeo `ready` | ✓ | ✓ | ✓ |
| GET /videos/{publicId}/download — vídeo `ready` | ✓ | ✓ | ✓ |

- Dono é o usuário cujo canal é o `channel_id` do vídeo.
- Anônimo nas rotas de upload recebe `401`. Nos demais casos negados a resposta é `404 VIDEO_NOT_FOUND`, igual à de um vídeo inexistente (per `phase-03-videos/TD-17`).
- Streaming e download de vídeo que não está `ready` respondem `404` para todos, inclusive o dono, que acompanha o status por `GET /videos/{publicId}`.

### Error Catalog

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VIDEO_NOT_FOUND | 404 | Vídeo inexistente ou não visível para quem chamou |
| CHANNEL_NOT_FOUND | 404 | Usuário do token sem canal ao iniciar o upload |
| INVALID_PART_NUMBER | 400 | Parte maior que o `part_count` do vídeo |
| UPLOAD_NOT_IN_PROGRESS | 409 | Operação de upload em vídeo que não aceita mais partes |
| UPLOAD_INCOMPLETE | 409 | Conclusão pedida com partes faltando |
| UPLOAD_EXPIRED | 410 | Upload não existe mais no storage e o arquivo também não |
| UPLOAD_SIZE_MISMATCH | 422 | Todas as partes presentes, mas a soma difere de `size_bytes` |
| PROCESSING_UNAVAILABLE | 503 | Falha ao enfileirar o job |

Continuam valendo `VALIDATION_ERROR` (400) e as respostas `401` e `429` da Fase 02.

**Motivos de erro** (coluna `error_reason`):

| Valor | Quando |
|-------|--------|
| UPLOAD_SIZE_MISMATCH | Tamanho real diferente do declarado |
| UNSUPPORTED_FORMAT | Conteúdo fora de MP4, WebM ou MOV, diferente do tipo declarado, ou WebM sem VP8, VP9 ou AV1 |
| INVALID_MEDIA | Arquivo ilegível ou sem faixa de vídeo |
| PROCESSING_FAILED | Tentativas esgotadas ou job travado repetidamente |

### Events/Messages

#### process-video

Job da fila `video-processing` (BullMQ), com prefixo definido por `QUEUE_PREFIX` (per `phase-03-videos-api-policies/TD-05`).

**Payload:**

```json
{ "videoId": "uuid" }
```

**Job options:** `jobId: "video-{videoId}"`, `attempts: 3`, `backoff: { type: "exponential", delay: 1000 }`, `removeOnComplete: true`, `removeOnFail: true`. Jobs encerrados são removidos porque um job retido com o mesmo `jobId` impediria um novo enfileiramento; o motivo da falha fica em `error_reason`.

**Producer:** `VideoProcessingProducer`, na API (per `phase-03-videos/TD-02`)
**Consumer:** `VideoProcessingConsumer`, no worker (per `phase-03-videos/TD-08`)
**Trigger:** upload concluído e vídeo gravado como `processing`; também a repetição de `POST /videos/{publicId}/upload/complete` enquanto o vídeo está em `processing`
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-14`) — o consumidor ignora vídeos fora de `processing`, grava em chaves fixas e só muda o status de forma condicional

**Resultado:**

| Situação | Efeito |
|----------|--------|
| Sucesso | `processing` → `ready`, com metadados e `thumbnail_key` no mesmo `UPDATE` |
| Falha permanente (`UNSUPPORTED_FORMAT`, `INVALID_MEDIA`) | sem novas tentativas; `processing` → `error` |
| Falha transitória (storage, banco ou rede) | nova tentativa; na terceira falha, `error` com `PROCESSING_FAILED` |
| Job travado além do limite do BullMQ | evento `failed` do worker leva a `error` com `PROCESSING_FAILED` |

---

## Dependency Map

```
SI-03.1 (root) — infraestrutura
├── SI-03.2 — depends on SI-03.1 (serviços antes da configuração)
│   ├── SI-03.3 — depends on SI-03.2 (ambiente de testes antes da entidade)
│   ├── SI-03.4 — depends on SI-03.2 (configuração do storage)
│   └── SI-03.5 — depends on SI-03.2 (configuração da fila)
└── SI-03.10 — depends on SI-03.1 (FFmpeg na imagem) + SI-03.4 (URLs internas)

SI-03.6 (root, independent) — autenticação opcional, limite e exceções

SI-03.7 — depends on SI-03.3 + SI-03.4 + SI-03.5 + SI-03.6
├── SI-03.8 — depends on SI-03.7 (rascunho antes das partes)
│   └── SI-03.9 — depends on SI-03.8 + SI-03.5 (partes enviadas e produtor)
└── SI-03.13 — depends on SI-03.7 + SI-03.6 (módulo e autenticação opcional)
    ├── SI-03.14 — depends on SI-03.13 (VideosService)
    └── SI-03.15 — depends on SI-03.13 (VideosService)

SI-03.11 — depends on SI-03.3 + SI-03.4 + SI-03.5 + SI-03.10
└── SI-03.12 — depends on SI-03.11 (consumidor antes do container)

SI-03.16 — depends on SI-03.9 + SI-03.12 + SI-03.14 (fluxo completo)
└── SI-03.17 — depends on SI-03.12 + SI-03.13 + SI-03.14 + SI-03.15 + SI-03.16 (documenta o que foi entregue)
```

---

## Deliverables

- [ ] SI-03.1 — Infra: Redis, MinIO e FFmpeg no Docker
- [ ] SI-03.2 — Dependências, configuração e isolamento dos testes
- [ ] SI-03.3 — Entidade Video, migration e repositório
- [ ] SI-03.4 — StorageModule
- [ ] SI-03.5 — QueueModule e VideoProcessingProducer
- [ ] SI-03.6 — Autenticação opcional e limite por usuário
- [ ] SI-03.7 — Endpoint POST /videos
- [ ] SI-03.8 — Endpoint POST /videos/{publicId}/upload/part-urls
- [ ] SI-03.9 — Endpoint POST /videos/{publicId}/upload/complete
- [ ] SI-03.10 — MediaService: ffprobe e ffmpeg
- [ ] SI-03.11 — VideoProcessingService e VideoProcessingConsumer
- [ ] SI-03.12 — Worker: entrypoint e container
- [ ] SI-03.13 — Endpoint GET /videos/{publicId}
- [ ] SI-03.14 — Endpoint GET /videos/{publicId}/stream
- [ ] SI-03.15 — Endpoint GET /videos/{publicId}/download
- [ ] SI-03.16 — Verificação do fluxo completo e do limite de 10 GiB
- [ ] SI-03.17 — Documentação e contrato da API

**Full test suites:** _(a partir de `nestjs-project/`, com o ambiente do Compose no ar)_

- [ ] Backend tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`docker compose exec nestjs-api npm run build`)
