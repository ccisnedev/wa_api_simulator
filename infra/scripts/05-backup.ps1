<#
.SYNOPSIS
  Backs up a simulator's auth_info_baileys and state.json to GCS.
.PARAMETER SimId
  Numeric simulator identifier (1, 2, 3...).
.EXAMPLE
  .\05-backup.ps1 -SimId 1
#>

param(
  [Parameter(Mandatory)]
  [int]$SimId
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\config.ps1"

$names     = Resolve-SimulatorNames -SimId $SimId
$Timestamp = Get-Date -Format 'yyyy-MM-dd_HHmmss'

function Assert-LastExitCode {
  param([string]$Step)

  if ($LASTEXITCODE -ne 0) {
    throw "$Step failed with exit code $LASTEXITCODE"
  }
}

Write-Host "=== 05-backup.ps1 (SimId=$SimId) ===" -ForegroundColor Cyan

function Invoke-VmSsh {
  param([string]$Command)
  gcloud compute ssh "${SshUser}@${VmName}" `
    --project $GcpProject `
    --zone $GcpZone `
    --command $Command
}

# ── 1. Create the bucket if it does not exist ──
Write-Host '[1/3] Checking bucket...' -ForegroundColor Yellow
$null = gsutil ls $GcsBucket 2>$null
$bucketExists = $LASTEXITCODE -eq 0

if (-not $bucketExists) {
  gsutil mb -p $GcpProject -l $GcpRegion $GcsBucket
  Assert-LastExitCode 'Bucket creation'
  Write-Host "  Bucket created: $GcsBucket" -ForegroundColor Green
} else {
  Write-Host "  Bucket exists: $GcsBucket" -ForegroundColor Green
}

# ── 2. Compress on the VM ──
Write-Host '[2/3] Compressing credentials on the VM...' -ForegroundColor Yellow
$BackupFile = "wa-api-s${SimId}-backup-${Timestamp}.tar.gz"
$LocalBackupFile = Join-Path $env:TEMP $BackupFile

Invoke-VmSsh "cd $($names.RemoteSimDir) && tar -czf /tmp/$BackupFile auth_info_baileys/ state.json 2>/dev/null || tar -czf /tmp/$BackupFile auth_info_baileys/"
Assert-LastExitCode 'VM backup archive'

Write-Host "  Compressed: $BackupFile" -ForegroundColor Green

# ── 3. Download from the VM and upload with local credentials ──
Write-Host '[3/3] Uploading to GCS...' -ForegroundColor Yellow
gcloud compute scp "${SshUser}@${VmName}:/tmp/$BackupFile" $LocalBackupFile `
  --project $GcpProject `
  --zone $GcpZone
Assert-LastExitCode 'Download backup from VM'

try {
  gsutil cp $LocalBackupFile "$GcsBucket/$BackupFile"
  Assert-LastExitCode 'Upload backup to GCS'
} finally {
  Remove-Item $LocalBackupFile -Force -ErrorAction SilentlyContinue
  Invoke-VmSsh "rm -f /tmp/$BackupFile"
}

Write-Host "  Backup: ${GcsBucket}/${BackupFile}" -ForegroundColor Green
Write-Host ''
Write-Host '  To restore:' -ForegroundColor Cyan
Write-Host "  gsutil cp ${GcsBucket}/${BackupFile} . && tar -xzf $BackupFile"
