param([switch]$VerifyRestore)

$ErrorActionPreference = 'Stop'
$localRoot = Join-Path $env:LOCALAPPDATA 'VoxInvoice'
$backupDirectory = Join-Path $localRoot 'database-backups'
$runtime = Get-Content -LiteralPath (Join-Path $localRoot 'local-runtime.json') -Raw | ConvertFrom-Json
$bin = Join-Path $localRoot 'postgresql-17.12/pgsql/bin'
$connection = @('-h', '127.0.0.1', '-p', '55432', '-U', 'vox_admin', '-w')

[void](New-Item -ItemType Directory -Path $backupDirectory -Force)
if ((Get-Item -LiteralPath $backupDirectory).Attributes -band [IO.FileAttributes]::ReparsePoint) {
  throw 'The backup folder must be a regular local directory.'
}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true, $false)
foreach ($account in @($identity, 'NT AUTHORITY\SYSTEM')) {
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    $account, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'
  ))
}
Set-Acl -LiteralPath $backupDirectory -AclObject $acl

$stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')
$partial = Join-Path $backupDirectory "voxinvoice-$stamp.partial"
$backup = Join-Path $backupDirectory "voxinvoice-$stamp.dump"
$oldPassword = $env:PGPASSWORD
$env:PGPASSWORD = $runtime.Admin
try {
  & (Join-Path $bin 'pg_dump.exe') @connection --format=custom "--file=$partial" voxinvoice_live
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL backup failed.' }
  & (Join-Path $bin 'pg_restore.exe') --list $partial | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'The backup archive could not be read.' }
  Move-Item -LiteralPath $partial -Destination $backup
  Write-Output "Database backup saved to $backup"

  if ($VerifyRestore) {
    $restoreDatabase = 'vox_restore_' + [guid]::NewGuid().ToString('N')
    & (Join-Path $bin 'createdb.exe') @connection --template=template0 $restoreDatabase
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the temporary restore database.' }
    try {
      & (Join-Path $bin 'pg_restore.exe') @connection --exit-on-error "--dbname=$restoreDatabase" $backup
      if ($LASTEXITCODE -ne 0) { throw 'Restore verification failed.' }
      $checks = @"
SELECT json_build_object(
  'businesses', (SELECT count(*) FROM businesses),
  'customers', (SELECT count(*) FROM customers),
  'invoices', (SELECT count(*) FROM invoice_drafts),
  'saltedPasswordHashes', (SELECT count(*) FROM users WHERE "passwordHash" ~ '^[$]2[aby][$]'),
  'tenantPolicies', (SELECT count(*) FROM pg_policies WHERE schemaname='public'),
  'appliedMigrations', (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL)
);
"@
      $checks | & (Join-Path $bin 'psql.exe') @connection --dbname=$restoreDatabase -v ON_ERROR_STOP=1 -At
      if ($LASTEXITCODE -ne 0) { throw 'Restore completed but restored records could not be verified.' }
    } finally {
      & (Join-Path $bin 'dropdb.exe') @connection --if-exists $restoreDatabase
      if ($LASTEXITCODE -ne 0) { Write-Warning "Could not remove temporary database $restoreDatabase." }
    }
  }
} finally {
  $env:PGPASSWORD = $oldPassword
  if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial }
}
