# 2. Host wa_api on Compute Engine VM

Date: 2026-04-08

## Status

Accepted

## Context

wa_api is a **complete, standalone simulator** of Meta's WhatsApp Cloud API,
built on Baileys — a pure WebSocket client (no headless browser). It is an
autonomous product: any application that consumes Meta's Cloud API can use
wa_api without modifications, changing only the base URL.

**Simulator capabilities:**
- **Outbound:** `POST /{phoneId}/messages` → Baileys → WhatsApp → user
- **Inbound:** User → WhatsApp → Baileys → wa_api → `POST CALLBACK_URL`
- **Webhook identical to Meta:** HMAC-SHA256 signature, same payload, same retries
- **Templates:** parameter resolution, 24h window validation
- **Media:** download, storage, access endpoints

Any Cloud API consumer can use wa_api. We need to deploy it to production on
Google Cloud.

### Service constraints

1. **Stateful by design.** Baileys persists credentials in
   `auth_info_baileys/` (~3000+ small JSON files, 50–200 MB). Without these
   files the session is lost and the QR code has to be re-scanned.

2. **Single instance per number.** WhatsApp allows exactly 1 web session
   per number. No HA is possible and it cannot scale horizontally.

3. **Long-lived WebSocket.** The connection to WhatsApp must stay up 24/7.
   Any interruption requires a reconnect (5 attempts, exponential backoff).

4. **Adversarial I/O for object storage.** Thousands of <1 KB files with
   frequent reads/writes. GCS FUSE would add ~50-200ms per operation,
   turning a 2s startup into 30-60s.

### Options evaluated

| Option | Cost/month | Main problem |
|--------|:----------:|--------------|
| Compute Engine e2-small | ~$13 | Manual OS management |
| Cloud Run + GCS FUSE | ~$30 | Unacceptable I/O latency with 3000+ files |
| Cloud Run + sync script | ~$30 | Unnecessary complexity, data-loss window |
| Cloud Run + Filestore NFS | ~$200 | Absurd cost for 200 MB |
| GKE Autopilot | ~$70+ | Overkill for 1 process |
| App Engine Flex | ~$40 | Obsolete, no advantages |

## Decision

Deploy wa_api on **Compute Engine** with the following configuration:

| Attribute | Value |
|-----------|-------|
| GCP project | `your-gcp-project-id` |
| Machine type | `e2-small` (2 shared vCPU, 2 GB RAM) |
| Region / Zone | `us-central1-a` |
| OS | Container-Optimized OS (or Debian + Docker) |
| Disk | 10 GB balanced persistent disk |
| IP | Reserved static |
| Domain | `wa-api-s1.example.com` (first simulator) |
| TLS | Caddy with automatic Let's Encrypt |
| DNS | A record → static IP |
| Naming convention | `wa-sim-{org}-{N}` for VMs |
| Subdomains | `wa-api-s{N}.example.com` for N simulators |
| SSH user | `your-ssh-user` (always explicit) |

Example instances:

| SimId | Subdomain | Number | Webhook |
|:-----:|-----------|--------|:-------:|
| 1 | `wa-api-s1.example.com` | 15550000001 | Yes (forwarded to the consuming app) |
| 2 | `wa-api-s2.example.com` | 15550000002 | No (outbound only) |

The `/dashboard` is reachable only through an SSH tunnel — it is not exposed
publicly. Caddy blocks `/dashboard` and `/api/session/*` with `respond 403`.
The message API is exposed over HTTPS on the subdomain, protected by a
Bearer token (`ACCESS_TOKEN`).

`CALLBACK_URL` is optional (fidelity with Meta): if it is missing or empty,
inbound messages are received but not forwarded — silently, without error.

## Consequences

**Positive:**
- Native local-disk I/O — optimal performance for Baileys' access pattern
- Minimal cost (~$13/month per simulator)
- Simple QR scanning through an SSH tunnel
- Natural multi-number scaling: 1 VM + 1 subdomain per number
- Full control over restarts, backups and monitoring

**Negative:**
- Responsibility for OS updates and security
- No auto-healing (systemd + health checks must be configured)
- Manual backups (cron → GCS)

**Accepted risks:**
- Baileys is unofficial — Meta can break it or ban the number
- Inherent SPOF — 1 session per number, no failover possible
- A QR re-scan requires physical access to the phone + SSH access to the VM
