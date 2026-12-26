---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.8
target_file: test/videos-upload-part-urls.e2e-spec.ts
---

# POST /videos/{publicId}/upload/part-urls — Test Plan

## Application Overview

Entrega ao dono do rascunho, em lotes de até 20, as URLs assinadas com que o cliente envia cada parte direto ao storage. Repetir a chamada renova as URLs. O limite de requisições é contado por usuário.

## Test Scenarios

### 1. Assinar e enviar partes

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. O rascunho é criado com `POST /videos`.

#### 1.1. assina-lote-e-aceita-envio

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST /videos/{publicId}/upload/part-urls com `{ part_numbers: [1, 2] }`, para um rascunho de duas partes
    - expect: status `200` e `expires_in: 3600`
    - expect: `parts` tem dois itens, com `part_number` 1 e 2 e uma `url` cada
  2. PUT na `url` da parte 2 com os bytes dessa parte, sem token da API
    - expect: status `200`
    - expect: a resposta traz o cabeçalho `ETag`

### 2. Recusar lotes inválidos

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. O rascunho é criado com `POST /videos`.

#### 2.1. lote-com-mais-de-vinte-partes

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST com `part_numbers` de 1 a 21, para um rascunho de 10 GiB
    - expect: status `400` com `error: "VALIDATION_ERROR"`

#### 2.2. parte-acima-do-total

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST com `{ part_numbers: [3] }`, para um rascunho de duas partes
    - expect: status `400` com `error: "INVALID_PART_NUMBER"`

### 3. Proteger e limitar o upload

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. O rascunho é criado com `POST /videos`.

#### 3.1. outro-usuario-nao-encontra-o-video

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST com o token de um segundo usuário, para o rascunho do dono
    - expect: status `404` com `error: "VIDEO_NOT_FOUND"`
  2. POST com o mesmo token para um `publicId` inexistente
    - expect: a resposta tem o mesmo status e o mesmo corpo

#### 3.2. upload-expirado-continua-rascunho

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. Aborta o multipart direto no storage, o que equivale à expiração, e faz POST com `{ part_numbers: [1] }`
    - expect: status `410` com `error: "UPLOAD_EXPIRED"`
    - expect: o vídeo continua com `status` `draft` no banco

#### 3.3. limite-contado-por-usuario

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. Faz 60 chamadas válidas com o token do dono em menos de um minuto
    - expect: nenhuma responde `429`
  2. Faz a 61ª chamada com o token do dono
    - expect: status `429`
  3. No mesmo minuto e do mesmo IP, um segundo usuário pede URLs para o próprio rascunho
    - expect: status `200`
