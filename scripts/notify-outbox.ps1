# Wing alert relay.
# Pulls unsent alert rows from the wing HTTP API and delivers them to Telegram
# from Windows: on this machine WSL cannot reach api.telegram.org (corporate DNS
# filter) nor the Windows localhost proxy (WSL NAT), so the send happens here.
#
# Usage:
#   powershell -File scripts\notify-outbox.ps1 -Token <bot token> -ChatId <chat id>
# Optional: -Base http://127.0.0.1:8899  -IntervalSec 30  -Once (single pass, for a scheduled task)
# Each delivered row is acknowledged via POST /api/outbox/ack, so nothing is sent twice.

param(
    [string]$Base = "http://127.0.0.1:8899",
    [Parameter(Mandatory = $true)][string]$Token,
    [Parameter(Mandatory = $true)][string]$ChatId,
    [int]$IntervalSec = 30,
    [string]$Proxy = "http://127.0.0.1:10809",
    [switch]$Once
)

function Send-Telegram([string]$Text) {
    $body = @{ chat_id = $ChatId; text = $Text } | ConvertTo-Json
    Invoke-RestMethod -Uri "https://api.telegram.org/bot$Token/sendMessage" `
        -Method Post -ContentType "application/json" -Body $body -Proxy $Proxy | Out-Null
}

Write-Host "wing relay: polling $Base/api/outbox every ${IntervalSec}s"
while ($true) {
    try {
        $rows = (Invoke-RestMethod -Uri "$Base/api/outbox").rows
        foreach ($row in $rows) {
            $ts = [DateTimeOffset]::FromUnixTimeMilliseconds($row.ts).LocalDateTime.ToString("dd.MM HH:mm")
            Send-Telegram "wing | $ts | $($row.message)"
            $ackBody = @{ ids = @($row.id) } | ConvertTo-Json
            Invoke-RestMethod -Uri "$Base/api/outbox/ack" -Method Post -ContentType "application/json" -Body $ackBody | Out-Null
            Write-Host "wing relay: sent row $($row.id) ($($row.kind), $($row.stack))"
        }
    }
    catch {
        Write-Host "wing relay: $($_.Exception.Message)"
    }
    if ($Once) { break }
    Start-Sleep -Seconds $IntervalSec
}
