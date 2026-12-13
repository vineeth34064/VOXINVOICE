# VOXINVOICE AI — Operations, API, TallyPrime & Deployment Guide

## Local Interactive Preview

Run the fully authenticated in-memory demo stack:

```bash
pnpm dev:preview
```

Then open `http://127.0.0.1:5173/?preview=1`. The local preview signs in as the seeded Owner account and lets you review and save drafts with in-memory data. Set `PREVIEW_TALLY_COMPANY_NAME` in `apps/backend/.env` to an exact loaded TallyPrime company to replace the sample catalog with read-only live stock. Use **TallyPrime Integration → Refresh stock** to list its stock groups and any required billing fields. Invoice posting requires the standard backend, its database, and a registered connector.

## Same-PC TallyPrime workflow

Use the standard backend with PostgreSQL, set `TALLY_LOCAL_BUSINESS_ID` to the authorized VOXINVOICE business ID, and set `TALLY_COMPANY_NAME` to the exact company name configured on that business. Bind the backend to `127.0.0.1`. The same-PC backend uses the local TallyPrime XML port, so a separate connector process is only needed when the backend runs on another machine.

For the Apex workspace provisioned on this PC, use `http://127.0.0.1:5173/?local=1` and the initial login in `%LOCALAPPDATA%\VoxInvoice\Apex-owner-login.txt`. To start it again from the repository, run `./apps/backend/scripts/start-apex-local.ps1`. The PostgreSQL data and generated PDFs are under `%LOCALAPPDATA%\VoxInvoice`.

1. While TallyPrime is running with the company loaded, open **TallyPrime Integration** in VOXINVOICE. The owner can select **Set up posting ledgers** and **Refresh Tally masters**.
2. Use **Customers → Manage customers** to complete any imported ledger that is missing billing details. Create new customers in VOXINVOICE to save the ledger in TallyPrime before invoicing.
3. Prepare an invoice from voice, text or a scanned bill. A signed-in employee reviews the buyer, items, quantities and prices, then selects **Issue invoice**. Saved drafts can also be issued from **All Invoices**.
4. After TallyPrime verifies the saved voucher, VOXINVOICE generates the final PDF. Use **Download PDF** in **All Invoices**. Retry a definite posting rejection after fixing the reported issue. Use **Check existing Tally voucher** for an uncertain save and **Generate PDF** if PDF creation needs to be retried.

VOXINVOICE uses the current India date. TallyPrime still applies the date restrictions of the installed edition and company. The company must remain loaded for the integration to work.

## Production security configuration

Use two PostgreSQL roles. Run Prisma migrations with the schema-owner role through `MIGRATION_DATABASE_URL`. Set `DATABASE_URL` for the application to a separate login role with no schema ownership, privileged role membership, superuser permission, or `BYPASSRLS`. The production process refuses to start until the tenant policies are enabled and forced and the runtime role passes its privilege check.

Create the runtime role as the database administrator and give it a unique password with `\password voxinvoice_runtime` in `psql`.

```sql
CREATE ROLE voxinvoice_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
```

Apply the following grants as the migration owner after the migrations finish.

```sql
GRANT USAGE ON SCHEMA public TO voxinvoice_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO voxinvoice_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO voxinvoice_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM voxinvoice_runtime;
REVOKE ALL ON _prisma_migrations FROM voxinvoice_runtime;
```

For Compose, the `migrate` service applies migrations separately and the API port is published on host loopback. Use distinct production secrets for the JWTs and connector. Keep the database and PDF volume private.

Set `TLS_CERT_FILE` and `TLS_KEY_FILE` to serve TLS directly, or set `TRUST_PROXY` to the actual proxy source addresses or narrow CIDRs. The proxy must terminate HTTPS, support WSS upgrades, and overwrite client-supplied forwarding headers. Set `CORS_ORIGIN` to a comma-separated list of exact HTTPS browser origins and include `voxinvoice://desktop` when the packaged desktop app connects. Loopback HTTP is available for local development and the local Tally XML connection. Set the server address again in packaged desktop installs upgrading from the former file renderer if it was saved locally.

## 1. Production Backend Deployment

1. Copy `.env.example` to `.env`, set `NODE_ENV=production`, and populate strong secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CONNECTOR_TOKEN_SECRET`, `POSTGRES_PASSWORD`). For Compose, set `MIGRATION_DATABASE_URL` and `DATABASE_URL` to use the `postgres` service hostname and their respective PostgreSQL roles. Configure the Gemini API key for the default speech provider and verify its project's paid-service status before enabling cloud voice.
2. Place a TLS reverse proxy (Caddy, Nginx, or Cloud Load Balancer) in front of port `4000` to terminate HTTPS and WSS (`wss://api.yourdomain.com/ws/connector` and `/ws/desktop`).
3. Start PostgreSQL and apply the migrations.
   ```bash
   docker compose up -d postgres
   docker compose run --rm --build migrate
   ```
4. Create the restricted runtime role and apply the grants above, then start the backend.
   ```bash
   docker compose up -d --build backend
   ```
5. For isolated development or staging databases, run the sample seed with the restricted runtime role. The seed contains fixed sample credentials.
   ```bash
   docker compose exec -e NODE_ENV=development backend pnpm --filter @voxinvoice/backend exec tsx prisma/seed.ts
   ```

## Browser access on phones and computers

Build the renderer with `pnpm --filter @voxinvoice/desktop build:renderer`. Serve `apps/desktop/dist` from your HTTPS application origin and proxy `/api/v1/` and `/ws/` on that origin to the standard backend. The browser defaults to its own HTTPS origin. Set the exact browser origin in `CORS_ORIGIN`, and keep the Tally XML listener private.

Open the HTTPS application URL on the phone and sign in. Browser microphone capture needs HTTPS and microphone permission. Manual text entry and bill file uploads are also available. The loopback development preview is available on the development computer.

Voice Workspace uses Sarvam Saaras v4. Save each business’s own key under **Security & Privacy → Sarvam speech transcription**, enable cloud processing, and confirm the workspace notice. Transcription starts when recording stops. VoxInvoice processes the recording in memory and shows the transcript for review.

Voice invoices use the live TallyPrime item, unit, HSN and GST. The operator reviews the selling price per unit and can dictate an explicit rate using “ದರ” or “rate”. Drafts with missing prices can be saved for later. Issuance requires a price on every line, and the final PDF is stored after TallyPrime verifies the voucher.

For a buyer missing from TallyPrime, save the spoken buyer name on the draft. Complete the billing address, state, and GSTIN if registered directly in All Invoices. When an employee issues the invoice, VoxInvoice verifies an exact matching debtor ledger or creates and reads back a new one, then verifies the sales voucher under that buyer. A conflicting ledger needs review before posting.

For the local handwriting fallback, keep `BILL_VISION_PROVIDER=tesseract` and configure `BILL_PADDLE_MODEL_DIR` with the official `PP-OCRv6_small_det_onnx` and `PP-OCRv6_small_rec_onnx` directories. The worker uses `HIMA_PYTHON` and loads `opencv-python-headless` and `PyYAML` from `BILL_PADDLE_RUNTIME_DIR`. It runs on the server when printed OCR leaves billing fields incomplete. Review handwritten text and any discrepancy between source amounts and verified catalog details before issuing an invoice. [Detector](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx) · [Recognizer](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx)

- Download `models/det/inference.onnx`, `models/rec/kanen_rec_e5.onnx`, `models/rec/charset.json` and `LICENSE` from `anandkaman/arjuna-ocr-kn-en` at revision `32c2519439959d11a7805cc18b3ef452c3f04985`. Keep the directory structure. The scanner uses the detector and recognizer with the existing Paddle Python runtime. [Arjuna model card](https://huggingface.co/anandkaman/arjuna-ocr-kn-en/blob/main/docs/MODEL_CARD.md)

For a read-only phone preview over the same Wi-Fi, build the renderer and start the isolated sample backend from the workspace. Use the actual Wi-Fi IPv4 address of the PC in place of the example address.

```powershell
pnpm --filter @voxinvoice/desktop build:renderer
$env:VOX_PHONE_PREVIEW_HOST = '192.168.0.116'
$env:VOX_PREVIEW_PORT = '5174'
pnpm --filter @voxinvoice/backend dev:preview
```

Open the address printed by the server on the phone. Keep the PC on the same Wi-Fi. This listener serves the bundled app and sample data from one address. It only permits same-subnet connections and sample reads. Use the HTTPS deployment for live billing, uploads, and microphone capture.

For a phone on a different network, point a temporary HTTPS Quick Tunnel at `http://127.0.0.1:4317` and run the sample backend with `VOX_PREVIEW_PORT=4317` and `VOX_REMOTE_PHONE_PREVIEW_ORIGIN` set to the exact `https://…trycloudflare.com` origin. Omit `VOX_PHONE_PREVIEW_HOST` so the backend listens on loopback. Open the HTTPS URL on the phone. The preview accepts sample reads and stops being reachable when the tunnel stops. [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

To test typed commands and Bill Scanner, set `VOX_PHONE_MEDIA_TEST_CODE` to a randomly generated URL-safe code of at least 16 characters before starting that HTTPS preview. Configure `TESSERACT_DATA_DIR` for local OCR and share the temporary code with the tester. The preview expires 24 hours after startup. Use the signed-in HTTPS deployment with approved cloud processing to test the Sarvam microphone flow. The sample workspace allows review only.

### Responsive regression tests

Install the Playwright engines with `pnpm --filter @voxinvoice/desktop exec playwright install chromium webkit`, then run `pnpm --filter @voxinvoice/desktop test:mobile`. To load the source [mobile-agent-testers](https://github.com/pierridotite/mobile-agent-testers) personas, set `MOBILE_AGENT_TESTERS_DIR` to a local checkout of that repository before running the suite. Tests use an isolated loopback fixture backend on port 4400 and cover phone portrait and landscape, tablet, laptop, and desktop layouts.

## 2. Windows Desktop Application Packaging

Build the signed/unsigned NSIS Windows installer (`VOXINVOICE-AI-Setup-1.0.0.exe`):
```bash
pnpm --filter @voxinvoice/desktop package:win
```
Output is generated in `apps/desktop/release/`.

## 3. Local Windows TallyPrime Connector Installation

On the shop owner's Windows PC running TallyPrime:
1. Enable TallyPrime XML/HTTP Server (`F12 -> Configure -> Advanced Configuration -> TallyPrime acts as Both / Server`, Port `9000`, bound locally).
2. In the VOXINVOICE Desktop App (`TallyPrime Integration` -> register device), generate a `CONNECTOR_DEVICE_ID` and one-time `CONNECTOR_DEVICE_SECRET`.
3. Configure `.env` in `apps/connector` with `BACKEND_WS_URL=wss://...`, `CONNECTOR_DEVICE_ID`, `CONNECTOR_DEVICE_SECRET`, `TALLY_HOST=127.0.0.1`, `TALLY_PORT=9000`, and `TALLY_COMPANY_NAME`. Open the company in TallyPrime and set the VOXINVOICE business record's `tallyCompanyName` to that same exact name.
4. Build and install as an auto-restarting Windows Service (Admin PowerShell):
   ```powershell
   pnpm --filter @voxinvoice/connector build
   .\apps\connector\scripts\install-service.ps1
   ```
   To uninstall: `.\apps\connector\scripts\uninstall-service.ps1`.
5. In **TallyPrime Integration**, select **Refresh Tally masters** to see stock items and missing billing details. In **Products & Inventory → Manage TallyPrime stock items**, an owner or accountant can create an item, choose or create a stock group, and set its HSN, GST and standard prices. Select a linked item in the same form to edit its details. The base unit must already exist in TallyPrime. The app confirms the save only after a readback from the configured company. Stock on hand comes from inventory transactions. [TallyPrime stock item and pricing XML](https://help.tallysolutions.com/sample-xml/)
6. Set `TALLY_REQUIRE_LIVE_CATALOG=true` on the standard backend to require a successful refresh for invoice commands that use stock. Invoices for supplies within the seller's state show CGST and SGST separately. Interstate supplies use IGST.

### Billing volume and capacity validation

VOXINVOICE shares short-lived catalog reads across concurrent billing requests. Before posting, it looks up the approved stock items, buyer and required accounting ledgers in the configured company. The backend limits concurrent posting per business with `TALLY_MAX_CONCURRENT_POSTS` (default 8). At capacity it returns a retryable response before it starts a posting workflow. An approved draft is still available in **All Invoices**. An interrupted write with an unknown outcome requires voucher reconciliation.

For 100,000 invoices in a 12-hour trading day, measure at least 2.32 verified vouchers per second sustained and test the observed peak separately. A fivefold peak is about 11.6 per second. Use a dedicated test company on the intended licensed installation and test a representative mix of invoice lines, buyer lookups, GST splits, approvals, Tally verification and PDF generation. Measure queue or retry volume, 95th-percentile counter wait, verification failures and duplicate vouchers. Reconcile Tally's own voucher count and totals against the test run. Use the resulting measurements for production capacity and latency commitments.

Run the invoice history index migration before deploying to large live databases. Keep one backend responsible for each connector connection. Before scaling posting across backend instances, add a durable job queue with connector ownership and crash recovery that reconciles uncertain writes before repeating them. Load-test each target Tally company and Windows host before raising the concurrency limit. [TallyPrime XML integration](https://help.tallysolutions.com/xml-integration/)

## 4. Backup & Recovery Guide

- **Database Backups**: Schedule daily `pg_dump -Fc voxinvoice_db > backup_$(date +%F).dump` encrypted at rest.
- **Restore**: `pg_restore -d voxinvoice_db --clean --if-exists backup_YYYY-MM-DD.dump`.
- **Migration Rollback**: Review `apps/backend/prisma/migrations/0001_init/migration.sql` and restore from pre-migration snapshot before redeploying previous container tag.

## 5. Core REST API Reference (`/api/v1`)

- `POST /api/v1/auth/login` — Password login (returns JWT or `mfaToken` challenge)
- `POST /api/v1/auth/mfa/verify` — 6-digit TOTP MFA verification
- `POST /api/v1/auth/connector/token` — Exchanges `deviceId` + `deviceSecret` for 1h connector JWT
- `GET /api/v1/dashboard/summary` — Live KPIs, connector status, recent invoices & audit events
- `GET|POST /api/v1/customers`, `POST /api/v1/customers/sync-tally` — Customer master & Tally sync
- `GET|POST /api/v1/products`, `PATCH /api/v1/products/:id`, `GET /api/v1/products/tally-options` — Catalogue, verified stock saves and company stock groups and units
- `POST /api/v1/voice/transcribe` — In-memory STT (`0s` audio retention)
- `POST /api/v1/voice/interpret` — Structured AI extraction + master ambiguity resolution
- `GET|POST|PUT /api/v1/invoices/drafts` — Draft creation and editing (invalidates prior approvals). The list supports status, supply type, search and an older-page cursor.
- `POST /api/v1/invoices/drafts/:id/issue` — Direct issuance by the signed-in operator bound to the reviewed `(version, contentHash)`
- `POST /api/v1/invoices/drafts/:id/post-tally` — Idempotent TallyPrime voucher posting + verification
- `POST /api/v1/invoices/drafts/:id/pdf` — A4 PDFKit generation (requires `VERIFIED` voucher)
- `GET /api/v1/privacy/notice` — Current cloud processing notice and business contact
- `GET|PUT /api/v1/compliance/settings` — Owner configuration for cloud processing, privacy contact and GST e-invoicing applicability
- `GET|POST /api/v1/privacy/requests` and `PATCH /api/v1/privacy/requests/:id` — Owner tracking of verified privacy requests and legal holds
- `GET /api/v1/audit-logs` — Immutable correlation-ID audit trail

## 6. Owner Quick Manual

1. Open **Voice Workspace** and click the microphone (or type `"Generate an invoice for Ramesh Traders for 10 kg Urea"`).
2. Resolve any customer/SKU ambiguity if prompted, inspect the deterministic GST preview, and click **Submit Draft for Owner Approval**.
3. Open **Invoice Approvals**, verify line items and totals, and click **Approve**.
4. After the approved invoice is verified in TallyPrime, download its PDF from **All Invoices**.
