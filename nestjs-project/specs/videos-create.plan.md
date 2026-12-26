---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.7
target_file: test/videos-create.e2e-spec.ts
---

# POST /videos — Test Plan

## Application Overview

Inicia o upload de um vídeo. A rota exige autenticação, abre um upload multipart no storage e grava o vídeo como rascunho no canal do usuário, já com sua URL única. A resposta traz o tamanho e a quantidade de partes que o cliente deve enviar.

## Test Scenarios

### 1. Iniciar o upload e criar o rascunho

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais.

#### 1.1. inicio-no-tamanho-maximo-cria-rascunho

**Covers AC:** #1, #6
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST /videos com token do dono e body `{ file_name: "aula.mp4", content_type: "video/mp4", size_bytes: 10737418240 }`
    - expect: status `201`
    - expect: `public_id` tem 11 caracteres do alfabeto base64url
    - expect: `title` é `"aula"` e `status` é `"draft"`
    - expect: `part_size_bytes` é `67108864` e `part_count` é `160`
    - expect: o corpo não contém o `id` interno, `upload_id` nem `storage_key`
  2. Consulta a tabela `videos` pelo `public_id` recebido
    - expect: existe um único registro, com `status` `draft` e `channel_id` igual ao canal do usuário
    - expect: `size_bytes` é `10737418240`
    - expect: o storage reconhece o upload multipart indicado em `upload_id`

#### 1.2. titulo-informado-prevalece

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST /videos com body válido e `title: "Minha primeira aula"`
    - expect: status `201`
    - expect: `title` é `"Minha primeira aula"`

#### 1.3. inicios-repetidos-geram-urls-diferentes

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST /videos duas vezes com o mesmo body
    - expect: as duas respostas têm status `201`
    - expect: os `public_id` são diferentes

### 2. Recusar pedidos inválidos

**Setup:** `beforeAll` sobe o `AppModule` com o `ValidationPipe` e os filtros globais do `main.ts`; `beforeEach` limpa as tabelas, o `ThrottlerStorage` e os jobs do prefixo de testes, e cria um usuário confirmado com canal e access token (dono); `afterEach` remove do storage somente o que o teste criou. Banco, MinIO e Redis reais.

#### 2.1. tamanho-acima-do-limite

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST /videos com `size_bytes: 10737418241`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
    - expect: nenhum registro é criado em `videos`

#### 2.2. formato-nao-aceito

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST /videos com `content_type: "video/x-matroska"`
    - expect: status `400` com `error: "VALIDATION_ERROR"`
    - expect: nenhum registro é criado em `videos`

#### 2.3. sem-autenticacao

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-12-26T20:21:34Z

**Steps:**
  1. POST /videos com body válido e sem o cabeçalho `Authorization`
    - expect: status `401`
    - expect: nenhum registro é criado em `videos`
