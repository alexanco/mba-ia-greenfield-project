import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { Channel } from '../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  ALL_ENTITIES,
  buildVideo,
  createChannel,
} from '../test/video-fixtures';
import { Video } from './entities/video.entity';
import { VideosRepository, type VideoDraft } from './videos.repository';

describe('VideosRepository (integration)', () => {
  let dataSource: DataSource;
  let repository: VideosRepository;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    repository = new VideosRepository(dataSource.getRepository(Video));
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createChannel(dataSource);
  });

  async function insertVideo(overrides: Partial<Video> = {}) {
    const video = buildVideo(channel.id, overrides);
    await dataSource.getRepository(Video).insert(video);
    return video;
  }

  it('should insert a draft and find it by public_id with its channel', async () => {
    const draft = buildVideo(channel.id) as VideoDraft;
    await repository.insertDraft(draft);

    const found = await repository.findByPublicId(draft.public_id);
    expect(found?.id).toBe(draft.id);
    expect(found?.channel.user_id).toBe(channel.user_id);
  });

  it('should not overwrite an existing video on insertDraft', async () => {
    const existing = await insertVideo();

    await expect(
      repository.insertDraft(
        buildVideo(channel.id, { id: existing.id }) as VideoDraft,
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('should return null when the video does not exist', async () => {
    await expect(repository.findByPublicId('missing')).resolves.toBeNull();
    await expect(repository.findById(randomUUID())).resolves.toBeNull();
  });

  it('should apply the transition together with the changes', async () => {
    const { id } = await insertVideo({ status: 'processing' });

    await expect(
      repository.transition(id, 'processing', 'ready', {
        duration_seconds: 5.5,
        width: 1920,
      }),
    ).resolves.toBe(true);
    await expect(repository.findById(id)).resolves.toMatchObject({
      status: 'ready',
      duration_seconds: 5.5,
      width: 1920,
    });
  });

  it('should leave the video untouched when the status is not the expected one', async () => {
    const { id } = await insertVideo({
      status: 'error',
      error_reason: 'INVALID_MEDIA',
    });

    await expect(
      repository.transition(id, 'processing', 'ready', { width: 1920 }),
    ).resolves.toBe(false);
    await expect(repository.findById(id)).resolves.toMatchObject({
      status: 'error',
      error_reason: 'INVALID_MEDIA',
      width: null,
    });
  });

  it('should let only one of two concurrent transitions win', async () => {
    const { id } = await insertVideo();

    const results = await Promise.all([
      repository.transition(id, 'draft', 'processing'),
      repository.transition(id, 'draft', 'processing'),
    ]);

    expect(results.sort()).toEqual([false, true]);
  });
});
