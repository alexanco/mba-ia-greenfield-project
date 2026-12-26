import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // On SIGTERM, BullMQ waits for the running job before the process exits.
  app.enableShutdownHooks();
  new Logger('Worker').log('Waiting for video processing jobs');
}
void bootstrap();
