import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Redirect,
} from '@nestjs/common';
import type { HttpRedirectResponse } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OptionalAuth } from '../auth/decorators/optional-auth.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { CreateVideoResponseDto } from './dto/create-video-response.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { SignPartUrlsResponseDto } from './dto/sign-part-urls-response.dto';
import { SignPartUrlsDto } from './dto/sign-part-urls.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import { VideoUploadsService } from './video-uploads.service';
import {
  ThrottleVideosByIp,
  ThrottleVideosByUser,
} from './videos-throttle.decorator';
import { VideosService } from './videos.service';

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videoUploadsService: VideoUploadsService,
    private readonly videosService: VideosService,
  ) {}

  @Post()
  @ThrottleVideosByUser()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Creates a draft video with its unique URL and opens a multipart upload of up to 10 GiB.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created, ready to receive parts',
    type: CreateVideoResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid body, unsupported format or file too large',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'The user has no channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<CreateVideoResponseDto> {
    return this.videoUploadsService.start(user.sub, dto);
  }

  @Post(':publicId/upload/part-urls')
  @HttpCode(HttpStatus.OK)
  @ThrottleVideosByUser()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Sign upload URLs for a batch of parts',
    description:
      'Returns one URL per part, valid for 1 hour. Send each part straight to the storage with PUT. Repeat the call to renew the URLs.',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed URLs',
    type: SignPartUrlsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid batch, or part number greater than the part count',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The video is not receiving an upload',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 410,
    description: 'The upload has expired',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async signPartUrls(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: SignPartUrlsDto,
  ): Promise<SignPartUrlsResponseDto> {
    return this.videoUploadsService.signParts(
      user.sub,
      publicId,
      dto.part_numbers,
    );
  }

  @Post(':publicId/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ThrottleVideosByUser()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete the upload and start processing',
    description:
      'Checks the parts received by the storage and queues the video for processing. Safe to repeat after any failure.',
  })
  @ApiResponse({
    status: 202,
    description: 'Upload completed, video queued for processing',
    type: CompleteUploadResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Parts are missing, or the video is not receiving an upload',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 410,
    description: 'The upload has expired',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 422,
    description: 'The uploaded size differs from the declared size',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 503,
    description: 'The processing queue is unavailable, try again',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<CompleteUploadResponseDto> {
    return this.videoUploadsService.complete(user.sub, publicId);
  }

  @Get(':publicId')
  @OptionalAuth()
  @ThrottleVideosByIp()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get a video by its unique URL',
    description:
      'Ready videos are public. In any other status only the owner finds the video, so the access token is optional.',
  })
  @ApiResponse({
    status: 200,
    description: 'Video status and metadata',
    type: VideoResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'An access token was sent, but it is invalid or expired',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found, or not ready and owned by another user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async findOne(
    @Param('publicId') publicId: string,
    @CurrentUser() user?: JwtPayload,
  ): Promise<VideoResponseDto> {
    return this.videosService.getDetails(publicId, user?.sub);
  }

  @Get(':publicId/stream')
  @Public()
  @Redirect()
  @ThrottleVideosByIp()
  @ApiOperation({
    summary: 'Stream a ready video',
    description:
      'Redirects to a signed storage URL, valid for 6 hours, that answers Range requests with 206.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the video file',
    headers: { Location: { schema: { type: 'string' } } },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async stream(
    @Param('publicId') publicId: string,
  ): Promise<HttpRedirectResponse> {
    const url = await this.videosService.getStreamUrl(publicId);
    return { url, statusCode: HttpStatus.FOUND };
  }

  @Get(':publicId/download')
  @Public()
  @Redirect()
  @ThrottleVideosByIp()
  @ApiOperation({
    summary: 'Download a ready video',
    description:
      'Redirects to a signed storage URL, valid for 1 hour, that sends the original file as an attachment named after the title.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the file as an attachment',
    headers: { Location: { schema: { type: 'string' } } },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async download(
    @Param('publicId') publicId: string,
  ): Promise<HttpRedirectResponse> {
    const url = await this.videosService.getDownloadUrl(publicId);
    return { url, statusCode: HttpStatus.FOUND };
  }
}
