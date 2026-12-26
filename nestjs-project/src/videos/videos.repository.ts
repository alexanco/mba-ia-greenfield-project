import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Video } from './entities/video.entity';
import type { VideoStatus } from './videos.constants';

export type VideoDraft = Pick<
  Video,
  | 'id'
  | 'public_id'
  | 'channel_id'
  | 'title'
  | 'content_type'
  | 'size_bytes'
  | 'upload_id'
  | 'storage_key'
>;

export type VideoChanges = Partial<
  Pick<
    Video,
    | 'error_reason'
    | 'thumbnail_key'
    | 'duration_seconds'
    | 'width'
    | 'height'
    | 'video_codec'
    | 'audio_codec'
  >
>;

@Injectable()
export class VideosRepository {
  constructor(
    @InjectRepository(Video) private readonly repository: Repository<Video>,
  ) {}

  /** Uses `insert`, not `save`, so an existing row is never overwritten. */
  async insertDraft(draft: VideoDraft): Promise<void> {
    await this.repository.insert(draft);
  }

  async findByPublicId(publicId: string): Promise<Video | null> {
    return this.repository.findOne({
      where: { public_id: publicId },
      relations: ['channel'],
    });
  }

  async findById(id: string): Promise<Video | null> {
    return this.repository.findOneBy({ id });
  }

  /**
   * Changes the status only if it still is `from`, so concurrent callers cannot
   * overwrite each other. Returns whether this call made the change.
   */
  async transition(
    id: string,
    from: VideoStatus,
    to: VideoStatus,
    changes: VideoChanges = {},
  ): Promise<boolean> {
    const result = await this.repository.update(
      { id, status: from },
      { ...changes, status: to },
    );
    return result.affected === 1;
  }
}
