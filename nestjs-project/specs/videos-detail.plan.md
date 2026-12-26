---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.13
target_file: test/videos-detail.e2e-spec.ts
---

# GET /videos/{publicId} — Test Plan

## Application Overview

Devolve status, metadados e thumbnail pela URL única do vídeo. Um vídeo pronto é visível a qualquer pessoa; nos demais status, somente ao dono. A autenticação é opcional e serve para reconhecer o dono.

## Test Scenarios

### 1. Consultar um vídeo pronto

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. Vídeos `ready` são gravados direto no banco, com o arquivo de teste já no MinIO, sem depender do worker. Os demais status também são gravados direto no banco.

#### 1.1. anonimo-ve-video-pronto-com-thumbnail

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. GET /videos/{publicId} de um vídeo `ready`, sem token
    - expect: status `200` com `status: "ready"`
    - expect: `duration_seconds`, `width`, `height`, `video_codec` e `audio_codec` têm os valores gravados
    - expect: `size_bytes` é um número
    - expect: o corpo não tem o campo `error_reason`
  2. GET em `thumbnail_url`, sem token
    - expect: status `200` com `Content-Type: image/jpeg`

#### 1.2. resposta-nao-expoe-dados-internos

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. GET do vídeo `ready` como anônimo e como dono
    - expect: nenhum dos corpos tem as chaves `id`, `upload_id`, `storage_key` ou `thumbnail_key`
    - expect: o `id` interno só pode aparecer dentro de `thumbnail_url`, cuja assinatura contém a chave do objeto

### 2. Acompanhar o próprio vídeo

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. Vídeos `ready` são gravados direto no banco, com o arquivo de teste já no MinIO, sem depender do worker. Os demais status também são gravados direto no banco.

#### 2.1. dono-acompanha-antes-de-ficar-pronto

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. GET com o token do dono, para um vídeo em `draft` e outro em `processing`
    - expect: status `200` nos dois, com o `status` correspondente
    - expect: `thumbnail_url` é `null`

#### 2.2. dono-ve-o-motivo-do-erro

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. GET com o token do dono, para um vídeo em `error` com `error_reason` `INVALID_MEDIA`
    - expect: status `200` com `status: "error"`
    - expect: `error_reason` é `"INVALID_MEDIA"`

### 3. Ocultar vídeos que não estão prontos

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. Vídeos `ready` são gravados direto no banco, com o arquivo de teste já no MinIO, sem depender do worker. Os demais status também são gravados direto no banco.

#### 3.1. nao-dono-recebe-nao-encontrado

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. GET de vídeos em `draft`, `processing` e `error`, sem token e com o token de um segundo usuário
    - expect: todas as respostas têm status `404` com `error: "VIDEO_NOT_FOUND"`
  2. GET de um `publicId` inexistente
    - expect: o corpo é idêntico ao das respostas anteriores
