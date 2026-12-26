import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  InvalidPartNumberException,
  ProcessingUnavailableException,
  UploadExpiredException,
  UploadIncompleteException,
  UploadNotInProgressException,
  UploadSizeMismatchException,
  VideoNotFoundException,
} from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import { VideoProcessingProducer } from './video-processing.producer';
import { VideoUploadsService } from './video-uploads.service';
import { VideosRepository } from './videos.repository';

const uniqueViolation = (column: string) =>
  new QueryFailedError('INSERT', [], {
    code: '23505',
    detail: `Key (${column})=(x) already exists.`,
  } as unknown as Error);

const PART_SIZE = 64 * 1024 * 1024;

const makeVideo = (overrides: object = {}) => ({
  id: 'video-1',
  public_id: 'publicId-01',
  status: 'draft',
  size_bytes: PART_SIZE + 10,
  storage_key: 'videos/video-1/original',
  upload_id: 'upload-1',
  channel: { user_id: 'user-1' },
  ...overrides,
});

describe('VideoUploadsService', () => {
  const repository = {
    insertDraft: jest.fn(),
    findByPublicId: jest.fn(),
    transition: jest.fn(),
  };
  const channels = { findByUserId: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    listParts: jest.fn(),
    getObjectSize: jest.fn(),
    signPartUrl: jest.fn(),
    completeMultipartUpload: jest.fn(),
    deleteObject: jest.fn(),
  };
  const producer = { enqueue: jest.fn() };
  let service: VideoUploadsService;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VideoUploadsService,
        { provide: VideosRepository, useValue: repository },
        { provide: ChannelsService, useValue: channels },
        { provide: StorageService, useValue: storage },
        { provide: VideoProcessingProducer, useValue: producer },
      ],
    }).compile();
    service = module.get(VideoUploadsService);
  });

  describe('start', () => {
    const dto: CreateVideoDto = {
      file_name: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
    };

    beforeEach(() => {
      channels.findByUserId.mockResolvedValue({ id: 'channel-1' });
      storage.createMultipartUpload.mockResolvedValue('upload-1');
    });

    it('should try another public_id when it collides', async () => {
      repository.insertDraft.mockRejectedValueOnce(
        uniqueViolation('public_id'),
      );

      const result = await service.start('user-1', dto);

      const [[first], [second]] = repository.insertDraft.mock.calls as [
        [{ public_id: string }],
        [{ public_id: string }],
      ];
      expect(second.public_id).not.toBe(first.public_id);
      expect(result.public_id).toBe(second.public_id);
      expect(storage.abortMultipartUpload).not.toHaveBeenCalled();
    });

    it('should abort the upload when the draft cannot be saved', async () => {
      const failure = new Error('database is down');
      repository.insertDraft.mockRejectedValue(failure);

      await expect(service.start('user-1', dto)).rejects.toBe(failure);

      expect(repository.insertDraft).toHaveBeenCalledTimes(1);
      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/original$/),
        'upload-1',
      );
    });

    it('should report the original failure even if aborting also fails', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const failure = new Error('database is down');
      repository.insertDraft.mockRejectedValue(failure);
      storage.abortMultipartUpload.mockRejectedValue(new Error('storage'));

      await expect(service.start('user-1', dto)).rejects.toBe(failure);
    });

    it('should give up after repeated collisions', async () => {
      repository.insertDraft.mockRejectedValue(uniqueViolation('public_id'));

      await expect(service.start('user-1', dto)).rejects.toBeInstanceOf(
        QueryFailedError,
      );
      expect(repository.insertDraft).toHaveBeenCalledTimes(5);
      expect(storage.abortMultipartUpload).toHaveBeenCalledTimes(1);
    });
  });

  describe('signParts', () => {
    it.each([
      ['does not exist', null],
      ['belongs to another user', makeVideo({ channel: { user_id: 'other' } })],
    ])('should not find a video that %s', async (_case, video) => {
      repository.findByPublicId.mockResolvedValue(video);

      await expect(service.signParts('user-1', 'id', [1])).rejects.toThrow(
        VideoNotFoundException,
      );
    });

    it.each(['processing', 'ready', 'error'])(
      'should refuse a video in %s',
      async (status) => {
        repository.findByPublicId.mockResolvedValue(makeVideo({ status }));

        await expect(service.signParts('user-1', 'id', [1])).rejects.toThrow(
          UploadNotInProgressException,
        );
      },
    );

    it('should accept the last part and refuse the one after it', async () => {
      repository.findByPublicId.mockResolvedValue(makeVideo());
      storage.listParts.mockResolvedValue([]);
      storage.signPartUrl.mockResolvedValue('http://signed');

      await expect(service.signParts('user-1', 'id', [2])).resolves.toEqual({
        expires_in: 3600,
        parts: [{ part_number: 2, url: 'http://signed' }],
      });
      await expect(service.signParts('user-1', 'id', [2, 3])).rejects.toThrow(
        InvalidPartNumberException,
      );
    });

    it.each([
      ['expired', null, UploadExpiredException],
      ['was already completed', PART_SIZE + 10, UploadNotInProgressException],
    ])('should tell when the upload %s', async (_case, size, expected) => {
      repository.findByPublicId.mockResolvedValue(makeVideo());
      storage.listParts.mockResolvedValue(null);
      storage.getObjectSize.mockResolvedValue(size);

      await expect(service.signParts('user-1', 'id', [1])).rejects.toThrow(
        expected,
      );
      expect(storage.signPartUrl).not.toHaveBeenCalled();
    });
  });

  describe('complete', () => {
    const allParts = [
      { partNumber: 1, etag: 'a', size: PART_SIZE },
      { partNumber: 2, etag: 'b', size: 10 },
    ];
    /** Status found on the first read and after the transition attempt. */
    const givenStatuses = (...statuses: string[]) => {
      for (const status of statuses) {
        repository.findByPublicId.mockResolvedValueOnce(makeVideo({ status }));
      }
    };

    it('should save processing before enqueueing', async () => {
      givenStatuses('draft', 'processing');
      storage.listParts.mockResolvedValue(allParts);
      storage.completeMultipartUpload.mockResolvedValue(true);
      repository.transition.mockResolvedValue(true);

      await expect(service.complete('user-1', 'id')).resolves.toEqual({
        public_id: 'publicId-01',
        status: 'processing',
      });
      expect(repository.transition).toHaveBeenCalledWith(
        'video-1',
        'draft',
        'processing',
      );
      expect(producer.enqueue).toHaveBeenCalledWith('video-1');
      expect(repository.transition.mock.invocationCallOrder[0]).toBeLessThan(
        producer.enqueue.mock.invocationCallOrder[0],
      );
    });

    it('should enqueue again when already processing', async () => {
      givenStatuses('processing');

      await service.complete('user-1', 'id');

      expect(producer.enqueue).toHaveBeenCalledWith('video-1');
      expect(storage.listParts).not.toHaveBeenCalled();
    });

    it('should only report the status of a ready video', async () => {
      givenStatuses('ready');

      await expect(service.complete('user-1', 'id')).resolves.toMatchObject({
        status: 'ready',
      });
      expect(producer.enqueue).not.toHaveBeenCalled();
    });

    it('should refuse a video in error', async () => {
      givenStatuses('error');

      await expect(service.complete('user-1', 'id')).rejects.toThrow(
        UploadNotInProgressException,
      );
    });

    it('should not find a video of another user', async () => {
      repository.findByPublicId.mockResolvedValue(
        makeVideo({ channel: { user_id: 'other' } }),
      );

      await expect(service.complete('user-1', 'id')).rejects.toThrow(
        VideoNotFoundException,
      );
    });

    it.each([
      ['first', [allParts[1]]],
      ['last', [allParts[0]]],
    ])('should ask for the missing %s part', async (_name, parts) => {
      givenStatuses('draft');
      storage.listParts.mockResolvedValue(parts);

      await expect(service.complete('user-1', 'id')).rejects.toThrow(
        UploadIncompleteException,
      );
      expect(repository.transition).not.toHaveBeenCalled();
    });

    it('should discard the data when the size differs', async () => {
      givenStatuses('draft');
      storage.listParts.mockResolvedValue([
        allParts[0],
        { ...allParts[1], size: 11 },
      ]);
      repository.transition.mockResolvedValue(true);

      await expect(service.complete('user-1', 'id')).rejects.toThrow(
        UploadSizeMismatchException,
      );
      expect(repository.transition).toHaveBeenCalledWith(
        'video-1',
        'draft',
        'error',
        { error_reason: 'UPLOAD_SIZE_MISMATCH' },
      );
      expect(storage.abortMultipartUpload).toHaveBeenCalled();
      expect(storage.deleteObject).toHaveBeenCalled();
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
    });

    it('should not delete anything when another call won the race', async () => {
      givenStatuses('draft', 'processing');
      storage.listParts.mockResolvedValue(null);
      storage.getObjectSize.mockResolvedValue(1);
      repository.transition.mockResolvedValue(false);

      await expect(service.complete('user-1', 'id')).resolves.toMatchObject({
        status: 'processing',
      });
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });

    it('should continue when the storage had already completed the file', async () => {
      givenStatuses('draft', 'processing');
      storage.listParts.mockResolvedValue(null);
      storage.getObjectSize.mockResolvedValue(PART_SIZE + 10);
      repository.transition.mockResolvedValue(true);

      await expect(service.complete('user-1', 'id')).resolves.toMatchObject({
        status: 'processing',
      });
    });

    it('should report an expired upload and keep the draft', async () => {
      givenStatuses('draft');
      storage.listParts.mockResolvedValue(null);
      storage.getObjectSize.mockResolvedValue(null);

      await expect(service.complete('user-1', 'id')).rejects.toThrow(
        UploadExpiredException,
      );
      expect(repository.transition).not.toHaveBeenCalled();
    });

    it('should keep processing when the queue is unavailable', async () => {
      givenStatuses('processing');
      producer.enqueue.mockRejectedValue(new ProcessingUnavailableException());

      await expect(service.complete('user-1', 'id')).rejects.toThrow(
        ProcessingUnavailableException,
      );
      expect(repository.transition).not.toHaveBeenCalled();
    });
  });
});
