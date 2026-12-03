<#
.SYNOPSIS
  Deploys (or updates) a wa_api simulator on the shared VM.
.DESCRIPTION
  Copies the source code, generates the simulator's docker-compose file,
  regenerates the multi-domain Caddyfile and reloads Caddy.
  Works for both the first deploy and updates.
.PARAMETER SimId
  Numeric simulator identifier (1, 2, 3...).
.EXAMPLE
  .\03-deploy.ps1 -SimId 1
#>

param(
  [Parameter(Mandatory)]
  [int]$SimId
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\config.ps1"

$names     = Resolve-SimulatorNames -SimId $SimId
$LocalRoot = Resolve-Path (Join-Path $PSScriptRoot '..' '..')  # wa_api/
$EnvPath   = Join-Path $LocalRoot $names.EnvFile

Write-Host "=== 03-deploy.ps1 (SimId=$SimId) ===" -ForegroundColor Cyan
Write-Host "Container : $($names.Container)"
Write-Host "Port      : $($names.Port)"
Write-Host "Subdomain : $($names.Subdomain)"
Write-Host ''

# ── Check that the simulator env file exists ──
if (-not (Test-Path $EnvPath)) {
  Write-Host "  ERROR: $($names.EnvFile) not found in $LocalRoot" -ForegroundColor Red
  Write-Host "  Create the file with the environment variables before deploying." -ForegroundColor Red
  exit 1
}

function Invoke-VmSsh {
  param([string]$Command)
  gcloud compute ssh "${SshUser}@${VmName}" `
    --project $GcpProject `
    --zone $GcpZone `
    --command $Command
}

# ── 1. Create source tarball ──
Write-Host '[1/6] Creating tarball...' -ForegroundColor Yellow
$TarFile = Join-Path $env:TEMP 'wa-api-deploy.tar.gz'
Push-Location $LocalRoot
tar -czf $TarFile `
  --exclude='node_modules' `
  --exclude='auth_info_baileys' `
  --exclude='dist' `
  --exclude='.env' `
  --exclude='.env.production*' `
  --exclude='state.json' `
  --exclude='.dev' `
  .
Pop-Location
Write-Host '  Tarball created' -ForegroundColor Green

# ── 2. Copy files to the VM ──
Write-Host '[2/6] Copying to the VM...' -ForegroundColor Yellow

Invoke-VmSsh "mkdir -p $($names.RemoteSimDir)/auth_info_baileys $($names.RemoteSimDir)/media"

gcloud compute scp $TarFile `
  "${SshUser}@${VmName}:$($names.RemoteSimDir)/deploy.tar.gz" `
  --project $GcpProject `
  --zone $GcpZone

gcloud compute scp $EnvPath `
  "${SshUser}@${VmName}:$($names.RemoteSimDir)/.env.production" `
  --project $GcpProject `
  --zone $GcpZone

Remove-Item $TarFile -Force
Write-Host '  Files copied' -ForegroundColor Green

# ── 3. Extract and generate the simulator docker-compose ──
Write-Host '[3/6] Extracting and configuring...' -ForegroundColor Yellow

$SimCompose = @"
services:
  $($names.Container):
    build:
      context: .
      dockerfile: infra/Dockerfile
    container_name: $($names.Container)
    restart: unless-stopped
    env_file: .env.production
    ports:
      - "$($names.Port):$($names.Port)"
    volumes:
      - ./auth_info_baileys:/app/auth_info_baileys
      - ./media:/app/media
    networks:
      - $DockerNet
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:$($names.Port)/health"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s

networks:
  ${DockerNet}:
    external: true
"@

Invoke-VmSsh @"
cd $($names.RemoteSimDir) && \
tar -xzf deploy.tar.gz && \
rm deploy.tar.gz && \
cat > docker-compose.yml << 'COMPEOF'
$SimCompose
COMPEOF
"@

Write-Host '  Configured' -ForegroundColor Green

# ── 4. Build and deploy the simulator ──
Write-Host '[4/6] Building and deploying container...' -ForegroundColor Yellow
Invoke-VmSsh "cd $($names.RemoteSimDir) && docker compose build && docker compose up -d"

Write-Host "  $($names.Container) deployed" -ForegroundColor Green

# ── 5. Regenerate the Caddyfile with all deployed simulators ──
Write-Host '[5/6] Regenerating Caddyfile...' -ForegroundColor Yellow

# Discover every sN/ directory on the VM and generate Caddy blocks
# Each sN directory has a .env.production with PORT=300N
$CaddyGenScript = @'
CADDYFILE=""
for simdir in /opt/wa-api/s*/; do
  [ -d "$simdir" ] || continue
  simid=$(basename "$simdir" | sed 's/^s//')
  port=$((3000 + simid))
  container="wa-api-s${simid}"
  subdomain="wa-api-s${simid}.DOMAIN_PLACEHOLDER"

  CADDYFILE="${CADDYFILE}
${subdomain} {
  handle /dashboard* {
    respond 403
  }
  handle /api/session/* {
    respond 403
  }
  handle {
    reverse_proxy ${container}:${port}
  }
}
"
done

echo "$CADDYFILE" > /opt/wa-api/caddy/Caddyfile
'@

$CaddyGenScript = $CaddyGenScript -replace 'DOMAIN_PLACEHOLDER', $Domain
Invoke-VmSsh $CaddyGenScript

# Reload Caddy without downtime
Invoke-VmSsh 'docker exec caddy caddy reload --config /etc/caddy/Caddyfile'

Write-Host '  Caddyfile regenerated and Caddy reloaded' -ForegroundColor Green

# ── 6. Health check ──
Write-Host '[6/6] Checking health...' -ForegroundColor Yellow
Invoke-VmSsh "sleep 5 && curl -sf http://localhost:$($names.Port)/health || echo 'HEALTH CHECK FAILED'"

Write-Host ''
Write-Host '  NEXT STEP:' -ForegroundColor Cyan
Write-Host "  1. Run .\04-ssh-tunnel.ps1 -SimId $SimId to link the number (QR scan)"
Write-Host "  2. Verify HTTPS: curl https://$($names.Subdomain)/health"
