# Alert: Session conflict and crash from an unhandled error

> **Severity:** High — can leave the simulator down even though the VM and Docker are healthy.  
> **Applies to:** Any wa_api instance deployed with Baileys.

---

## What it is

This incident happens when WhatsApp invalidates the active session because **another device or process takes control of the account**. In the Baileys logs it appears as `statusCode=401` with `error=Stream Errored (conflict)`.

The conflict alone should not take the simulator down. The real problem was that the app kept trying to send messages over the already-invalidated session, which triggered an unhandled error (`Session not connected`) and killed the Node process.

---

## Causal chain of the incident

1. The session of a simulator instance was healthy and connected.
2. WhatsApp emitted `statusCode=401 error=Stream Errored (conflict)`.
3. Baileys lost the session and the credentials became invalid.
4. The consuming application kept calling `POST /:phoneNumberId/messages` to send messages.
5. The adapter tried to send over an already-closed session and threw `Error: Session not connected`.
6. That error was not contained in the route or in the main process, so Node terminated.
7. Docker restarted the container only 3 times (`restart: on-failure:3`) and then left it dead.
8. The reverse proxy was left without an upstream and returned `502`; the consuming application ended up showing `500` to the end user.

---

## Symptoms

| Signal | Detail |
|---|---|
| `statusCode=401 error=Stream Errored (conflict)` | The session was replaced or taken over by another device |
| `Error: Session not connected` | The app tried to send with the invalid session |
| `POST /messages` returns `503` | Expected behavior after the fix; before it, the process crashed |
| `POST /messages` returns `502` from the reverse proxy | The container is already dead |
| `/health` returns `{"status":"error","session":"disconnected","reason":"not_started"}` | The session has no credentials and needs a QR |

---

## Root cause

The root cause was a combination of **external event + internal defect + insufficient restart policy**:

- **External event:** WhatsApp invalidated the session due to a conflict (`401 conflict`).
- **Internal defect:** the messages route did not contain the `Session not connected` error.
- **Operational aggravation:** Docker left the container dead after 3 consecutive failures.

The VM was not the cause. The audit confirmed:

- No OOM killer
- No VM restart
- Disk and memory at normal levels
- The other simulator stayed healthy because it did not suffer the `401 conflict`

---

## Protections applied

### P1 — The messages route no longer crashes

`POST /:phoneNumberId/messages` now catches session failures and responds `503` with an explicit error (`code: 131000`) instead of letting the process go down.

### P2 — The Baileys adapter translates the failure into a known state

`BaileysSession.asMessageSender()` checks `connected` before sending and converts errors such as `session not connected`, `connection closed` or `stream errored` into a single manageable state.

### P3 — Process-level safety net

`main.ts` now registers `uncaughtException` and `unhandledRejection` so an unhandled error does not kill the Node process.

### P4 — Hardened restart policy

The deploy generates `restart: unless-stopped` instead of `on-failure:3`, so a crash does not leave the instance permanently dead.

### P5 — Session backups

Create a GCS bucket for backups and validate `05-backup.ps1` with a real backup. This reduces recovery time when the session needs to be restored or re-linked.

---

## Operational response

### If `401 conflict` appears

1. Check `/health`.
2. If `/messages` responds `503`, the process is healthy and the protection worked.
3. Re-link the session through the dashboard/QR.
4. Do not send traffic immediately after the QR; wait for stabilization.
5. Run a backup of the recovered session.

### If the container is already dead

1. Review the logs to confirm `Session not connected` or `401 conflict`.
2. Verify that the deployed image includes the version with the fix.
3. Confirm that the restart policy is `unless-stopped`.

---

## Lessons learned

### L1 — `401` does not always mean a block

There are at least two distinct families:

- `401 Connection Failure`: probable temporary WhatsApp block.
- `401 Stream Errored (conflict)`: session replaced or taken over by another device.

Do not treat them as the same incident.

### L2 — An integration service must not go down because of a disconnected dependency

If WhatsApp is down or disconnected, the simulator must degrade to `503`, not crash.

### L3 — A restart policy does not replace error handling

Docker can help recovery, but it does not fix logic failures. If the app crashes for the same cause over and over, automatic restarts only mask the problem.

### L4 — Session backups are part of the runbook, not an optional improvement

When no backup exists, any conflict or logout forces a manual re-link and lengthens the downtime window.
