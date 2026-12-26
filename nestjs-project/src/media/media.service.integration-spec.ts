import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  createAudioMp4,
  createH264Mkv,
  createLiveWebm,
  createMp4,
  createMpegTs,
  jpegSize,
} from '../test/media-fixtures';
import { MediaUnavailableError } from './media.errors';
import { MediaModule } from './media.module';
import { MediaService } from './media.service';

describe('MediaService (integration)', () => {
  let module: TestingModule;
  let media: MediaService;
  let storage: StorageService;
  let key: string;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        MediaModule,
        StorageModule,
      ],
    }).compile();
    media = module.get(MediaService);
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

  const store = async (content: Buffer) => {
    await storage.putObject(key, content, 'application/octet-stream');
    return storage.signInternalReadUrl(key, 60);
  };

  it('should read an H.264/AAC MP4 and limit its thumbnail to 1280 px', async () => {
    const url = await store(createMp4('1920x1080', 5));

    const metadata = await media.probe(url, 'video/mp4');
    expect(metadata).toMatchObject({
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      audioCodec: 'aac',
    });
    expect(metadata.durationSeconds).toBeCloseTo(5, 1);

    const image = await media.extractThumbnail(url, metadata.durationSeconds);
    expect(jpegSize(image)).toEqual({ width: 1280, height: 720 });
  }, 20000);

  it('should not enlarge the thumbnail of a small video', async () => {
    const url = await store(createMp4('320x240'));

    const image = await media.extractThumbnail(url, 1);
    expect(jpegSize(image)).toEqual({ width: 320, height: 240 });
  });

  it('should accept a VP8 WebM without duration', async () => {
    const url = await store(createLiveWebm());

    await expect(media.probe(url, 'video/webm')).resolves.toMatchObject({
      durationSeconds: null,
      videoCodec: 'vp8',
      audioCodec: null,
    });
    const image = await media.extractThumbnail(url, null);
    expect(jpegSize(image)).toEqual({ width: 320, height: 240 });
  });

  it.each([
    ['an H.264 MKV', 'video/webm', createH264Mkv, 'UNSUPPORTED_FORMAT'],
    [
      'a text file',
      'video/mp4',
      () => Buffer.alloc(5000, 'not a video '),
      'INVALID_MEDIA',
    ],
    ['an audio file', 'video/mp4', createAudioMp4, 'INVALID_MEDIA'],
    [
      'a truncated MP4',
      'video/mp4',
      () => createMp4().subarray(0, 5000),
      'INVALID_MEDIA',
    ],
  ])('should refuse %s declared as %s', async (_name, type, create, reason) => {
    const url = await store(create());
    await expect(media.probe(url, type)).rejects.toMatchObject({ reason });
  });

  it('should refuse a playlist that points to a readable local video', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hls-'));
    try {
      const segment = join(dir, 'secret.ts');
      writeFileSync(segment, createMpegTs());
      const url = await store(
        Buffer.from(
          `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nfile://${segment}\n#EXT-X-ENDLIST\n`,
        ),
      );

      await expect(media.probe(url, 'video/mp4')).rejects.toMatchObject({
        reason: 'UNSUPPORTED_FORMAT',
      });
      await expect(media.extractThumbnail(url, 1)).rejects.toMatchObject({
        reason: 'UNSUPPORTED_FORMAT',
      });
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('should treat an unreachable storage as transient', async () => {
    await expect(
      media.probe('http://127.0.0.1:1/video', 'video/mp4'),
    ).rejects.toBeInstanceOf(MediaUnavailableError);

    const missing = await storage.signInternalReadUrl('tests/missing', 60);
    await expect(media.probe(missing, 'video/mp4')).rejects.toBeInstanceOf(
      MediaUnavailableError,
    );
  });
});
