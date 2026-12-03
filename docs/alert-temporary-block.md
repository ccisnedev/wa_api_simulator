# Alert: Temporary WhatsApp block

> **Severity:** High — can cause permanent session loss.  
> **Applies to:** Any wa_api instance deployed with Baileys.

---

## What it is

WhatsApp detects automated behavior and temporarily blocks the linked account. The block shows up as a persistent `statusCode=401` with `error=Connection Failure` in the Baileys logs. The session is invalidated and requires a QR re-scan once the block is lifted.

> Do not confuse it with `statusCode=401 error=Stream Errored (conflict)`: that case is a **session conflict** (another device took over the account) and is documented in [alert-session-conflict.md](alert-session-conflict.md).

---

## Symptoms

| Signal | Detail |
|---|---|
| `statusCode=401 error=Connection Failure` | Baileys cannot authenticate the session |
| `Logged out — scan QR again via dashboard` | The simulator detects the logout |
| Crash in `sendRawMessage` with `Error: Connection Closed` | Baileys tries to operate on a dead connection |
| Container in a restart loop | Docker restarts the process, which immediately fails again |

---

## Confirmed causes (from a past incident)

### 1. Sending to an invalid JID

The simulator builds `phoneNumber@s.whatsapp.net` for every recipient. But WhatsApp now uses **LIDs** (Linked IDs) as `remoteJid` in inbound messages. If the system receives a LID (e.g. `10000000000001`) and then tries to send to `10000000000001@s.whatsapp.net`, the JID is invalid. The correct format for a LID is `lid@lid`.

**Impact:** WhatsApp interprets sends to invalid JIDs as suspicious behavior.

### 2. Repeated rapid reconnections

Baileys has automatic retry with backoff, but in a Docker container with `restart: unless-stopped`, every crash creates a new process that starts a completely new connection. In the incident, **3+ connections in ~20 minutes** were observed before the block.

**Impact:** Multiple new connections from the same account in a short time trigger WhatsApp's anti-automation defenses.

### 3. Post-block restart loop (aggravating factor)

Once blocked, the container keeps cycling: start → connect → 401 → crash → restart (~35 sec/cycle). Every attempt is an extra hit against WhatsApp's servers, which **extends the duration of the block**.

---

## Response protocol

### Immediate action: STOP the container

```bash
docker stop wa-api-s2   # or the affected simulator
```

**Do not leave it in a restart loop.** Every failed connection attempt makes the block worse.

### Wait before restarting

| Block type | Recommended wait |
|---|---|
| First temporary block | 30 minutes minimum |
| Recurring block | 2–4 hours |
| Persistent block (>24h) | The account may be banned — use another number |

### Restart with precautions

1. Clear the session credentials before restarting:
   ```bash
   docker exec wa-api-sN rm -rf /app/auth_info_baileys/*
   ```
2. Start the container:
   ```bash
   docker start wa-api-sN
   ```
3. Scan the QR quickly (within the first 60 sec).
4. **Do not send messages** for at least 5 minutes after linking.

---

## Lessons learned

### L1 — Do not send to unverified JIDs

Before sending a message, validate that the JID has a valid format:
- Phone number: `{phone}@s.whatsapp.net`
- LID: `{lid}@lid`
- Group: `{group}@g.us`

### L2 — Add a delay between sends from multiple simulators

Do not fire messages from 2+ simulators to the same recipient in a burst. Add a minimum of 5 seconds between sends from different simulators.

### L3 — Do not expose the container to automatic restarts without a circuit breaker

Docker's `restart: unless-stopped` is dangerous when the failure is an external block. Implement one of these options:

- **Option A:** Use `restart: on-failure` with `max_retries: 3` in docker-compose.
- **Option B:** Detect `statusCode=401` in the app and enter a "sleep" mode (do not retry the connection) instead of crashing.

### L4 — Monitor before sending

After linking a session, verify that the health check returns `"status": "connected"` and wait for a stabilization period before sending messages.

### L5 — Use templates for testing, not text messages

WhatsApp templates do not require the 24-hour window and have more robust validation. For initial tests, always prefer templates over text messages.

---

## Quick reference

```
Is the container in a restart loop?
  └─ YES → docker stop wa-api-sN → wait 30 min → restart with a clean QR
  └─ NO  → check the logs with: docker logs wa-api-sN --tail 20

Does the log say statusCode=401?
  └─ YES → temporary block. STOP the container. Wait.
  └─ NO  → another error. See Troubleshooting in the README.
```
