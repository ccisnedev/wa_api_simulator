# Meta Compatibility Checklist

This checklist defines the acceptance criteria for the simulator as a **realistic stepping stone** to Meta's WhatsApp Cloud API.

How to use it:
- Mark `[x]` only when there is an automated test, documented manual validation, or clear evidence in the code.
- Keep `[ ]` when the behavior exists but has not been tested against real Meta samples.
- If a difference from Meta is intentional, document it explicitly instead of treating it as implicit compatibility.

## 1. Public HTTP contract

- [x] A single `POST /{phone-number-id}/messages` endpoint is the public sending surface.
- [x] `GET /{waba-id}/message_templates` exists with a compatible contract for available templates.
- [x] `GET /{media-id}`, `DELETE /{media-id}` and `POST /{phone-number-id}/media` exist.
- [x] All routes accept the Graph version prefix (`/v27.0/...`).
- [x] `GET /webhook` exists for `hub.challenge` verification.
- [x] Send types: text, template, image, video, audio, document, sticker, reaction, location, contacts, `context`; interactive answers `131051` (documented deviation).
- [ ] JSON responses were compared field by field against real Meta samples for the cases the app uses.

## 2. Auth and security

- [x] Meta-compatible endpoints require `Authorization: Bearer {ACCESS_TOKEN}`.
- [x] Outbound webhooks use an HMAC-SHA256 signature compatible with Meta.
- [x] Auth errors replicate Meta's status, body and codes (401 + `190`) on all public endpoints.

## 3. Send semantics and errors

- [x] Outside the 24-hour window the send is accepted and a `failed` status with `131047` arrives, as in Meta.
- [x] Templates bypass the 24-hour window within the simulator's model.
- [x] The catalog of relevant errors (100, 190, 131000, 131008, 131009, 131047, 131048, 131051, 131052, 131053, 132000, 132001) has the Graph shape.
- [ ] It is tested that the client does not confuse "send accepted" with "actual delivery" in flows that depend on statuses.

## 4. Webhooks

- [x] Inbound messages are normalized to the Meta-compatible payload.
- [x] Status updates are normalized to the Meta-compatible payload.
- [ ] Real Meta fixtures or captures exist to compare text, media and status payloads.
- [x] Retry differences documented: wa_api retries 5 times with backoff (Meta, up to 7 days); statuses are ordered per message and only move forward.

## 5. Media

- [x] Received media is stored locally and addressable by `media_id`.
- [x] The metadata endpoint exposes `messaging_product`, `url`, `mime_type`, `sha256`, `file_size` and `id`.
- [x] Signed download URL, with bearer and a 5-minute validity (404 on failure); ids expire after 30 days (uploaded) and 7 days (received).
- [x] Meta's size/MIME limits per type; received media that is too large → `unsupported` with `131052`; non-downloadable link → `failed` with `131053`.

## 6. Separation between public contract and internal plane

- [x] `/health`, `/dashboard` and `/api/session/*` are defined as internal simulator endpoints.
- [ ] No business flow depends on internal endpoints for behavior that in production will rely on Meta.

## 7. Compatibility evidence

- [ ] Contract tests or fixtures based on real Meta responses/webhooks exist.
- [ ] At least one migration test exists: the same client against the simulator and then against Meta with minimal configuration changes.
- [x] Intentional deviations are listed in the README contract matrix (interactive, groups/BSUID, templates as text, retries).

## 8. Release gate

- [x] The README makes clear that the goal is Meta compatibility, not an alternative API of its own.
- [ ] This checklist is reviewed before each relevant release.
- [ ] Changes that extend functionality do not degrade contract fidelity on routes already exposed.
