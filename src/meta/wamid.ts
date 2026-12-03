import { randomBytes } from 'node:crypto';

/** The subset of a Baileys `WAMessageKey` needed to address a message on WhatsApp. */
export interface WaKey {
  remoteJid: string;
  id: string;
  fromMe: boolean;
  participant?: string;
}

const PREFIX = 'wamid.';
const MARKER = 'WA1';

/**
 * Encodes a Baileys message key as a Cloud API message id (`wamid.<base64url>`).
 *
 * The id is self-describing: wa_api can turn any wamid it issued (outbound sends, inbound webhooks)
 * back into the Baileys key needed for read receipts, reactions and quoted replies, even after a
 * restart. Clients must treat it as opaque, exactly as with Meta's wamids.
 */
export function encodeWamid(key: WaKey): string {
  const raw = [MARKER, key.fromMe ? '1' : '0', key.remoteJid, key.id, key.participant ?? ''].join('|');
  return PREFIX + Buffer.from(raw, 'utf8').toString('base64url');
}

/** Decodes a wamid issued by wa_api. Returns undefined for anything else (e.g. legacy `wamid.sim_*`). */
export function decodeWamid(wamid: unknown): WaKey | undefined {
  if (typeof wamid !== 'string' || !wamid.startsWith(PREFIX)) return undefined;
  let raw: string;
  try {
    raw = Buffer.from(wamid.slice(PREFIX.length), 'base64url').toString('utf8');
  } catch {
    return undefined;
  }
  const parts = raw.split('|');
  if (parts.length !== 5 || parts[0] !== MARKER) return undefined;
  const [, fromMe, remoteJid, id, participant] = parts;
  if (!remoteJid || !id || (fromMe !== '0' && fromMe !== '1')) return undefined;
  return { remoteJid, id, fromMe: fromMe === '1', ...(participant ? { participant } : {}) };
}

/** Generates a Baileys-style message id (used when a send is rejected before reaching WhatsApp). */
export function newBaileysStyleId(): string {
  return '3EB0' + randomBytes(9).toString('hex').toUpperCase();
}
