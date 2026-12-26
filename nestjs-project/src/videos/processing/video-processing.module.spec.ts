import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import queueConfig from '../../config/queue.config';
import storageConfig from '../../config/storage.config';
import { createTestDataSource } from '../../test/create-test-data-source';
import { ALL_ENTITIES } from '../../test/video-fixtures';
import { VideoProcessingConsumer } from './video-processing.consumer';
import { VideoProcessingModule } from './video-processing.module';

describe('VideoProcessingModule', () => {
  it('should compile and provide VideoProcessingConsumer', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, storageConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideoProcessingModule,
      ],
    }).compile();

    expect(module.get(VideoProcessingConsumer)).toBeInstanceOf(
      VideoProcessingConsumer,
    );
    await module.close();
  }, 30000);
});
