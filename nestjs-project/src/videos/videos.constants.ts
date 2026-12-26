export const VIDEO_STATUS = {
  DRAFT: 'draft',
  PROCESSING: 'processing',
  READY: 'ready',
  ERROR: 'error',
} as const;
export type VideoStatus = (typeof VIDEO_STATUS)[keyof typeof VIDEO_STATUS];

export const VIDEO_ERROR_REASON = {
  UPLOAD_SIZE_MISMATCH: 'UPLOAD_SIZE_MISMATCH',
  UNSUPPORTED_FORMAT: 'UNSUPPORTED_FORMAT',
  INVALID_MEDIA: 'INVALID_MEDIA',
  PROCESSING_FAILED: 'PROCESSING_FAILED',
} as const;
export type VideoErrorReason =
  (typeof VIDEO_ERROR_REASON)[keyof typeof VIDEO_ERROR_REASON];

/** Accepted content types and the extension used when downloading each one. */
export const VIDEO_EXTENSION_BY_CONTENT_TYPE = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
} as const;
export type VideoContentType = keyof typeof VIDEO_EXTENSION_BY_CONTENT_TYPE;
export const VIDEO_CONTENT_TYPES = Object.keys(
  VIDEO_EXTENSION_BY_CONTENT_TYPE,
) as VideoContentType[];

const MIB = 1024 * 1024;

export const VIDEO_LIMITS = {
  MAX_SIZE_BYTES: 10 * 1024 * MIB,
  PART_SIZE_BYTES: 64 * MIB,
  MAX_PART_COUNT: 160,
  MAX_PART_URLS_PER_REQUEST: 20,
  MAX_TITLE_LENGTH: 255,
  MAX_FILE_NAME_LENGTH: 255,
} as const;
