# Claude Code status line (Windows).
# Shows: cwd | model name | context-usage progress bar | session cost
#        [| 5h N% · 7d N% plan quota -- subscribers only]
#
# Setup:
#   Copy-Item scripts\statusline-command.ps1 "$HOME\.claude\statusline-command.ps1"
# then in %USERPROFILE%\.claude\settings.json:
#   "statusLine": {
#     "type": "command",
#     "command": "pwsh -NoProfile -File \"$HOME/.claude/statusline-command.ps1\""
#   }
#
# Requires PowerShell 7+ (pwsh). Windows PowerShell 5.1 (powershell.exe) can
# usually run this too, but ANSI colors may not render in older consoles.
#
# See ../STATUSLINE_NOTES.md for the full field reference and the
# live-cost side effect this writes for aibaclaudeprompts' MCP
# check_checkpoint_cost tool.

$raw = [Console]::In.ReadToEnd()
$data = $raw | ConvertFrom-Json

function Get-Prop($obj, [string[]]$path) {
    $cur = $obj
    foreach ($key in $path) {
        if ($null -eq $cur) { return $null }
        $cur = $cur.PSObject.Properties[$key]
        if ($null -eq $cur) { return $null }
        $cur = $cur.Value
    }
    return $cur
}

$cwd = Get-Prop $data @('workspace', 'current_dir')
if ($null -eq $cwd) { $cwd = Get-Prop $data @('cwd') }
if ($cwd -and $cwd.StartsWith($HOME)) {
    $cwd = "~" + $cwd.Substring($HOME.Length)
}

$model = Get-Prop $data @('model', 'display_name')

$used = Get-Prop $data @('context_window', 'used_percentage')
$bar = [string]([char]0x2591) * 10
$pct = "--"
if ($null -ne $used) {
    $pct = [math]::Round([double]$used)
    $filled = [int][math]::Round([double]$used / 10)
    if ($filled -gt 10) { $filled = 10 }
    if ($filled -lt 0) { $filled = 0 }
    $bar = ([string]([char]0x2588) * $filled) + ([string]([char]0x2591) * (10 - $filled))
}

$cost = Get-Prop $data @('cost', 'total_cost_usd')
$extra = ""
if ($null -ne $cost) {
    $extra = " | `$" + ("{0:F2}" -f [double]$cost)
}

# Subscription plan quota (Pro/Max/Ultra only; absent for API billing and
# before the session's first API response). Epoch-second resets_at.
$rateLimits = Get-Prop $data @('rate_limits')
$five = Get-Prop $data @('rate_limits', 'five_hour', 'used_percentage')
$seven = Get-Prop $data @('rate_limits', 'seven_day', 'used_percentage')
function Format-Pct($v) { if ($null -ne $v) { "{0:F0}%" -f [double]$v } else { "?" } }
if ($null -ne $five -or $null -ne $seven) {
    $extra += " | 5h $(Format-Pct $five) " + [char]0x00B7 + " 7d $(Format-Pct $seven)"
}

# Side effect consumed by aibaclaudeprompts' MCP check_checkpoint_cost tool
# (live_cost field) -- see ../STATUSLINE_NOTES.md. This is the only place
# Claude Code's live in-process cost ever lands on disk; it's otherwise
# only checkpointed to ~/.claude.json at session end/backgrounding.
# rate_limits (subscribers only) rides along for check_subscription_usage's
# live_quota field -- null when Claude Code didn't send it.
$sessionId = Get-Prop $data @('session_id')
if ($sessionId -and ($null -ne $cost -or $null -ne $rateLimits)) {
    $costDir = Join-Path $HOME ".claude\statusline-cost"
    New-Item -ItemType Directory -Force -Path $costDir | Out-Null
    $updatedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    $payload = [ordered]@{
        session_id = $sessionId
        cost_usd    = if ($null -ne $cost) { [double]$cost } else { $null }
        rate_limits = $rateLimits
        updated_at  = $updatedAt
    } | ConvertTo-Json -Compress -Depth 5
    $tmp = Join-Path $costDir ".$sessionId.json.tmp"
    $final = Join-Path $costDir "$sessionId.json"
    Set-Content -Path $tmp -Value $payload -NoNewline -Encoding utf8
    Move-Item -Path $tmp -Destination $final -Force
}

$user = $env:USERNAME
$hostName = $env:COMPUTERNAME
$e = [char]27
Write-Output "$e[01;32m$user@$hostName$e[00m:$e[01;34m$cwd$e[00m $e[02m| $model | Ctx [$bar] $pct%$extra$e[00m"
