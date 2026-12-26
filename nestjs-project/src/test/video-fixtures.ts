import { randomBytes, randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';

export const ALL_ENTITIES = [
  User,
  Channel,
  RefreshToken,
  VerificationToken,
  Video,
];

export async function createChannel(dataSource: DataSource): Promise<Channel> {
  const handle = `user_${randomBytes(6).toString('hex')}`;
  const user = await dataSource
    .getRepository(User)
    .save({ email: `${handle}@example.com`, password: 'hashed' });
  return dataSource
    .getRepository(Channel)
    .save({ name: handle, nickname: handle, user_id: user.id });
}

/** Column values of a valid draft; not persisted. */
export function buildVideo(
  channelId: string,
  overrides: Partial<Video> = {},
): Partial<Video> & Pick<Video, 'id' | 'public_id' | 'storage_key'> {
  const id = overrides.id ?? randomUUID();
  return {
    id,
    public_id: randomBytes(8).toString('base64url'),
    channel_id: channelId,
    title: 'aula',
    content_type: 'video/mp4',
    size_bytes: 1024,
    upload_id: 'upload-id',
    storage_key: `videos/${id}/original`,
    ...overrides,
  };
}
