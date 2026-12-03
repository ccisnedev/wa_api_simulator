import { loadConfig } from './config.js';
import { loadState, saveState } from './state/persistence.js';
import { BaileysSession } from './baileys/session.js';
import type { LidResolver } from './baileys/jid-resolver.js';
import { processInboundMessage } from './inbound/inbound-processor.js';
import { StatusTracker } from './status/status-tracker.js';
import { createWebhookSink } from './webhooks/sink.js';
import { loadTemplatesFile } from './templates/templates.js';
import { MediaService } from './media/media-service.js';
import { createInboundMediaDownloader } from './media/inbound-media.js';
import { createApp } from './app.js';
import pino from 'pino';

const logger = pino({ transport: { target: 'pino-pretty' } });

// ── 0. Process-level safety net ──
// A single unhandled error must NEVER kill the process: if it did, the
// container would die and (after exhausting Docker's restart budget) leave
// the simulator permanently down, returning 502 to callers. We log and keep
// running so /health and /messages stay responsive (the latter returns 503
// while the WhatsApp session is unavailable).
process.on('uncaughtException', (err) => {
  logger.error(err, 'Uncaught exception — process kept alive');
});

process.on('unhandledRejection', (reason) => {
  logger.error({ reason }, 'Unhandled promise rejection — process kept alive');
});

// ── 1. Load configuration ──
const config = loadConfig();
logger.info('Config loaded — port=%d phone=%s', config.port, config.phoneNumber);

// ── 2. Restore state from JSON ──
const STATE_FILE = './state.json';
const state = loadState(STATE_FILE);
logger.info('State restored from %s', STATE_FILE);

// Persist state every 10 seconds
const persistInterval = setInterval(() => {
  saveState(state, STATE_FILE);
}, 10_000);

// ── 3. Webhooks: inbound messages and delivery statuses ──
if (config.templatesFile) {
  const count = loadTemplatesFile(config.templatesFile);
  logger.info('Loaded %d templates from %s', count, config.templatesFile);
}

const metadata = {
  displayPhoneNumber: config.phoneNumber,
  phoneNumberId: config.phoneNumberId,
  wabaId: config.wabaId,
};
const sink = createWebhookSink(config, (payload) => {
  logger.error({ payload }, 'Webhook not delivered after all retries — dropped');
});
const statusTracker = new StatusTracker({ state, metadata, sink });

const media = new MediaService({
  state,
  mediaDir: config.mediaDir,
  signingKey: config.accessToken,
  maxLinkBytes: config.mediaMaxSizeMb * 1024 * 1024,
});
// Received media expires after 7 days and uploads after 30, as on Meta.
const purgeInterval = setInterval(() => {
  const removed = media.purgeExpired();
  if (removed) logger.info('Purged %d expired media files', removed);
}, 60 * 60 * 1000);
purgeInterval.unref();

const downloadMedia = createInboundMediaDownloader({
  media,
  fetchMedia: (waMessage) => session.downloadMedia(waMessage),
  maxBytes: config.mediaMaxSizeMb * 1024 * 1024,
  publicBaseUrl: config.publicBaseUrl ?? `http://localhost:${config.port}`,
});

// ── 4. Create Baileys session ──
const session = new BaileysSession({
  authDir: './auth_info_baileys',
  onInboundMessage: async (msg: any, lidResolver: LidResolver | null) => {
    try {
      const payload = await processInboundMessage(msg, lidResolver, { state, metadata, sink, downloadMedia });
      if (payload) {
        logger.info('Webhook dispatched for message %s', payload.entry[0]?.changes[0]?.value.messages?.[0]?.id);
      }
    } catch (err) {
      logger.error(err, 'Failed to process inbound message');
    }
  },
  onStatusUpdate: async (update: any) => {
    if (update?.type !== 'messages.update') return;
    try {
      await statusTracker.handleBaileysUpdates(update.updates ?? []);
    } catch (err) {
      logger.error(err, 'Failed to process status update');
    }
  },
});

const app = createApp(config, state, session, { statusTracker, media });

// ── 5. Start server ──
const server = app.listen(config.port, () => {
  logger.info('WhatsApp API Simulator listening on http://localhost:%d', config.port);
  logger.info('Dashboard: http://localhost:%d/dashboard', config.port);
});

// ── 6. Connect to WhatsApp (only if credentials exist) ──
if (session.hasCredentials()) {
  session.connect().then(() => {
    logger.info('Baileys session connection initiated');
  }).catch((err) => {
    logger.error(err, 'Failed to initiate Baileys connection');
  });
} else {
  logger.info('No credentials found — waiting for device linking via dashboard');
}

// ── 7. Graceful shutdown ──
function gracefulShutdown(signal: string) {
  logger.info('Received %s — shutting down gracefully', signal);

  clearInterval(persistInterval);
  saveState(state, STATE_FILE);
  logger.info('State persisted to %s', STATE_FILE);

  session.disconnect().then(() => {
    logger.info('Baileys session disconnected');
    server.close(() => {
      logger.info('HTTP server closed');
      process.exit(0);
    });
  }).catch(() => {
    server.close(() => process.exit(1));
  });
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
