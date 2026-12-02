import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import { createMessagesRouter, type MessageGateway } from '../../routes/messages.route.js';
import { SimulatorState } from '../../state/simulator-state.js';
import { StatusTracker } from '../../status/status-tracker.js';
import { decodeWamid, encodeWamid } from '../../meta/wamid.js';
import type { WebhookPayload } from '../../webhooks/payloads.js';
import { AsyncSendFailure, type MediaResolver } from '../../outbound/build-message.js';

async function injectPost(app: express.Application, path: string, body: any, token: string) {
  const { createServer } = await import('node:http');
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    const server = createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      fetch(`http://127.0.0.1:${addr.port}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      })
        .then(async (res) => {
          const data = await res.json();
          server.close();
          resolve({ status: res.status, body: data });
        })
        .catch((err) => { server.close(); reject(err); });
    });
  });
}

const flush = () => new Promise(resolve => setTimeout(resolve, 20));

const INBOUND_KEY = { remoteJid: '51999000001@s.whatsapp.net', id: '3EB0INBOUND0001', fromMe: false };
const INBOUND_WAMID = encodeWamid(INBOUND_KEY);

describe('POST /:phoneNumberId/messages', () => {
  const TOKEN = 'sim_access_token';
  let state: SimulatorState;
  let gateway: { send: ReturnType<typeof vi.fn>; markRead: ReturnType<typeof vi.fn>; sendTyping: ReturnType<typeof vi.fn> };
  let webhooks: WebhookPayload[];
  let counter: number;

  beforeEach(() => {
    state = new SimulatorState();
    webhooks = [];
    counter = 0;
    gateway = {
      send: vi.fn(async (waId: string) => ({ remoteJid: `${waId}@s.whatsapp.net`, id: `3EB0SENT${++counter}`, fromMe: true })),
      markRead: vi.fn(async () => {}),
      sendTyping: vi.fn(async () => {}),
    };
  });

  function buildApp(resolveMedia?: MediaResolver) {
    const statusTracker = new StatusTracker({
      state,
      metadata: { displayPhoneNumber: '51900000000', phoneNumberId: 'sim_pnid_001', wabaId: 'waba_1' },
      sink: async (payload) => { webhooks.push(payload); },
    });
    const app = express();
    app.use(express.json());
    app.use('/', createMessagesRouter({
      accessToken: TOKEN,
      phoneNumberId: 'sim_pnid_001',
      state,
      gateway: gateway as unknown as MessageGateway,
      statusTracker,
      ...(resolveMedia ? { resolveMedia } : {}),
    }));
    return app;
  }

  const statuses = () => webhooks.flatMap(w => w.entry[0]!.changes[0]!.value.statuses ?? []);

  describe('text', () => {
    it('sends within the 24h window, answers the Meta shape with a real wamid, and emits sent', async () => {
      state.recordInbound('51999000001', Date.now());

      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '51999000001',
        type: 'text',
        text: { preview_url: false, body: 'Hola, ¿en qué podemos ayudarte?' },
      }, TOKEN);

      expect(status).toBe(200);
      expect(body).toEqual({
        messaging_product: 'whatsapp',
        contacts: [{ input: '51999000001', wa_id: '51999000001' }],
        messages: [{ id: expect.stringMatching(/^wamid\./) }],
      });
      expect(decodeWamid(body.messages[0].id)).toEqual({ remoteJid: '51999000001@s.whatsapp.net', id: '3EB0SENT1', fromMe: true });
      expect(gateway.send).toHaveBeenCalledWith('51999000001', { text: 'Hola, ¿en qué podemos ayudarte?', linkPreview: null }, undefined);

      await flush();
      expect(statuses()).toEqual([expect.objectContaining({
        id: body.messages[0].id,
        status: 'sent',
        recipient_id: '51999000001',
        pricing: { billable: false, pricing_model: 'PMP', type: 'free_customer_service', category: 'service', subtype: 'free_tier' },
      })]);
    });

    it('lets Baileys build a link preview only when preview_url is true', async () => {
      state.recordInbound('51999000001', Date.now());
      await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'text', text: { preview_url: true, body: 'https://example.com' },
      }, TOKEN);
      expect(gateway.send).toHaveBeenCalledWith('51999000001', { text: 'https://example.com' }, undefined);
    });

    it('accepts a message outside the 24h window and reports failed/131047 by webhook, like Meta', async () => {
      state.recordInbound('51999000001', Date.now() - 25 * 60 * 60 * 1000);

      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp',
        to: '51999000001',
        type: 'text',
        text: { body: 'This should fail' },
        biz_opaque_callback_data: 'ticket-42',
      }, TOKEN);

      expect(status).toBe(200);
      expect(body.messages[0].id).toMatch(/^wamid\./);
      expect(gateway.send).not.toHaveBeenCalled();

      await flush();
      expect(webhooks).toHaveLength(1);
      const value = webhooks[0]!.entry[0]!.changes[0]!.value;
      expect(value.contacts).toBeUndefined();
      expect(value.statuses![0]).toMatchObject({
        id: body.messages[0].id,
        status: 'failed',
        recipient_id: '51999000001',
        biz_opaque_callback_data: 'ticket-42',
        errors: [{ code: 131047, title: 'Re-engagement message', message: 'Re-engagement message' }],
      });
    });

    it('treats a user with no inbound history as outside the window', async () => {
      const { status } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'text', text: { body: 'x' },
      }, TOKEN);
      expect(status).toBe(200);
      await flush();
      expect(statuses()[0]?.errors?.[0]?.code).toBe(131047);
    });

    it('rejects a body longer than 4096 characters', async () => {
      state.recordInbound('51999000001', Date.now());
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'text', text: { body: 'x'.repeat(4097) },
      }, TOKEN);
      expect(status).toBe(400);
      expect(body.error.code).toBe(100);
    });

    it('quotes the referenced message when context.message_id is given', async () => {
      state.recordInbound('51999000001', Date.now());
      await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', context: { message_id: INBOUND_WAMID },
        type: 'text', text: { body: 'respuesta' },
      }, TOKEN);
      expect(gateway.send).toHaveBeenCalledWith('51999000001', expect.anything(), { quoted: INBOUND_KEY });
    });
  });

  describe('template', () => {
    const template = {
      name: 'reopen_conversation',
      language: { code: 'es' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: 'Cristian' }] }],
    };

    it('is sent regardless of the 24h window, rendered as text, with message_status accepted', async () => {
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'template', template,
      }, TOKEN);

      expect(status).toBe(200);
      expect(body.messages[0]).toEqual({ id: expect.stringMatching(/^wamid\./), message_status: 'accepted' });
      expect(gateway.send.mock.calls[0]![1].text).toContain('Hola Cristian');

      await flush();
      expect(statuses()[0]!.pricing).toEqual({ billable: true, pricing_model: 'PMP', type: 'regular', category: 'utility' });
    });

    it('answers 132001 for an unknown template name', async () => {
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'template',
        template: { name: 'nonexistent_template', language: { code: 'es' }, components: [] },
      }, TOKEN);
      expect(status).toBe(400);
      expect(body.error.code).toBe(132001);
      expect(body.error.error_data.details).toBe('template name (nonexistent_template) does not exist in es');
    });

    it('answers 132001 when the template does not exist in the requested language', async () => {
      const { body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'template',
        template: { ...template, language: { code: 'en_US' } },
      }, TOKEN);
      expect(body.error.code).toBe(132001);
    });

    it('answers 132000 when the parameter count does not match', async () => {
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'template',
        template: { ...template, components: [] },
      }, TOKEN);
      expect(status).toBe(400);
      expect(body.error.code).toBe(132000);
    });
  });

  describe('other message types', () => {
    beforeEach(() => state.recordInbound('51999000001', Date.now()));

    it('reaction → Baileys react on the decoded key', async () => {
      const { status } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'reaction',
        reaction: { message_id: INBOUND_WAMID, emoji: '👍' },
      }, TOKEN);
      expect(status).toBe(200);
      expect(gateway.send).toHaveBeenCalledWith('51999000001', { react: { text: '👍', key: INBOUND_KEY } }, undefined);
    });

    it('reaction with an unknown message_id → 131009', async () => {
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'reaction',
        reaction: { message_id: 'wamid.not-ours', emoji: '👍' },
      }, TOKEN);
      expect(status).toBe(400);
      expect(body.error.code).toBe(131009);
    });

    it('location', async () => {
      await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'location',
        location: { latitude: '-12.0464', longitude: -77.0428, name: 'Lima', address: 'Plaza Mayor' },
      }, TOKEN);
      expect(gateway.send).toHaveBeenCalledWith('51999000001', {
        location: { degreesLatitude: -12.0464, degreesLongitude: -77.0428, name: 'Lima', address: 'Plaza Mayor' },
      }, undefined);
    });

    it('contacts → vCard', async () => {
      await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'contacts',
        contacts: [{ name: { formatted_name: 'Ana Pérez', first_name: 'Ana' }, phones: [{ phone: '+51 999 111 222', type: 'CELL', wa_id: '51999111222' }] }],
      }, TOKEN);
      const content = gateway.send.mock.calls[0]![1];
      expect(content.contacts.displayName).toBe('Ana Pérez');
      expect(content.contacts.contacts[0].vcard).toContain('FN:Ana Pérez');
      expect(content.contacts.contacts[0].vcard).toContain('TEL;type=CELL;waid=51999111222:+51 999 111 222');
    });

    it('interactive → 131051 (WhatsApp Web cannot deliver it)', async () => {
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'interactive',
        interactive: { type: 'button', body: { text: 'x' }, action: { buttons: [] } },
      }, TOKEN);
      expect(status).toBe(400);
      expect(body.error.code).toBe(131051);
      expect(gateway.send).not.toHaveBeenCalled();
    });

    it('media without a media layer → 131051', async () => {
      const { body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'image', image: { link: 'https://example.com/a.jpg' },
      }, TOKEN);
      expect(body.error.code).toBe(131051);
    });

    it('unknown type → 100', async () => {
      const { body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'hologram',
      }, TOKEN);
      expect(body.error.code).toBe(100);
    });

    it('group recipients → 131009', async () => {
      const { body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', recipient_type: 'group', to: '120363000000000000', type: 'text', text: { body: 'x' },
      }, TOKEN);
      expect(body.error.code).toBe(131009);
    });
  });

  describe('media', () => {
    beforeEach(() => state.recordInbound('51999000001', Date.now()));

    it('image by id → Baileys image content with caption', async () => {
      const resolveMedia = vi.fn<MediaResolver>(async () => ({ buffer: Buffer.from('jpg'), mimeType: 'image/jpeg' }));
      const { status } = await injectPost(buildApp(resolveMedia), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'image', image: { id: '1234567890123456', caption: 'foto' },
      }, TOKEN);
      expect(status).toBe(200);
      expect(resolveMedia).toHaveBeenCalledWith('image', { id: '1234567890123456', caption: 'foto' });
      expect(gateway.send).toHaveBeenCalledWith('51999000001', { image: Buffer.from('jpg'), mimetype: 'image/jpeg', caption: 'foto' }, undefined);
    });

    it('document keeps the filename; audio rejects captions', async () => {
      const resolveMedia: MediaResolver = async () => ({ buffer: Buffer.from('pdf'), mimeType: 'application/pdf' });
      await injectPost(buildApp(resolveMedia), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'document', document: { id: '1', filename: 'recibo.pdf' },
      }, TOKEN);
      expect(gateway.send.mock.calls[0]![1]).toMatchObject({ fileName: 'recibo.pdf', mimetype: 'application/pdf' });

      const { body } = await injectPost(buildApp(resolveMedia), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'audio', audio: { id: '1', caption: 'no' },
      }, TOKEN);
      expect(body.error.code).toBe(100);
    });

    it('a link that cannot be fetched → 200 + failed status 131053 (asynchronous, like Meta)', async () => {
      const resolveMedia: MediaResolver = async () => { throw new AsyncSendFailure(131053, 'Media upload error: HTTP 404'); };
      const { status, body } = await injectPost(buildApp(resolveMedia), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'video', video: { link: 'https://example.com/v.mp4' },
      }, TOKEN);
      expect(status).toBe(200);
      expect(gateway.send).not.toHaveBeenCalled();
      await flush();
      expect(statuses()[0]).toMatchObject({ id: body.messages[0].id, status: 'failed', errors: [{ code: 131053 }] });
    });

    it('requires id or link', async () => {
      const { body } = await injectPost(buildApp(async () => ({ buffer: Buffer.alloc(0), mimeType: 'image/jpeg' })), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'image', image: { caption: 'x' },
      }, TOKEN);
      expect(body.error.code).toBe(100);
    });
  });

  describe('mark as read', () => {
    it('marks the message read and answers { success: true }', async () => {
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', status: 'read', message_id: INBOUND_WAMID,
      }, TOKEN);
      expect(status).toBe(200);
      expect(body).toEqual({ success: true });
      expect(gateway.markRead).toHaveBeenCalledWith(INBOUND_KEY);
      expect(gateway.sendTyping).not.toHaveBeenCalled();
    });

    it('shows the typing indicator when typing_indicator.type is text', async () => {
      await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', status: 'read', message_id: INBOUND_WAMID, typing_indicator: { type: 'text' },
      }, TOKEN);
      expect(gateway.markRead).toHaveBeenCalledOnce();
      expect(gateway.sendTyping).toHaveBeenCalledWith(INBOUND_KEY);
    });

    it.each([
      ['an unknown id', 'wamid.HBgLNTE5OTkwMDAwMDEVAgASGBQzQTk'],
      ['an outbound message id', encodeWamid({ remoteJid: '51999000001@s.whatsapp.net', id: 'X', fromMe: true })],
    ])('answers 131009 for %s', async (_label, messageId) => {
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', status: 'read', message_id: messageId,
      }, TOKEN);
      expect(status).toBe(400);
      expect(body.error.code).toBe(131009);
      expect(body.error.message).toBe('(#131009) Parameter value is not valid');
    });
  });

  describe('errors', () => {
    it('returns 401 / 190 without a valid token', async () => {
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'text', text: { body: 'test' },
      }, 'wrong_token');
      expect(status).toBe(401);
      expect(body.error.code).toBe(190);
    });

    it('returns 503 / 131000 instead of crashing when the session is disconnected', async () => {
      gateway.send = vi.fn(async () => { throw new Error('Session not connected'); });
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'template',
        template: { name: 'reopen_conversation', language: { code: 'es' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'C' }] }] },
      }, TOKEN);
      expect(status).toBe(503);
      expect(body.error.code).toBe(131000);
      expect(body.error.error_data.details).toMatch(/session not connected/i);
      await flush();
      expect(webhooks).toHaveLength(0);
    });

    it('normalizes "to" (+, spaces, dashes, parentheses) and echoes the original as input', async () => {
      state.recordInbound('51999000001', Date.now());
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '+51 (999) 000-001', type: 'text', text: { body: 'hola' },
      }, TOKEN);
      expect(status).toBe(200);
      expect(body.contacts[0]).toEqual({ input: '+51 (999) 000-001', wa_id: '51999000001' });
      expect(gateway.send.mock.calls[0]![0]).toBe('51999000001');
    });

    it('defaults type to text when omitted', async () => {
      state.recordInbound('51999000001', Date.now());
      const { status } = await injectPost(buildApp(), '/sim_pnid_001/messages', {
        messaging_product: 'whatsapp', to: '51999000001', text: { body: 'hola' },
      }, TOKEN);
      expect(status).toBe(200);
    });

    it.each([
      ['messaging_product', { to: '51999000001', type: 'text', text: { body: 'x' } }],
      ['to', { messaging_product: 'whatsapp', type: 'text', text: { body: 'x' } }],
    ])('answers (#100) when %s is missing', async (param, payload) => {
      const { status, body } = await injectPost(buildApp(), '/sim_pnid_001/messages', payload, TOKEN);
      expect(status).toBe(400);
      expect(body.error.code).toBe(100);
      expect(body.error.message).toBe(`(#100) The parameter ${param} is required.`);
      expect(body.error.error_data.messaging_product).toBe('whatsapp');
    });

    it('answers the Graph unknown-object error for another phone number id', async () => {
      const { status, body } = await injectPost(buildApp(), '/999999/messages', {
        messaging_product: 'whatsapp', to: '51999000001', type: 'text', text: { body: 'x' },
      }, TOKEN);
      expect(status).toBe(400);
      expect(body.error.code).toBe(100);
      expect(body.error.type).toBe('GraphMethodException');
    });
  });
});
