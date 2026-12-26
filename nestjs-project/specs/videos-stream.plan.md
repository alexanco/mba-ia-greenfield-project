---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.14
target_file: test/videos-stream.e2e-spec.ts
---

# GET /videos/{publicId}/stream — Test Plan

## Application Overview

Permite reproduzir o vídeo sem baixá-lo por inteiro. A API redireciona para uma URL assinada, e o storage atende às leituras parciais do player.

## Test Scenarios

### 1. Reproduzir por partes

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. Vídeos `ready` são gravados direto no banco, com o arquivo de teste já no MinIO, sem depender do worker.

#### 1.1. redireciona-e-entrega-inicio-e-meio

**Covers AC:** #1, #2, #3
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. GET /videos/{publicId}/stream de um vídeo `ready`, sem token e sem seguir o redirecionamento
    - expect: status `302`
    - expect: `Location` aponta para o endpoint público do storage configurado
  2. GET no `Location` com `Range: bytes=0-1023`
    - expect: status `206` com 1024 bytes
    - expect: `Content-Range` informa o tamanho total e `Content-Type` é o do vídeo
  3. GET no `Location` com um intervalo do meio do arquivo
    - expect: status `206`
    - expect: os bytes são iguais aos do mesmo intervalo do original

### 2. Recusar vídeos que não estão prontos

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais. Vídeos `ready` são gravados direto no banco, com o arquivo de teste já no MinIO, sem depender do worker.

#### 2.1. video-nao-pronto-nao-e-reproduzido

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. GET /videos/{publicId}/stream de vídeos em `draft`, `processing` e `error`, sem token e com o token do dono
    - expect: todas as respostas têm status `404` com `error: "VIDEO_NOT_FOUND"`
    - expect: nenhuma traz o cabeçalho `Location`
