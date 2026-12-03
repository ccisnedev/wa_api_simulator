# Changelog
All notable changes to this project will be documented in this file.

The format loosely follows [Keep a Changelog](https://keepachangelog.com/)
and the project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed
- `src/media/` and its tests were silently excluded by the `media/` rule in
  `.gitignore`, so `main.ts` imported a module that was not in the repository
  and `tsc` failed on a clean clone. The rule is now anchored (`/media/`)
- Flaky media route tests on Windows (`ENOTEMPTY` when removing the temp dir
  while the download stream was still closing)

### Changed (Meta contract)
- Graph API version prefix: every endpoint also answers under `/vNN.N/...`
  (e.g. `/v27.0/{phone-number-id}/messages`); unprefixed paths keep working
- Errors follow the Graph API shape (`message` = `(#code) title`, `type`,
  `code`, `error_data.{messaging_product,details}`, random `fbtrace_id`)
- Invalid/missing token → HTTP 401 + `OAuthException` code `190`; the token is
  also accepted as `?access_token=`
- Unknown phone-number-id / WABA id / media id → Graph's
  `GraphMethodException` code `100` ("Unsupported ... request. Object with ID ...")
- Missing `messaging_product` / `to` → `(#100) The parameter X is required.`;
  `to` is normalized (`+`, spaces, `-`, `()` stripped) and `type` defaults to `text`
- Free-form message outside the customer service window → code `131047`
  (Re-engagement message) instead of `131026`
- Malformed JSON and unknown paths answer Graph-shaped errors instead of HTML
- Webhook delivery retries on any failure (network error or non-2xx, 4xx
  included) with exponential backoff (5 attempts), as Meta retries any failure

### Added (Meta contract — messages, statuses, inbound types)
- Real message ids: `wamid.` + base64url of the Baileys key, so a wamid
  round-trips to the WhatsApp message (mark-as-read, replies, reactions)
- `statuses` webhooks: `sent` (when Baileys relays the message), `delivered`,
  `read`, `played` (from Baileys receipts) and `failed` (negative ack: 463 →
  `131048`, others → `131000`). Forward-only, ordered per message, with PMP
  `pricing` (no `conversation` object, as in v24+) and
  `biz_opaque_callback_data` echoed
- Outside the customer service window the request is accepted (200 + wamid)
  and a `failed` status with `131047` is sent by webhook, as Meta does
- Mark as read (`status: "read"`, `message_id`) → `{ success: true }`, with the
  optional typing indicator (`typing_indicator.type = "text"`, cleared after 25 s)
- Send types: `reaction`, `location`, `contacts` (vCard), `context.message_id`
  quoted replies, `text.preview_url`; `interactive` and other types WhatsApp Web
  cannot deliver answer `131051`; group recipients / BSUID `recipient` → `131009`
- Templates in Meta's format (HEADER/BODY/FOOTER, positional or named params,
  currency/date_time fallbacks) with language check (`132001`) and parameter
  count check (`132000`); extra templates via `TEMPLATES_FILE`
- Inbound mapping: text (+ reply `context`, `forwarded` /
  `frequently_forwarded`), image, video, audio (`voice`), document, sticker
  (`animated`), location, contacts, reaction, button/list replies, template
  quick replies; anything else → `unsupported` with error `131051`. Group,
  broadcast, newsletter and protocol traffic is not reported
- Webhook payloads omit arrays that do not apply (no empty `statuses` on
  messages)

### Added (Meta contract — media)
- `POST /{phone-number-id}/media` (multipart `file`, `type`, `messaging_product`)
  → `{ id }`, with Meta's MIME types and size limits per media type
- `GET /{media-id}` → `{ messaging_product, url, mime_type, sha256, file_size, id }`
  (optional `phone_number_id` check) and `DELETE /{media-id}` → `{ success: true }`
- Download URLs are signed, need the bearer token and expire after 5 minutes
  (404 otherwise); media ids expire after 30 days (uploaded) / 7 days (received)
- Inbound media is downloaded eagerly through Baileys and the webhook carries
  `id`, `sha256` and `url`; files above `MEDIA_MAX_SIZE_MB` are reported as
  `unsupported` with `131052`
- Sending image/video/audio/document/sticker by `id` or `link`; a link that
  cannot be fetched is accepted and reported as `failed` with `131053`
- `PUBLIC_BASE_URL` for media download URLs

### Removed
- `src/media/media-store.ts`, replaced by `MediaService`

## [0.2.2] — 2026-08-13

### Added
- Outbound recipient resolution PN → LID: when Baileys exposes
  `signalRepository.lidMapping`, outbound sends resolve the phone number to its
  LID before dispatch and fall back to the plain PN JID when no mapping exists
  or the lookup fails
- `messages.update` and `message-receipt.update` listeners, forwarded to
  `onStatusUpdate`, so delivery and read signals are observable
- Detection of potential reach-out restriction: a `463` marker in
  `messageStubParameters` is logged as a warning instead of passing silently
- `docs/meta-compatibility-checklist.md` as the release and design checklist
- `docs/roadmap.md` to keep prioritisation anchored to Meta contract parity

### Changed
- `@whiskeysockets/baileys` bumped from `^7.0.0-rc.9` to `^7.0.0-rc13`
- README states the design objective explicitly: contract parity with the
  WhatsApp Cloud API, with `/health`, `/dashboard` and `/api/session/*` marked
  as the simulator's administrative plane rather than product surface

## [0.2.1] — 2026-05-30

### Fixed
- `POST /:phoneNumberId/messages` no longer crashes the process when the WhatsApp
  session is disconnected — returns `503` (code 131000) instead of throwing an
  unhandled `Session not connected` error that killed Node and tombstoned the
  container (root cause of the s1 502 outage)
- `BaileysSession.asMessageSender()` guards on `connected` and translates Baileys
  send failures (session not connected / connection closed / stream errored) into
  a clean `Session not connected` error

### Added
- Process-level safety net (`uncaughtException` / `unhandledRejection` handlers)
  so no future unhandled error can kill the simulator process

### Changed
- Container restart policy changed from `on-failure:3` to `unless-stopped` so a
  crashed simulator is always brought back up instead of staying dead after 3 retries

## [0.2.0] — 2026-04-25

### Added
- On-demand QR linking via dashboard — WhatsApp Web flow (#4)
- Dashboard state machine: IDLE, PAIRING_QR, QR_EXPIRED, CONNECTING, CONNECTED, REPLACED, ERROR
- Conditional boot: server starts without `connect()` when no credentials exist
- `hasCredentials()`, `getDashboardStatus()`, `getStatusMessage()` methods on BaileysSession
- DisconnectReason handling by category (terminal, transient, conflict, QR timeout, fatal, restart)
- Spinner animation and contextual buttons per dashboard state

### Changed
- `POST /api/session/reconnect` uses `disconnect(false)` instead of `disconnect(true)` — no longer destroys credentials on reconnect
- `disconnect()` now resets `dashboardState`, `isPairing`, and `statusMessage`

### Fixed
- Infinite QR generation loop that caused Meta to block account s2
- Dashboard showing "Teléfono conectado" after logout (stale dashboardState)
- Error state now shows "Vincular dispositivo" button for user recovery
- `config.test.ts` asserting optional env vars are required

