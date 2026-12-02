<#
.SYNOPSIS
  Creates the shared VM, static IP and firewall rules on GCP.
.DESCRIPTION
  Creates a single VM that hosts all wa_api simulators.
  Run once; simulators are deployed with 03-deploy.ps1.
.EXAMPLE
  .\01-create-vm.ps1
#>

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\config.ps1"

Write-Host "=== 01-create-vm.ps1 ===" -ForegroundColor Cyan
Write-Host "Project: $GcpProject"
Write-Host "VM      : $VmName"
Write-Host ''

# ── 1. Reserve static IP ──
Write-Host '[1/4] Reserving static IP...' -ForegroundColor Yellow
gcloud compute addresses create $IpName `
  --project $GcpProject `
  --region $GcpRegion

$StaticIp = gcloud compute addresses describe $IpName `
  --project $GcpProject `
  --region $GcpRegion `
  --format 'value(address)'

Write-Host "  IP reserved: $StaticIp" -ForegroundColor Green

# ── 2. Create VM ──
Write-Host '[2/4] Creating VM...' -ForegroundColor Yellow
gcloud compute instances create $VmName `
  --project $GcpProject `
  --zone $GcpZone `
  --machine-type $Machine `
  --image $Image `
  --boot-disk-size $DiskSize `
  --boot-disk-type pd-balanced `
  --address $StaticIp `
  --tags=$('http-server,https-server') `
  --metadata startup-script='#!/bin/bash
echo "VM ready"'

Write-Host "  VM created: $VmName" -ForegroundColor Green

# ── 3. Firewall rules (idempotent) ──
Write-Host '[3/4] Configuring firewall...' -ForegroundColor Yellow

$existingHttp = gcloud compute firewall-rules list `
  --project $GcpProject `
  --filter "name=allow-http-wa-sim" `
  --format "value(name)" 2>$null

if (-not $existingHttp) {
  gcloud compute firewall-rules create allow-http-wa-sim `
    --project $GcpProject `
    --allow tcp:80 `
    --target-tags http-server `
    --description 'Allow HTTP for Caddy redirect'
}

$existingHttps = gcloud compute firewall-rules list `
  --project $GcpProject `
  --filter "name=allow-https-wa-sim" `
  --format "value(name)" 2>$null

if (-not $existingHttps) {
  gcloud compute firewall-rules create allow-https-wa-sim `
    --project $GcpProject `
    --allow tcp:443 `
    --target-tags https-server `
    --description 'Allow HTTPS for Caddy'
}

Write-Host '  Firewall configured (80, 443)' -ForegroundColor Green

# ── 4. Resumen ──
Write-Host ''
Write-Host '[4/4] Summary' -ForegroundColor Yellow
Write-Host "  VM      : $VmName ($GcpZone)" -ForegroundColor Green
Write-Host "  IP      : $StaticIp" -ForegroundColor Green
Write-Host "  Machine : $Machine" -ForegroundColor Green
Write-Host "  Disk    : $DiskSize" -ForegroundColor Green
Write-Host ''
Write-Host '  NEXT STEP:' -ForegroundColor Cyan
Write-Host "  1. Create DNS A records: wa-api-sN.$Domain -> $StaticIp"
Write-Host '  2. Run: .\02-setup-vm.ps1'
