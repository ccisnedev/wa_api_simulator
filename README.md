# WhatsApp API Simulator

> A local simulator of Meta's WhatsApp Cloud API, built on **Baileys v7** + **Express 4** + **TypeScript (ESM)**.

---

## Description

The simulator exposes endpoints compatible with Meta's WhatsApp Business API and treats contract parity as its design goal. Any application that consumes Meta's Cloud API should be able to use this simulator without changes to its main integration. The target migration path is moving to the real Meta API with minimal configuration changes, not by rewriting flows.

## Design goal

The simulator's goal is **contract parity** with Meta's WhatsApp Cloud API.

- A client application should be able to integrate here first and then migrate to Meta with the smallest possible change.
- The target migration is: change the base URL and register the webhook in the Meta Dashboard.
- The public surface of the product is the **Meta-compatible** endpoints.
- The `/health`, `/dashboard` and `/api/session/*` endpoints exist only as the simulator's administrative plane.
- The design priority is **contract fidelity** over functional breadth: routes, auth, payloads, error codes, webhooks and observable semantics matter more than adding general WhatsApp features.

In other words: this is not meant to be a generic WhatsApp automation gateway. It is meant to be a realistic stepping stone before integrating with Meta.

Design references:
- Compatibility checklist: [docs/meta-compatibility-checklist.md](docs/meta-compatibility-checklist.md)
- Product roadmap: [docs/roadmap.md](docs/roadmap.md)
- Deployment architecture: [docs/architecture.md](docs/architecture.md)
- Meta official integration (MCP, SDKs, go-live): [docs/meta-official-integration.md](docs/meta-official-integration.md)

The project roadmap is governed by a simple rule: if a decision does not bring
the simulator closer to the scenario where migrating to Meta means changing
configuration instead of rewriting flows, it is not aligned with the main
goal of the product.

Main features:
- Sending/receiving messages through Baileys (WhatsApp Web)
- Outbound PN → LID resolution when the mapping is available
- Webhooks signed with HMAC-SHA256, identical to Meta's
- 24-hour window validation (`failed` status with error `131047`, like Meta)
- Built-in templates with parameter resolution
- Eager media download + access endpoints
- Web dashboard for session management (QR, status, logout)
- Update and receipt logs to debug outbound delivery

---

## Prerequisites

- **Node.js 20 LTS** or later
- A phone with WhatsApp to link the session

---

## Setup

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Edit .env with your values

# 3. Start in development mode
npm run dev

# 4. Open the dashboard to link WhatsApp
# http://localhost:3001/dashboard
```

---

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Starts with hot reload (tsx watch) |
| `npm run build` | Compiles TypeScript to `dist/` |
| `npm start` | Runs the compiled build |
| `npm test` | Runs all tests (Vitest) |
| `npm run test:watch` | Tests in watch mode |

---

## Endpoints

### Meta-compatible (Cloud API, Graph v27.0)

wa_api's public contract: the same as Meta's WhatsApp Cloud API. All routes accept
the version prefix (`/v27.0/...`, any `vNN.N`) and also work without a prefix. Authentication uses
`Authorization: Bearer {ACCESS_TOKEN}` (or `?access_token=`); errors have the Graph shape
(`{ error: { message: "(#code) title", type, code, error_data: { messaging_product, details }, fbtrace_id } }`).

| Method | Path | Description |
|---|---|---|
| `POST` | `/{phone-number-id}/messages` | Send a message; also mark as read (+ typing indicator) |
| `POST` | `/{phone-number-id}/media` | Upload media (multipart: `file`, `type`, `messaging_product`) → `{ id }` |
| `GET` | `/{media-id}` | `{ messaging_product, url, mime_type, sha256, file_size, id }` |
| `DELETE` | `/{media-id}` | `{ success: true }` |
| `GET` | `{url}` returned by `GET /{media-id}` | Binary download; requires bearer, expires after 5 min (404 otherwise) |
| `GET` | `/{waba-id}/message_templates` | Available templates (Meta format) |
| `GET` | `/webhook` | `hub.challenge` verification |

#### Contract matrix

| Feature | Meta Cloud API | wa_api |
|---|---|---|
| Versioned routes `/vNN.N/` | Yes | Yes |
| Graph errors (`190`, `100`, `131000`, `131008/9`, `131047`, `131048`, `131051`, `131052/3`, `132000/1/12`) | Yes | Yes (those that apply to a 1:1 number) |
| Send response `{messaging_product, contacts[{input, wa_id}], messages[{id}]}` | Yes | Yes (`message_status: "accepted"` for templates) |
| Reusable `wamid` (mark-as-read, `context`, reactions) | Yes | Yes (`wamid.` + Baileys key in base64url) |
| text (+ `preview_url`) | Yes | Yes |
| template | Yes (native rendering) | Validated (language `132001`, parameters `132000`) and delivered as text |
| image / video / audio / document / sticker by `id` or `link` | Yes | Yes (Meta's size and MIME limits; failed link → `failed` `131053`) |
| reaction / location / contacts | Yes | Yes |
| `context.message_id` (reply with quote) | Yes | Yes |
| interactive (buttons, lists, CTA, flows) | Yes | No → `131051` (WhatsApp Web does not deliver them) |
| Groups (`recipient_type: group`), BSUID (`recipient`) | Yes | No → `131009` |
| Outside the 24 h window | 200 + `failed` webhook `131047` | Same |
| Mark as read + `typing_indicator` | Yes | Yes (the indicator turns off after 25 s or on reply) |
| `statuses` webhook sent/delivered/read/failed | Yes | Yes (+ `played`; `pricing` PMP, no `conversation`) |
| `messages` webhook text/image/video/audio/document/sticker/location/contacts/reaction/interactive/button | Yes | Yes |
| `unsupported` webhook with `errors` | Yes | Yes (`131051`; non-downloadable media → `131052`) |
| Upload / query / delete media; bearer URL valid for 5 min | Yes | Yes (ids expire after 30 days uploaded / 7 days received) |
| `X-Hub-Signature-256` signature and retries | Yes (up to 7 days) | Yes (5 attempts with backoff) |

Reference documentation (consulted for Graph v27.0):

- Graph API changelog: https://developers.facebook.com/documentation/development/graph-api/changelog
- Send messages: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
- Messages API (reference): https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api
- Mark as read: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/mark-message-as-read
- Typing indicators: https://developers.facebook.com/documentation/business-messaging/whatsapp/typing-indicators
- Media: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media
- Webhooks: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint and https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
- Error codes: https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes

### Internal (simulator)

These endpoints are not part of Meta compatibility. They exist to operate, diagnose and re-link the simulator during development or deployment.

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Baileys session status |
| `GET` | `/dashboard` | Web dashboard (QR, status, logout) |
| `GET` | `/api/session/status` | Session status as JSON |
| `POST` | `/api/session/logout` | Log out and delete credentials |
| `POST` | `/api/session/reconnect` | Reconnect the session |

---

## Dashboard

Open `http://localhost:3001/dashboard` to:

1. **Link WhatsApp** — Scan the QR code from your phone
2. **View status** — Connection indicator (connected/connecting/disconnected)
3. **Log out** — Button to disconnect and delete credentials
4. **Reconnect** — Button to restart the connection

The dashboard polls the `/api/session/status` endpoint every 2 seconds.

---

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `3001` | Server port |
| `PHONE_NUMBER` | Yes | — | Linked phone number |
| `PHONE_NUMBER_ID` | Yes | — | Phone number ID (for Meta routes) |
| `WABA_ID` | Yes | — | WhatsApp Business Account ID |
| `ACCESS_TOKEN` | Yes | — | Authentication token for endpoints |
| `CALLBACK_URL` | Yes | — | URL where webhooks are sent |
| `VERIFY_TOKEN` | Yes | — | Token for `hub.challenge` verification |
| `APP_SECRET` | Yes | — | Secret for webhook HMAC signing |
| `MEDIA_DIR` | No | `./media` | Directory for media files |
| `MEDIA_MAX_SIZE_MB` | No | `100` | Maximum size of received media or media downloaded via `link`, in MB |
| `PUBLIC_BASE_URL` | No | `http://localhost:{PORT}` | Public wa_api URL used for media download URLs |
| `TEMPLATES_FILE` | No | — | JSON file with additional templates in Meta format |

---

## Architecture

```
┌─────────────────────────────────────────────┐
│            Express HTTP Server              │
│  ┌───────────┬────────────┬──────────────┐  │
│  │ Messages  │ Templates  │    Media     │  │
│  │  Route    │   Route    │    Route     │  │
│  └─────┬─────┴────────────┴──────┬───────┘  │
│        │                         │          │
│  ┌─────▼─────┐           ┌──────▼───────┐  │
│  │  Baileys   │           │  Simulator   │  │
│  │  Session   │           │    State     │  │
│  │  Manager   │           │  (JSON file) │  │
│  └─────┬─────┘           └──────────────┘  │
│        │                                    │
│  ┌─────▼──────────────────────────────────┐ │
│  │         Webhook Dispatcher             │ │
│  │    (HMAC-SHA256 signed POST)           │ │
│  └────────────────────────────────────────┘ │
└─────────────────────────────────────────────┘
         │                    ▲
         ▼                    │
   WhatsApp Web          Your Application
   (via Baileys)         (callback URL)
```

---

## Troubleshooting

| Problem | Solution |
|---|---|
| QR does not appear in the dashboard | Check that the server is running. Review the logs for Baileys errors. |
| Session disconnects frequently | Normal with WhatsApp Web. The simulator reconnects automatically (max 5 attempts with backoff). |
| `failed` status with `131047` after sending | The 24h window has expired. The user must send a message first, or use a template. |
| `503` when sending a message + `/health` disconnected | The session was invalidated or replaced. Re-link via QR. See [docs/alert-session-conflict.md](docs/alert-session-conflict.md). |
| `401 Unauthorized` on endpoints | Check that the `Authorization: Bearer {ACCESS_TOKEN}` header is correct. |
| Media is not downloaded | Check write permissions on `MEDIA_DIR`. |
| `statusCode=401` + container in a restart loop | **Temporary WhatsApp block.** See [docs/alert-temporary-block.md](docs/alert-temporary-block.md). |

---

## Acceptance criteria

The simulator meets its goal when a client application can use the Meta-compatible endpoints and then point to the real Meta API with minimal changes, ideally only:

1. Changing the base URL.
2. Registering the webhook in the Meta Dashboard.
3. Keeping the same handling of auth, payloads, errors and webhooks.

Use [docs/meta-compatibility-checklist.md](docs/meta-compatibility-checklist.md) as the release and design checklist.
Use [docs/roadmap.md](docs/roadmap.md) as a guide to prioritize work without drifting toward a contract different from Meta's.

---

## Tech stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 20 LTS |
| HTTP framework | Express 4 |
| WhatsApp | @whiskeysockets/baileys v7 |
| Language | TypeScript (ESM) |
| Tests | Vitest |
| Persistence | JSON file (`state.json`) |
| Media | Local file system |

---

*WhatsApp API Simulator*
