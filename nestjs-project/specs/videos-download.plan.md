---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.15
target_file: test/videos-download.e2e-spec.ts
---

# GET /videos/{publicId}/download — Test Plan

## Application Overview

Entrega o arquivo original para download, com nome baseado no título. A API redireciona para uma URL assinada do storage.

## Test Scenarios

### 1. Baixar o arquivo original

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. Vídeos `ready` são gravados direto no banco, com o arquivo de teste já no MinIO, sem depender do worker.

#### 1.1. redireciona-e-entrega-arquivo-identico

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. GET /videos/{publicId}/download de um MP4 `ready` com título "aula", sem token e sem seguir o redirecionamento
    - expect: status `302`
    - expect: `Location` aponta para o endpoint público do storage configurado
  2. GET no `Location`
    - expect: status `200`
    - expect: `Content-Disposition` é `attachment` com o nome `aula.mp4`
    - expect: o conteúdo é idêntico ao arquivo original

#### 1.2. titulo-especial-nao-quebra-cabecalho

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. GET da rota e do `Location` para um vídeo cujo título tem acentos, aspas e quebra de linha seguida de `X-Injetado: 1`
    - expect: status `200` no storage
    - expect: `Content-Disposition` continua `attachment` e preserva os acentos em `filename*`
    - expect: a resposta não tem o cabeçalho `X-Injetado`

### 2. Recusar vídeos que não estão prontos

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. Vídeos `ready` são gravados direto no banco, com o arquivo de teste já no MinIO, sem depender do worker.

#### 2.1. video-nao-pronto-nao-e-baixado

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. GET /videos/{publicId}/download de vídeos em `draft`, `processing` e `error`, sem token e com o token do dono
    - expect: todas as respostas têm status `404` com `error: "VIDEO_NOT_FOUND"`
    - expect: nenhuma traz o cabeçalho `Location`
