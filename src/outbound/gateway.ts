import type { AnyMessageContent } from '@whiskeysockets/baileys';
import type { WaKey } from '../meta/wamid.js';

/** Content handed to Baileys' `sendMessage` (text, media, location, contacts, reactions...). */
export type OutboundContent = AnyMessageContent;

/**
 * What the HTTP layer needs from the WhatsApp bridge. Implemented by BaileysSession; mocked in tests.
 * Errors whose message matches /session not connected|connection closed|stream errored/ are reported
 * as "session unavailable" (503); anything else as a send failure.
 */
export interface MessageGateway {
  /** Sends a message to a phone number (wa_id). Resolves with the Baileys key of the sent message. */
  send(waId: string, content: OutboundContent, options?: { quoted?: WaKey }): Promise<WaKey>;
  /** Sends a read receipt for an incoming message. */
  markRead(key: WaKey): Promise<void>;
  /** Shows the "typing…" indicator in the chat of an incoming message (cleared after 25 s or on reply). */
  sendTyping(key: WaKey): Promise<void>;
}

export function isSessionUnavailable(error: unknown): boolean {
  return error instanceof Error && /session not connected|connection closed|stream errored/i.test(error.message);
}
