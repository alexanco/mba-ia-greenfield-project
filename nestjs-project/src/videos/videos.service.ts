import { Injectable } from '@nestjs/common';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import { attachmentDisposition } from './download-name.util';
import type { VideoResponseDto } from './dto/video-response.dto';
import type { Video } from './entities/video.entity';
import {
  VIDEO_EXTENSION_BY_CONTENT_TYPE,
  VIDEO_STATUS,
} from './videos.constants';
import { VideosRepository } from './videos.repository';

const THUMBNAIL_URL_EXPIRES_IN = 3600;
// The player keeps using the same URL during the whole playback.
const STREAM_URL_EXPIRES_IN = 6 * 3600;
const DOWNLOAD_URL_EXPIRES_IN = 3600;

@Injectable()
export class VideosService {
  constructor(
    private readonly videosRepository: VideosRepository,
    private readonly storageService: StorageService,
  ) {}

  /** Anyone sees a ready video; only the owner sees the other statuses. */
  async getDetails(
    publicId: string,
    viewerUserId?: string,
  ): Promise<VideoResponseDto> {
    const video = await this.videosRepository.findByPublicId(publicId);
    if (!video) throw new VideoNotFoundException();
    const isOwner =
      viewerUserId !== undefined && video.channel.user_id === viewerUserId;
    if (video.status !== VIDEO_STATUS.READY && !isOwner) {
      throw new VideoNotFoundException();
    }

    return {
      public_id: video.public_id,
      title: video.title,
      status: video.status,
      content_type: video.content_type,
      size_bytes: video.size_bytes,
      duration_seconds: video.duration_seconds,
      width: video.width,
      height: video.height,
      video_codec: video.video_codec,
      audio_codec: video.audio_codec,
      thumbnail_url:
        video.thumbnail_key &&
        (await this.storageService.signPublicReadUrl(video.thumbnail_key, {
          expiresIn: THUMBNAIL_URL_EXPIRES_IN,
        })),
      ...(isOwner && { error_reason: video.error_reason }),
      created_at: video.created_at,
    };
  }

  async getStreamUrl(publicId: string): Promise<string> {
    const video = await this.findReadyVideo(publicId);
    return this.storageService.signPublicReadUrl(video.storage_key, {
      expiresIn: STREAM_URL_EXPIRES_IN,
      contentType: video.content_type,
    });
  }

  async getDownloadUrl(publicId: string): Promise<string> {
    const video = await this.findReadyVideo(publicId);
    return this.storageService.signPublicReadUrl(video.storage_key, {
      expiresIn: DOWNLOAD_URL_EXPIRES_IN,
      contentType: video.content_type,
      contentDisposition: attachmentDisposition(
        video.title,
        VIDEO_EXTENSION_BY_CONTENT_TYPE[video.content_type],
      ),
    });
  }

  /** The owner is not an exception: there is nothing to play before `ready`. */
  private async findReadyVideo(publicId: string): Promise<Video> {
    const video = await this.videosRepository.findByPublicId(publicId);
    if (video?.status !== VIDEO_STATUS.READY) {
      throw new VideoNotFoundException();
    }
    return video;
  }
}
