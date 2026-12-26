import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';
import { VIDEO_CONTENT_TYPES, VIDEO_LIMITS } from '../videos.constants';
import type { VideoContentType } from '../videos.constants';

export class CreateVideoDto {
  /**
   * Original file name
   * @example 'aula.mp4'
   */
  @IsString()
  @Length(1, VIDEO_LIMITS.MAX_FILE_NAME_LENGTH)
  file_name: string;

  /**
   * One of video/mp4, video/webm or video/quicktime
   * @example 'video/mp4'
   */
  @IsIn(VIDEO_CONTENT_TYPES)
  content_type: VideoContentType;

  /**
   * Exact file size, up to 10 GiB
   * @example 104857600
   */
  @IsInt()
  @Min(1)
  @Max(VIDEO_LIMITS.MAX_SIZE_BYTES)
  size_bytes: number;

  /**
   * Defaults to the file name without its extension
   * @example 'Minha primeira aula'
   */
  @IsOptional()
  @IsString()
  @Length(1, VIDEO_LIMITS.MAX_TITLE_LENGTH)
  title?: string;
}
