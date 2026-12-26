import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { StorageModule } from '../storage/storage.module';
import { VideoProcessingProducerModule } from './video-processing-producer.module';
import { VideoUploadsService } from './video-uploads.service';
import { VideosPersistenceModule } from './videos-persistence.module';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [
    ChannelsModule,
    StorageModule,
    VideoProcessingProducerModule,
    VideosPersistenceModule,
  ],
  controllers: [VideosController],
  providers: [VideosService, VideoUploadsService],
})
export class VideosModule {}
