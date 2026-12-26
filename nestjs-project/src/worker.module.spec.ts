import { Test } from '@nestjs/testing';
import { VideoProcessingConsumer } from './videos/processing/video-processing.consumer';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  it('should compile and provide VideoProcessingConsumer', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();

    expect(
      module.get(VideoProcessingConsumer, { strict: false }),
    ).toBeInstanceOf(VideoProcessingConsumer);
    await module.close();
  }, 30000);
});
