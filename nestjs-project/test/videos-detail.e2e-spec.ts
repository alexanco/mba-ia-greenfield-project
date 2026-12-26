import { VideosTestApp } from './support/videos-app';

describe('videos-detail', () => {
  let t: VideosTestApp;

  const givenProcessedVideo = async () => {
    const video = await t.givenReadyVideo(Buffer.alloc(2048), {
      duration_seconds: 12.5,
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      audio_codec: 'aac',
    });
    const thumbnail_key = `videos/${video.id}/thumbnail.jpg`;
    await t.storage.putObject(thumbnail_key, Buffer.from('jpg'), 'image/jpeg');
    await t.videos.update(video.id, { thumbnail_key });
    return video;
  };

  beforeAll(async () => {
    t = await VideosTestApp.create();
  });
  beforeEach(() => t.reset());
  afterEach(() => t.cleanStorage());
  afterAll(() => t.close());

  // 1. Consultar um vídeo pronto

  it('anonimo-ve-video-pronto-com-thumbnail', async () => {
    const video = await givenProcessedVideo();

    const res = await t.get(`/videos/${video.public_id}`).expect(200);

    const body = res.body as { thumbnail_url: string };
    expect(body).toMatchObject({
      status: 'ready',
      size_bytes: 2048,
      duration_seconds: 12.5,
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      audio_codec: 'aac',
    });
    expect(body).not.toHaveProperty('error_reason');

    const thumbnail = await fetch(body.thumbnail_url);
    expect(thumbnail.status).toBe(200);
    expect(thumbnail.headers.get('content-type')).toBe('image/jpeg');
  });

  it('resposta-nao-expoe-dados-internos', async () => {
    const video = await givenProcessedVideo();

    for (const viewer of [null, t.owner]) {
      const res = await t.get(`/videos/${video.public_id}`, viewer).expect(200);

      const { thumbnail_url, ...rest } = res.body as Record<string, unknown>;
      expect(thumbnail_url).toEqual(expect.any(String));
      for (const key of ['id', 'upload_id', 'storage_key', 'thumbnail_key']) {
        expect(rest).not.toHaveProperty(key);
      }
      expect(JSON.stringify(rest)).not.toContain(video.id);
    }
  });

  // 2. Acompanhar o próprio vídeo

  it('dono-acompanha-antes-de-ficar-pronto', async () => {
    for (const status of ['draft', 'processing'] as const) {
      const video = await t.givenVideo({ status });
      const res = await t
        .get(`/videos/${video.public_id}`, t.owner)
        .expect(200);
      expect(res.body).toMatchObject({ status, thumbnail_url: null });
    }
  });

  it('dono-ve-o-motivo-do-erro', async () => {
    const video = await t.givenVideo({
      status: 'error',
      error_reason: 'INVALID_MEDIA',
    });

    const res = await t.get(`/videos/${video.public_id}`, t.owner).expect(200);

    expect(res.body).toMatchObject({
      status: 'error',
      error_reason: 'INVALID_MEDIA',
    });
  });

  // 3. Ocultar vídeos que não estão prontos

  it('nao-dono-recebe-nao-encontrado', async () => {
    const other = await t.createUser();
    const missing = await t.get('/videos/inexistente').expect(404);
    expect(missing.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });

    for (const status of ['draft', 'processing', 'error'] as const) {
      const video = await t.givenVideo({ status });
      for (const viewer of [null, other]) {
        const res = await t
          .get(`/videos/${video.public_id}`, viewer)
          .expect(404);
        expect(res.body).toEqual(missing.body);
      }
    }
  });
});
