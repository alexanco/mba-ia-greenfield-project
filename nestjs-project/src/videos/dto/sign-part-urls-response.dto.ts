import { ApiProperty } from '@nestjs/swagger';

export class PartUrlDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({
    example: 'http://localhost:9000/streamtube/videos/...',
    description: 'Send the bytes of the part to this URL with PUT',
  })
  url: string;
}

export class SignPartUrlsResponseDto {
  @ApiProperty({ example: 3600, description: 'Validity of the URLs, seconds' })
  expires_in: number;

  @ApiProperty({ type: [PartUrlDto] })
  parts: PartUrlDto[];
}
