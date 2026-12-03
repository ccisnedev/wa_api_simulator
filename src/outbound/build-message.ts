import { MetaError, invalidParam, invalidParamValue, missingParam } from '../meta/errors.js';
import { decodeWamid, type WaKey } from '../meta/wamid.js';
import type { PricingCategory } from '../state/simulator-state.js';
import { renderTemplateMessage } from '../templates/templates.js';
import type { OutboundContent } from './gateway.js';

/** Media message types of the Cloud API. */
export const MEDIA_TYPES = ['image', 'video', 'audio', 'document', 'sticker'] as const;
export type MediaType = typeof MEDIA_TYPES[number];

/** Every `type` the Cloud API accepts on POST /messages. */
const META_TYPES = new Set([
  'text', 'template', 'reaction', 'location', 'contacts', 'interactive',
  ...MEDIA_TYPES, 'audio', 'address', 'order', 'product', 'product_list',
]);

/**
 * A request Meta would accept (200 + wamid) and then report as `failed` through the statuses
 * webhook, e.g. a media `link` that cannot be downloaded (131053).
 */
export class AsyncSendFailure extends Error {
  constructor(readonly code: number, readonly details: string) {
    super(details);
    this.name = 'AsyncSendFailure';
  }
}

/** A media payload resolved to bytes (by id from the media store, or downloaded from `link`). */
export interface ResolvedMedia {
  buffer: Buffer;
  mimeType: string;
  filename?: string;
}

/**
 * Resolves a Cloud API media object (`{ id }` or `{ link }`) to bytes. Throws MetaError.
 * Provided by the media layer; absent → media types are rejected as unsupported.
 */
export type MediaResolver = (type: MediaType, media: { id?: string; link?: string; filename?: string }) => Promise<ResolvedMedia>;

export interface SendPlan {
  content: OutboundContent;
  category: PricingCategory;
  /** Non-template messages need an open customer service window. */
  requiresWindow: boolean;
  /** Key of the message referenced by `context.message_id`, when it can be resolved. */
  quoted?: WaKey;
  isTemplate: boolean;
}

const TEXT_MAX = 4096;
const CAPTION_MAX = 1024;

function requireObject(body: Record<string, any>, type: string): Record<string, any> {
  const value = body[type];
  if (value === undefined || value === null || typeof value !== 'object') throw missingParam(type);
  return value;
}

function toNumber(value: unknown, name: string): number {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    if (value === undefined) throw missingParam(name);
    throw invalidParam(`Param ${name} must be a number.`);
  }
  return n;
}

function escapeVcard(value: unknown): string {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
}

/** Builds a vCard 3.0 from a Cloud API contact object (the format WhatsApp clients exchange). */
export function contactToVcard(contact: any): { displayName: string; vcard: string } {
  const name = contact?.name ?? {};
  const displayName: string = name.formatted_name
    || [name.first_name, name.last_name].filter(Boolean).join(' ');
  if (!displayName) throw missingParam('contacts[name][formatted_name]');
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${escapeVcard(displayName)}`];
  lines.push(`N:${[name.last_name, name.first_name, name.middle_name, name.prefix, name.suffix].map(escapeVcard).join(';')}`);
  if (contact.org?.company) lines.push(`ORG:${escapeVcard(contact.org.company)}${contact.org.department ? ';' + escapeVcard(contact.org.department) : ''}`);
  if (contact.org?.title) lines.push(`TITLE:${escapeVcard(contact.org.title)}`);
  for (const phone of contact.phones ?? []) {
    const waid = phone.wa_id ?? String(phone.phone ?? '').replace(/\D/g, '');
    const type = phone.type ? `;type=${String(phone.type).toUpperCase()}` : '';
    lines.push(`TEL${type}${waid ? `;waid=${waid}` : ''}:${phone.phone ?? ''}`);
  }
  for (const email of contact.emails ?? []) {
    lines.push(`EMAIL${email.type ? `;type=${String(email.type).toUpperCase()}` : ''}:${email.email ?? ''}`);
  }
  for (const url of contact.urls ?? []) {
    lines.push(`URL${url.type ? `;type=${String(url.type).toUpperCase()}` : ''}:${url.url ?? ''}`);
  }
  for (const adr of contact.addresses ?? []) {
    const type = adr.type ? `;type=${String(adr.type).toUpperCase()}` : '';
    lines.push(`ADR${type}:;;${[adr.street, adr.city, adr.state, adr.zip, adr.country].map(escapeVcard).join(';')}`);
  }
  if (contact.birthday) lines.push(`BDAY:${contact.birthday}`);
  lines.push('END:VCARD');
  return { displayName, vcard: lines.join('\n') };
}

async function buildMediaContent(
  type: MediaType,
  media: Record<string, any>,
  resolveMedia: MediaResolver | undefined,
): Promise<OutboundContent> {
  if (!resolveMedia) {
    throw new MetaError({ code: 131051, details: `wa_api cannot send ${type} messages yet.` });
  }
  if (!media['id'] && !media['link']) {
    throw invalidParam(`Param ${type} must contain either id or link.`);
  }
  if (media['caption'] !== undefined && (type === 'audio' || type === 'sticker')) {
    throw invalidParam(`Param ${type}[caption] is not supported for ${type} messages.`);
  }
  if (typeof media['caption'] === 'string' && media['caption'].length > CAPTION_MAX) {
    throw invalidParam(`Param ${type}['caption'] must be at most ${CAPTION_MAX} characters long.`);
  }
  const resolved = await resolveMedia(type, media);
  const caption = typeof media['caption'] === 'string' ? media['caption'] : undefined;

  switch (type) {
    case 'image':
      return { image: resolved.buffer, mimetype: resolved.mimeType, ...(caption ? { caption } : {}) };
    case 'video':
      return { video: resolved.buffer, mimetype: resolved.mimeType, ...(caption ? { caption } : {}) };
    case 'audio':
      return { audio: resolved.buffer, mimetype: resolved.mimeType };
    case 'sticker':
      return { sticker: resolved.buffer, mimetype: resolved.mimeType } as OutboundContent;
    case 'document':
      return {
        document: resolved.buffer,
        mimetype: resolved.mimeType,
        fileName: media['filename'] ?? resolved.filename ?? 'document',
        ...(caption ? { caption } : {}),
      };
  }
}

/**
 * Translates a Cloud API send request into what Baileys must send, applying Meta's validation rules.
 * Throws MetaError for invalid requests.
 */
export async function buildSendPlan(
  body: Record<string, any>,
  options: { resolveMedia?: MediaResolver } = {},
): Promise<SendPlan> {
  const type = String(body['type'] ?? 'text');
  const contextId = body['context']?.message_id;
  const quoted = contextId ? decodeWamid(contextId) : undefined;

  const plan = (content: OutboundContent, extra: Partial<SendPlan> = {}): SendPlan => ({
    content,
    category: 'service',
    requiresWindow: true,
    isTemplate: false,
    ...(quoted ? { quoted } : {}),
    ...extra,
  });

  switch (type) {
    case 'text': {
      const text = requireObject(body, 'text');
      if (typeof text['body'] !== 'string' || text['body'].length === 0) throw missingParam('text[body]');
      if (text['body'].length > TEXT_MAX) {
        throw invalidParam(`Param text['body'] must be at most ${TEXT_MAX} characters long.`);
      }
      // preview_url=false (default) → never attach a link preview. preview_url=true → let Baileys
      // generate one when its optional link-preview dependency is available.
      return plan(text['preview_url'] === true ? { text: text['body'] } : { text: text['body'], linkPreview: null });
    }

    case 'template': {
      const rendered = renderTemplateMessage(requireObject(body, 'template'));
      let content: OutboundContent = { text: rendered.text };
      if (rendered.headerMedia) {
        const mediaType = rendered.headerMedia.format.toLowerCase() as MediaType;
        content = await buildMediaContent(mediaType, { ...rendered.headerMedia.media, caption: rendered.text }, options.resolveMedia);
      }
      return plan(content, { category: rendered.category, requiresWindow: false, isTemplate: true });
    }

    case 'reaction': {
      const reaction = requireObject(body, 'reaction');
      if (!reaction['message_id']) throw missingParam('reaction[message_id]');
      if (typeof reaction['emoji'] !== 'string') throw missingParam('reaction[emoji]');
      const key = decodeWamid(reaction['message_id']);
      if (!key) throw invalidParamValue(`Invalid message_id: ${String(reaction['message_id'])}`);
      return { content: { react: { text: reaction['emoji'], key } }, category: 'service', requiresWindow: true, isTemplate: false };
    }

    case 'location': {
      const location = requireObject(body, 'location');
      return plan({
        location: {
          degreesLatitude: toNumber(location['latitude'], 'location[latitude]'),
          degreesLongitude: toNumber(location['longitude'], 'location[longitude]'),
          ...(location['name'] ? { name: String(location['name']) } : {}),
          ...(location['address'] ? { address: String(location['address']) } : {}),
        },
      });
    }

    case 'contacts': {
      const contacts = body['contacts'];
      if (!Array.isArray(contacts) || contacts.length === 0) throw missingParam('contacts');
      const cards = contacts.map(contactToVcard);
      return plan({
        contacts: {
          displayName: cards.length === 1 ? cards[0]!.displayName : `${cards.length} contacts`,
          contacts: cards,
        },
      });
    }

    case 'image':
    case 'video':
    case 'audio':
    case 'document':
    case 'sticker':
      return plan(await buildMediaContent(type, requireObject(body, type), options.resolveMedia));

    case 'interactive':
      throw new MetaError({
        code: 131051,
        details: 'Interactive messages (buttons, lists, flows, CTA URL) cannot be delivered through WhatsApp Web; wa_api does not support them.',
      });

    default:
      if (META_TYPES.has(type)) {
        throw new MetaError({ code: 131051, details: `wa_api does not support ${type} messages.` });
      }
      throw invalidParam(`Param type must be one of {${[...META_TYPES].join(', ')}}.`);
  }
}
