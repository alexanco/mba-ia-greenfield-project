import { S3Client } from '@aws-sdk/client-s3';
import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { INTERNAL_S3_CLIENT, PUBLIC_S3_CLIENT } from './storage.constants';
import { StorageService } from './storage.service';

function createClient(
  endpoint: string,
  config: ConfigType<typeof storageConfig>,
): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
    forcePathStyle: true,
    // The default adds checksum parameters that plain PUT clients cannot meet.
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
}

// The host is part of the signature, so each endpoint needs its own client.
@Module({
  providers: [
    {
      provide: INTERNAL_S3_CLIENT,
      inject: [storageConfig.KEY],
      useFactory: (config: ConfigType<typeof storageConfig>) =>
        createClient(config.endpoint, config),
    },
    {
      provide: PUBLIC_S3_CLIENT,
      inject: [storageConfig.KEY],
      useFactory: (config: ConfigType<typeof storageConfig>) =>
        createClient(config.publicEndpoint, config),
    },
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule {}
