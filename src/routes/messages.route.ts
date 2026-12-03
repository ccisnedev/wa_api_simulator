import { Router } from 'express';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { createAuthTokenMiddleware } from '../middleware/auth-token.js';
import { resolveTemplate, findTemplate } from '../templates/templates.js';
import type { SimulatorState } from '../state/simulator-state.js';
import {
  MetaError,
  invalidParam,
  invalidParamValue,
  missingParam,
  sendMetaError,
  unknownObject,
} from '../meta/errors.js';
import { normalizePhoneNumber } from '../meta/phone.js';

/**
 * Abstraction over Baileys' sendMessage — allows testing without a real WhatsApp connection.
 * In production, this calls sock.sendMessage(jid, { text }).
 */
export interface MessageSender {
  sendTextMessage(phoneNumber: string, text: string): Promise<void>;
}

export interface MessagesRouterDeps {
  accessToken: string;
  /** Business phone number id; requests to any other id get Graph's "unknown object" error. */
  phoneNumberId: string;
  state: SimulatorState;
  sender: MessageSender;
}

/** Generates a simulator message ID in Meta's wamid format. */
function generateWamid(): string {
  return `wamid.sim_${randomUUID()}`;
}

function isSessionUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  return /session not connected|connection closed|stream errored/i.test(
    error.message,
  );
}

/** wa_api-specific: the bridge session is down. Meta-shaped (131000) but retryable (503). */
export function sessionUnavailableError(): MetaError {
  return new MetaError({
    code: 131000,
    httpStatus: 503,
    details: 'WhatsApp session not connected. Reconnect the wa_api session via /dashboard before retrying.',
  });
}

function dispatchFailureError(): MetaError {
  return new MetaError({ code: 131000, httpStatus: 500, details: 'Failed to dispatch WhatsApp message.' });
}

async function dispatchMessage(sender: MessageSender, phoneNumber: string, text: string): Promise<void> {
  try {
    await sender.sendTextMessage(phoneNumber, text);
  } catch (error) {
    throw isSessionUnavailable(error) ? sessionUnavailableError() : dispatchFailureError();
  }
}

function sendAccepted(res: Response, input: string, waId: string): void {
  res.json({
    messaging_product: 'whatsapp',
    contacts: [{ input, wa_id: waId }],
    messages: [{ id: generateWamid() }],
  });
}

/**
 * POST /{phone-number-id}/messages — Cloud API send endpoint.
 *
 * Validates the common envelope like Meta (`messaging_product`, `to`, `recipient_type`, `type`)
 * and answers with Graph-shaped errors. Message types are handled below.
 */
export function createMessagesRouter(deps: MessagesRouterDeps): Router {
  const { accessToken, phoneNumberId, state, sender } = deps;
  const router = Router();
  const authMiddleware = createAuthTokenMiddleware(accessToken);

  router.post('/:phoneNumberId/messages', authMiddleware, async (req: Request, res: Response) => {
    try {
      if (req.params['phoneNumberId'] !== phoneNumberId) {
        throw unknownObject('post', String(req.params['phoneNumberId']));
      }

      const body = (req.body ?? {}) as Record<string, any>;
      if (body['messaging_product'] === undefined) throw missingParam('messaging_product');
      if (body['messaging_product'] !== 'whatsapp') {
        throw invalidParam('Param messaging_product must be whatsapp.');
      }
      if (body['recipient_type'] !== undefined && body['recipient_type'] !== 'individual') {
        throw invalidParamValue('wa_api only supports recipient_type "individual".');
      }
      if (body['to'] === undefined || body['to'] === '') throw missingParam('to');
      const waId = normalizePhoneNumber(body['to']);
      if (!waId) throw invalidParamValue(`Invalid recipient phone number: ${String(body['to'])}`);

      const type = body['type'] ?? 'text';

      // ── Text message ──
      if (type === 'text') {
        const text = body['text'];
        if (typeof text?.body !== 'string' || text.body.length === 0) throw missingParam('text[body]');
        if (!state.isWithin24hWindow(waId)) {
          throw new MetaError({
            code: 131047,
            details: 'Message failed to send because more than 24 hours have passed since the customer last replied to this number.',
          });
        }
        await dispatchMessage(sender, waId, text.body);
        sendAccepted(res, String(body['to']), waId);
        return;
      }

      // ── Template message ──
      if (type === 'template') {
        const template = body['template'];
        if (!template?.name) throw missingParam('template[name]');
        const found = findTemplate(template.name);
        if (!found) {
          throw new MetaError({
            code: 132001,
            details: `template name (${template.name}) does not exist in ${template.language?.code ?? 'the requested language'}`,
          });
        }

        const bodyComponent = template.components?.find((c: any) => c.type === 'body');
        const params = bodyComponent?.parameters?.map((p: any) => p.text) ?? [];

        const resolvedText = resolveTemplate(template.name, params);
        await dispatchMessage(sender, waId, resolvedText);
        sendAccepted(res, String(body['to']), waId);
        return;
      }

      throw new MetaError({ code: 131051, details: `Unsupported message type: ${String(type)}` });
    } catch (error) {
      if (error instanceof MetaError) {
        sendMetaError(res, error);
        return;
      }
      sendMetaError(res, dispatchFailureError());
    }
  });

  return router;
}
