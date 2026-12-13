param(
  [ValidateSet('tesseract', 'glm-ocr')][string]$BillOcrProvider = 'tesseract'
)

$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
$localRoot = Join-Path $env:LOCALAPPDATA 'VoxInvoice'
$runtimePath = Join-Path $localRoot 'local-runtime.json'
if (!(Test-Path -LiteralPath $runtimePath)) {
  throw 'The Apex VOXINVOICE database has not been provisioned on this PC.'
}
$runtime = Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json
$postgres = Join-Path $localRoot 'postgresql-17.12/pgsql/bin/pg_ctl.exe'
$data = Join-Path $localRoot 'postgresql-data'
& $postgres status -D $data | Out-Null
if ($LASTEXITCODE -ne 0) {
  & $postgres start -D $data -l (Join-Path $localRoot 'postgresql.log') -o '-h 127.0.0.1 -p 55432' -w
  if ($LASTEXITCODE -ne 0) { throw 'Could not start the VOXINVOICE database.' }
}

$env:DATABASE_URL = 'postgresql://vox_runtime:' + $runtime.Runtime + '@127.0.0.1:55432/voxinvoice_live?schema=public'
$env:JWT_ACCESS_SECRET = $runtime.Access
$env:JWT_REFRESH_SECRET = $runtime.Refresh
$env:CONNECTOR_TOKEN_SECRET = $runtime.Connector
$env:TALLY_LOCAL_BUSINESS_ID = $runtime.BusinessId
$env:TALLY_COMPANY_NAME = 'Apex General Traders Pvt Ltd'
$env:LOCAL_STT_DEFAULT_LANGUAGE = 'kn-IN'
$env:HIMA_PYTHON = Join-Path $localRoot 'Speech/venv/Scripts/python.exe'
$env:BILL_VISION_PROVIDER = $BillOcrProvider
$env:TESSERACT_DATA_DIR = Join-Path $localRoot 'OCR/tessdata'
$env:BILL_PADDLE_MODEL_DIR = Join-Path $localRoot 'OCR/paddle'
$env:BILL_PADDLE_RUNTIME_DIR = Join-Path $localRoot 'OCR/rapidocr-runtime'
$env:BILL_ARJUNA_MODEL_DIR = Join-Path $localRoot 'OCR/arjuna-kanen'
$env:LLM_PROVIDER = 'sarvam'
$env:TALLY_REQUIRE_LIVE_CATALOG = 'true'
$env:PORT = '4001'
$env:HOST = '127.0.0.1'
$env:NODE_ENV = 'development'
$env:PDF_STORAGE_DIR = Join-Path $localRoot 'invoice-pdfs'

Push-Location -LiteralPath $workspace
try {
  if (Get-NetTCPConnection -LocalPort 4001 -State Listen -ErrorAction SilentlyContinue) {
    if (!(Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue)) {
      pnpm --config.verify-deps-before-run=false --filter '@voxinvoice/desktop' dev:preview
    } else {
      Write-Output 'Apex VOXINVOICE is already available at http://127.0.0.1:5173/?local=1'
    }
  } elseif (Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue) {
    pnpm --config.verify-deps-before-run=false --filter '@voxinvoice/backend' dev
  } else {
    pnpm --config.verify-deps-before-run=false --parallel --stream --filter '@voxinvoice/backend' --filter '@voxinvoice/desktop' dev:local
  }
} finally {
  Pop-Location
}
