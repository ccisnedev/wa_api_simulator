import { Router } from 'express';
import { TEMPLATES } from '../templates/templates.js';
import { createAuthTokenMiddleware } from '../middleware/auth-token.js';
import { sendMetaError, unknownObject } from '../meta/errors.js';

/**
 * GET /{waba-id}/message_templates — lists the templates wa_api knows, in Meta's shape
 * (`data[]` with name, parameter_format, components, language, status, category, id + `paging`).
 * Supports the `name`, `status`, `language` and `category` filters.
 */
export function createTemplatesRouter(accessToken: string, wabaId: string): Router {
  const router = Router();
  const authMiddleware = createAuthTokenMiddleware(accessToken);

  router.get('/:wabaId/message_templates', authMiddleware, (req, res) => {
    if (req.params.wabaId !== wabaId) {
      sendMetaError(res, unknownObject('get', String(req.params.wabaId)));
      return;
    }
    const { name, status, language, category } = req.query as Record<string, string | undefined>;

    let filtered = [...TEMPLATES];

    if (name) filtered = filtered.filter(t => t.name === name);
    if (status) filtered = filtered.filter(t => t.status === status);
    if (language) filtered = filtered.filter(t => t.language === language);
    if (category) filtered = filtered.filter(t => t.category === category);

    res.json({
      data: filtered.map(t => ({
        name: t.name,
        parameter_format: t.parameter_format ?? 'POSITIONAL',
        components: t.components,
        language: t.language,
        status: t.status,
        category: t.category,
        id: t.id,
      })),
      paging: { cursors: { before: 'MAZDZD', after: 'MjQZD' } },
    });
  });

  return router;
}
