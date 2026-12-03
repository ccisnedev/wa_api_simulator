import { webhookError } from '../meta/errors.js';
import { encodeWamid, type WaKey } from '../meta/wamid.js';
import {
  buildMessageWebhook,
  type BusinessMetadata,
  type WebhookMessage,
  type WebhookPayload,
} from '../webhooks/payloads.js';

/**
 * Baileys `WAMessage` → Cloud API `messages` webhook
 * (https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages).
 */

export type InboundMetadata = BusinessMetadata;

/** Baileys message kinds that carry downloadable media, and the Cloud API type they map to. */
export const MEDIA_KINDS = {
  imageMessage: 'image',
  videoMessage: 'video',
  ptvMessage: 'video',
  audioMessage: 'audio',
  documentMessage: 'document',
  stickerMessage: 'sticker',
} as const;
export type BaileysMediaKind = keyof typeof MEDIA_KINDS;

/** Result of downloading + registering inbound media (see the media layer). */
export type InboundMedia =
  | { ok: true; id: string; url: string; mimeType: string; sha256: string }
  | { ok: false; code: number; details: string };

export interface NormalizeContext {
  /** Resolved phone number (wa_id) of the sender. */
  from: string;
  /**
   * Maps a quoted/reacted Baileys message id to the wamid the client knows and to its author.
   * wa_api resolves its own outbound messages through the registry; anything else is encoded as an
   * incoming message of this chat.
   */
  resolveReference?: (key: WaKey) => { id: string; from: string };
  /** Media download result for media messages. */
  media?: InboundMedia;
}

/** Wrappers that carry the real content one level down. */
const WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'editedMessage',
  'deviceSentMessage',
] as const;

/** Keys that never represent user-visible content on their own. */
const METADATA_KEYS = new Set(['messageContextInfo', 'senderKeyDistributionMessage']);

/** Content that produces no webhook (protocol traffic, poll votes, pins, keep-in-chat...). */
const SILENT_KEYS = new Set([
  'protocolMessage',
  'pollUpdateMessage',
  'keepInChatMessage',
  'pinInChatMessage',
  'encReactionMessage',
  'callLogMesssage',
  'botInvokeMessage',
]);

export function unwrapMessage(message: Record<string, any> | null | undefined): Record<string, any> {
  let current = message ?? {};
  for (let depth = 0; depth < 5; depth++) {
    const wrapper = WRAPPERS.find(w => current[w]?.message);
    if (!wrapper) break;
    current = current[wrapper].message;
  }
  return current;
}

/** First content key of a (unwrapped) Baileys message. */
export function contentKey(message: Record<string, any>): string | undefined {
  return Object.keys(message).find(k => !METADATA_KEYS.has(k) && message[k] !== null && message[k] !== undefined);
}

function toBase64(value: unknown): string | undefined {
  if (!value) return undefined;
  if (typeof value === 'string') return value;
  try {
    return Buffer.from(value as Uint8Array).toString('base64');
  } catch {
    return undefined;
  }
}

function unixSeconds(value: unknown): string {
  const n = typeof value === 'number' ? value : Number((value as any)?.low ?? value);
  return String(Number.isFinite(n) && n > 0 ? n : Math.floor(Date.now() / 1000));
}

function snakeType(key: string): string {
  return key.replace(/Message(V\d+)?$/, '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
}

/** Parses the vCard(s) WhatsApp exchanges into Cloud API contact objects. */
export function parseVcard(vcard: string, displayName?: string): Record<string, any> {
  const contact: Record<string, any> = {};
  const name: Record<string, string> = {};
  const phones: Record<string, string>[] = [];
  const emails: Record<string, string>[] = [];
  const urls: Record<string, string>[] = [];
  for (const rawLine of vcard.split(/\r?\n/)) {
    const idx = rawLine.indexOf(':');
    if (idx < 0) continue;
    const head = rawLine.slice(0, idx);
    const value = rawLine.slice(idx + 1).replace(/\\([,;\\])/g, '$1').replace(/\\n/g, '\n');
    const [prop, ...params] = head.split(';');
    const upper = (prop ?? '').toUpperCase().replace(/^ITEM\d+\./, '');
    const typeParam = params.find(p => /^type=/i.test(p))?.split('=')[1]?.toUpperCase();
    switch (upper) {
      case 'FN': name['formatted_name'] = value; break;
      case 'N': {
        const [last, first, middle, prefix, suffix] = value.split(';');
        if (last) name['last_name'] = last;
        if (first) name['first_name'] = first;
        if (middle) name['middle_name'] = middle;
        if (prefix) name['prefix'] = prefix;
        if (suffix) name['suffix'] = suffix;
        break;
      }
      case 'TEL': {
        const waid = params.find(p => /^waid=/i.test(p))?.split('=')[1];
        phones.push({ phone: value, ...(waid ? { wa_id: waid } : {}), ...(typeParam ? { type: typeParam } : {}) });
        break;
      }
      case 'EMAIL': emails.push({ email: value, ...(typeParam ? { type: typeParam } : {}) }); break;
      case 'URL': urls.push({ url: value, ...(typeParam ? { type: typeParam } : {}) }); break;
      case 'ORG': {
        const [company, department] = value.split(';');
        contact['org'] = { ...(company ? { company } : {}), ...(department ? { department } : {}) };
        break;
      }
      case 'TITLE': contact['org'] = { ...(contact['org'] ?? {}), title: value }; break;
      case 'BDAY': contact['birthday'] = value; break;
    }
  }
  if (!name['formatted_name'] && displayName) name['formatted_name'] = displayName;
  contact['name'] = name;
  if (phones.length) contact['phones'] = phones;
  if (emails.length) contact['emails'] = emails;
  if (urls.length) contact['urls'] = urls;
  return contact;
}

function mediaObject(kind: BaileysMediaKind, content: Record<string, any>, media: InboundMedia | undefined): Record<string, any> {
  const object: Record<string, any> = {};
  if ((kind === 'imageMessage' || kind === 'videoMessage' || kind === 'documentMessage') && content['caption']) {
    object['caption'] = content['caption'];
  }
  if (kind === 'documentMessage') object['filename'] = content['fileName'] ?? content['title'] ?? 'document';
  object['mime_type'] = (media?.ok ? media.mimeType : undefined) ?? content['mimetype'] ?? 'application/octet-stream';
  object['sha256'] = toBase64(content['fileSha256']) ?? (media?.ok ? Buffer.from(media.sha256, 'hex').toString('base64') : undefined);
  if (media?.ok) {
    object['id'] = media.id;
    object['url'] = media.url;
  }
  if (kind === 'audioMessage') object['voice'] = Boolean(content['ptt']);
  if (kind === 'stickerMessage') object['animated'] = Boolean(content['isAnimated']);
  return object;
}

function unsupported(message: WebhookMessage, type: string, code = 131051, details = 'Message type is currently not supported.'): WebhookMessage {
  for (const k of Object.keys(message)) {
    if (!['from', 'id', 'timestamp', 'context'].includes(k)) delete message[k];
  }
  message.type = 'unsupported';
  message['unsupported'] = { type };
  message.errors = [webhookError(code, details)];
  delete message.errors[0]!.href;
  return message;
}

/**
 * Converts a Baileys message into a Cloud API webhook message object.
 * Returns null for traffic Meta would not report (protocol messages, poll votes...).
 */
export function toWebhookMessage(waMessage: any, ctx: NormalizeContext): WebhookMessage | null {
  const chatJid: string = waMessage.key?.remoteJid ?? '';
  const key: WaKey = { remoteJid: chatJid, id: String(waMessage.key?.id ?? ''), fromMe: false };
  const resolveReference = ctx.resolveReference ?? ((k: WaKey) => ({ id: encodeWamid(k), from: ctx.from }));
  const message: WebhookMessage = {
    from: ctx.from,
    id: encodeWamid(key),
    timestamp: unixSeconds(waMessage.messageTimestamp),
    type: 'text',
  };

  const content = unwrapMessage(waMessage.message);
  const kind = contentKey(content);
  if (!kind || SILENT_KEYS.has(kind)) return null;
  const inner = content[kind] ?? {};

  // Reply / forward context, present on any content type through contextInfo.
  const contextInfo = typeof inner === 'object' ? inner.contextInfo : undefined;
  if (contextInfo?.stanzaId) {
    // 1:1 chats only: the participant of a quoted message is implied by the chat.
    const quoted = resolveReference({ remoteJid: chatJid, id: String(contextInfo.stanzaId), fromMe: false });
    message.context = { from: quoted.from, id: quoted.id };
  }
  if (contextInfo?.isForwarded) {
    const score = Number(contextInfo.forwardingScore ?? 1);
    message.context = { ...(message.context ?? {}), ...(score > 5 ? { frequently_forwarded: true } : { forwarded: true }) };
  }

  switch (kind) {
    case 'conversation':
      message.type = 'text';
      message['text'] = { body: String(content['conversation'] ?? '') };
      return message;

    case 'extendedTextMessage':
      message.type = 'text';
      message['text'] = { body: String(inner.text ?? '') };
      return message;

    case 'imageMessage':
    case 'videoMessage':
    case 'ptvMessage':
    case 'audioMessage':
    case 'documentMessage':
    case 'stickerMessage': {
      const type = MEDIA_KINDS[kind];
      if (ctx.media && !ctx.media.ok) {
        return unsupported(message, type, ctx.media.code, ctx.media.details);
      }
      message.type = type;
      message[type] = mediaObject(kind, inner, ctx.media);
      return message;
    }

    case 'locationMessage':
    case 'liveLocationMessage':
      message.type = 'location';
      message['location'] = {
        latitude: inner.degreesLatitude,
        longitude: inner.degreesLongitude,
        ...(inner.name ? { name: inner.name } : {}),
        ...(inner.address ? { address: inner.address } : {}),
        ...(inner.url ? { url: inner.url } : {}),
      };
      return message;

    case 'contactMessage':
      message.type = 'contacts';
      message['contacts'] = [parseVcard(String(inner.vcard ?? ''), inner.displayName)];
      return message;

    case 'contactsArrayMessage':
      message.type = 'contacts';
      message['contacts'] = (inner.contacts ?? []).map((c: any) => parseVcard(String(c.vcard ?? ''), c.displayName));
      return message;

    case 'reactionMessage': {
      const reacted = inner.key ?? {};
      const reactedKey: WaKey = { remoteJid: chatJid, id: String(reacted.id ?? ''), fromMe: false };
      message.type = 'reaction';
      message['reaction'] = {
        message_id: resolveReference(reactedKey).id,
        ...(inner.text ? { emoji: inner.text } : {}),
      };
      delete message.context;
      return message;
    }

    case 'buttonsResponseMessage':
      message.type = 'interactive';
      message['interactive'] = {
        type: 'button_reply',
        button_reply: { id: String(inner.selectedButtonId ?? ''), title: String(inner.selectedDisplayText ?? '') },
      };
      return message;

    case 'listResponseMessage':
      message.type = 'interactive';
      message['interactive'] = {
        type: 'list_reply',
        list_reply: {
          id: String(inner.singleSelectReply?.selectedRowId ?? ''),
          title: String(inner.title ?? ''),
          ...(inner.description ? { description: inner.description } : {}),
        },
      };
      return message;

    case 'templateButtonReplyMessage':
      message.type = 'button';
      message['button'] = { payload: String(inner.selectedId ?? ''), text: String(inner.selectedDisplayText ?? '') };
      return message;

    default:
      return unsupported(message, snakeType(kind));
  }
}

/**
 * Builds the full `messages` webhook for an inbound Baileys message, or null when Meta would not
 * notify it.
 */
export function normalizeInboundMessage(
  waMessage: any,
  metadata: InboundMetadata,
  ctx: NormalizeContext,
): WebhookPayload | null {
  const message = toWebhookMessage(waMessage, ctx);
  if (!message) return null;
  return buildMessageWebhook(
    metadata,
    { profile: { name: String(waMessage.pushName ?? '') }, wa_id: ctx.from },
    message,
  );
}
