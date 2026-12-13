<#
.SYNOPSIS
Installs VOXINVOICE TallyPrime Connector as an auto-restarting Windows Service.
Requires Administrator privileges and NSSM (Non-Sucking Service Manager) or sc.exe.
#>
param(
  [string]$ServiceName = "VoxInvoiceTallyConnector",
  [string]$InstallDir = "$PSScriptRoot\..",
  [string]$NodeExe = (Get-Command node).Source
)

$ErrorActionPreference = "Stop"
$EntryScript = Join-Path $InstallDir "dist\index.js"
if (-not (Test-Path $EntryScript)) {
  throw "Connector build not found at $EntryScript. Run 'pnpm build' first."
}

$nssm = Get-Command nssm -ErrorAction SilentlyContinue
if ($nssm) {
  & nssm install $ServiceName $NodeExe $EntryScript
  & nssm set $ServiceName AppDirectory $InstallDir
  & nssm set $ServiceName Start SERVICE_AUTO_START
  & nssm set $ServiceName AppRestartDelay 5000
  & nssm start $ServiceName
  Write-Output "Installed and started $ServiceName via NSSM."
} else {
  $binPath = "`"$NodeExe`" `"$EntryScript`""
  sc.exe create $ServiceName binPath= $binPath start= auto DisplayName= "VOXINVOICE TallyPrime Connector"
  sc.exe failure $ServiceName reset= 86400 actions= restart/5000/restart/10000/restart/30000
  sc.exe start $ServiceName
  Write-Output "Installed and started $ServiceName via sc.exe."
}
