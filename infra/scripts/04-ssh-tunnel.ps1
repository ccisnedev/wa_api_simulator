<#
.SYNOPSIS
  Opens an SSH tunnel to access a wa_api simulator dashboard.
.DESCRIPTION
  Exposes the simulator port as localhost:300N.
  Open http://localhost:300N/dashboard in a browser to link the number.
  Close with Ctrl+C when done.
.PARAMETER SimId
  Numeric simulator identifier (1, 2, 3...).
.EXAMPLE
  .\04-ssh-tunnel.ps1 -SimId 1
#>

param(
  [Parameter(Mandatory)]
  [int]$SimId
)

. "$PSScriptRoot\config.ps1"

$names = Resolve-SimulatorNames -SimId $SimId
$port  = $names.Port

Write-Host "=== 04-ssh-tunnel.ps1 (SimId=$SimId) ===" -ForegroundColor Cyan
Write-Host ''
Write-Host "Opening SSH tunnel to ${VmName}..." -ForegroundColor Yellow
Write-Host "  Dashboard: http://localhost:${port}/dashboard" -ForegroundColor Green
Write-Host "  Health:    http://localhost:${port}/health" -ForegroundColor Green
Write-Host ''
Write-Host 'Press Ctrl+C to close the tunnel.' -ForegroundColor DarkGray
Write-Host ''

gcloud compute ssh "${SshUser}@${VmName}" `
  --project $GcpProject `
  --zone $GcpZone `
  --ssh-flag="-L ${port}:localhost:${port}" `
  --ssh-flag='-N'
