import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ChannelsService } from '../channels/channels.service';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors';
import {
  InvalidPartNumberException,
  UploadExpiredException,
  UploadIncompleteException,
  UploadNotInProgressException,
  UploadSizeMismatchException,
  VideoNotFoundException,
} from '../common/exceptions/domain.exception';
import { type StoragePart, StorageService } from '../storage/storage.service';
import type { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import type { CreateVideoResponseDto } from './dto/create-video-response.dto';
import type { CreateVideoDto } from './dto/create-video.dto';
import type { SignPartUrlsResponseDto } from './dto/sign-part-urls-response.dto';
import type { Video } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { VideoProcessingProducer } from './video-processing.producer';
import { resolveTitle } from './video-title.util';
import {
  VIDEO_ERROR_REASON,
  VIDEO_LIMITS,
  VIDEO_STATUS,
} from './videos.constants';
import { VideosRepository, type VideoDraft } from './videos.repository';

const MAX_PUBLIC_ID_ATTEMPTS = 5;
const PART_URL_EXPIRES_IN = 3600;

const partCountOf = (sizeBytes: number): number =>
  Math.ceil(sizeBytes / VIDEO_LIMITS.PART_SIZE_BYTES);

@Injectable()
export class VideoUploadsService {
  private readonly logger = new Logger(VideoUploadsService.name);

  constructor(
    private readonly videosRepository: VideosRepository,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    private readonly videoProcessingProducer: VideoProcessingProducer,
  ) {}

  async start(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<CreateVideoResponseDto> {
    const channel = await this.channelsService.findByUserId(userId);
    const id = randomUUID();
    const storageKey = `videos/${id}/original`;
    const uploadId = await this.storageService.createMultipartUpload(
      storageKey,
      dto.content_type,
    );
    const title = resolveTitle(dto.title, dto.file_name);

    let publicId: string;
    try {
      publicId = await this.insertWithUniquePublicId({
        id,
        channel_id: channel.id,
        title,
        content_type: dto.content_type,
        size_bytes: dto.size_bytes,
        upload_id: uploadId,
        storage_key: storageKey,
      });
    } catch (error) {
      await this.abortAfterFailure(storageKey, uploadId);
      throw error;
    }

    return {
      public_id: publicId,
      title,
      status: VIDEO_STATUS.DRAFT,
      part_size_bytes: VIDEO_LIMITS.PART_SIZE_BYTES,
      part_count: partCountOf(dto.size_bytes),
    };
  }

  async signParts(
    userId: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<SignPartUrlsResponseDto> {
    const video = await this.findOwnedVideo(userId, publicId);
    if (video.status !== VIDEO_STATUS.DRAFT) {
      throw new UploadNotInProgressException();
    }
    const partCount = partCountOf(video.size_bytes);
    if (partNumbers.some((partNumber) => partNumber > partCount)) {
      throw new InvalidPartNumberException();
    }
    await this.assertUploadIsOpen(video);

    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        part_number: partNumber,
        url: await this.storageService.signPartUrl(
          video.storage_key,
          video.upload_id,
          partNumber,
          PART_URL_EXPIRES_IN,
        ),
      })),
    );
    return { expires_in: PART_URL_EXPIRES_IN, parts };
  }

  /** Safe to repeat after any failure, including concurrent calls. */
  async complete(
    userId: string,
    publicId: string,
  ): Promise<CompleteUploadResponseDto> {
    let video = await this.findOwnedVideo(userId, publicId);
    if (video.status === VIDEO_STATUS.DRAFT) {
      await this.finishUpload(video);
      // Read again: a concurrent call may have made the transition.
      video = await this.findOwnedVideo(userId, publicId);
    }

    if (video.status === VIDEO_STATUS.PROCESSING) {
      // Repeated on purpose: the job may be missing if Redis failed before,
      // and the fixed job id prevents duplicates.
      await this.videoProcessingProducer.enqueue(video.id);
    } else if (video.status !== VIDEO_STATUS.READY) {
      throw new UploadNotInProgressException();
    }
    return { public_id: video.public_id, status: video.status };
  }

  private async finishUpload(video: Video): Promise<void> {
    const parts = await this.storageService.listParts(
      video.storage_key,
      video.upload_id,
    );
    if (parts) {
      this.assertAllPartsArrived(video, parts);
      const received = parts.reduce((total, part) => total + part.size, 0);
      if (received !== video.size_bytes) return this.rejectSize(video);
    }

    const completed =
      parts !== null &&
      (await this.storageService.completeMultipartUpload(
        video.storage_key,
        video.upload_id,
        parts,
      ));
    if (!completed) {
      // Either it expired or an earlier call completed it and then failed.
      const size = await this.storageService.getObjectSize(video.storage_key);
      if (size === null) throw new UploadExpiredException();
      if (size !== video.size_bytes) return this.rejectSize(video);
    }

    await this.videosRepository.transition(
      video.id,
      VIDEO_STATUS.DRAFT,
      VIDEO_STATUS.PROCESSING,
    );
  }

  private assertAllPartsArrived(video: Video, parts: StoragePart[]): void {
    const arrived = new Set(parts.map((part) => part.partNumber));
    for (let n = 1; n <= partCountOf(video.size_bytes); n++) {
      if (!arrived.has(n)) throw new UploadIncompleteException();
    }
  }

  /** Data is deleted only by the call that moved the video to `error`. */
  private async rejectSize(video: Video): Promise<void> {
    const rejected = await this.videosRepository.transition(
      video.id,
      VIDEO_STATUS.DRAFT,
      VIDEO_STATUS.ERROR,
      { error_reason: VIDEO_ERROR_REASON.UPLOAD_SIZE_MISMATCH },
    );
    if (!rejected) return;
    await this.storageService.abortMultipartUpload(
      video.storage_key,
      video.upload_id,
    );
    await this.storageService.deleteObject(video.storage_key);
    throw new UploadSizeMismatchException();
  }

  /** Other users get the same answer as for a video that does not exist. */
  private async findOwnedVideo(
    userId: string,
    publicId: string,
  ): Promise<Video> {
    const video = await this.videosRepository.findByPublicId(publicId);
    if (video?.channel.user_id !== userId) throw new VideoNotFoundException();
    return video;
  }

  /** Signing succeeds even for an upload that is gone, hence the check. */
  private async assertUploadIsOpen(video: Video): Promise<void> {
    const parts = await this.storageService.listParts(
      video.storage_key,
      video.upload_id,
    );
    if (parts) return;
    const size = await this.storageService.getObjectSize(video.storage_key);
    throw size === null
      ? new UploadExpiredException()
      : new UploadNotInProgressException();
  }

  private async insertWithUniquePublicId(
    draft: Omit<VideoDraft, 'public_id'>,
  ): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      const publicId = generatePublicId();
      try {
        await this.videosRepository.insertDraft({
          ...draft,
          public_id: publicId,
        });
        return publicId;
      } catch (error) {
        const collided = isPgUniqueViolationOnColumn(error, 'public_id');
        if (!collided || attempt === MAX_PUBLIC_ID_ATTEMPTS) throw error;
      }
    }
  }

  /** Never throws, so the caller can report the original failure. */
  private async abortAfterFailure(
    storageKey: string,
    uploadId: string,
  ): Promise<void> {
    try {
      await this.storageService.abortMultipartUpload(storageKey, uploadId);
    } catch (error) {
      this.logger.error(`Could not abort the upload of ${storageKey}`, error);
    }
  }
}
