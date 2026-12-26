import { ApiProperty } from '@nestjs/swagger';
import { VIDEO_STATUS } from '../videos.constants';
import type { VideoStatus } from '../videos.constants';

export class CompleteUploadResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({
    enum: [VIDEO_STATUS.PROCESSING, VIDEO_STATUS.READY],
    example: VIDEO_STATUS.PROCESSING,
  })
  status: VideoStatus;
}
