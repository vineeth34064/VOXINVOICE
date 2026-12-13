param(
  [string]$ServiceName = "VoxInvoiceTallyConnector"
)

$ErrorActionPreference = "SilentlyContinue"
sc.exe stop $ServiceName | Out-Null
Start-Sleep -Seconds 2
$nssm = Get-Command nssm -ErrorAction SilentlyContinue
if ($nssm) {
  & nssm remove $ServiceName confirm
} else {
  sc.exe delete $ServiceName
}
Write-Output "Removed Windows service $ServiceName."
