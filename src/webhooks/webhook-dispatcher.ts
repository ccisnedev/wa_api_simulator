import { createHmac } from 'node:crypto';

/**
 * Computes the HMAC-SHA256 signature for a webhook payload, formatted
 * exactly as Meta does: "sha256={hex_digest}".
 */
export function computeHmacSignature(rawBody: string, appSecret: string): string {
  const digest = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  return `sha256=${digest}`;
}

export interface DispatchOptions {
  /** Total attempts, including the first one. Default 5. */
  maxAttempts?: number;
  /** Delay before the second attempt; doubles on each retry (1s, 2s, 4s, ...). Default 1000. */
  baseDelayMs?: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * POSTs a webhook to the callback URL with `X-Hub-Signature-256`, like Meta.
 *
 * Meta retries any failed delivery (network error or non-2xx response) immediately and then with
 * decreasing frequency for up to 7 days. wa_api keeps the "retry on any failure" semantics but with
 * a bounded in-process exponential backoff (default 5 attempts: 0s, 1s, 2s, 4s, 8s); undelivered
 * webhooks are dropped after the last attempt.
 *
 * Never throws. Resolves to true when the callback acknowledged with 2xx.
 */
export async function dispatchWebhook(
  payload: unknown,
  callbackUrl: string,
  appSecret: string,
  options: DispatchOptions = {},
): Promise<boolean> {
  const maxAttempts = options.maxAttempts ?? 5;
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const sleep = options.sleep ?? defaultSleep;

  const rawBody = JSON.stringify(payload);
  const signature = computeHmacSignature(rawBody, appSecret);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(callbackUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signature,
        },
        body: rawBody,
      });
      if (response.ok) return true;
    } catch {
      // Network error — fall through to retry
    }

    if (attempt < maxAttempts) {
      await sleep(baseDelayMs * Math.pow(2, attempt - 1));
    }
  }
  return false;
}
