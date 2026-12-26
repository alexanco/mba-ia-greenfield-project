import { ApiProperty } from '@nestjs/swagger';
import {
  VIDEO_CONTENT_TYPES,
  VIDEO_ERROR_REASON,
  VIDEO_STATUS,
} from '../videos.constants';
import type {
  VideoContentType,
  VideoErrorReason,
  VideoStatus,
} from '../videos.constants';

export class VideoResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ example: 'Minha primeira aula' })
  title: string;

  @ApiProperty({ enum: Object.values(VIDEO_STATUS), example: 'ready' })
  status: VideoStatus;

  @ApiProperty({ enum: VIDEO_CONTENT_TYPES, example: 'video/mp4' })
  content_type: VideoContentType;

  @ApiProperty({ example: 104857600 })
  size_bytes: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 63.2,
    description: 'Null until processed, or if the file does not inform it',
  })
  duration_seconds: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 1920 })
  width: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 1080 })
  height: number | null;

  @ApiProperty({ type: String, nullable: true, example: 'h264' })
  video_codec: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'aac' })
  audio_codec: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Signed URL of the JPEG thumbnail, valid for 1 hour',
  })
  thumbnail_url: string | null;

  @ApiProperty({
    enum: Object.values(VIDEO_ERROR_REASON),
    required: false,
    nullable: true,
    description: 'Present only in the response to the owner',
  })
  error_reason?: VideoErrorReason | null;

  @ApiProperty({ type: String, format: 'date-time' })
  created_at: Date;
}
