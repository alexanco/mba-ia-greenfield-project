import { ApiProperty } from '@nestjs/swagger';
import { VIDEO_LIMITS, VIDEO_STATUS } from '../videos.constants';
import type { VideoStatus } from '../videos.constants';

export class CreateVideoResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ', description: 'Unique URL identifier' })
  public_id: string;

  @ApiProperty({ example: 'aula' })
  title: string;

  @ApiProperty({
    enum: Object.values(VIDEO_STATUS),
    example: VIDEO_STATUS.DRAFT,
  })
  status: VideoStatus;

  @ApiProperty({
    example: VIDEO_LIMITS.PART_SIZE_BYTES,
    description: 'Size of every part except the last one',
  })
  part_size_bytes: number;

  @ApiProperty({ example: 2, description: 'Number of parts to upload' })
  part_count: number;
}
