// Runs after dotenv/config in every Jest suite.

// Keeps test jobs away from a worker running against the same Redis.
process.env.QUEUE_PREFIX = 'streamtube-test';

// Tests run inside the Docker network, where the public host is unreachable.
process.env.STORAGE_PUBLIC_ENDPOINT =
  process.env.STORAGE_ENDPOINT || 'http://minio:9000';
