import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const INTERNAL_ENDPOINT = process.env.STORAGE_ENDPOINT ?? 'http://minio:9000';
const PUBLIC_ENDPOINT = 'http://public.example:9000';
const MIN_PART_SIZE = 5 * 1024 * 1024;

async function createStorage(publicEndpoint?: string): Promise<TestingModule> {
  const previous = process.env.STORAGE_PUBLIC_ENDPOINT;
  if (publicEndpoint) process.env.STORAGE_PUBLIC_ENDPOINT = publicEndpoint;
  try {
    return await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    }).compile();
  } finally {
    process.env.STORAGE_PUBLIC_ENDPOINT = previous;
  }
}

describe('StorageService (integration)', () => {
  let module: TestingModule;
  let storage: StorageService;
  let key: string;

  beforeAll(async () => {
    module = await createStorage();
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(() => {
    key = `tests/${randomUUID()}`;
  });

  afterEach(async () => {
    await storage.deleteObject(key);
  });

  async function putPart(uploadId: string, partNumber: number, body: Buffer) {
    const url = await storage.signPartUrl(key, uploadId, partNumber, 60);
    return fetch(url, { method: 'PUT', body: new Uint8Array(body) });
  }

  describe('multipart upload', () => {
    it('should build the object from parts sent to the signed URLs', async () => {
      const first = randomBytes(MIN_PART_SIZE);
      const second = randomBytes(1000);
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      const responses = [
        await putPart(uploadId, 1, first),
        await putPart(uploadId, 2, second),
      ];
      expect(responses.map((r) => r.status)).toEqual([200, 200]);
      expect(responses[0].headers.get('etag')).toBeTruthy();

      const parts = await storage.listParts(key, uploadId);
      expect(parts?.map((p) => [p.partNumber, p.size])).toEqual([
        [1, MIN_PART_SIZE],
        [2, 1000],
      ]);

      await expect(
        storage.completeMultipartUpload(key, uploadId, parts!),
      ).resolves.toBe(true);
      await expect(storage.getObjectSize(key)).resolves.toBe(
        MIN_PART_SIZE + 1000,
      );
    });

    it('should list no parts for a new upload', async () => {
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      await expect(storage.listParts(key, uploadId)).resolves.toEqual([]);
      await storage.abortMultipartUpload(key, uploadId);
    });

    it('should report an upload that no longer exists', async () => {
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      await storage.abortMultipartUpload(key, uploadId);

      await expect(storage.listParts(key, uploadId)).resolves.toBeNull();
      await expect(
        storage.completeMultipartUpload(key, uploadId, [
          { partNumber: 1, etag: '"x"', size: 1 },
        ]),
      ).resolves.toBe(false);
      await expect(
        storage.abortMultipartUpload(key, uploadId),
      ).resolves.toBeUndefined();
    });
  });

  describe('objects', () => {
    it('should return null as the size of a missing object', async () => {
      await expect(storage.getObjectSize(key)).resolves.toBeNull();
    });

    it('should delete an object', async () => {
      await storage.putObject(key, Buffer.from('abc'), 'text/plain');
      await expect(storage.getObjectSize(key)).resolves.toBe(3);

      await storage.deleteObject(key);
      await expect(storage.getObjectSize(key)).resolves.toBeNull();
    });
  });

  describe('signed read URLs', () => {
    const content = randomBytes(5000);

    beforeEach(async () => {
      await storage.putObject(key, content, 'video/mp4');
    });

    it('should answer Range requests with 206', async () => {
      const url = await storage.signPublicReadUrl(key, { expiresIn: 60 });
      const res = await fetch(url, { headers: { Range: 'bytes=0-99' } });

      expect(res.status).toBe(206);
      expect(res.headers.get('content-range')).toBe('bytes 0-99/5000');
      expect(Buffer.from(await res.arrayBuffer())).toEqual(
        content.subarray(0, 100),
      );
    });

    it('should force a download with an accented file name', async () => {
      const contentDisposition = `attachment; filename="aula.mp4"; filename*=UTF-8''${encodeURIComponent('Introdução.mp4')}`;
      const url = await storage.signPublicReadUrl(key, {
        expiresIn: 60,
        contentDisposition,
        contentType: 'video/webm',
      });
      const res = await fetch(url);

      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toBe(contentDisposition);
      expect(res.headers.get('content-type')).toBe('video/webm');
    });

    it('should deny the same object without a signature', async () => {
      const url = new URL(
        await storage.signPublicReadUrl(key, { expiresIn: 60 }),
      );
      url.search = '';
      const res = await fetch(url);
      expect(res.status).toBe(403);
    });

    it('should use the public host for clients and the internal one for the worker', async () => {
      const other = await createStorage(PUBLIC_ENDPOINT);
      const service = other.get(StorageService);

      const urls = await Promise.all([
        service.signPublicReadUrl(key, { expiresIn: 60 }),
        service.signPartUrl(key, 'upload', 1, 60),
        service.signInternalReadUrl(key, 60),
      ]);
      await other.close();

      expect(urls.map((url) => new URL(url).origin)).toEqual([
        PUBLIC_ENDPOINT,
        PUBLIC_ENDPOINT,
        new URL(INTERNAL_ENDPOINT).origin,
      ]);
    });
  });
});
