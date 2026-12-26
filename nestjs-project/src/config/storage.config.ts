import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => ({
  // Used by the API and the worker, inside the Docker network.
  endpoint: process.env.STORAGE_ENDPOINT || 'http://minio:9000',
  // Used only to sign URLs that clients outside the network will open.
  publicEndpoint:
    process.env.STORAGE_PUBLIC_ENDPOINT || 'http://localhost:9000',
  region: process.env.STORAGE_REGION || 'us-east-1',
  bucket: process.env.STORAGE_BUCKET || 'streamtube',
  accessKey: process.env.STORAGE_ACCESS_KEY!,
  secretKey: process.env.STORAGE_SECRET_KEY!,
}));
