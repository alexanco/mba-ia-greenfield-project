import { randomBytes } from 'node:crypto';
import { VideosTestApp } from './support/videos-app';

describe('videos-stream', () => {
  let t: VideosTestApp;

  beforeAll(async () => {
    t = await VideosTestApp.create();
  });
  beforeEach(() => t.reset());
  afterEach(() => t.cleanStorage());
  afterAll(() => t.close());

  // 1. Reproduzir por partes

  it('redireciona-e-entrega-inicio-e-meio', async () => {
    const content = randomBytes(10_000);
    const video = await t.givenReadyVideo(content);

    const res = await t.get(`/videos/${video.public_id}/stream`).expect(302);

    const { location } = res.headers;
    expect(new URL(location).origin).toBe(
      new URL(process.env.STORAGE_PUBLIC_ENDPOINT!).origin,
    );

    const start = await fetch(location, {
      headers: { Range: 'bytes=0-1023' },
    });
    expect(start.status).toBe(206);
    expect(start.headers.get('content-range')).toBe('bytes 0-1023/10000');
    expect(start.headers.get('content-type')).toBe('video/mp4');
    expect(Buffer.from(await start.arrayBuffer())).toEqual(
      content.subarray(0, 1024),
    );

    const middle = await fetch(location, {
      headers: { Range: 'bytes=5000-5999' },
    });
    expect(middle.status).toBe(206);
    expect(Buffer.from(await middle.arrayBuffer())).toEqual(
      content.subarray(5000, 6000),
    );
  });

  // 2. Recusar vídeos que não estão prontos

  it('video-nao-pronto-nao-e-reproduzido', async () => {
    for (const status of ['draft', 'processing', 'error'] as const) {
      const video = await t.givenVideo({ status });
      for (const viewer of [null, t.owner]) {
        const res = await t
          .get(`/videos/${video.public_id}/stream`, viewer)
          .expect(404);
        expect(res.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
        expect(res.headers).not.toHaveProperty('location');
      }
    }
  });
});
