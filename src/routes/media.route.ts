import express, { Router } from 'express';
import type { Request, Response } from 'express';
import { createReadStream, existsSync } from 'node:fs';
import { createAuthTokenMiddleware } from '../middleware/auth-token.js';
import { MetaError, invalidParam, missingParam, sendMetaError, unknownObject } from '../meta/errors.js';
import {
  MEDIA_LIMITS,
  allSupportedMimeTypes,
  baseMimeType,
  mediaTypeForMime,
  type MediaService,
} from '../media/media-service.js';

export interface MediaRouterDeps {
  accessToken: string;
  phoneNumberId: string;
  media: MediaService;
  /** Public base URL for download links (default: scheme + host of the request). */
  publicBaseUrl?: string;
}

/** Largest accepted upload (documents: 100 MB) plus multipart overhead. */
const MAX_UPLOAD_BODY = '101mb';

function baseUrlOf(req: Request, configured?: string): string {
  return configured ?? `${req.protocol}://${req.get('host')}`;
}

/** Parses a multipart/form-data body with the platform's FormData parser (no extra dependency). */
async function parseMultipart(req: Request): Promise<FormData> {
  const contentType = req.headers['content-type'] ?? '';
  if (!/^multipart\/form-data/i.test(contentType) || !Buffer.isBuffer(req.body)) {
    throw invalidParam('Upload must be sent as multipart/form-data.');
  }
  try {
    return await new globalThis.Request('http://wa_api.local/upload', {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: new Uint8Array(req.body),
    }).formData();
  } catch {
    throw invalidParam('Malformed multipart/form-data body.');
  }
}

/**
 * Media endpoints of the Cloud API
 * (https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media):
 *
 * - POST   /{phone-number-id}/media   upload (multipart: file, type, messaging_product) → { id }
 * - GET    /{media-id}                → { messaging_product, url, mime_type, sha256, file_size, id }
 * - DELETE /{media-id}                → { success: true }
 * - GET    {url}                      binary download; needs the bearer token and expires after 5 min
 *                                     (404 otherwise, as Meta)
 */
export function createMediaRouter(deps: MediaRouterDeps): Router {
  const { media } = deps;
  const router = Router();
  const auth = createAuthTokenMiddleware(deps.accessToken);

  // Binary download — registered before the /:mediaId catch-all.
  router.get('/media/download/:mediaId', auth, (req: Request, res: Response) => {
    const mediaId = String(req.params['mediaId']);
    const entry = media.get(mediaId);
    if (!entry || !existsSync(entry.localPath) || !media.verifyDownload(mediaId, req.query['exp'], req.query['hash'])) {
      res.sendStatus(404);
      return;
    }
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Content-Length', entry.fileSize);
    const stream = createReadStream(entry.localPath);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });

  router.post(
    '/:phoneNumberId/media',
    auth,
    express.raw({ type: 'multipart/form-data', limit: MAX_UPLOAD_BODY }),
    async (req: Request, res: Response) => {
      try {
        if (req.params['phoneNumberId'] !== deps.phoneNumberId) {
          throw unknownObject('post', String(req.params['phoneNumberId']));
        }
        const form = await parseMultipart(req);
        const product = form.get('messaging_product');
        if (product === null) throw missingParam('messaging_product');
        if (product !== 'whatsapp') throw invalidParam('Param messaging_product must be whatsapp.');

        const file = form.get('file');
        if (file === null || typeof file === 'string') throw missingParam('file');

        const declaredType = form.get('type');
        const mimeType = baseMimeType(typeof declaredType === 'string' && declaredType ? declaredType : file.type);
        const mediaType = mediaTypeForMime(mimeType);
        if (!mediaType) {
          throw invalidParam(`Param file must be a file with one of the following types: ${allSupportedMimeTypes().join(', ')}. Received file of type '${mimeType}'.`);
        }
        const buffer = Buffer.from(await file.arrayBuffer());
        const maxBytes = MEDIA_LIMITS[mediaType].maxBytes;
        if (buffer.length > maxBytes) {
          throw invalidParam(`Param file is too large for ${mediaType}: ${buffer.length} bytes (max ${maxBytes}).`);
        }

        const fullType = typeof declaredType === 'string' && declaredType ? declaredType : (file.type || mimeType);
        const entry = media.store(buffer, fullType, 'uploaded', file.name || undefined);
        res.json({ id: entry.mediaId });
      } catch (error) {
        sendMetaError(res, error instanceof MetaError
          ? error
          : new MetaError({ code: 131053, httpStatus: 500, details: 'Media upload error.' }));
      }
    },
  );

  router.get('/:mediaId', auth, (req: Request, res: Response) => {
    const mediaId = String(req.params['mediaId']);
    const entry = media.get(mediaId);
    const phoneId = req.query['phone_number_id'];
    if (!entry || (phoneId !== undefined && phoneId !== deps.phoneNumberId)) {
      sendMetaError(res, unknownObject('get', mediaId));
      return;
    }
    res.json({
      messaging_product: 'whatsapp',
      url: media.downloadUrl(baseUrlOf(req, deps.publicBaseUrl), mediaId),
      mime_type: entry.mimeType,
      sha256: entry.sha256,
      file_size: entry.fileSize,
      id: entry.mediaId,
    });
  });

  router.delete('/:mediaId', auth, (req: Request, res: Response) => {
    const mediaId = String(req.params['mediaId']);
    const phoneId = req.query['phone_number_id'];
    if ((phoneId !== undefined && phoneId !== deps.phoneNumberId) || !media.delete(mediaId)) {
      sendMetaError(res, unknownObject('delete', mediaId));
      return;
    }
    res.json({ success: true });
  });

  return router;
}
