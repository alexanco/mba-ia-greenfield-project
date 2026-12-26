import { randomBytes } from 'node:crypto';
import { VideosTestApp } from './support/videos-app';

describe('videos-download', () => {
  let t: VideosTestApp;

  beforeAll(async () => {
    t = await VideosTestApp.create();
  });
  beforeEach(() => t.reset());
  afterEach(() => t.cleanStorage());
  afterAll(() => t.close());

  // 1. Baixar o arquivo original

  it('redireciona-e-entrega-arquivo-identico', async () => {
    const content = randomBytes(10_000);
    const video = await t.givenReadyVideo(content, { title: 'aula' });

    const res = await t.get(`/videos/${video.public_id}/download`).expect(302);

    const { location } = res.headers;
    expect(new URL(location).origin).toBe(
      new URL(process.env.STORAGE_PUBLIC_ENDPOINT!).origin,
    );
    const file = await fetch(location);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-disposition')).toMatch(
      /^attachment; filename="aula\.mp4"/,
    );
    expect(Buffer.from(await file.arrayBuffer())).toEqual(content);
  });

  it('titulo-especial-nao-quebra-cabecalho', async () => {
    const video = await t.givenReadyVideo(randomBytes(100), {
      title: 'Introdução "básica"\r\nX-Injetado: 1',
    });

    const res = await t.get(`/videos/${video.public_id}/download`).expect(302);
    const file = await fetch(res.headers.location);

    expect(file.status).toBe(200);
    const disposition = file.headers.get('content-disposition');
    expect(disposition).toMatch(/^attachment;/);
    expect(disposition).toContain(
      `filename*=UTF-8''${encodeURIComponent('Introdução "básica"')}`,
    );
    expect(file.headers.has('x-injetado')).toBe(false);
  });

  // 2. Recusar vídeos que não estão prontos

  it('video-nao-pronto-nao-e-baixado', async () => {
    for (const status of ['draft', 'processing', 'error'] as const) {
      const video = await t.givenVideo({ status });
      for (const viewer of [null, t.owner]) {
        const res = await t
          .get(`/videos/${video.public_id}/download`, viewer)
          .expect(404);
        expect(res.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
        expect(res.headers).not.toHaveProperty('location');
      }
    }
  });
});
