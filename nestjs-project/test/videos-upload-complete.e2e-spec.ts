import { Logger } from '@nestjs/common';
import { PART_SIZE, VideosTestApp } from './support/videos-app';

describe('videos-upload-complete', () => {
  let t: VideosTestApp;
  const complete = (publicId: string, user = t.owner) =>
    t.post(`/videos/${publicId}/upload/complete`, user);
  const queuedVideoIds = async () =>
    (await t.queue.getJobs()).map((job) => job.data.videoId);

  beforeAll(async () => {
    t = await VideosTestApp.create();
  });
  beforeEach(() => t.reset());
  afterEach(() => t.cleanStorage());
  afterAll(() => t.close());

  // 1. Concluir o upload e iniciar o processamento

  it('conclusao-enfileira-processamento', async () => {
    const publicId = await t.startUpload(1000);
    await t.uploadPart(publicId, 1, Buffer.alloc(1000));

    const res = await complete(publicId).expect(202);

    expect(res.body).toEqual({ public_id: publicId, status: 'processing' });
    const video = await t.findVideo(publicId);
    expect(video.status).toBe('processing');
    const jobs = await t.queue.getJobs();
    expect(jobs.map((job) => job.data)).toEqual([{ videoId: video.id }]);
    await expect(t.storage.getObjectSize(video.storage_key)).resolves.toBe(
      1000,
    );
  });

  it('chamadas-simultaneas-geram-um-processamento', async () => {
    const publicId = await t.startUpload(1000);
    await t.uploadPart(publicId, 1, Buffer.alloc(1000));

    const responses = await Promise.all([
      complete(publicId),
      complete(publicId),
    ]);

    expect(responses.map((res) => res.status)).toEqual([202, 202]);
    const { id } = await t.findVideo(publicId);
    await expect(queuedVideoIds()).resolves.toEqual([id]);
  });

  // 2. Recuperar-se de falhas

  it('parte-faltando-pode-ser-reenviada', async () => {
    const publicId = await t.startUpload(PART_SIZE + 10);
    await t.uploadPart(publicId, 1, Buffer.alloc(PART_SIZE));

    const res = await complete(publicId).expect(409);
    expect(res.body).toMatchObject({ error: 'UPLOAD_INCOMPLETE' });
    await expect(t.findVideo(publicId)).resolves.toMatchObject({
      status: 'draft',
    });

    await t.uploadPart(publicId, 2, Buffer.alloc(10));
    const retried = await complete(publicId).expect(202);
    expect(retried.body).toMatchObject({ status: 'processing' });
  }, 20000);

  it('arquivo-ja-concluido-no-storage', async () => {
    const publicId = await t.startUpload(1000);
    await t.uploadPart(publicId, 1, Buffer.alloc(1000));
    const video = await t.findVideo(publicId);
    const parts = await t.storage.listParts(video.storage_key, video.upload_id);
    await t.storage.completeMultipartUpload(
      video.storage_key,
      video.upload_id,
      parts!,
    );

    await complete(publicId).expect(202);

    await expect(t.findVideo(publicId)).resolves.toMatchObject({
      status: 'processing',
    });
    await expect(queuedVideoIds()).resolves.toEqual([video.id]);
  });

  it('fila-indisponivel-permite-repetir', async () => {
    const publicId = await t.startUpload(1000);
    await t.uploadPart(publicId, 1, Buffer.alloc(1000));
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest
      .spyOn(t.queue, 'add')
      .mockRejectedValueOnce(new Error('Connection is closed.'));

    const res = await complete(publicId).expect(503);
    expect(res.body).toMatchObject({ error: 'PROCESSING_UNAVAILABLE' });
    const video = await t.findVideo(publicId);
    expect(video.status).toBe('processing');
    await expect(queuedVideoIds()).resolves.toEqual([]);

    await complete(publicId).expect(202);
    await expect(queuedVideoIds()).resolves.toEqual([video.id]);
  });

  // 3. Recusar uploads incorretos

  it('tamanho-divergente-descarta-o-arquivo', async () => {
    const publicId = await t.startUpload(1000);
    await t.uploadPart(publicId, 1, Buffer.alloc(1001));

    const res = await complete(publicId).expect(422);

    expect(res.body).toMatchObject({ error: 'UPLOAD_SIZE_MISMATCH' });
    const video = await t.findVideo(publicId);
    expect(video).toMatchObject({
      status: 'error',
      error_reason: 'UPLOAD_SIZE_MISMATCH',
    });
    await expect(
      t.storage.listParts(video.storage_key, video.upload_id),
    ).resolves.toBeNull();
    await expect(
      t.storage.getObjectSize(video.storage_key),
    ).resolves.toBeNull();
    await expect(queuedVideoIds()).resolves.toEqual([]);

    const repeated = await complete(publicId).expect(409);
    expect(repeated.body).toMatchObject({ error: 'UPLOAD_NOT_IN_PROGRESS' });
  });

  it('outro-usuario-nao-conclui', async () => {
    const publicId = await t.startUpload(1000);
    await t.uploadPart(publicId, 1, Buffer.alloc(1000));
    const other = await t.createUser();

    const res = await complete(publicId, other).expect(404);

    expect(res.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    await expect(t.findVideo(publicId)).resolves.toMatchObject({
      status: 'draft',
    });
    await expect(queuedVideoIds()).resolves.toEqual([]);
  });
});
