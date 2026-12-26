import { Module } from '@nestjs/common';
import { createRootImports } from './config/root-imports';
import { VideoProcessingModule } from './videos/processing/video-processing.module';

/** Root of the worker process, which consumes jobs and serves no HTTP. */
@Module({
  imports: [...createRootImports(), VideoProcessingModule],
})
export class WorkerModule {}
