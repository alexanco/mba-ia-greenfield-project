import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import type { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import {
  ALL_ENTITIES,
  buildVideo,
  createChannel,
} from '../../test/video-fixtures';
import { VIDEO_LIMITS } from '../videos.constants';
import type { VideoStatus } from '../videos.constants';
import { Video } from './video.entity';

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videos = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    channel = await createChannel(dataSource);
  });

  it('should default to draft with empty processing fields', async () => {
    const draft = buildVideo(channel.id);
    await videos.insert(draft);

    const found = await videos.findOneByOrFail({ id: draft.id });
    expect(found).toMatchObject({
      status: 'draft',
      error_reason: null,
      thumbnail_key: null,
      duration_seconds: null,
      audio_codec: null,
    });
    expect(found.created_at).toBeInstanceOf(Date);
  });

  it('should read size_bytes as a number at the 10 GiB limit', async () => {
    const draft = buildVideo(channel.id, {
      size_bytes: VIDEO_LIMITS.MAX_SIZE_BYTES,
    });
    await videos.insert(draft);

    const found = await videos.findOneByOrFail({ id: draft.id });
    expect(found.size_bytes).toBe(10737418240);
  });

  it('should reject a duplicated public_id', async () => {
    const first = buildVideo(channel.id);
    await videos.insert(first);

    await expect(
      videos.insert(buildVideo(channel.id, { public_id: first.public_id })),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('should reject a channel that does not exist', async () => {
    await expect(videos.insert(buildVideo(randomUUID()))).rejects.toMatchObject(
      { code: '23503' },
    );
  });

  it('should reject a status outside the enum', async () => {
    await expect(
      videos.insert(
        buildVideo(channel.id, { status: 'published' as VideoStatus }),
      ),
    ).rejects.toMatchObject({ code: '22P02' });
  });
});
