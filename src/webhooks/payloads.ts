import type { MetaWebhookError } from '../meta/errors.js';
import type { MetaMessageStatus, PricingCategory } from '../state/simulator-state.js';

/**
 * Builders for the `messages` webhook field, following
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
 * Arrays that do not apply to a notification (e.g. `statuses` on an incoming message) are omitted,
 * as Meta does.
 */

export interface BusinessMetadata {
  displayPhoneNumber: string;
  phoneNumberId: string;
  wabaId: string;
}

export interface WebhookContact {
  profile: { name: string };
  wa_id: string;
}

/** Incoming message object (`value.messages[]`). Type-specific fields are carried as-is. */
export interface WebhookMessage {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  context?: { from?: string; id?: string; forwarded?: boolean; frequently_forwarded?: boolean };
  errors?: MetaWebhookError[];
  [typeSpecific: string]: unknown;
}

export interface WebhookPricing {
  billable: boolean;
  pricing_model: 'PMP';
  type: 'regular' | 'free_customer_service';
  category: PricingCategory;
  subtype?: 'free_tier';
}

export interface WebhookStatus {
  id: string;
  status: MetaMessageStatus;
  timestamp: string;
  recipient_id: string;
  biz_opaque_callback_data?: string;
  pricing?: WebhookPricing;
  errors?: MetaWebhookError[];
}

export interface WebhookValue {
  messaging_product: 'whatsapp';
  metadata: { display_phone_number: string; phone_number_id: string };
  contacts?: WebhookContact[];
  messages?: WebhookMessage[];
  statuses?: WebhookStatus[];
  errors?: MetaWebhookError[];
}

export interface WebhookPayload {
  object: 'whatsapp_business_account';
  entry: Array<{ id: string; changes: Array<{ value: WebhookValue; field: 'messages' }> }>;
}

function envelope(metadata: BusinessMetadata, value: Omit<WebhookValue, 'messaging_product' | 'metadata'>): WebhookPayload {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: metadata.wabaId,
        changes: [
          {
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: metadata.displayPhoneNumber,
                phone_number_id: metadata.phoneNumberId,
              },
              ...value,
            },
            field: 'messages',
          },
        ],
      },
    ],
  };
}

export function buildMessageWebhook(
  metadata: BusinessMetadata,
  contact: WebhookContact,
  message: WebhookMessage,
): WebhookPayload {
  return envelope(metadata, { contacts: [contact], messages: [message] });
}

export function buildStatusWebhook(
  metadata: BusinessMetadata,
  status: WebhookStatus,
  contact?: WebhookContact,
): WebhookPayload {
  // Meta omits `contacts` on failed statuses.
  const includeContact = contact !== undefined && status.status !== 'failed';
  return envelope(metadata, { ...(includeContact ? { contacts: [contact] } : {}), statuses: [status] });
}

/**
 * Per-message pricing (PMP, in force since 2025-07-01). wa_api never bills; it reports what Meta
 * would report for the same message:
 * - non-template message inside the customer service window → free service message
 *   (`free_customer_service`, subtype `free_tier`, not billable);
 * - template message → `regular`, billable, category = template category.
 * The `conversation` object is omitted, as in Graph API v24.0+.
 */
export function pricingFor(category: PricingCategory): WebhookPricing {
  if (category === 'service') {
    return { billable: false, pricing_model: 'PMP', type: 'free_customer_service', category, subtype: 'free_tier' };
  }
  return { billable: true, pricing_model: 'PMP', type: 'regular', category };
}
