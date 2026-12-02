import { dispatchWebhook } from './webhook-dispatcher.js';
import type { WebhookPayload } from './payloads.js';

export type WebhookSink = (payload: WebhookPayload) => Promise<void>;

/**
 * Webhook sink bound to the configured callback. Without CALLBACK_URL + APP_SECRET, webhooks are
 * dropped (Meta also requires a subscribed callback to deliver anything).
 */
export function createWebhookSink(
  config: { callbackUrl: string | undefined; appSecret: string | undefined },
  onUndelivered?: (payload: WebhookPayload) => void,
): WebhookSink {
  return async (payload) => {
    if (!config.callbackUrl || !config.appSecret) return;
    const delivered = await dispatchWebhook(payload, config.callbackUrl, config.appSecret);
    if (!delivered) onUndelivered?.(payload);
  };
}
