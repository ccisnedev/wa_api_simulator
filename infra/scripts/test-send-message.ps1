<#
.SYNOPSIS
  Sends a test message from each configured wa_api simulator.
.DESCRIPTION
  Uses the WhatsApp Cloud API-compatible endpoint to send a message from each
  simulator. By default it sends a template (bypasses the 24h window).
  With -UseText it sends free-form text (requires an open window).
  Access tokens are read from environment variables (WA_API_S1_TOKEN,
  WA_API_S2_TOKEN); never hardcode them in this file.
.PARAMETER To
  Destination number with country code (no +). Example: 15551234567
.PARAMETER UseText
  Sends free-form text instead of a template. Requires a recent reply from the recipient.
.PARAMETER Domain
  Base domain where the simulators are published. Defaults to $env:WA_DOMAIN or example.com.
.EXAMPLE
  .\test-send-message.ps1 -To 15551234567
  .\test-send-message.ps1 -To 15551234567 -UseText
#>

param(
  [Parameter(Mandatory)]
  [string]$To,

  [switch]$UseText,

  [string]$Domain = $(if ($env:WA_DOMAIN) { $env:WA_DOMAIN } else { 'example.com' })
)

$ErrorActionPreference = 'Stop'

# ── Configured simulators ──
$simulators = @(
  @{
    Name           = 'wa-api-s1'
    BaseUrl        = "https://wa-api-s1.$Domain"
    PhoneNumberId  = 'sim_pnid_001'
    AccessToken    = $env:WA_API_S1_TOKEN
  },
  @{
    Name           = 'wa-api-s2'
    BaseUrl        = "https://wa-api-s2.$Domain"
    PhoneNumberId  = 'sim_pnid_002'
    AccessToken    = $env:WA_API_S2_TOKEN
  }
)

foreach ($sim in $simulators) {
  if (-not $sim.AccessToken) {
    Write-Host "[$($sim.Name)] Skipped: access token environment variable is not set." -ForegroundColor DarkGray
    continue
  }

  $url = "$($sim.BaseUrl)/$($sim.PhoneNumberId)/messages"

  if ($UseText) {
    $body = @{
      messaging_product = 'whatsapp'
      to                = $To
      type              = 'text'
      text              = @{ body = "Hello from $($sim.Name)" }
    } | ConvertTo-Json -Depth 3
  }
  else {
    # Templates bypass the 24h window — ideal for tests
    $body = @{
      messaging_product = 'whatsapp'
      to                = $To
      type              = 'template'
      template          = @{
        name       = 'reopen_conversation'
        language   = @{ code = 'en' }
        components = @(
          @{
            type       = 'body'
            parameters = @(
              @{ type = 'text'; text = $sim.Name }
            )
          }
        )
      }
    } | ConvertTo-Json -Depth 5
  }

  $msgType = if ($UseText) { 'text' } else { 'template' }
  Write-Host "[$($sim.Name)] Sending $msgType to $To..." -ForegroundColor Yellow

  try {
    $response = Invoke-RestMethod -Uri $url -Method Post `
      -Headers @{ Authorization = "Bearer $($sim.AccessToken)" } `
      -ContentType 'application/json' `
      -Body $body

    $messageId = $response.messages[0].id
    Write-Host "  OK — message_id: $messageId" -ForegroundColor Green
  }
  catch {
    $status = $_.Exception.Response.StatusCode.value__
    $detail = $_.ErrorDetails.Message
    Write-Host "  ERROR ($status): $detail" -ForegroundColor Red
  }

  Write-Host ''
}
