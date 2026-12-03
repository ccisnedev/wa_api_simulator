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

