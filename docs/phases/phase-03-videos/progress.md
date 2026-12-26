# phase-03-videos — Progress

**Status:** completed
**SIs:** 17/17 completed

### SI-03.1 — Infra: Redis, MinIO e FFmpeg no Docker
- **Status:** completed
- **Tests:** no tests
- **Observations:** none

### SI-03.2 — Dependências, configuração e isolamento dos testes
- **Status:** completed
- **Tests:** 14 passing
- **Observations:** none

### SI-03.3 — Entidade Video, migration e repositório
- **Status:** completed
- **Tests:** 31 passing (inclui regressão de refresh-token e env)
- **Observations:** none

### SI-03.4 — StorageModule
- **Status:** completed
- **Tests:** 10 passing
- **Observations:**
  - **paginateListParts com MinIO:** o paginador do SDK entra em laço infinito, porque o MinIO devolve `NextPartNumberMarker` também na última página. `listParts` usa `ListPartsCommand` em um laço que respeita `IsTruncated`.

### SI-03.5 — QueueModule e VideoProcessingProducer
- **Status:** completed
- **Tests:** 6 passing
- **Observations:**
  - **Tempo limite ao enfileirar:** além de `enableOfflineQueue: false`, o produtor desiste após 3 s, porque o BullMQ espera a primeira conexão quando o Redis já está fora do ar na inicialização.
  - **Exceção adiantada:** `ProcessingUnavailableException` foi criada aqui, e não no SI-03.6, porque o produtor depende dela.

### SI-03.6 — Autenticação opcional e limite por usuário
- **Status:** completed
- **Tests:** 25 passing; regressão test/auth.e2e-spec.ts: 45 passing
- **Observations:** none

### SI-03.7 — Endpoint POST /videos
- **Status:** completed
- **Tests:** 28 passing (22 unit/integration, 6 e2e)
- **Observations:**
  - **Apoio dos e2e:** `test/support/videos-app.ts` concentra a subida do app e os usuários de teste das seis suítes de vídeo.

### SI-03.8 — Endpoint POST /videos/{publicId}/upload/part-urls
- **Status:** completed
- **Tests:** 21 passing (15 unit/integration, 6 e2e)
- **Observations:** none

### SI-03.9 — Endpoint POST /videos/{publicId}/upload/complete
- **Status:** completed
- **Tests:** 37 passing (30 unit/integration, 7 e2e)
- **Observations:**
  - **Partes fora do padrão:** se o cliente dividir o arquivo de outra forma (parte intermediária menor que 5 MiB, com a soma correta), o storage recusa a conclusão e a API responde 500. O plano não define esse caso; fica como item à parte.

### SI-03.10 — MediaService: ffprobe e ffmpeg
- **Status:** completed
- **Tests:** 35 passing
- **Observations:**
  - **probe recebe o tipo declarado:** `probe(url, declaredType)` faz a validação do conteúdo na mesma chamada.
  - **Rotação:** as dimensões gravadas são as da faixa de vídeo; gravações verticais com metadado de rotação aparecem com largura e altura trocadas. Fora do plano.

### SI-03.11 — VideoProcessingService e VideoProcessingConsumer
- **Status:** completed
- **Tests:** 20 passing
- **Observations:**
  - **registerQueue obrigatório:** sem uma fila registrada no módulo, o `@nestjs/bullmq` não cria o worker e não avisa. `VideoProcessingModule` registra a fila além de importar `QueueModule`.
  - **Recuperação:** se o banco estiver fora do ar quando o job falha de vez, o vídeo fica em `processing`; repetir a conclusão do upload cria um novo job.

### SI-03.12 — Worker: entrypoint e container
- **Status:** completed
- **Tests:** 1 passing; verificação no Compose: worker no ar, worker parado, parada no meio e build compilado
- **Observations:**
  - **Node como processo principal:** o contêiner executa o Node diretamente, e não `npm run start:worker:dev`, porque o npm encerra no SIGTERM sem esperar o job. O script continua disponível.
  - **Configuração compartilhada:** `src/config/root-imports.ts` reúne ConfigModule e TypeORM para a API e o worker.

### SI-03.13 — Endpoint GET /videos/{publicId}
- **Status:** completed
- **Tests:** 19 passing (14 unit/integration, 5 e2e)
- **Observations:** none

### SI-03.14 — Endpoint GET /videos/{publicId}/stream
- **Status:** completed
- **Tests:** 21 passing (19 unit/integration, 2 e2e)
- **Observations:** none

### SI-03.15 — Endpoint GET /videos/{publicId}/download
- **Status:** completed
- **Tests:** 34 passing (31 unit/integration, 3 e2e)
- **Observations:** none

### SI-03.16 — Verificação do fluxo completo e do limite de 10 GiB
- **Status:** completed
- **Tests:** verificação manual: 10737418240 bytes de draft a ready
- **Observations:**
  - **Tempos:** envio de 160 partes em 150,6 s; conclusão em 0,1 s; processamento em 1,1 s. Nenhum 429.
  - **API durante o envio:** memória de 187 MiB para no máximo 193 MiB (71 amostras); resposta mais lenta de `GET /` em 41 ms.
  - **Range:** os primeiros e os últimos 1024 bytes responderam 206, idênticos ao original.
  - **Limite do teste:** o arquivo é um MP4 de 2 s completado com zeros; o tempo de processamento não representa um vídeo longo de 10 GiB.

### SI-03.17 — Documentação e contrato da API
- **Status:** completed
- **Tests:** 15 passing
- **Observations:**
  - **Clone novo:** uma cópia limpa, seguindo o `CLAUDE.md`, subiu o ambiente e processou um vídeo. A cópia rodou sem portas publicadas e com o usuário do host no `nestjs-api`.
  - **README:** também atualizado, porque ainda descrevia worker, storage e fila como planejados.
  - **Testes intermitentes:** dois testes usavam bytes aleatórios como arquivo inválido, que às vezes parecem outro formato; agora usam conteúdo fixo, com as mesmas verificações.
  - **Verificação final:** 321 testes unitários e de integração, 81 e2e, `tsc`, lint (0 erros, 23 avisos em testes da Fase 02) e build.
