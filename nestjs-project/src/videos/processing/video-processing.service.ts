import { Injectable, Logger } from '@nestjs/common';
import { MediaService } from '../../media/media.service';
import { StorageService } from '../../storage/storage.service';
import { VIDEO_STATUS } from '../videos.constants';
import type { VideoErrorReason } from '../videos.constants';
import { VideosRepository } from '../videos.repository';

// Long enough for both FFmpeg runs of one attempt.
const SOURCE_URL_EXPIRES_IN = 3600;

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    private readonly videosRepository: VideosRepository,
    private readonly storageService: StorageService,
    private readonly mediaService: MediaService,
  ) {}

  /** Repeated jobs for a finished or missing video are ignored. */
  async process(videoId: string): Promise<void> {
    const video = await this.videosRepository.findById(videoId);
    if (video?.status !== VIDEO_STATUS.PROCESSING) {
      this.logger.warn(`Video ${videoId} is not in processing, job ignored`);
      return;
    }

    // FFmpeg reads only the ranges it needs, so the file is never downloaded.
    const url = await this.storageService.signInternalReadUrl(
      video.storage_key,
      SOURCE_URL_EXPIRES_IN,
    );
    const metadata = await this.mediaService.probe(url, video.content_type);
    const thumbnail = await this.mediaService.extractThumbnail(
      url,
      metadata.durationSeconds,
    );
    const thumbnailKey = `videos/${video.id}/thumbnail.jpg`;
    await this.storageService.putObject(thumbnailKey, thumbnail, 'image/jpeg');

    await this.videosRepository.transition(
      video.id,
      VIDEO_STATUS.PROCESSING,
      VIDEO_STATUS.READY,
      {
        thumbnail_key: thumbnailKey,
        duration_seconds: metadata.durationSeconds,
        width: metadata.width,
        height: metadata.height,
        video_codec: metadata.videoCodec,
        audio_codec: metadata.audioCodec,
      },
    );
  }

  async markAsFailed(videoId: string, reason: VideoErrorReason): Promise<void> {
    await this.videosRepository.transition(
      videoId,
      VIDEO_STATUS.PROCESSING,
      VIDEO_STATUS.ERROR,
      { error_reason: reason },
    );
  }
}
