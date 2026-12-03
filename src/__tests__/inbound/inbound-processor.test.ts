import { describe, it, expect, beforeEach, vi } from 'vitest';
import { processInboundMessage, type InboundProcessorDeps } from '../../inbound/inbound-processor.js';
import { SimulatorState } from '../../state/simulator-state.js';
import type { WebhookPayload } from '../../webhooks/payloads.js';

const METADATA = { displayPhoneNumber: '+51 900 000 000', phoneNumberId: 'pnid', wabaId: 'waba' };

describe('processInboundMessage', () => {
  let state: SimulatorState;
  let sent: WebhookPayload[];
  let deps: InboundProcessorDeps;

  beforeEach(() => {
    state = new SimulatorState();
    sent = [];
    deps = { state, metadata: METADATA, sink: async p => { sent.push(p); }, now: () => 1_700_000_000_000 };
  });

  const message = (overrides: Record<string, any> = {}) => ({
    key: { remoteJid: '51999000001@s.whatsapp.net', fromMe: false, id: 'IN1' },
    messageTimestamp: 1700000000,
    pushName: 'Ana',
    message: { conversation: 'hello' },
    ...overrides,
  });

  it('emits the webhook, opens the service window and remembers the profile name', async () => {
    const payload = await processInboundMessage(message(), null, deps);
    expect(sent).toHaveLength(1);
    expect(payload!.entry[0]!.changes[0]!.value.messages![0]!.from).toBe('51999000001');
    expect(state.isWithin24hWindow('51999000001', 1_700_000_000_000 + 1000)).toBe(true);
    expect(state.getContactName('51999000001')).toBe('Ana');
  });

  it('resolves LID chats to the phone number (remoteJidAlt first, then the LID mapping)', async () => {
    await processInboundMessage(message({ key: { remoteJid: '123@lid', remoteJidAlt: '51999000002@s.whatsapp.net', fromMe: false, id: 'A' } }), null, deps);
    const resolver = { getPNForLID: vi.fn(async () => '51999000003:0@s.whatsapp.net') };
    await processInboundMessage(message({ key: { remoteJid: '456@lid', fromMe: false, id: 'B' } }), resolver, deps);
    expect(sent.map(p => p.entry[0]!.changes[0]!.value.contacts![0]!.wa_id)).toEqual(['51999000002', '51999000003']);
  });

  it.each([
    ['own messages', { key: { remoteJid: '51999000001@s.whatsapp.net', fromMe: true, id: 'X' } }],
    ['groups', { key: { remoteJid: '120363@g.us', fromMe: false, id: 'X' } }],
    ['status broadcasts', { key: { remoteJid: 'status@broadcast', fromMe: false, id: 'X' } }],
    ['newsletters', { key: { remoteJid: '1@newsletter', fromMe: false, id: 'X' } }],
    ['protocol messages', { message: { protocolMessage: { type: 0 } } }],
  ])('ignores %s', async (_label, overrides) => {
    expect(await processInboundMessage(message(overrides), null, deps)).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('maps a reply to a message sent through the API to its original wamid and the business number', async () => {
    state.registerOutbound('OUT1', { wamid: 'wamid.out1', recipientId: '51999000001', category: 'service', sentAt: 0 });
    await processInboundMessage(message({
      message: { extendedTextMessage: { text: 'thanks', contextInfo: { stanzaId: 'OUT1' } } },
    }), null, deps);
    expect(sent[0]!.entry[0]!.changes[0]!.value.messages![0]!.context).toEqual({ from: '51900000000', id: 'wamid.out1' });
  });

  it('attaches downloaded media and reports download failures as 131052', async () => {
    deps.downloadMedia = vi.fn(async () => ({ ok: true as const, id: '111', url: 'http://x/111', mimeType: 'image/jpeg', sha256: '00' }));
    await processInboundMessage(message({ message: { imageMessage: { mimetype: 'image/jpeg' } } }), null, deps);
    expect(sent[0]!.entry[0]!.changes[0]!.value.messages![0]!.image).toMatchObject({ id: '111', url: 'http://x/111' });

    deps.downloadMedia = vi.fn(async () => { throw new Error('boom'); });
    await processInboundMessage(message({ message: { imageMessage: { mimetype: 'image/jpeg' } } }), null, deps);
    const failed = sent[1]!.entry[0]!.changes[0]!.value.messages![0]!;
    expect(failed.type).toBe('unsupported');
    expect(failed.errors![0]!.code).toBe(131052);
  });
});
