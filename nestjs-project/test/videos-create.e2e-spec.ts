import { VideosTestApp } from './support/videos-app';

interface CreateBody {
  public_id: string;
  title: string;
}

describe('videos-create', () => {
  let t: VideosTestApp;
  const validBody = {
    file_name: 'aula.mp4',
    content_type: 'video/mp4',
    size_bytes: 1024,
  };

  beforeAll(async () => {
    t = await VideosTestApp.create();
  });
  beforeEach(() => t.reset());
  afterEach(() => t.cleanStorage());
  afterAll(() => t.close());

  // 1. Iniciar o upload e criar o rascunho

  it('inicio-no-tamanho-maximo-cria-rascunho', async () => {
    const res = await t
      .post('/videos')
      .send({ ...validBody, size_bytes: 10737418240 })
      .expect(201);

    // toEqual also proves that id, upload_id and storage_key are not exposed.
    expect(res.body).toEqual({
      public_id: expect.stringMatching(/^[\w-]{11}$/) as string,
      title: 'aula',
      status: 'draft',
      part_size_bytes: 67108864,
      part_count: 160,
    });

    const videos = await t.videos.find();
    expect(videos).toHaveLength(1);
    expect(videos[0]).toMatchObject({
      public_id: (res.body as CreateBody).public_id,
      status: 'draft',
      channel_id: t.owner.channel.id,
      size_bytes: 10737418240,
    });
    await expect(
      t.storage.listParts(videos[0].storage_key, videos[0].upload_id),
    ).resolves.toEqual([]);
  });

  it('titulo-informado-prevalece', async () => {
    const res = await t
      .post('/videos')
      .send({ ...validBody, title: 'Minha primeira aula' })
      .expect(201);

    expect((res.body as CreateBody).title).toBe('Minha primeira aula');
  });

  it('inicios-repetidos-geram-urls-diferentes', async () => {
    const first = await t.post('/videos').send(validBody).expect(201);
    const second = await t.post('/videos').send(validBody).expect(201);

    expect((first.body as CreateBody).public_id).not.toBe(
      (second.body as CreateBody).public_id,
    );
  });

  // 2. Recusar pedidos inválidos

  it('tamanho-acima-do-limite', async () => {
    const res = await t
      .post('/videos')
      .send({ ...validBody, size_bytes: 10737418241 })
      .expect(400);

    expect(res.body).toMatchObject({ error: 'VALIDATION_ERROR' });
    await expect(t.videos.count()).resolves.toBe(0);
  });

  it('formato-nao-aceito', async () => {
    const res = await t
      .post('/videos')
      .send({ ...validBody, content_type: 'video/x-matroska' })
      .expect(400);

    expect(res.body).toMatchObject({ error: 'VALIDATION_ERROR' });
    await expect(t.videos.count()).resolves.toBe(0);
  });

  it('sem-autenticacao', async () => {
    await t.post('/videos', null).send(validBody).expect(401);
    await expect(t.videos.count()).resolves.toBe(0);
  });
});
