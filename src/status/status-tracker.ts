import { webhookError } from '../meta/errors.js';
import type { MetaMessageStatus, OutboundRecord, PricingCategory, SimulatorState } from '../state/simulator-state.js';
import {
  buildStatusWebhook,
  pricingFor,
  type BusinessMetadata,
  type WebhookPayload,
  type WebhookStatus,
} from '../webhooks/payloads.js';

/** Baileys `proto.WebMessageInfo.Status` values. */
export const BAILEYS_STATUS = {
  ERROR: 0,
  PENDING: 1,
  SERVER_ACK: 2,
  DELIVERY_ACK: 3,
  READ: 4,
  PLAYED: 5,
} as const;

const RANK: Record<MetaMessageStatus, number> = { sent: 1, delivered: 2, read: 3, played: 4, failed: 99 };

/** Shape of a Baileys `messages.update` item (only the fields wa_api uses). */
export interface BaileysMessageUpdate {
  key: { remoteJid?: string | null; id?: string | null; fromMe?: boolean | null };
  update: { status?: number | null; messageTimestamp?: number | null; messageStubParameters?: unknown[] | null };
}

import type { WebhookSink } from '../webhooks/sink.js';

function mapBaileysStatus(status: number): MetaMessageStatus | undefined {
  switch (status) {
    case BAILEYS_STATUS.ERROR: return 'failed';
    case BAILEYS_STATUS.SERVER_ACK: return 'sent';
    case BAILEYS_STATUS.DELIVERY_ACK: return 'delivered';
    case BAILEYS_STATUS.READ: return 'read';
    case BAILEYS_STATUS.PLAYED: return 'played';
    default: return undefined;
  }
}

/**
 * Maps a Baileys send error (ack `error` attribute, carried in `messageStubParameters`) to a Cloud API
 * error code. 463 (missing privacy token / restricted account) and reach-out timelocks are
 * WhatsApp's anti-spam restrictions → 131048 (Spam rate limit hit). Anything else → 131000.
 */
function failureFromStub(stub: unknown[] | null | undefined): { code: number; details: string } {
  const values = (stub ?? []).map(v => String(v));
  if (values.some(v => v.includes('463')) || values.some(v => /reach.?out|restrict/i.test(v))) {
    return {
      code: 131048,
      details: `WhatsApp rejected the message: the linked account is restricted from reaching this recipient (ack error ${values[0] ?? 'unknown'}).`,
    };
  }
  return { code: 131000, details: `WhatsApp rejected the message (ack error ${values[0] ?? 'unknown'}).` };
}

export interface StatusTrackerDeps {
  state: SimulatorState;
  metadata: BusinessMetadata;
  sink: WebhookSink;
  now?: () => number;
}

/**
 * Turns Baileys delivery signals into Cloud API `statuses` webhooks.
 *
 * - `sent` is emitted when Baileys has relayed the message to WhatsApp's server
 *   (sendMessage resolved), since Baileys does not surface a server ack event.
 * - `delivered` / `read` / `played` come from Baileys receipts (`messages.update`).
 * - `failed` comes from a negative ack (status ERROR) or from a send rejected by wa_api's own rules
 *   (e.g. 131047 outside the customer service window), which Meta also reports asynchronously.
 *
 * Statuses only move forward (a late `delivered` after `read` is dropped) and webhooks for the same
 * message are dispatched in order.
 */
export class StatusTracker {
  private readonly chains = new Map<string, Promise<void>>();
  private readonly now: () => number;

  constructor(private readonly deps: StatusTrackerDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  /** Registers an outbound message (keyed by its Baileys id) and emits its `sent` status. */
  async registerSent(
    baileysId: string,
    wamid: string,
    recipientId: string,
    category: PricingCategory,
    bizOpaqueCallbackData?: string,
  ): Promise<void> {
    const record: OutboundRecord = {
      wamid,
      recipientId,
      category,
      sentAt: this.now(),
      ...(bizOpaqueCallbackData ? { bizOpaqueCallbackData } : {}),
    };
    this.deps.state.registerOutbound(baileysId, record);
    await this.transition(record, 'sent', this.seconds());
  }

  /** Emits a `failed` status for a message that never reached WhatsApp. */
  async reportFailed(
    wamid: string,
    recipientId: string,
    code: number,
    details: string,
    bizOpaqueCallbackData?: string,
  ): Promise<void> {
    const status: WebhookStatus = {
      id: wamid,
      status: 'failed',
      timestamp: String(this.seconds()),
      recipient_id: recipientId,
      ...(bizOpaqueCallbackData ? { biz_opaque_callback_data: bizOpaqueCallbackData } : {}),
      errors: [webhookError(code, details)],
    };
    await this.enqueue(wamid, buildStatusWebhook(this.deps.metadata, status));
  }

  /** Handles a batch of Baileys `messages.update` events. Unknown (non-API) messages are ignored. */
  async handleBaileysUpdates(updates: BaileysMessageUpdate[]): Promise<void> {
    const work: Promise<void>[] = [];
    for (const { key, update } of updates) {
      if (!key?.fromMe || !key.id || typeof update?.status !== 'number') continue;
      const record = this.deps.state.getOutbound(key.id);
      if (!record) continue;
      const status = mapBaileysStatus(update.status);
      if (!status) continue;
      const ts = typeof update.messageTimestamp === 'number' && update.messageTimestamp > 0
        ? update.messageTimestamp
        : this.seconds();
      const failure = status === 'failed' ? failureFromStub(update.messageStubParameters) : undefined;
      work.push(this.transition(record, status, ts, failure));
    }
    await Promise.all(work);
  }

  private async transition(
    record: OutboundRecord,
    status: MetaMessageStatus,
    timestamp: number,
    failure?: { code: number; details: string },
  ): Promise<void> {
    const previous = record.lastStatus;
    if (previous === 'failed') return;
    if (previous && status !== 'failed' && RANK[status] <= RANK[previous]) return;
    record.lastStatus = status;

    const entry: WebhookStatus = {
      id: record.wamid,
      status,
      timestamp: String(timestamp),
      recipient_id: record.recipientId,
      ...(record.bizOpaqueCallbackData ? { biz_opaque_callback_data: record.bizOpaqueCallbackData } : {}),
    };
    // Pricing travels with `sent` and with the first of `delivered` / `read`.
    if (status === 'sent') {
      entry.pricing = pricingFor(record.category);
    } else if ((status === 'delivered' || status === 'read') && !record.pricingReported) {
      entry.pricing = pricingFor(record.category);
      record.pricingReported = true;
    }
    if (failure) entry.errors = [webhookError(failure.code, failure.details)];

    const name = this.deps.state.getContactName(record.recipientId);
    const contact = name ? { profile: { name }, wa_id: record.recipientId } : undefined;
    await this.enqueue(record.wamid, buildStatusWebhook(this.deps.metadata, entry, contact));
  }

  /** Dispatches webhooks of the same message sequentially, preserving status order. */
  private enqueue(wamid: string, payload: WebhookPayload): Promise<void> {
    const previous = this.chains.get(wamid) ?? Promise.resolve();
    const next = previous.then(() => this.deps.sink(payload)).catch(() => {});
    this.chains.set(wamid, next);
    void next.then(() => {
      if (this.chains.get(wamid) === next) this.chains.delete(wamid);
    });
    return next;
  }

  private seconds(): number {
    return Math.floor(this.now() / 1000);
  }
}
