import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import { QueueModule } from './queue.module';

describe('QueueModule', () => {
  it('should give registered queues the configured prefix', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueModule,
        BullModule.registerQueue({ name: 'compilation-test' }),
      ],
    }).compile();

    const queue = module.get<Queue>(getQueueToken('compilation-test'));
    expect(queue.opts.prefix).toBe('streamtube-test');

    await queue.waitUntilReady();
    await module.close();
  });
});
