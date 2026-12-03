import type { Request, Response, NextFunction } from 'express';
import { invalidAccessToken, sendMetaError } from '../meta/errors.js';

/** Extracts the access token the way Graph API does: `Authorization: Bearer` or `?access_token=`. */
export function extractAccessToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice('Bearer '.length).trim();
  }
  const queryToken = req.query?.['access_token'];
  return typeof queryToken === 'string' ? queryToken : undefined;
}

/**
 * Validates the access token against the configured ACCESS_TOKEN.
 * On failure answers like Graph API: HTTP 401 + OAuthException code 190.
 */
export function createAuthTokenMiddleware(expectedToken: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = extractAccessToken(req);
    if (!token || token !== expectedToken) {
      sendMetaError(res, invalidAccessToken());
      return;
    }
    next();
  };
}
