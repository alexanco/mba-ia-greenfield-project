export type InvalidMediaReason = 'UNSUPPORTED_FORMAT' | 'INVALID_MEDIA';

/** The file itself is the problem: trying again gives the same result. */
export class InvalidMediaError extends Error {
  constructor(
    readonly reason: InvalidMediaReason,
    message: string,
  ) {
    super(message);
    this.name = InvalidMediaError.name;
  }
}

/** Network, storage or time limit: trying again may work. */
export class MediaUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = MediaUnavailableError.name;
  }
}
