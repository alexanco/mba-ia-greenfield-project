import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MediaModule } from '../../media/media.module';
import { VIDEO_PROCESSING_QUEUE } from '../../queue/queue.constants';
import { QueueModule } from '../../queue/queue.module';
import { StorageModule } from '../../storage/storage.module';
import { VideosPersistenceModule } from '../videos-persistence.module';
import { VideoProcessingConsumer } from './video-processing.consumer';
import { VideoProcessingService } from './video-processing.service';

/** Worker only: importing it in AppModule would make the API consume jobs. */
@Module({
  imports: [
    MediaModule,
    QueueModule,
    // Required even though nothing is enqueued here: without a registered
    // queue, @nestjs/bullmq silently skips creating the worker.
    BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE }),
    StorageModule,
    VideosPersistenceModule,
  ],
  providers: [VideoProcessingConsumer, VideoProcessingService],
  exports: [VideoProcessingService],
})
export class VideoProcessingModule {}
