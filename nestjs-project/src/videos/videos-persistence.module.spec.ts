import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createTestDataSource } from '../test/create-test-data-source';
import { ALL_ENTITIES } from '../test/video-fixtures';
import { VideosPersistenceModule } from './videos-persistence.module';
import { VideosRepository } from './videos.repository';

describe('VideosPersistenceModule', () => {
  it('should compile and provide VideosRepository', async () => {
    const module = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosPersistenceModule,
      ],
    }).compile();

    expect(module.get(VideosRepository)).toBeInstanceOf(VideosRepository);
    await module.close();
  }, 30000);
});
