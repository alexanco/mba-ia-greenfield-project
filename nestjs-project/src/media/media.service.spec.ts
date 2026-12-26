import { execFile } from 'node:child_process';
import { InvalidMediaError, MediaUnavailableError } from './media.errors';
import { MediaService } from './media.service';

jest.mock('node:child_process', () => ({ execFile: jest.fn() }));

type Callback = (error: Error | null, stdout: Buffer, stderr: Buffer) => void;
const execFileMock = execFile as unknown as jest.Mock;

const givenResult = (
  stdout: string,
  stderr = '',
  error: object | null = null,
) =>
  execFileMock.mockImplementation(
    (_cmd: string, _args: string[], _opts: object, callback: Callback) =>
      callback(
        error && Object.assign(new Error('failed'), error),
        Buffer.from(stdout),
        Buffer.from(stderr),
      ),
  );

const video = {
  codec_type: 'video',
  codec_name: 'h264',
  width: 640,
  height: 360,
};
const givenProbe = (format: object, streams: object[]) =>
  givenResult(JSON.stringify({ format, streams }));

const MOV = { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '5.5' };
const MATROSKA = { format_name: 'matroska,webm', duration: '5.5' };

describe('MediaService', () => {
  const service = new MediaService();

  beforeEach(() => execFileMock.mockReset());

  describe('probe', () => {
    it('should read the metadata', async () => {
      givenProbe(MOV, [video, { codec_type: 'audio', codec_name: 'aac' }]);

      await expect(service.probe('http://x', 'video/mp4')).resolves.toEqual({
        durationSeconds: 5.5,
        width: 640,
        height: 360,
        videoCodec: 'h264',
        audioCodec: 'aac',
      });
    });

    it.each([[undefined], ['N/A'], ['0.000']])(
      'should return a null duration for %p',
      async (duration) => {
        givenProbe({ ...MOV, duration }, [video]);

        await expect(
          service.probe('http://x', 'video/mp4'),
        ).resolves.toMatchObject({ durationSeconds: null, audioCodec: null });
      },
    );

    it.each([
      ['video/mp4', MOV, 'h264'],
      ['video/quicktime', MOV, 'hevc'],
      ['video/webm', MATROSKA, 'vp8'],
      ['video/webm', MATROSKA, 'vp9'],
      ['video/webm', MATROSKA, 'av1'],
    ])('should accept %s from %p with %s', async (type, format, codec) => {
      givenProbe(format, [{ ...video, codec_name: codec }]);
      await expect(service.probe('http://x', type)).resolves.toBeDefined();
    });

    it.each([
      ['video/webm', MATROSKA, 'h264'],
      ['video/webm', MOV, 'vp9'],
      ['video/mp4', MATROSKA, 'vp9'],
    ])('should refuse %s from %p with %s', async (type, format, codec) => {
      givenProbe(format, [{ ...video, codec_name: codec }]);
      await expect(service.probe('http://x', type)).rejects.toMatchObject({
        reason: 'UNSUPPORTED_FORMAT',
      });
    });

    it('should not take cover art for a video stream', async () => {
      givenProbe(MOV, [
        { ...video, codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
        { codec_type: 'audio', codec_name: 'aac' },
      ]);
      await expect(
        service.probe('http://x', 'video/mp4'),
      ).rejects.toMatchObject({ reason: 'INVALID_MEDIA' });
    });
  });

  describe('extractThumbnail', () => {
    it.each([
      [50, '5.000'],
      [null, '0.000'],
    ])('with duration %p should seek to %s', async (duration, position) => {
      givenResult('jpeg');
      await service.extractThumbnail('http://x', duration);

      const [[, args]] = execFileMock.mock.calls as [[string, string[]]];
      expect(args[args.indexOf('-ss') + 1]).toBe(position);
    });

    it('should refuse a video without any decodable frame', async () => {
      givenResult('');
      await expect(
        service.extractThumbnail('http://x', 5),
      ).rejects.toMatchObject({ reason: 'INVALID_MEDIA' });
    });
  });

  describe('failures', () => {
    it.each([
      [
        'UNSUPPORTED_FORMAT',
        "[hls @ 0x5] Format not on whitelist 'mov,matroska'",
      ],
      [
        'INVALID_MEDIA',
        'moov atom not found\nInvalid data found when processing input',
      ],
    ])('should be permanent, as %s, for %p', async (reason, stderr) => {
      givenResult('', stderr, { code: 1 });
      const failure = service.probe('http://x', 'video/mp4');

      await expect(failure).rejects.toBeInstanceOf(InvalidMediaError);
      await expect(failure).rejects.toMatchObject({ reason });
    });

    it.each([
      ['Connection refused', { code: 1 }],
      ['http://x: Server returned 5XX Server Error reply', { code: 1 }],
      ['Failed to resolve hostname minio', { code: 1 }],
      [
        'Stream ends prematurely at 10\nInvalid data found when processing input',
        { code: 1 },
      ],
      ['Invalid data found when processing input', { killed: true }],
      ['something unknown', { code: 1 }],
    ])('should be transient for %p with %p', async (stderr, error) => {
      givenResult('', stderr, error);
      await expect(
        service.probe('http://x', 'video/mp4'),
      ).rejects.toBeInstanceOf(MediaUnavailableError);
    });

    it('should not leak the signed URL', async () => {
      givenResult(
        '',
        'http://minio/a?X-Amz-Signature=secret: Server returned 403',
        {
          code: 1,
        },
      );
      await expect(service.probe('http://x', 'video/mp4')).rejects.toThrow(
        /^(?!.*secret).*<url>/,
      );
    });
  });
});
