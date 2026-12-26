import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';

const VIDEO_ROUTE_LIMIT = { limit: 60, ttl: 60_000 } as const;

/**
 * For authenticated routes: requests relayed by the frontend server share one
 * IP, so each user has their own quota.
 */
export const ThrottleVideosByUser = () =>
  Throttle({
    default: {
      ...VIDEO_ROUTE_LIMIT,
      getTracker: (req) => (req as { user: JwtPayload }).user.sub,
    },
  });

/** For public routes. */
export const ThrottleVideosByIp = () =>
  Throttle({ default: { ...VIDEO_ROUTE_LIMIT } });
