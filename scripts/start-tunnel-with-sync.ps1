# Restarts staffsync-tunnel (or waits for its new URL) and syncs it to Supabase tunnel_config (id=1).
param(
  [switch]$RestartTunnel
)

$ErrorActionPreference = "Stop"
Set-Location "c:\Users\noor\staffsync-backend"

if ($RestartTunnel) {
  Write-Host "Restarting staffsync-tunnel..."
  docker restart staffsync-tunnel | Out-Null
}

Write-Host "Waiting for trycloudflare URL in staffsync-tunnel logs..."
$found = $false
for ($i = 0; $i -lt 20; $i++) {
  $logs = docker logs staffsync-tunnel --tail 50 2>&1 | Out-String
  if ($logs -match "https://[a-z0-9-]+\.trycloudflare\.com") {
    $found = $true
    break
  }
  Start-Sleep -Seconds 2
}

if (-not $found) {
  throw "Timed out waiting for trycloudflare URL in staffsync-tunnel logs."
}

node scripts/syncTunnelToSupabase.js
