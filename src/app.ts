import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { SimulatorConfig } from './config.js';
import type { SimulatorState } from './state/simulator-state.js';
import type { DashboardSession } from './routes/dashboard.route.js';
import { createHealthRouter } from './routes/health.route.js';
import { createWebhookRouter } from './routes/webhook.route.js';
import { createTemplatesRouter } from './routes/templates.route.js';
import { createMessagesRouter } from './routes/messages.route.js';
import { createMediaRouter } from './routes/media.route.js';
import { createDashboardRouter } from './routes/dashboard.route.js';
import { graphVersionMiddleware } from './middleware/graph-version.js';
import { MetaError, invalidParam, sendMetaError } from './meta/errors.js';
import type { MessageGateway } from './outbound/gateway.js';
import type { MediaResolver } from './outbound/build-message.js';
import { StatusTracker } from './status/status-tracker.js';
import { createWebhookSink } from './webhooks/sink.js';
import { MediaService } from './media/media-service.js';

export interface AppSession extends DashboardSession {
  asStatusProvider: () => any;
  asGateway: () => MessageGateway;
}

export interface AppOptions {
  /** Shared with the Baileys receipt handler (main.ts). Default: one bound to the configured callback. */
  statusTracker?: StatusTracker;
  resolveMedia?: MediaResolver;
  /** Shared with the inbound media downloader (main.ts). Default: one on config.mediaDir. */
  media?: MediaService;
}

/**
 * Creates and configures the Express application with all routes.
 * Separated from the server start so the app can be tested without listening on a port.
 */
export function createApp(
  config: SimulatorConfig,
  state: SimulatorState,
  session: AppSession,
  options: AppOptions = {},
): express.Application {
  const app = express();
  const statusTracker = options.statusTracker ?? new StatusTracker({
    state,
    metadata: { displayPhoneNumber: config.phoneNumber, phoneNumberId: config.phoneNumberId, wabaId: config.wabaId },
    sink: createWebhookSink(config),
  });

  // Graph API paths are versioned (/v27.0/...). Accept any version, keep unprefixed paths working.
  app.use(graphVersionMiddleware);
  app.use(express.json({ limit: '5mb' }));

  // ── Routes (order matters: specific paths before parameterized catch-alls) ──
  app.use('/health', createHealthRouter(session.asStatusProvider()));
  if (config.verifyToken) {
    app.use('/webhook', createWebhookRouter(config.verifyToken));
  }
  app.use('/', createDashboardRouter(session));
  app.use('/', createTemplatesRouter(config.accessToken, config.wabaId));
  const media = options.media ?? new MediaService({
    state,
    mediaDir: config.mediaDir,
    signingKey: config.accessToken,
    maxLinkBytes: config.mediaMaxSizeMb * 1024 * 1024,
  });
  app.use('/', createMessagesRouter({
    accessToken: config.accessToken,
    phoneNumberId: config.phoneNumberId,
    state,
    gateway: session.asGateway(),
    statusTracker,
    resolveMedia: options.resolveMedia ?? media.resolve,
  }));
  // Media routes LAST — /:mediaId is a catch-all parameter
  app.use('/', createMediaRouter({
    accessToken: config.accessToken,
    phoneNumberId: config.phoneNumberId,
    media,
    ...(config.publicBaseUrl ? { publicBaseUrl: config.publicBaseUrl } : {}),
  }));

  // Unknown paths: Graph answers 400 + code 100 rather than an HTML 404.
  app.use((req: Request, res: Response) => {
    sendMetaError(res, new MetaError({
      code: 100,
      type: 'GraphMethodException',
      message: `Unsupported ${req.method.toLowerCase()} request.`,
    }));
  });

  // Malformed JSON bodies and any other unhandled error → Graph-shaped error.
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof MetaError) {
      sendMetaError(res, err);
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      sendMetaError(res, invalidParam('Request body is not valid JSON.'));
      return;
    }
    if (err?.type === 'entity.too.large') {
      sendMetaError(res, invalidParam('Request body too large.'));
      return;
    }
    sendMetaError(res, new MetaError({ code: 131000, httpStatus: 500, details: 'Internal error.' }));
  });

  return app;
}
