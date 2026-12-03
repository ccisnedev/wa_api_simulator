import type { Request, Response, NextFunction } from 'express';

/** Matches a Graph API version path segment, e.g. `/v27.0/...`. */
const VERSION_PREFIX = /^\/v\d+\.\d+(?=\/|$|\?)/;

/**
 * Graph API paths carry a version prefix (`https://graph.facebook.com/v27.0/{phone-number-id}/messages`).
 * wa_api accepts any `/vNN.N/` prefix and routes the request as if it were unprefixed, so a client
 * only has to swap the base URL to move between wa_api and Meta. Unprefixed paths keep working.
 *
 * The version that was used is exposed as `res.locals.graphVersion` (undefined when unprefixed).
 */
export function graphVersionMiddleware(req: Request, res: Response, next: NextFunction): void {
  const match = req.url.match(VERSION_PREFIX);
  if (match) {
    res.locals['graphVersion'] = match[0].slice(1);
    req.url = req.url.slice(match[0].length) || '/';
  }
  next();
}
