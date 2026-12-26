import { Test } from '@nestjs/testing';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import { VideosRepository } from './videos.repository';
import { VideosService } from './videos.service';

const makeVideo = (overrides: object = {}) => ({
  id: 'internal-id',
  public_id: 'publicId-01',
  title: 'aula',
  status: 'ready',
  error_reason: null,
  content_type: 'video/mp4',
  upload_id: 'upload-1',
  storage_key: 'videos/internal-id/original',
  thumbnail_key: 'videos/internal-id/thumbnail.jpg',
  channel: { user_id: 'owner' },
  ...overrides,
});

describe('VideosService', () => {
  const repository = { findByPublicId: jest.fn() };
  const storage = { signPublicReadUrl: jest.fn() };
  let service: VideosService;

  beforeEach(async () => {
    jest.resetAllMocks();
    storage.signPublicReadUrl.mockResolvedValue('http://signed');
    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: VideosRepository, useValue: repository },
        { provide: StorageService, useValue: storage },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  describe('getDetails', () => {
    it.each([undefined, 'other'])(
      'should show a ready video to viewer %p without owner fields',
      async (viewer) => {
        repository.findByPublicId.mockResolvedValue(makeVideo());

        const details = await service.getDetails('publicId-01', viewer);

        expect(details).toMatchObject({
          status: 'ready',
          thumbnail_url: 'http://signed',
        });
        for (const key of [
          'error_reason',
          'id',
          'upload_id',
          'storage_key',
          'thumbnail_key',
        ]) {
          expect(details).not.toHaveProperty(key);
        }
        expect(storage.signPublicReadUrl).toHaveBeenCalledWith(
          'videos/internal-id/thumbnail.jpg',
          { expiresIn: 3600 },
        );
      },
    );

    describe.each(['draft', 'processing', 'error'])('in %s', (status) => {
      beforeEach(() =>
        repository.findByPublicId.mockResolvedValue(
          makeVideo({
            status,
            thumbnail_key: null,
            error_reason: 'INVALID_MEDIA',
          }),
        ),
      );

      it('should show the video and its error reason to the owner', async () => {
        await expect(
          service.getDetails('publicId-01', 'owner'),
        ).resolves.toMatchObject({
          status,
          thumbnail_url: null,
          error_reason: 'INVALID_MEDIA',
        });
      });

      it.each([undefined, 'other'])(
        'should hide the video from viewer %p',
        async (viewer) => {
          await expect(
            service.getDetails('publicId-01', viewer),
          ).rejects.toThrow(VideoNotFoundException);
        },
      );
    });

    it('should not find a video that does not exist', async () => {
      repository.findByPublicId.mockResolvedValue(null);
      await expect(service.getDetails('missing', 'owner')).rejects.toThrow(
        VideoNotFoundException,
      );
    });
  });

  describe('getStreamUrl', () => {
    it('should sign the original file for 6 hours', async () => {
      repository.findByPublicId.mockResolvedValue(makeVideo());

      await expect(service.getStreamUrl('publicId-01')).resolves.toBe(
        'http://signed',
      );
      expect(storage.signPublicReadUrl).toHaveBeenCalledWith(
        'videos/internal-id/original',
        { expiresIn: 21600, contentType: 'video/mp4' },
      );
    });

    it.each(['draft', 'processing', 'error'])(
      'should not find a video in %s',
      async (status) => {
        repository.findByPublicId.mockResolvedValue(makeVideo({ status }));
        await expect(service.getStreamUrl('publicId-01')).rejects.toThrow(
          VideoNotFoundException,
        );
      },
    );

    it('should not find a video that does not exist', async () => {
      repository.findByPublicId.mockResolvedValue(null);
      await expect(service.getStreamUrl('missing')).rejects.toThrow(
        VideoNotFoundException,
      );
    });
  });

  describe('getDownloadUrl', () => {
    const dispositionOf = async (overrides: object) => {
      repository.findByPublicId.mockResolvedValue(makeVideo(overrides));
      await service.getDownloadUrl('publicId-01');
      const [[, options]] = storage.signPublicReadUrl.mock.calls as [
        [string, { contentDisposition: string }],
      ];
      return options.contentDisposition;
    };

    it('should sign the original file for 1 hour', async () => {
      await dispositionOf({});

      expect(storage.signPublicReadUrl).toHaveBeenCalledWith(
        'videos/internal-id/original',
        {
          expiresIn: 3600,
          contentType: 'video/mp4',
          contentDisposition: `attachment; filename="aula.mp4"; filename*=UTF-8''aula.mp4`,
        },
      );
    });

    it.each([
      ['video/webm', 'aula.webm'],
      ['video/quicktime', 'aula.mov'],
    ])('should name a %s file %s', async (content_type, name) => {
      await expect(dispositionOf({ content_type })).resolves.toContain(
        `filename="${name}"`,
      );
    });

    it.each([
      ['Introdução', 'Introdu__o.mp4', 'Introdu%C3%A7%C3%A3o.mp4'],
      ['a "b" (c)', 'a _b_ (c).mp4', 'a%20%22b%22%20%28c%29.mp4'],
      [
        'a\r\nX-Injected: 1',
        'a  X-Injected: 1.mp4',
        'a%20%20X-Injected%3A%201.mp4',
      ],
      [
        '../../etc/passwd',
        '.. .. etc passwd.mp4',
        '..%20..%20etc%20passwd.mp4',
      ],
      ['\n', 'video.mp4', 'video.mp4'],
    ])('should make the title %j safe', async (title, fallback, encoded) => {
      await expect(dispositionOf({ title })).resolves.toBe(
        `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`,
      );
    });

    it.each(['draft', 'processing', 'error'])(
      'should not find a video in %s',
      async (status) => {
        repository.findByPublicId.mockResolvedValue(makeVideo({ status }));
        await expect(service.getDownloadUrl('publicId-01')).rejects.toThrow(
          VideoNotFoundException,
        );
      },
    );
  });
});
