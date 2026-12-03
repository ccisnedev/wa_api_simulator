<#
.SYNOPSIS
  Installs Docker and configures the shared VM to host wa_api simulators.
.DESCRIPTION
  Installs Docker, creates the shared network and deploys Caddy.
  Run once after 01-create-vm.ps1.
.EXAMPLE
  .\02-setup-vm.ps1
#>

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\config.ps1"

Write-Host "=== 02-setup-vm.ps1 ===" -ForegroundColor Cyan

function Invoke-VmSsh {
  param([string]$Command)
  gcloud compute ssh "${SshUser}@${VmName}" `
    --project $GcpProject `
    --zone $GcpZone `
    --command $Command
}

# ── 1. Instalar Docker ──
Write-Host '[1/4] Installing Docker...' -ForegroundColor Yellow
Invoke-VmSsh @'
sudo apt-get update -qq && \
sudo apt-get install -y -qq ca-certificates curl gnupg && \
sudo install -m 0755 -d /etc/apt/keyrings && \
curl -fsSL https://download.docker.com/linux/debian/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg && \
sudo chmod a+r /etc/apt/keyrings/docker.gpg && \
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/debian $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null && \
sudo apt-get update -qq && \
sudo apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin && \
sudo usermod -aG docker $USER
'@

Write-Host '  Docker installed' -ForegroundColor Green

# ── 2. Create directories ──
Write-Host '[2/4] Creating directories...' -ForegroundColor Yellow
Invoke-VmSsh @"
sudo mkdir -p $RemoteDir/caddy && \
sudo chown -R `$USER:`$USER $RemoteDir
"@

Write-Host "  $RemoteDir/ ready" -ForegroundColor Green

# ── 3. Create shared Docker network ──
Write-Host '[3/4] Creating Docker network...' -ForegroundColor Yellow
Invoke-VmSsh "docker network create $DockerNet 2>/dev/null || true"

Write-Host "  Network $DockerNet created" -ForegroundColor Green

# ── 4. Desplegar Caddy ──
Write-Host '[4/4] Deploying Caddy...' -ForegroundColor Yellow

# Initial Caddyfile — regenerated when the first simulator is deployed
$InitialCaddyfile = ':80 { respond "No simulators deployed" 503 }'

$CaddyCompose = @"
services:
  caddy:
    image: caddy:2-alpine
    container_name: caddy
    restart: always
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    networks:
      - $DockerNet

networks:
  ${DockerNet}:
    external: true

volumes:
  caddy_data:
  caddy_config:
"@

# Escape $ so bash does not interpret them
$CaddyComposeEscaped = $CaddyCompose -replace '\$', '\$'

Invoke-VmSsh "cat > $RemoteDir/caddy/Caddyfile << 'CADDYEOF'
$InitialCaddyfile
CADDYEOF"

Invoke-VmSsh "cat > $RemoteDir/caddy/docker-compose.yml << 'COMPEOF'
$CaddyCompose
COMPEOF"

Invoke-VmSsh "cd $RemoteDir/caddy && docker compose up -d"

Write-Host '  Caddy deployed' -ForegroundColor Green

# ── Verify ──
Write-Host ''
Invoke-VmSsh 'docker --version && docker compose version'

Write-Host ''
Write-Host '  NEXT STEP:' -ForegroundColor Cyan
Write-Host '  1. Run: .\03-deploy.ps1 -SimId 1'
