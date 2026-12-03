import { Router } from 'express';
import type { Request, Response } from 'express';
import { createAuthTokenMiddleware } from '../middleware/auth-token.js';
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
import { decodeWamid, encodeWamid, newBaileysStyleId } from '../meta/wamid.js';
import { AsyncSendFailure, buildSendPlan, type MediaResolver, type SendPlan } from '../outbound/build-message.js';
import { isSessionUnavailable, type MessageGateway } from '../outbound/gateway.js';
import type { StatusTracker } from '../status/status-tracker.js';

export type { MessageGateway } from '../outbound/gateway.js';

export interface MessagesRouterDeps {
  accessToken: string;
  /** Business phone number id; requests to any other id get Graph's "unknown object" error. */
  phoneNumberId: string;
  state: SimulatorState;
  gateway: MessageGateway;
  statusTracker: StatusTracker;
  /** Resolves `{id}` / `{link}` media objects. Absent → media messages answer 131051. */
  resolveMedia?: MediaResolver;
}

/** wa_api-specific: the bridge session is down. Meta-shaped (131000) but retryable (503). */
export function sessionUnavailableError(): MetaError {
  return new MetaError({
    code: 131000,
    httpStatus: 503,
    details: 'WhatsApp session not connected. Reconnect the wa_api session via /dashboard before retrying.',
  });
}

function bridgeError(error: unknown): MetaError {
  if (error instanceof MetaError) return error;
  if (isSessionUnavailable(error)) return sessionUnavailableError();
  return new MetaError({
    code: 131000,
    httpStatus: 500,
    details: `Failed to dispatch WhatsApp message${error instanceof Error ? `: ${error.message}` : ''}.`,
  });
}

/** Fire-and-forget for webhook work that must not delay the HTTP response. */
function background(task: () => Promise<unknown>): void {
  try {
    task().catch(() => {});
  } catch {
    /* never let webhook bookkeeping break the HTTP response */
  }
}

/**
 * POST /{phone-number-id}/messages — Cloud API Messages endpoint.
 *
 * - Send: text, template, reaction, location, contacts, image/video/audio/document/sticker
 *   (when a media resolver is wired), with `context.message_id` for quoted replies.
 *   Answers `{ messaging_product, contacts: [{ input, wa_id }], messages: [{ id }] }` and later emits
 *   `statuses` webhooks (sent → delivered → read, or failed).
 * - Mark as read (+ typing indicator): `{ messaging_product, status: "read", message_id,
 *   typing_indicator?: { type: "text" } }` → `{ success: true }`.
 *
 * Like Meta, a free-form message outside the customer service window is accepted (200 + wamid)
 * and then reported as `failed` with error 131047 through the statuses webhook.
 */
export function createMessagesRouter(deps: MessagesRouterDeps): Router {
  const { accessToken, phoneNumberId, state, gateway, statusTracker } = deps;
  const router = Router();
  const authMiddleware = createAuthTokenMiddleware(accessToken);

  async function markAsRead(body: Record<string, any>, res: Response): Promise<void> {
    if (!body['message_id']) throw missingParam('message_id');
    const key = decodeWamid(body['message_id']);
    if (!key || key.fromMe) {
      throw invalidParamValue(`Invalid message_id: ${String(body['message_id'])}`);
    }
    const typing = body['typing_indicator'];
    if (typing !== undefined && typing?.type !== 'text') {
      throw invalidParam('Param typing_indicator[type] must be text.');
    }
    try {
      await gateway.markRead(key);
      if (typing) await gateway.sendTyping(key);
    } catch (error) {
      throw bridgeError(error);
    }
    res.json({ success: true });
  }

  async function send(body: Record<string, any>, res: Response): Promise<void> {
    if (body['recipient_type'] !== undefined && body['recipient_type'] !== 'individual') {
      throw invalidParamValue('wa_api only supports recipient_type "individual" (no Groups API).');
    }
    if (body['to'] === undefined || body['to'] === '') {
      if (body['recipient']) {
        throw invalidParamValue('wa_api does not support business-scoped user IDs (recipient); use to.');
      }
      throw missingParam('to');
    }
    const waId = normalizePhoneNumber(body['to']);
    if (!waId) throw invalidParamValue(`Invalid recipient phone number: ${String(body['to'])}`);

    const bizOpaque = typeof body['biz_opaque_callback_data'] === 'string' ? body['biz_opaque_callback_data'] : undefined;
    const isTemplate = body['type'] === 'template';

    const respond = (wamid: string) => {
      res.json({
        messaging_product: 'whatsapp',
        contacts: [{ input: String(body['to']), wa_id: waId }],
        messages: [isTemplate ? { id: wamid, message_status: 'accepted' } : { id: wamid }],
      });
    };

    /** Meta accepts the request and reports the failure asynchronously through the statuses webhook. */
    const acceptAndFail = (code: number, details: string) => {
      const wamid = encodeWamid({ remoteJid: `${waId}@s.whatsapp.net`, id: newBaileysStyleId(), fromMe: true });
      respond(wamid);
      background(() => statusTracker.reportFailed(wamid, waId, code, details, bizOpaque));
    };

    let plan: SendPlan;
    try {
      plan = await buildSendPlan(body, deps.resolveMedia ? { resolveMedia: deps.resolveMedia } : {});
    } catch (error) {
      if (error instanceof AsyncSendFailure) {
        acceptAndFail(error.code, error.details);
        return;
      }
      throw error;
    }

    if (plan.requiresWindow && !state.isWithin24hWindow(waId)) {
      acceptAndFail(
        131047,
        'Message failed to send because more than 24 hours have passed since the customer last replied to this number.',
      );
      return;
    }

    let sentKey;
    try {
      sentKey = await gateway.send(waId, plan.content, plan.quoted ? { quoted: plan.quoted } : undefined);
    } catch (error) {
      throw bridgeError(error);
    }
    const wamid = encodeWamid(sentKey);
    respond(wamid);
    background(() => statusTracker.registerSent(sentKey.id, wamid, waId, plan.category, bizOpaque));
  }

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

      if (body['status'] !== undefined) {
        if (body['status'] !== 'read') throw invalidParam('Param status must be read.');
        await markAsRead(body, res);
        return;
      }
      await send(body, res);
    } catch (error) {
      sendMetaError(res, bridgeError(error));
    }
  });

  return router;
}
