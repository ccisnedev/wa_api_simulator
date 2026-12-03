import makeWASocket, {
  downloadMediaMessage,
  useMultiFileAuthState,
  DisconnectReason,
  Browsers,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import type { WASocket, BaileysEventMap, ConnectionState, WAMessage } from '@whiskeysockets/baileys';
import type { Boom } from '@hapi/boom';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import type { SessionStatusProvider } from '../routes/health.route.js';
import type { MessageGateway, OutboundContent } from '../outbound/gateway.js';
import type { WaKey } from '../meta/wamid.js';
import type { LidResolver } from './jid-resolver.js';

export interface BaileysSessionConfig {
  authDir: string;
  onInboundMessage: (message: any, lidResolver: LidResolver | null) => void;
  onStatusUpdate: (update: any) => void;
}

interface OutboundLidResolver {
  getLIDForPN(pn: string): Promise<string | null>;
}

const MAX_RECONNECT_ATTEMPTS = 5;

/** Messages kept in memory so `context.message_id` replies can quote the original content. */
const MESSAGE_CACHE_SIZE = 2000;

/** WhatsApp clears the typing indicator after 25 s; wa_api sends "paused" at the same point. */
export const TYPING_TIMEOUT_MS = 25_000;

function isUnavailableError(error: unknown): boolean {
  return error instanceof Error && /session not connected|connection closed|stream errored/i.test(error.message);
}

/**
 * Manages the Baileys WhatsApp Web session lifecycle:
 * connect, disconnect, QR code tracking, and automatic reconnection.
 *
 * Decoupled from Express routes via the SessionStatusProvider and MessageSender interfaces,
 * so every consumer can be tested independently.
 */
export class BaileysSession {
  private sock: WASocket | null = null;
  private saveCreds: (() => Promise<void>) | null = null;
  private connected = false;
  private qrCode: string | undefined;
  private phone: string | undefined;
  private reconnectAttempts = 0;
  private isPairing = false;
  private dashboardState: 'idle' | 'pairing_qr' | 'qr_expired' | 'connecting' | 'connected' | 'replaced' | 'error' = 'idle';
  private statusMessage = '';
  private readonly config: BaileysSessionConfig;
  private readonly logger = pino({ level: 'silent' });
  private readonly appLogger = pino({ transport: { target: 'pino-pretty' } });
  private readonly messageCache = new Map<string, WAMessage>();
  private readonly typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(config: BaileysSessionConfig) {
    this.config = config;
  }

  /** Establishes the Baileys WebSocket connection and starts listening for events. */
  async connect(): Promise<void> {
    // Clean up any existing socket before creating a new one
    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners('connection.update');
        this.sock.ev.removeAllListeners('creds.update');
        this.sock.ev.removeAllListeners('messages.upsert');
        this.sock.ev.removeAllListeners('messages.update');
        this.sock.ev.removeAllListeners('message-receipt.update');
        await this.sock.end(undefined);
      } catch { /* ignore */ }
      this.sock = null;
    }

    if (this.hasCredentials()) {
      this.isPairing = false;
      this.dashboardState = 'connecting';
    } else {
      this.isPairing = true;
      this.dashboardState = 'pairing_qr';
    }

    const { state, saveCreds } = await useMultiFileAuthState(this.config.authDir);
    this.saveCreds = saveCreds;

    // Fetch the latest WhatsApp Web version to avoid 405 Connection Failure
    const { version } = await fetchLatestBaileysVersion();
    this.appLogger.info('Using WhatsApp Web version: %s', version.join('.'));

    this.sock = makeWASocket({
      auth: state,
      version,
      browser: Browsers.ubuntu('WA API Simulator'),
      logger: this.logger,
    });

    this.sock.ev.on('connection.update', (update: Partial<ConnectionState>) => {
      this.handleConnectionUpdate(update);
    });

    this.sock.ev.on('creds.update', async () => {
      await this.saveCreds?.();
    });

    this.sock.ev.on('messages.upsert', (event: BaileysEventMap['messages.upsert']) => {
      const lidResolver: LidResolver | null =
        (this.sock as any)?.signalRepository?.lidMapping ?? null;
      for (const msg of event.messages) {
        this.cacheMessage(msg);
        if (msg.key.fromMe) continue;
        this.config.onInboundMessage(msg, lidResolver);
      }
    });

    this.sock.ev.on('messages.update', (updates: BaileysEventMap['messages.update']) => {
      this.config.onStatusUpdate({ type: 'messages.update', updates });
      for (const update of updates) {
        this.appLogger.info({ key: update.key, update: update.update }, 'Message update received');
        this.logPotentialRestriction(update);
      }
    });

    this.sock.ev.on('message-receipt.update', (receipts: BaileysEventMap['message-receipt.update']) => {
      this.config.onStatusUpdate({ type: 'message-receipt.update', receipts });
      this.appLogger.info({ receipts }, 'Message receipt update received');
    });
  }

  /** Closes the session. If clearAuth is true, deletes stored credentials. */
  async disconnect(clearAuth = false): Promise<void> {
    if (this.sock) {
      this.sock.ev.removeAllListeners('connection.update');
      this.sock.ev.removeAllListeners('creds.update');
      this.sock.ev.removeAllListeners('messages.upsert');
      this.sock.ev.removeAllListeners('messages.update');
      this.sock.ev.removeAllListeners('message-receipt.update');
      if (clearAuth) {
        try { await this.sock.logout(); } catch { /* already disconnected */ }
      } else {
        try { await this.sock.end(undefined); } catch { /* ignore */ }
      }
    }
    if (clearAuth) {
      this.clearAuthDirectory();
    }
    this.sock = null;
    this.connected = false;
    this.qrCode = undefined;
    this.phone = undefined;
    this.reconnectAttempts = 0;
    this.isPairing = false;
    this.dashboardState = 'idle';
    this.statusMessage = '';
  }

  isConnected(): boolean {
    return this.connected;
  }

  currentQR(): string | undefined {
    return this.qrCode;
  }

  phoneNumber(): string | undefined {
    return this.phone;
  }

  hasCredentials(): boolean {
    return existsSync(`${this.config.authDir}/creds.json`);
  }

  getDashboardStatus(): string {
    return this.dashboardState;
  }

  getStatusMessage(): string {
    return this.statusMessage;
  }

  /** Returns the socket for direct use (e.g., sending messages). */
  socket(): WASocket | null {
    return this.sock;
  }

  /** Adapter so Express routes can query session status without coupling to Baileys. */
  asStatusProvider(): SessionStatusProvider {
    return {
      isConnected: () => this.isConnected(),
      phoneNumber: () => this.phoneNumber(),
    };
  }

  /**
   * Adapter so Express routes can talk to WhatsApp without coupling to Baileys
   * (send any content, mark as read, typing indicator).
   */
  asGateway(): MessageGateway {
    return {
      send: (waId, content, options) => this.sendContent(waId, content, options?.quoted),
      markRead: key => this.markRead(key),
      sendTyping: key => this.sendTyping(key),
    };
  }

  /** Downloads the media of a received message (re-requesting it from the sender if it expired). */
  async downloadMedia(message: WAMessage): Promise<Buffer> {
    const sock = this.requireSocket();
    return downloadMediaMessage(message, 'buffer', {}, {
      logger: this.logger,
      reuploadRequest: sock.updateMediaMessage,
    });
  }

  private requireSocket(): WASocket {
    if (!this.sock || !this.connected) {
      throw new Error('Session not connected');
    }
    return this.sock;
  }

  private async sendContent(phoneNumber: string, content: OutboundContent, quoted?: WaKey): Promise<WaKey> {
    const sock = this.requireSocket();
    const jid = await this.resolveOutboundJid(phoneNumber);
    try {
      this.clearTyping(jid);
      const options = quoted ? { quoted: this.quotedMessage(quoted) } : undefined;
      this.appLogger.info({ phoneNumber, jid }, 'Dispatching outbound WhatsApp message');
      const result = await sock.sendMessage(jid, content, options);
      if (!result?.key?.id) {
        throw new Error('Baileys did not return a message key');
      }
      this.cacheMessage(result);
      this.appLogger.info({ phoneNumber, jid, messageId: result.key.id }, 'Outbound WhatsApp message accepted by Baileys');
      return {
        remoteJid: result.key.remoteJid ?? jid,
        id: result.key.id,
        fromMe: true,
      };
    } catch (error) {
      throw this.translateError(error);
    }
  }

  private async markRead(key: WaKey): Promise<void> {
    const sock = this.requireSocket();
    try {
      await sock.readMessages([{
        remoteJid: key.remoteJid,
        id: key.id,
        fromMe: false,
        ...(key.participant ? { participant: key.participant } : {}),
      }]);
    } catch (error) {
      throw this.translateError(error);
    }
  }

  private async sendTyping(key: WaKey): Promise<void> {
    const sock = this.requireSocket();
    const jid = key.remoteJid;
    try {
      await sock.sendPresenceUpdate('composing', jid);
    } catch (error) {
      throw this.translateError(error);
    }
    this.clearTyping(jid, false);
    const timer = setTimeout(() => {
      this.typingTimers.delete(jid);
      this.sock?.sendPresenceUpdate('paused', jid).catch(() => {});
    }, TYPING_TIMEOUT_MS);
    timer.unref?.();
    this.typingTimers.set(jid, timer);
  }

  /** Stops a pending typing indicator (a reply clears it, as on WhatsApp). */
  private clearTyping(jid: string, sendPaused = false): void {
    const timer = this.typingTimers.get(jid);
    if (!timer) return;
    clearTimeout(timer);
    this.typingTimers.delete(jid);
    if (sendPaused) this.sock?.sendPresenceUpdate('paused', jid).catch(() => {});
  }

  private translateError(error: unknown): unknown {
    if (isUnavailableError(error)) {
      this.connected = false;
      return new Error('Session not connected');
    }
    return error;
  }

  private cacheMessage(message: WAMessage): void {
    const id = message?.key?.id;
    if (!id) return;
    this.messageCache.delete(id);
    this.messageCache.set(id, message);
    if (this.messageCache.size > MESSAGE_CACHE_SIZE) {
      const oldest = this.messageCache.keys().next().value;
      if (oldest !== undefined) this.messageCache.delete(oldest);
    }
  }

  /** WAMessage to quote: the cached original when available, otherwise a key-only stub. */
  private quotedMessage(key: WaKey): WAMessage {
    const cached = this.messageCache.get(key.id);
    if (cached) return cached;
    return {
      key: {
        remoteJid: key.remoteJid,
        id: key.id,
        fromMe: key.fromMe,
        ...(key.participant ? { participant: key.participant } : {}),
      },
      message: { conversation: '' },
    } as WAMessage;
  }

  /**
   * Exposed for testing — simulates a connection.update event.
   * In production, Baileys emits this automatically.
   */
  /* @internal */
  emitConnectionUpdate(update: Partial<ConnectionState>): void {
    this.handleConnectionUpdate(update);
  }

  private clearAuthDirectory(): void {
    if (!existsSync(this.config.authDir)) {
      return;
    }

    try {
      for (const entry of readdirSync(this.config.authDir)) {
        rmSync(path.join(this.config.authDir, entry), { recursive: true, force: true });
      }
    } catch (error) {
      this.appLogger.warn(
        { error, authDir: this.config.authDir },
        'Failed to clear auth directory after terminal disconnect',
      );
    }
  }

  private currentLidResolver(): OutboundLidResolver | null {
    const lidMapping = (this.sock as any)?.signalRepository?.lidMapping;
    if (!lidMapping?.getLIDForPN) {
      return null;
    }

    return lidMapping as OutboundLidResolver;
  }

  private async resolveOutboundJid(phoneNumber: string): Promise<string> {
    const pnJid = `${phoneNumber}@s.whatsapp.net`;
    const lidResolver = this.currentLidResolver();

    if (!lidResolver) {
      return pnJid;
    }

    try {
      const lidJid = await lidResolver.getLIDForPN(pnJid);
      if (lidJid) {
        this.appLogger.info({ phoneNumber, pnJid, lidJid }, 'Resolved outbound recipient to LID');
        return lidJid;
      }
    } catch (error) {
      this.appLogger.warn({ error, phoneNumber, pnJid }, 'Failed to resolve outbound LID, falling back to PN');
    }

    return pnJid;
  }

  private logPotentialRestriction(update: BaileysEventMap['messages.update'][number]): void {
    const stubParameters = ((update as any)?.update?.messageStubParameters ?? []) as unknown[];
    const has463Signal = stubParameters.some(value => String(value).includes('463'));
    if (!has463Signal) {
      return;
    }

    this.appLogger.warn(
      { key: update.key, stubParameters },
      'Potential WhatsApp reach-out restriction detected (463)',
    );
  }

  // ── Private ──

  private handleConnectionUpdate(update: Partial<ConnectionState>): void {
    const { connection, lastDisconnect, qr } = update as any;

    if (qr) {
      this.qrCode = qr;
      this.connected = false;
      this.dashboardState = 'pairing_qr';
      this.appLogger.info('QR code received — open http://localhost:3001/dashboard to scan');
    }

    if (connection === 'open') {
      this.connected = true;
      this.qrCode = undefined;
      this.reconnectAttempts = 0;
      this.isPairing = false;
      this.dashboardState = 'connected';
      this.statusMessage = '';
      this.phone = this.sock?.user?.id?.replace(/@.*/, '').replace(/:.*/, '');
      this.appLogger.info('WhatsApp connected — phone: %s', this.phone);
    }

    if (connection === 'close') {
      this.connected = false;

      const error = lastDisconnect?.error;
      const statusCode = (error as Boom)?.output?.statusCode;

      this.appLogger.error('Connection closed — statusCode=%d error=%s', statusCode, error?.message ?? 'unknown');

      if (statusCode === 408 && this.isPairing) {
        // QR timeout — user didn't scan in time
        this.dashboardState = 'qr_expired';
        this.statusMessage = 'El código QR expiró';
        this.qrCode = undefined;
      } else if (statusCode === 401 || statusCode === 500) {
        // Terminal — session invalidated by WhatsApp
        this.clearAuthDirectory();
        this.dashboardState = 'idle';
        this.statusMessage = 'Sesión cerrada por WhatsApp';
        this.isPairing = false;
        this.qrCode = undefined;
      } else if (statusCode === 440) {
        // Conflict — another device took over
        this.dashboardState = 'replaced';
        this.statusMessage = 'WhatsApp está abierto en otro dispositivo';
      } else if (statusCode === 428 || statusCode === 503 || (statusCode === 408 && !this.isPairing)) {
        // Transient — recoverable with backoff
        this.dashboardState = 'connecting';
        if (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
          this.reconnectAttempts++;
          const backoffMs = Math.min(Math.pow(2, this.reconnectAttempts) * 1000, 30_000);
          this.appLogger.info('Reconnecting in %dms (attempt %d/%d)', backoffMs, this.reconnectAttempts, MAX_RECONNECT_ATTEMPTS);
          setTimeout(() => this.connect(), backoffMs);
        }
      } else if (statusCode === 403 || statusCode === 411) {
        // Fatal — unrecoverable
        this.dashboardState = 'error';
        this.statusMessage = statusCode === 403
          ? 'Acceso prohibido por WhatsApp'
          : 'Incompatibilidad de dispositivos';
      } else if (statusCode === 515) {
        // Restart required
        setTimeout(() => this.connect(), 0);
      }
    }
  }
}
