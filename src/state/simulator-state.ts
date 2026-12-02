/** Duration of WhatsApp's customer service window in milliseconds (24 hours). */
const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Upper bound for the outbound message registry (oldest entries are evicted first). */
const MAX_OUTBOUND_ENTRIES = 20_000;

/** Metadata for a media file stored locally by wa_api. */
export interface MediaEntry {
  mediaId: string;
  localPath: string;
  mimeType: string;
  fileSize: number;
  /** Hex SHA-256 of the file content. */
  sha256: string;
  downloadedAt: number;
  /** `inbound` = received from a WhatsApp user (Meta keeps it 7 days); `uploaded` = POST /media (30 days). */
  origin?: 'inbound' | 'uploaded';
  filename?: string;
}

export type MetaMessageStatus = 'sent' | 'delivered' | 'read' | 'played' | 'failed';

/** Pricing category used in `statuses[].pricing.category`. */
export type PricingCategory = 'service' | 'utility' | 'marketing' | 'authentication';

/** A message sent through POST /messages, indexed by its Baileys id, to correlate status receipts. */
export interface OutboundRecord {
  wamid: string;
  /** wa_id of the recipient (digits). */
  recipientId: string;
  category: PricingCategory;
  sentAt: number;
  lastStatus?: MetaMessageStatus;
  /** Whether `pricing` was already attached to a delivered/read status. */
  pricingReported?: boolean;
  /** Echoed in every status webhook, as Meta does. */
  bizOpaqueCallbackData?: string;
}

/** Serializable snapshot of wa_api's in-memory state. */
export interface SimulatorStateSnapshot {
  lastInboundAt: Record<string, number>;
  mediaStore: Record<string, MediaEntry>;
  outbound?: Record<string, OutboundRecord>;
  contactNames?: Record<string, string>;
}

/**
 * Holds wa_api's runtime state: customer service windows, media registry, the outbound message
 * registry (Baileys id → wamid) and the last known profile name of each contact.
 * Serialized to JSON for crash-safe persistence (see persistence.ts).
 */
export class SimulatorState {
  private lastInboundAt: Record<string, number> = {};
  private mediaStore: Record<string, MediaEntry> = {};
  private outbound: Record<string, OutboundRecord> = {};
  private contactNames: Record<string, string> = {};

  /** Records the timestamp of the most recent inbound message from a phone number. */
  recordInbound(phone: string, timestamp: number): void {
    this.lastInboundAt[phone] = timestamp;
  }

  /**
   * Checks whether a free-form (non-template) message can be sent to this phone.
   * Returns true only if the user sent a message within the last 24 hours.
   */
  isWithin24hWindow(phone: string, now: number = Date.now()): boolean {
    const lastTimestamp = this.lastInboundAt[phone];
    if (lastTimestamp === undefined) return false;
    return (now - lastTimestamp) < WINDOW_MS;
  }

  /** Registers a locally-stored media file so it can be served via the REST API. */
  registerMedia(entry: MediaEntry): void {
    this.mediaStore[entry.mediaId] = entry;
  }

  /** Retrieves metadata for a media file by its id. */
  getMedia(mediaId: string): MediaEntry | undefined {
    return this.mediaStore[mediaId];
  }

  removeMedia(mediaId: string): void {
    delete this.mediaStore[mediaId];
  }

  listMedia(): MediaEntry[] {
    return Object.values(this.mediaStore);
  }

  registerOutbound(baileysId: string, record: OutboundRecord): void {
    this.outbound[baileysId] = record;
    const ids = Object.keys(this.outbound);
    for (let i = 0; i < ids.length - MAX_OUTBOUND_ENTRIES; i++) {
      delete this.outbound[ids[i]!];
    }
  }

  getOutbound(baileysId: string): OutboundRecord | undefined {
    return this.outbound[baileysId];
  }

  recordContactName(waId: string, name: string): void {
    if (name) this.contactNames[waId] = name;
  }

  getContactName(waId: string): string | undefined {
    return this.contactNames[waId];
  }

  /** Exports the full state as a plain object suitable for JSON.stringify. */
  toJSON(): SimulatorStateSnapshot {
    return {
      lastInboundAt: { ...this.lastInboundAt },
      mediaStore: { ...this.mediaStore },
      outbound: { ...this.outbound },
      contactNames: { ...this.contactNames },
    };
  }

  /** Reconstructs a SimulatorState from a previously-exported snapshot (older snapshots included). */
  static fromJSON(snapshot: SimulatorStateSnapshot): SimulatorState {
    const instance = new SimulatorState();
    instance.lastInboundAt = { ...(snapshot.lastInboundAt ?? {}) };
    instance.mediaStore = { ...(snapshot.mediaStore ?? {}) };
    instance.outbound = { ...(snapshot.outbound ?? {}) };
    instance.contactNames = { ...(snapshot.contactNames ?? {}) };
    return instance;
  }
}
