import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsersModule } from '../users/users.module';
import { Video } from './entities/video.entity';
import { VideosRepository } from './videos.repository';

/** Video persistence shared by the API and the worker. */
@Module({
  // UsersModule registers User and Channel, which Video relates to.
  imports: [TypeOrmModule.forFeature([Video]), UsersModule],
  providers: [VideosRepository],
  exports: [VideosRepository],
})
export class VideosPersistenceModule {}
