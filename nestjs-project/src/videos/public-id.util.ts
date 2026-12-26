import { randomBytes } from 'node:crypto';

/** 64 random bits as 11 URL-safe characters. */
export const generatePublicId = (): string =>
  randomBytes(8).toString('base64url');
