import { resolvePhoneFromJid, type LidResolver } from '../baileys/jid-resolver.js';
import {
  MEDIA_KINDS,
  contentKey,
  normalizeInboundMessage,
  unwrapMessage,
  type BaileysMediaKind,
  type InboundMedia,
} from '../baileys/event-normalizer.js';
import { encodeWamid, type WaKey } from '../meta/wamid.js';
import type { SimulatorState } from '../state/simulator-state.js';
import type { BusinessMetadata, WebhookPayload } from '../webhooks/payloads.js';

/** Downloads and registers the media of an inbound message (provided by the media layer). */
export type InboundMediaDownloader = (waMessage: any, kind: BaileysMediaKind) => Promise<InboundMedia>;

export interface InboundProcessorDeps {
  state: SimulatorState;
  metadata: BusinessMetadata;
  sink: (payload: WebhookPayload) => Promise<void>;
  downloadMedia?: InboundMediaDownloader;
  now?: () => number;
}

/** Chats Meta's Cloud API never reports through the `messages` webhook for a 1:1 business number. */
function isIgnoredChat(jid: string): boolean {
  return jid.endsWith('@g.us')
    || jid.endsWith('@broadcast')
    || jid.endsWith('@newsletter')
    || jid === 'status@broadcast';
}

/**
 * Handles one Baileys `messages.upsert` message: resolves the sender's phone number, opens the
 * customer service window, downloads media, and emits the Cloud API `messages` webhook.
 * Returns the payload sent (or null when the message is not reported).
 */
export async function processInboundMessage(
  waMessage: any,
  lidResolver: LidResolver | null,
  deps: InboundProcessorDeps,
): Promise<WebhookPayload | null> {
  const key = waMessage?.key;
  const chatJid: string | undefined = key?.remoteJid ?? undefined;
  if (!key || key.fromMe || !chatJid || isIgnoredChat(chatJid)) return null;

  // Baileys 7 exposes the phone-number JID of LID chats as remoteJidAlt.
  const pnJid: string | undefined = typeof key.remoteJidAlt === 'string' && key.remoteJidAlt.endsWith('@s.whatsapp.net')
    ? key.remoteJidAlt
    : undefined;
  const from = await resolvePhoneFromJid(pnJid ?? chatJid, lidResolver);
  if (!from) return null;

  const content = unwrapMessage(waMessage.message);
  const kind = contentKey(content);
  if (!kind) return null;

  let media: InboundMedia | undefined;
  if (kind in MEDIA_KINDS && deps.downloadMedia) {
    try {
      media = await deps.downloadMedia(waMessage, kind as BaileysMediaKind);
    } catch (error) {
      media = {
        ok: false,
        code: 131052,
        details: `Media download error: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  const businessNumber = deps.metadata.displayPhoneNumber.replace(/\D/g, '');
  const resolveReference = (ref: WaKey) => {
    const own = deps.state.getOutbound(ref.id);
    return own ? { id: own.wamid, from: businessNumber } : { id: encodeWamid(ref), from };
  };

  const payload = normalizeInboundMessage(waMessage, deps.metadata, {
    from,
    resolveReference,
    ...(media ? { media } : {}),
  });
  if (!payload) return null;

  const now = deps.now?.() ?? Date.now();
  deps.state.recordInbound(from, now);
  if (waMessage.pushName) deps.state.recordContactName(from, String(waMessage.pushName));

  await deps.sink(payload);
  return payload;
}
