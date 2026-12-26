import { PART_SIZE, VideosTestApp } from './support/videos-app';

interface PartUrlsBody {
  expires_in: number;
  parts: { part_number: number; url: string }[];
}

describe('videos-upload-part-urls', () => {
  let t: VideosTestApp;
  const pathOf = (publicId: string) => `/videos/${publicId}/upload/part-urls`;

  beforeAll(async () => {
    t = await VideosTestApp.create();
  });
  beforeEach(() => t.reset());
  afterEach(() => t.cleanStorage());
  afterAll(() => t.close());

  // 1. Assinar e enviar partes

  it('assina-lote-e-aceita-envio', async () => {
    const publicId = await t.startUpload(PART_SIZE + 10);

    const res = await t
      .post(pathOf(publicId))
      .send({ part_numbers: [1, 2] })
      .expect(200);

    const body = res.body as PartUrlsBody;
    expect(body).toEqual({
      expires_in: 3600,
      parts: [
        { part_number: 1, url: expect.any(String) as string },
        { part_number: 2, url: expect.any(String) as string },
      ],
    });

    const put = await fetch(body.parts[1].url, {
      method: 'PUT',
      body: new Uint8Array(10),
    });
    expect(put.status).toBe(200);
    expect(put.headers.get('etag')).toBeTruthy();
  });

  // 2. Recusar lotes inválidos

  it('lote-com-mais-de-vinte-partes', async () => {
    const publicId = await t.startUpload(10737418240);

    const res = await t
      .post(pathOf(publicId))
      .send({ part_numbers: Array.from({ length: 21 }, (_, i) => i + 1) })
      .expect(400);

    expect(res.body).toMatchObject({ error: 'VALIDATION_ERROR' });
  });

  it('parte-acima-do-total', async () => {
    const publicId = await t.startUpload(PART_SIZE + 10);

    const res = await t
      .post(pathOf(publicId))
      .send({ part_numbers: [3] })
      .expect(400);

    expect(res.body).toMatchObject({ error: 'INVALID_PART_NUMBER' });
  });

  // 3. Proteger e limitar o upload

  it('outro-usuario-nao-encontra-o-video', async () => {
    const publicId = await t.startUpload(1000);
    const other = await t.createUser();

    const foreign = await t
      .post(pathOf(publicId), other)
      .send({ part_numbers: [1] })
      .expect(404);
    const missing = await t
      .post(pathOf('inexistente'), other)
      .send({ part_numbers: [1] })
      .expect(404);

    expect(foreign.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    expect(missing.body).toEqual(foreign.body);
  });

  it('upload-expirado-continua-rascunho', async () => {
    const publicId = await t.startUpload(1000);
    const video = await t.findVideo(publicId);
    await t.storage.abortMultipartUpload(video.storage_key, video.upload_id);

    const res = await t
      .post(pathOf(publicId))
      .send({ part_numbers: [1] })
      .expect(410);

    expect(res.body).toMatchObject({ error: 'UPLOAD_EXPIRED' });
    await expect(t.findVideo(publicId)).resolves.toMatchObject({
      status: 'draft',
    });
  });

  it('limite-contado-por-usuario', async () => {
    const publicId = await t.startUpload(1000);
    const other = await t.createUser();
    const otherPublicId = await t.startUpload(1000, other);

    for (let i = 0; i < 60; i++) {
      await t
        .post(pathOf(publicId))
        .send({ part_numbers: [1] })
        .expect(200);
    }

    await t
      .post(pathOf(publicId))
      .send({ part_numbers: [1] })
      .expect(429);
    await t
      .post(pathOf(otherPublicId), other)
      .send({ part_numbers: [1] })
      .expect(200);
  });
});
