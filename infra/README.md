# wa_api — Deployment infrastructure

> Deploying wa_api on Google Cloud Compute Engine.  
> One shared VM hosts N simulators as independent Docker containers.

All names below are placeholders. Set your own values in `scripts/config.ps1`
or through the environment variables `WA_GCP_PROJECT`, `WA_GCP_ZONE`,
`WA_GCP_REGION`, `WA_SSH_USER`, `WA_DOMAIN`, `WA_GCS_BUCKET` and `WA_VM_NAME`.

## Prerequisites

- [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) (`gcloud`) installed and authenticated
- A GCP project (`your-gcp-project-id`)
- DNS: access to create A records on your domain (`example.com`)
- A `.env.production.sN` file in the repository root for each instance (use `.env.example` as a template)

## Structure

```
infra/
├── Dockerfile                    # Multi-stage Node 20 Alpine build
├── scripts/
│   ├── config.ps1                # Constants + Resolve-SimulatorNames
│   ├── 01-create-vm.ps1          # Creates VM + IP + firewall (once)
│   ├── 02-setup-vm.ps1           # Installs Docker + Caddy (once)
│   ├── 03-deploy.ps1 -SimId N    # Deploys simulator N
│   ├── 04-ssh-tunnel.ps1 -SimId N # Tunnel to simulator N's dashboard
│   ├── 05-backup.ps1 -SimId N    # Backs up simulator N credentials → GCS
│   └── test-send-message.ps1     # Sends a test message from each simulator
└── README.md
```

## Quickstart

### 1. Create the VM (once)

```powershell
cd infra/scripts
.\01-create-vm.ps1
```

Output: static IP. Create A records for all subdomains → the same IP.

### 2. Set up the VM (once)

```powershell
.\02-setup-vm.ps1
```

Installs Docker, creates the `wa-net` network and deploys Caddy.

### 3. Configure .env.production.sN

```powershell
cp .env.example .env.production.s1
# Edit: PHONE_NUMBER, ACCESS_TOKEN, PORT=3001
# CALLBACK_URL, VERIFY_TOKEN and APP_SECRET are optional — omit them for outbound-only instances.
```

### 4. Deploy a simulator

```powershell
cd infra/scripts
.\03-deploy.ps1 -SimId 1
```

Copies the code, builds the container, regenerates the Caddyfile and reloads Caddy.

### 5. Link the number (QR scan)

```powershell
.\04-ssh-tunnel.ps1 -SimId 1
```

1. An SSH tunnel brings port 3001 of the VM to your PC
2. Open `http://localhost:3001/dashboard` in the browser
3. Scan the QR with WhatsApp (Linked devices → Link a device)
4. Wait for it to show "Connected"
5. Close the tunnel with Ctrl+C — wa_api keeps running

### 6. Verify

```powershell
# Health (public)
curl https://wa-api-s1.example.com/health

# Dashboard (should return 403)
curl https://wa-api-s1.example.com/dashboard

# API without a token (should return 401)
curl https://wa-api-s1.example.com/sim_pnid_001/messages

# API with a token
curl -X POST https://wa-api-s1.example.com/sim_pnid_001/messages `
  -H "Authorization: Bearer <ACCESS_TOKEN>" `
  -H "Content-Type: application/json" `
  -d '{"messaging_product":"whatsapp","to":"15551234567","type":"text","text":{"body":"Hello"}}'
```

## Operations

### Redeploy (after changes)

```powershell
.\03-deploy.ps1 -SimId 1
```

### Credentials backup

```powershell
.\05-backup.ps1 -SimId 1
```

Uploads that simulator's `auth_info_baileys/` to your backup bucket (`gs://your-wa-sim-backups/`).

### View logs

```powershell
gcloud compute ssh your-ssh-user@wa-sim `
  --project your-gcp-project-id `
  --zone us-central1-b `
  --command "docker logs wa-api-s1 --tail 100 -f"
```

### Restart a simulator

```powershell
gcloud compute ssh your-ssh-user@wa-sim `
  --project your-gcp-project-id `
  --zone us-central1-b `
  --command "cd /opt/wa-api/s1 && docker compose restart"
```

## Security

| Layer | Protects | Mechanism |
|-------|----------|-----------|
| GCP firewall | Only ports 80, 443, 22 | Tags `http-server`, `https-server` |
| Caddy | `/dashboard`, `/api/session/*` → 403 | Caddyfile (auto-generated) |
| Bearer token | Messages/templates/media API | `auth-token.ts` middleware |
| SSH tunnel | Dashboard reachable only through the tunnel | `gcloud compute ssh -L` |

Never commit access tokens or `.env.production.*` files. The test script reads
tokens from the `WA_API_S1_TOKEN` and `WA_API_S2_TOKEN` environment variables.

## CALLBACK_URL (webhook)

wa_api sends inbound message webhooks to the configured `CALLBACK_URL`.
**It is optional** — if omitted, inbound messages are received but not forwarded (fidelity with Meta).

| Environment | CALLBACK_URL |
|-------------|--------------|
| Local development | A tunnel URL pointing to your local app (e.g. `https://<tunnel-id>.example-tunnel.dev/webhook`) |
| Production | `https://your-app.example.com/webhook` |

## Costs

| Resource | Cost/month |
|----------|:----------:|
| e2-small VM | ~$12.23 |
| 10 GB disk | ~$1.00 |
| Static IP | $0.00 |
| GCS backups | ~$0.02 |
| **Total (independent of the number of sims)** | **~$13.25** |

## Adding a new simulator

```powershell
# 1. Create the .env
cp .env.example .env.production.sN
# Edit PHONE_NUMBER, ACCESS_TOKEN, PORT=300N. The webhook is optional.

# 2. DNS
# Create an A record: wa-api-sN.example.com → same IP as the VM

# 3. Deploy
.\03-deploy.ps1 -SimId N
.\04-ssh-tunnel.ps1 -SimId N       # Scan the QR
```
