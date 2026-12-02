import { randomBytes } from 'node:crypto';
import type { Response } from 'express';

/**
 * Graph API / WhatsApp Cloud API error contract.
 *
 * Shape (https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes):
 *
 *   { "error": { "message": "(#<code>) <title>", "type": "<type>", "code": <code>,
 *                "error_data": { "messaging_product": "whatsapp", "details": "<details>" },
 *                "fbtrace_id": "<trace>" } }
 *
 * `error_subcode` is deprecated since v16.0 and is never emitted.
 */
export interface MetaErrorBody {
  error: {
    message: string;
    type: string;
    code: number;
    error_data?: { messaging_product: 'whatsapp'; details: string };
    fbtrace_id: string;
  };
}

/** Error entry as it appears inside webhooks (`statuses[].errors[]`, `messages[].errors[]`). */
export interface MetaWebhookError {
  code: number;
  title: string;
  message: string;
  error_data: { details: string };
  href?: string;
}

export const ERROR_CODES_HREF = '/documentation/business-messaging/whatsapp/support/error-codes';

/** Titles for the codes wa_api can emit. Titles mirror the ones Meta puts in `message`. */
const TITLES: Record<number, string> = {
  100: 'Invalid parameter',
  190: 'Invalid OAuth access token - Cannot parse access token',
  130429: 'Rate limit hit',
  131000: 'Something went wrong',
  131008: 'Required parameter is missing',
  131009: 'Parameter value is not valid',
  131021: 'Recipient cannot be sender',
  131026: 'Message undeliverable',
  131047: 'Re-engagement message',
  131048: 'Spam rate limit hit',
  131051: 'Unsupported message type',
  131052: 'Media download error',
  131053: 'Media upload error',
  131056: '(Business Account, Consumer Account) pair rate limit hit',
  132000: 'Number of parameters does not match the expected number of params',
  132001: 'Template name does not exist in the translation',
  132012: 'Parameter format does not match format in the created template',
};

export function titleFor(code: number): string {
  return TITLES[code] ?? 'Something went wrong';
}

/** Random trace id with the same alphabet/length as Meta's (`Az8or2yhqkZfEZ-_4Qn_Bam`). */
export function newFbtraceId(): string {
  return randomBytes(17).toString('base64url').slice(0, 23);
}

export interface MetaErrorInit {
  code: number;
  httpStatus?: number;
  details?: string;
  /** Overrides the default `(#code) title` message. */
  message?: string;
  type?: string;
}

/** Throwable representation of a Graph API error. */
export class MetaError extends Error {
  readonly code: number;
  readonly httpStatus: number;
  readonly details: string | undefined;
  readonly type: string;

  constructor(init: MetaErrorInit) {
    super(init.message ?? `(#${init.code}) ${titleFor(init.code)}`);
    this.code = init.code;
    this.httpStatus = init.httpStatus ?? 400;
    this.details = init.details;
    this.type = init.type ?? 'OAuthException';
  }

  toBody(): MetaErrorBody {
    return {
      error: {
        message: this.message,
        type: this.type,
        code: this.code,
        ...(this.details !== undefined
          ? { error_data: { messaging_product: 'whatsapp' as const, details: this.details } }
          : {}),
        fbtrace_id: newFbtraceId(),
      },
    };
  }
}

export function sendMetaError(res: Response, error: MetaError): void {
  res.status(error.httpStatus).json(error.toBody());
}

// ── Common constructors ──

/** `(#100) The parameter <name> is required.` — Graph's wording for a missing parameter. */
export function missingParam(name: string): MetaError {
  return new MetaError({
    code: 100,
    message: `(#100) The parameter ${name} is required.`,
    details: `The parameter ${name} is required.`,
  });
}

export function invalidParam(details: string): MetaError {
  return new MetaError({ code: 100, details });
}

export function invalidParamValue(details: string): MetaError {
  return new MetaError({ code: 131009, details });
}

/** Graph's error for an object id that does not exist (or is not visible to the token). */
export function unknownObject(method: 'get' | 'post' | 'delete', id: string): MetaError {
  return new MetaError({
    code: 100,
    type: 'GraphMethodException',
    message:
      `Unsupported ${method} request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`,
  });
}

export function invalidAccessToken(): MetaError {
  return new MetaError({ code: 190, httpStatus: 401, message: titleFor(190) });
}

export function webhookError(code: number, details: string): MetaWebhookError {
  const title = titleFor(code);
  return { code, title, message: title, error_data: { details }, href: ERROR_CODES_HREF };
}
