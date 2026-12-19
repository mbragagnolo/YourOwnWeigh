<#
.SYNOPSIS
  Registers (or with -Remove, removes) the yow-garmin: link for the current
  Windows user, so the "Sync Garmin Data" button on the Goals page can start
  sync_watch.ps1. Nothing runs in the background: the script runs once per
  click and exits. No admin rights are needed (HKCU only).
#>
param(
  [string]$Inbox = (Join-Path $PSScriptRoot "..\..\docker\local-windows\watch-inbox"),
  [switch]$Remove
)
$ErrorActionPreference = "Stop"
$key = "HKCU:\Software\Classes\yow-garmin"
if ($Remove) {
  Remove-Item -Recurse -Force $key -ErrorAction SilentlyContinue
  "Removed the yow-garmin: link."
  exit 0
}
$script = Join-Path $PSScriptRoot "sync_watch.ps1"
$Inbox = [System.IO.Path]::GetFullPath($Inbox)
New-Item -Force $key | Out-Null
Set-ItemProperty $key "(default)" "URL:YourOwnWeigh Garmin Sync"
Set-ItemProperty $key "URL Protocol" ""
$command = New-Item -Force "$key\shell\open\command"
# conhost --headless keeps PowerShell from opening a window. The script reads
# only the user number and run token from the link.
Set-ItemProperty $command.PSPath "(default)" (
  "conhost.exe --headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`" -Inbox `"$Inbox`" -Uri `"%1`""
)
"Registered the yow-garmin: link. Inbox: $Inbox"
