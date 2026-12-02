import { describe, it, expect } from 'vitest';
import {
  normalizeInboundMessage,
  parseVcard,
  toWebhookMessage,
  type InboundMetadata,
} from '../../baileys/event-normalizer.js';
import { decodeWamid, encodeWamid } from '../../meta/wamid.js';

const METADATA: InboundMetadata = {
  displayPhoneNumber: '999000000',
  phoneNumberId: 'sim_pnid_001',
  wabaId: 'sim_waba_001',
};

const JID = '51999000001@s.whatsapp.net';
const FROM = '51999000001';

function wa(message: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    key: { remoteJid: JID, fromMe: false, id: 'AABBCCDD1122' },
    messageTimestamp: 1710000000,
    pushName: 'Juan Perez',
    message,
    ...extra,
  };
}

const convert = (message: Record<string, unknown>, ctx: Record<string, unknown> = {}) =>
  toWebhookMessage(wa(message), { from: FROM, ...ctx })!;

describe('event-normalizer', () => {
  describe('envelope (text)', () => {
    const payload = normalizeInboundMessage(wa({ conversation: 'Hello, I need help' }), METADATA, { from: FROM })!;
    const value = payload.entry[0]!.changes[0]!.value;

    it('produces the Meta webhook envelope', () => {
      expect(payload.object).toBe('whatsapp_business_account');
      expect(payload.entry[0]!.id).toBe('sim_waba_001');
      expect(payload.entry[0]!.changes[0]!.field).toBe('messages');
      expect(value.messaging_product).toBe('whatsapp');
      expect(value.metadata).toEqual({ display_phone_number: '999000000', phone_number_id: 'sim_pnid_001' });
    });

    it('includes contacts and the message, and omits statuses', () => {
      expect(value.contacts).toEqual([{ profile: { name: 'Juan Perez' }, wa_id: FROM }]);
      expect(value.messages![0]).toEqual({
        from: FROM,
        id: expect.stringMatching(/^wamid\./),
        timestamp: '1710000000',
        type: 'text',
        text: { body: 'Hello, I need help' },
      });
      expect(value).not.toHaveProperty('statuses');
    });

    it('uses a wamid that decodes back to the Baileys key (for mark-as-read and replies)', () => {
      expect(decodeWamid(value.messages![0]!.id)).toEqual({ remoteJid: JID, id: 'AABBCCDD1122', fromMe: false });
    });

    it('returns null for protocol messages', () => {
      expect(normalizeInboundMessage(wa({ protocolMessage: { type: 0 } }), METADATA, { from: FROM })).toBeNull();
    });
  });

  describe('text', () => {
    it('extendedTextMessage with a reply → context { from, id }', () => {
      const msg = convert({ extendedTextMessage: { text: 'yes', contextInfo: { stanzaId: 'Q1', participant: JID } } });
      expect(msg.text).toEqual({ body: 'yes' });
      expect(msg.context).toEqual({ from: FROM, id: encodeWamid({ remoteJid: JID, id: 'Q1', fromMe: false }) });
    });

    it('resolves replies to business messages through resolveReference', () => {
      const msg = convert(
        { extendedTextMessage: { text: 'ok', contextInfo: { stanzaId: 'OURS' } } },
        { resolveReference: () => ({ id: 'wamid.ours', from: '999000000' }) },
      );
      expect(msg.context).toEqual({ from: '999000000', id: 'wamid.ours' });
    });

    it('forwarded / frequently forwarded', () => {
      expect(convert({ extendedTextMessage: { text: 'x', contextInfo: { isForwarded: true, forwardingScore: 1 } } }).context)
        .toEqual({ forwarded: true });
      expect(convert({ extendedTextMessage: { text: 'x', contextInfo: { isForwarded: true, forwardingScore: 9 } } }).context)
        .toEqual({ frequently_forwarded: true });
    });

    it('unwraps ephemeral messages', () => {
      expect(convert({ ephemeralMessage: { message: { conversation: 'ephemeral' } } }).text).toEqual({ body: 'ephemeral' });
    });
  });

  describe('media', () => {
    const media = { ok: true as const, id: '1234567890123456', url: 'http://wa/media/x', mimeType: 'image/jpeg', sha256: 'ab'.repeat(32) };

    it('image with caption, id and url', () => {
      const msg = convert({ imageMessage: { caption: 'photo', mimetype: 'image/jpeg', fileSha256: Buffer.from('hash') } }, { media });
      expect(msg.type).toBe('image');
      expect(msg.image).toEqual({
        caption: 'photo',
        mime_type: 'image/jpeg',
        sha256: Buffer.from('hash').toString('base64'),
        id: '1234567890123456',
        url: 'http://wa/media/x',
      });
    });

    it('audio reports voice for push-to-talk notes', () => {
      expect(convert({ audioMessage: { mimetype: 'audio/ogg; codecs=opus', ptt: true } }).audio).toMatchObject({ voice: true });
      expect(convert({ audioMessage: { mimetype: 'audio/mpeg' } }).audio).toMatchObject({ voice: false });
    });

    it('document keeps filename and caption (documentWithCaption included)', () => {
      const msg = convert({
        documentWithCaptionMessage: { message: { documentMessage: { fileName: 'r.pdf', caption: 'recibo', mimetype: 'application/pdf' } } },
      });
      expect(msg.type).toBe('document');
      expect(msg.document).toMatchObject({ filename: 'r.pdf', caption: 'recibo', mime_type: 'application/pdf' });
    });

    it('sticker reports animated', () => {
      expect(convert({ stickerMessage: { mimetype: 'image/webp', isAnimated: true } }).sticker).toMatchObject({ animated: true });
    });

    it('failed download → unsupported with the media error', () => {
      const msg = convert({ videoMessage: { mimetype: 'video/mp4' } }, { media: { ok: false, code: 131052, details: 'too big' } });
      expect(msg.type).toBe('unsupported');
      expect(msg.unsupported).toEqual({ type: 'video' });
      expect(msg.errors).toEqual([{ code: 131052, title: 'Media download error', message: 'Media download error', error_data: { details: 'too big' } }]);
    });
  });

  describe('other types', () => {
    it('location', () => {
      expect(convert({ locationMessage: { degreesLatitude: -12.05, degreesLongitude: -77.04, name: 'Lima', address: 'Centro' } }).location)
        .toEqual({ latitude: -12.05, longitude: -77.04, name: 'Lima', address: 'Centro' });
    });

    it('contacts from a vCard', () => {
      const vcard = 'BEGIN:VCARD\nVERSION:3.0\nN:Perez;Ana;;;\nFN:Ana Perez\nTEL;type=CELL;waid=51999111222:+51 999 111 222\nEMAIL:ana@example.com\nEND:VCARD';
      const msg = convert({ contactMessage: { displayName: 'Ana Perez', vcard } });
      expect(msg.type).toBe('contacts');
      expect(msg.contacts).toEqual([{
        name: { formatted_name: 'Ana Perez', first_name: 'Ana', last_name: 'Perez' },
        phones: [{ phone: '+51 999 111 222', wa_id: '51999111222', type: 'CELL' }],
        emails: [{ email: 'ana@example.com' }],
      }]);
    });

    it('reaction (and reaction removal without emoji)', () => {
      const reacted = encodeWamid({ remoteJid: JID, id: 'R1', fromMe: false });
      expect(convert({ reactionMessage: { key: { id: 'R1', remoteJid: JID }, text: '❤️' } }).reaction)
        .toEqual({ message_id: reacted, emoji: '❤️' });
      expect(convert({ reactionMessage: { key: { id: 'R1', remoteJid: JID }, text: '' } }).reaction)
        .toEqual({ message_id: reacted });
    });

    it('button and list replies → interactive', () => {
      expect(convert({ buttonsResponseMessage: { selectedButtonId: 'b1', selectedDisplayText: 'Yes' } }).interactive)
        .toEqual({ type: 'button_reply', button_reply: { id: 'b1', title: 'Yes' } });
      expect(convert({ listResponseMessage: { title: 'Option', description: 'desc', singleSelectReply: { selectedRowId: 'r1' } } }).interactive)
        .toEqual({ type: 'list_reply', list_reply: { id: 'r1', title: 'Option', description: 'desc' } });
    });

    it('template quick reply → button', () => {
      expect(convert({ templateButtonReplyMessage: { selectedId: 'p1', selectedDisplayText: 'Confirmar' } }).button)
        .toEqual({ payload: 'p1', text: 'Confirmar' });
    });

    it('anything else → unsupported 131051', () => {
      const msg = convert({ pollCreationMessageV3: { name: '?' } });
      expect(msg.type).toBe('unsupported');
      expect(msg.unsupported).toEqual({ type: 'poll_creation' });
      expect(msg.errors![0]).toMatchObject({ code: 131051, title: 'Unsupported message type' });
    });
  });

  it('parseVcard falls back to the display name', () => {
    expect(parseVcard('BEGIN:VCARD\nEND:VCARD', 'Pepe').name).toEqual({ formatted_name: 'Pepe' });
  });
});
