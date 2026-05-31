<#
.SYNOPSIS
  Backup de auth_info_baileys y state.json de un simulador a GCS.
.PARAMETER SimId
  Identificador numérico del simulador (1, 2, 3...).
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

# ── 1. Crear bucket si no existe ──
Write-Host '[1/3] Verificando bucket...' -ForegroundColor Yellow
$null = gsutil ls $GcsBucket 2>$null
$bucketExists = $LASTEXITCODE -eq 0

if (-not $bucketExists) {
  gsutil mb -p $GcpProject -l $GcpRegion $GcsBucket
  Assert-LastExitCode 'Bucket creation'
  Write-Host "  Bucket creado: $GcsBucket" -ForegroundColor Green
} else {
  Write-Host "  Bucket existe: $GcsBucket" -ForegroundColor Green
}

# ── 2. Comprimir en la VM ──
Write-Host '[2/3] Comprimiendo credenciales en la VM...' -ForegroundColor Yellow
$BackupFile = "wa-api-s${SimId}-backup-${Timestamp}.tar.gz"
$LocalBackupFile = Join-Path $env:TEMP $BackupFile

Invoke-VmSsh "cd $($names.RemoteSimDir) && tar -czf /tmp/$BackupFile auth_info_baileys/ state.json 2>/dev/null || tar -czf /tmp/$BackupFile auth_info_baileys/"
Assert-LastExitCode 'VM backup archive'

Write-Host "  Comprimido: $BackupFile" -ForegroundColor Green

# ── 3. Descargar desde la VM y subir con credenciales locales ──
Write-Host '[3/3] Subiendo a GCS...' -ForegroundColor Yellow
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
Write-Host '  Para restaurar:' -ForegroundColor Cyan
Write-Host "  gsutil cp ${GcsBucket}/${BackupFile} . && tar -xzf $BackupFile"
