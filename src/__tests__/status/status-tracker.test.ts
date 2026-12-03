import { describe, it, expect, beforeEach } from 'vitest';
import { SimulatorState } from '../../state/simulator-state.js';
import { BAILEYS_STATUS, StatusTracker } from '../../status/status-tracker.js';
import type { WebhookPayload } from '../../webhooks/payloads.js';

const METADATA = { displayPhoneNumber: '51900000000', phoneNumberId: 'pnid', wabaId: 'waba' };
const JID = '51999000001@s.whatsapp.net';

describe('StatusTracker', () => {
  let state: SimulatorState;
  let sent: WebhookPayload[];
  let tracker: StatusTracker;

  beforeEach(() => {
    state = new SimulatorState();
    sent = [];
    tracker = new StatusTracker({ state, metadata: METADATA, sink: async p => { sent.push(p); }, now: () => 1_700_000_000_000 });
  });

  const statuses = () => sent.map(p => p.entry[0]!.changes[0]!.value.statuses![0]!);
  const update = (id: string, status: number, extra: Record<string, unknown> = {}) =>
    ({ key: { remoteJid: JID, id, fromMe: true }, update: { status, ...extra } });

  it('emits sent with pricing and no conversation object', async () => {
    await tracker.registerSent('B1', 'wamid.B1', '51999000001', 'service');
    expect(statuses()).toEqual([{
      id: 'wamid.B1',
      status: 'sent',
      timestamp: '1700000000',
      recipient_id: '51999000001',
      pricing: { billable: false, pricing_model: 'PMP', type: 'free_customer_service', category: 'service', subtype: 'free_tier' },
    }]);
  });

  it('maps delivered / read / played receipts, in order, using the receipt timestamp', async () => {
    await tracker.registerSent('B1', 'wamid.B1', '51999000001', 'utility');
    await tracker.handleBaileysUpdates([update('B1', BAILEYS_STATUS.DELIVERY_ACK, { messageTimestamp: 1700000100 })]);
    await tracker.handleBaileysUpdates([update('B1', BAILEYS_STATUS.READ)]);
    await tracker.handleBaileysUpdates([update('B1', BAILEYS_STATUS.PLAYED)]);
    expect(statuses().map(s => s.status)).toEqual(['sent', 'delivered', 'read', 'played']);
    expect(statuses()[1]!.timestamp).toBe('1700000100');
    // pricing travels with sent and the first of delivered/read only
    expect(statuses().map(s => Boolean(s.pricing))).toEqual([true, true, false, false]);
    expect(statuses()[1]!.pricing).toEqual({ billable: true, pricing_model: 'PMP', type: 'regular', category: 'utility' });
  });

  it('drops backwards or duplicate transitions (delivered after read)', async () => {
    await tracker.registerSent('B1', 'wamid.B1', '51999000001', 'service');
    await tracker.handleBaileysUpdates([update('B1', BAILEYS_STATUS.READ)]);
    await tracker.handleBaileysUpdates([update('B1', BAILEYS_STATUS.DELIVERY_ACK), update('B1', BAILEYS_STATUS.READ)]);
    expect(statuses().map(s => s.status)).toEqual(['sent', 'read']);
  });

  it('ignores messages not sent through the API and inbound updates', async () => {
    await tracker.handleBaileysUpdates([
      update('PHONE-SENT', BAILEYS_STATUS.READ),
      { key: { remoteJid: JID, id: 'X', fromMe: false }, update: { status: 4 } },
      { key: { remoteJid: JID, id: 'X', fromMe: true }, update: {} },
    ]);
    expect(sent).toHaveLength(0);
  });

  it('negative ack 463 → failed 131048, without contacts', async () => {
    state.recordContactName('51999000001', 'Ana');
    await tracker.registerSent('B1', 'wamid.B1', '51999000001', 'service');
    await tracker.handleBaileysUpdates([update('B1', BAILEYS_STATUS.ERROR, { messageStubParameters: ['463'] })]);
    const failed = sent[1]!.entry[0]!.changes[0]!.value;
    expect(failed.contacts).toBeUndefined();
    expect(failed.statuses![0]).toMatchObject({
      status: 'failed',
      errors: [{ code: 131048, title: 'Spam rate limit hit', href: expect.stringContaining('error-codes') }],
    });
    // contacts are included on non-failed statuses when the name is known
    expect(sent[0]!.entry[0]!.changes[0]!.value.contacts).toEqual([{ profile: { name: 'Ana' }, wa_id: '51999000001' }]);
  });

  it('other negative acks → failed 131000; nothing after failed', async () => {
    await tracker.registerSent('B1', 'wamid.B1', '51999000001', 'service');
    await tracker.handleBaileysUpdates([update('B1', BAILEYS_STATUS.ERROR, { messageStubParameters: ['479'] })]);
    await tracker.handleBaileysUpdates([update('B1', BAILEYS_STATUS.READ)]);
    expect(statuses().map(s => s.status)).toEqual(['sent', 'failed']);
    expect(statuses()[1]!.errors![0]!.code).toBe(131000);
  });

  it('echoes biz_opaque_callback_data on every status', async () => {
    await tracker.registerSent('B1', 'wamid.B1', '51999000001', 'service', 'ctx-1');
    await tracker.handleBaileysUpdates([update('B1', BAILEYS_STATUS.DELIVERY_ACK)]);
    expect(statuses().every(s => s.biz_opaque_callback_data === 'ctx-1')).toBe(true);
  });

  it('keeps going when the sink fails', async () => {
    let calls = 0;
    tracker = new StatusTracker({ state, metadata: METADATA, sink: async () => { calls++; throw new Error('down'); } });
    await tracker.registerSent('B1', 'wamid.B1', '51999000001', 'service');
    await tracker.handleBaileysUpdates([update('B1', BAILEYS_STATUS.DELIVERY_ACK)]);
    expect(calls).toBe(2);
  });
});
