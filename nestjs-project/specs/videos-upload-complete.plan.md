---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.9
target_file: test/videos-upload-complete.e2e-spec.ts
---

# POST /videos/{publicId}/upload/complete — Test Plan

## Application Overview

Confere as partes recebidas pelo storage, conclui o arquivo e coloca o vídeo em processamento. A chamada pode ser repetida após qualquer falha, sem perder o upload nem processar o vídeo duas vezes.

## Test Scenarios

### 1. Concluir o upload e iniciar o processamento

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. O upload é iniciado e enviado pelas rotas da API. Nenhum worker consome o prefixo de testes, então os jobs permanecem na fila para conferência. Os casos de duas partes usam uma parte de 64 MiB e outra pequena.

#### 1.1. conclusao-enfileira-processamento

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. Envia a única parte de um vídeo pequeno e faz POST /videos/{publicId}/upload/complete
    - expect: status `202` com `status: "processing"`
    - expect: o vídeo está em `processing` no banco
    - expect: a fila `video-processing` tem um job, com payload `{ "videoId": <id do vídeo> }`
    - expect: o arquivo existe no storage com o tamanho declarado

#### 1.2. chamadas-simultaneas-geram-um-processamento

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. Envia todas as partes e faz duas chamadas simultâneas de conclusão
    - expect: as duas respostas têm status `202`
    - expect: a fila tem um único job para o vídeo

### 2. Recuperar-se de falhas

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. O upload é iniciado e enviado pelas rotas da API. Nenhum worker consome o prefixo de testes, então os jobs permanecem na fila para conferência. Os casos de duas partes usam uma parte de 64 MiB e outra pequena.

#### 2.1. parte-faltando-pode-ser-reenviada

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. Envia só a primeira de duas partes e faz POST de conclusão
    - expect: status `409` com `error: "UPLOAD_INCOMPLETE"`
    - expect: o vídeo continua em `draft`
  2. Envia a segunda parte e repete a conclusão
    - expect: status `202` com `status: "processing"`

#### 2.2. arquivo-ja-concluido-no-storage

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. Envia as partes, conclui o multipart direto no storage, como se o banco tivesse falhado depois disso, e faz POST de conclusão
    - expect: status `202`, e não `410`
    - expect: o vídeo está em `processing` e há um job na fila

#### 2.3. fila-indisponivel-permite-repetir

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. Envia todas as partes, faz a próxima gravação na fila falhar com erro de conexão e faz POST de conclusão
    - expect: status `503` com `error: "PROCESSING_UNAVAILABLE"`
    - expect: o vídeo está em `processing` e a fila está vazia
  2. Com a fila restabelecida, repete a conclusão
    - expect: status `202`
    - expect: a fila tem um job para o vídeo

### 3. Recusar uploads incorretos

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. O upload é iniciado e enviado pelas rotas da API. Nenhum worker consome o prefixo de testes, então os jobs permanecem na fila para conferência. Os casos de duas partes usam uma parte de 64 MiB e outra pequena.

#### 3.1. tamanho-divergente-descarta-o-arquivo

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. Envia todas as partes com um total de bytes diferente de `size_bytes` e faz POST de conclusão
    - expect: status `422` com `error: "UPLOAD_SIZE_MISMATCH"`
    - expect: o vídeo está em `error`, com `error_reason` `UPLOAD_SIZE_MISMATCH`
    - expect: o storage não tem mais o upload nem o arquivo
    - expect: a fila está vazia
  2. Repete a conclusão
    - expect: status `409` com `error: "UPLOAD_NOT_IN_PROGRESS"`

#### 3.2. outro-usuario-nao-conclui

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST de conclusão com o token de um segundo usuário
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
    - expect: o vídeo continua em `draft` e a fila está vazia
