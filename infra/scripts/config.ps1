<#
.SYNOPSIS
  Shared configuration for all infrastructure scripts.
.DESCRIPTION
  Defines project constants and a function that resolves resource names
  from the SimId. Every script dot-sources this file.
  The VM is shared: all simulators run on the same machine.
  Every value can be overridden with an environment variable (WA_GCP_PROJECT,
  WA_GCP_ZONE, WA_GCP_REGION, WA_SSH_USER, WA_DOMAIN, WA_GCS_BUCKET, WA_VM_NAME).
#>

# ── Project constants (single fixed VM, no SimId) ──
$Script:GcpProject = if ($env:WA_GCP_PROJECT) { $env:WA_GCP_PROJECT } else { 'your-gcp-project-id' }
$Script:GcpZone    = if ($env:WA_GCP_ZONE)    { $env:WA_GCP_ZONE }    else { 'us-central1-b' }
$Script:GcpRegion  = if ($env:WA_GCP_REGION)  { $env:WA_GCP_REGION }  else { 'us-central1' }
$Script:SshUser    = if ($env:WA_SSH_USER)    { $env:WA_SSH_USER }    else { 'your-ssh-user' }
$Script:Domain     = if ($env:WA_DOMAIN)      { $env:WA_DOMAIN }      else { 'example.com' }
$Script:Machine    = 'e2-small'
$Script:DiskSize   = '10GB'
$Script:Image      = 'projects/debian-cloud/global/images/family/debian-12'
$Script:RemoteDir  = '/opt/wa-api'
$Script:GcsBucket  = if ($env:WA_GCS_BUCKET)  { $env:WA_GCS_BUCKET }  else { 'gs://your-wa-sim-backups' }
$Script:VmName     = if ($env:WA_VM_NAME)     { $env:WA_VM_NAME }     else { 'wa-sim' }
$Script:IpName     = "$($Script:VmName)-ip"
$Script:DockerNet  = 'wa-net'

<#
.SYNOPSIS
  Resolves resource names from the SimId.
.PARAMETER SimId
  Numeric simulator identifier (1, 2, 3...).
.OUTPUTS
  Hashtable with Container, Port, Subdomain, EnvFile, RemoteSimDir.
#>
function Resolve-SimulatorNames {
  param(
    [Parameter(Mandatory)]
    [ValidateRange(1, 99)]
    [int]$SimId
  )

  @{
    Container    = "wa-api-s$SimId"
    Port         = 3000 + $SimId
    Subdomain    = "wa-api-s$SimId.$Script:Domain"
    EnvFile      = ".env.production.s$SimId"
    RemoteSimDir = "$Script:RemoteDir/s$SimId"
  }
}
