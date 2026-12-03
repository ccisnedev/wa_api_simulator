# wa_api — Deployment architecture

> Reference document for deploying wa_api to production.  
> Related ADR: [0002-host-on-compute-engine](adr/0002-host-on-compute-engine.md)
>
> All names, domains and identifiers below are placeholders. Replace `example.com`,
> `your-gcp-project-id`, `your-ssh-user` and the phone numbers with your own values.

## What wa_api is

wa_api is a **complete, standalone simulator** of Meta's WhatsApp Cloud API. It
is an autonomous product that any application compatible with the Cloud API can
consume without modifications.

It works in both directions:

```
Outbound: App ──POST /{phoneId}/messages──► wa_api ──Baileys──► WhatsApp ──► user
Inbound:  User ──► WhatsApp ──Baileys──► wa_api ──POST CALLBACK_URL──► App
```

`CALLBACK_URL` is the address where wa_api sends inbound message webhooks. It
simulates Meta's behavior exactly (identical payload, HMAC-SHA256 signature,
retries). The consuming app must expose an HTTP endpoint reachable from the VM
where wa_api runs.

**`CALLBACK_URL` is optional**: if it is missing or empty, inbound messages are
received but not forwarded — silently, without error. This faithfully replicates
Meta, where an app without a registered webhook simply receives no events.

---

## Network diagram

```
                        Internet
                           │
                    ┌──────┴──────┐
                    │  DNS A rec  │
                    │ example.com │
                    └──────┬──────┘
                           │
              wa-api-s1.example.com
                           │
                    ┌──────┴──────┐
                    │ Static IP   │
                    │ (reserved)  │
                    └──────┬──────┘
                           │
               ┌───────────┴───────────┐
               │  GCE VM: e2-small     │
               │  us-central1-a        │
               │                       │
               │  ┌─────────────────┐  │
               │  │  Caddy :443     │──┼── HTTPS (public)
               │  │  reverse proxy  │  │
               │  └────────┬────────┘  │
               │           │           │
               │  ┌────────┴────────┐  │
               │  │  wa_api :3001   │  │
               │  │  (Docker)       │  │
               │  └────────┬────────┘  │
               │           │           │
               │  ┌────────┴────────┐  │
               │  │  auth_info/     │  │   SSH tunnel
               │  │  state.json     │──┼── :3001/dashboard (private)
               │  │  media/         │  │
               │  │  (persistent    │  │
               │  │   disk)         │  │
               │  └─────────────────┘  │
               └───────────────────────┘
                           │
                    Outbound WebSocket
                    (WhatsApp servers)
```

## Naming convention

| Resource | Pattern | Example |
|----------|---------|---------|
| GCP project | `your-gcp-project-id` | — |
| VM | `wa-sim-{org}-{N}` | `wa-sim-acme-1` |
| Static IP | `wa-sim-{org}-{N}-ip` | `wa-sim-acme-1-ip` |
| Subdomain | `wa-api-s{N}.example.com` | `wa-api-s1.example.com` |
| Firewall rule | `allow-{protocol}-wa-sim` | `allow-https-wa-sim` |
| GCS bucket (backups) | `wa-sim-{org}-backups` | `wa-sim-acme-backups` |

When a second number is needed (another organization or another channel), create
`wa-sim-acme-2` with `wa-api-s2.example.com`. Same project, same
infrastructure, another WhatsApp number.

### Example instances

| SimId | VM | Subdomain | Number | Webhook |
|:-----:|----|-----------:|--------|:-------:|
| 1 | `wa-sim-acme-1` | `wa-api-s1.example.com` | 15550000001 | Yes (forwarded to your app) |
| 2 | `wa-sim-acme-2` | `wa-api-s2.example.com` | 15550000002 | No (outbound only) |

## Stack per VM

| Component | Version | Port | Role |
|-----------|---------|------|------|
| Caddy | latest | 80, 443 | Reverse proxy + automatic TLS |
| wa_api | Node 20 Alpine | 3001 (internal) | WhatsApp Cloud API simulator |
| Docker | latest | — | Container runtime |

## Port exposure

| Port | Protocol | Access | Destination |
|------|----------|--------|-------------|
| 443 | HTTPS | Public | Caddy → wa_api API |
| 80 | HTTP | Public | Caddy (redirect → 443) |
| 22 | SSH | IAP only | Administration |
| 3001 | HTTP | Internal only | wa_api (not exposed) |

The dashboard (`/dashboard`, `/api/session/*`) is reachable only through an
SSH tunnel. Caddy blocks these routes with `respond 403` — they never reach
wa_api from the internet. The tunnel connects directly to port 3001 on the VM:

```
Your PC                                 VM on Google Cloud
┌─────────────────┐    SSH tunnel       ┌──────────────────┐
│  Browser opens: │◄═══════════════════►│  wa_api :3001    │
│  localhost:3001 │  forwards directly  │  /dashboard      │
│  /dashboard     │  (bypasses Caddy)   │  (web SPA)       │
└─────────────────┘                     └──────────────────┘
```

```powershell
gcloud compute ssh your-ssh-user@wa-sim-acme-1 `
  --project your-gcp-project-id `
  --zone us-central1-a `
  -- -L 3001:localhost:3001
```

Then open `http://localhost:3001/dashboard` in the local browser.

### Linking a number (QR scan)

Done when creating a new simulator or when the session expires.

1. Open the SSH tunnel (previous command)
2. Open `http://localhost:3001/dashboard` in the browser
3. On the phone: WhatsApp → Linked devices → Link a device
4. Scan the QR code from the dashboard
5. Wait ~5s — the dashboard shows "Connected"
6. Verify: `GET http://localhost:3001/health` → `{ status: connected }`
7. Close the tunnel (Ctrl+C) — wa_api keeps running

No re-scan needed after: VM restarts, deploys, crashes (auto-reconnect).
Re-scan needed after: expired session, ban, or WhatsApp Web used in another browser.

## Persistence

| Data | Location | Backup |
|------|----------|--------|
| `auth_info_baileys/` | VM persistent disk | Daily → GCS bucket |
| `state.json` | VM persistent disk | Daily → GCS bucket |
| `media/` | VM persistent disk | Optional |

**Losing `auth_info_baileys/` = mandatory QR re-scan.**
The daily GCS backup minimizes the impact of a corrupted disk.

## Deployment flow

```
Developer
       │
       ├── 01-create-vm.ps1      →  Creates VM + IP + firewall on GCP
       ├── 02-setup-vm.ps1       →  Installs Docker + Caddy on the VM
       ├── 03-deploy.ps1         →  Builds + deploys the wa_api container
       ├── 04-ssh-tunnel.ps1     →  Opens a tunnel for the QR scan
       └── 05-backup.ps1         →  Manual backup to GCS
```

All scripts use an explicit SSH user (configured in `infra/scripts/config.ps1`
or through `WA_SSH_USER`), never a default.

## Cost estimate

| Resource | Cost/month |
|----------|:----------:|
| e2-small VM (us-central1) | ~$12.23 |
| Balanced disk 10 GB | ~$1.00 |
| Static IP (in use) | $0.00 |
| GCS bucket (backups, <1 GB) | ~$0.02 |
| Egress (<1 GB) | ~$0.00 |
| **Total per simulator** | **~$13.25** |
