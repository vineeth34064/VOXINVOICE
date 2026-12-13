# VoxInvoice

VoxInvoice turns voice commands, typed instructions, and scanned bills into editable GST invoices. It uses TallyPrime for customer and stock lookup, verifies saved sales vouchers, and generates downloadable PDFs.

![VoxInvoice sign-in with business registration and a TallyPrime invoicing workspace](docs/images/sign-in.webp)

## See VoxInvoice in action

These screenshots use the sample workspace.

| Dashboard | Voice Workspace |
| --- | --- |
| [![Dashboard showing billing activity and workspace shortcuts](docs/images/voxinvoice/01-dashboard.webp)](docs/images/voxinvoice/01-dashboard.webp) | [![Voice Workspace showing recording and invoice command controls](docs/images/voxinvoice/02-voice-workspace.webp)](docs/images/voxinvoice/02-voice-workspace.webp) |

| Bill Scanner | Products & Inventory |
| --- | --- |
| [![Bill Scanner showing camera capture, upload, and invoice review](docs/images/voxinvoice/03-bill-scanner.webp)](docs/images/voxinvoice/03-bill-scanner.webp) | [![Products and Inventory showing sample items and stock levels](docs/images/voxinvoice/04-products-and-inventory.webp)](docs/images/voxinvoice/04-products-and-inventory.webp) |

## New to VoxInvoice?

Start with the [beginner’s user guide](docs/USER_GUIDE.md). It walks you through signing in, making your first practice invoice, scanning a bill, and downloading a PDF. If you are installing VoxInvoice for your business, see [Install](#install).

## How billing works

1. **Create your workspace.** On the sign-in page, choose **Create a business account**. Enter your business billing details and the exact company name shown in TallyPrime.
2. **Connect TallyPrime.** Keep TallyPrime running with that company open. An owner registers a Windows connector under **TallyPrime Integration**, then refreshes customer and stock masters and checks the posting ledgers.
3. **Prepare an invoice.** Speak or type in **Voice Workspace**, or photograph a bill or upload a PDF in **Bill Scanner**. You can also find an existing customer by mobile number.
4. **Review the details.** Confirm the buyer, products, quantities, units, prices, GST, and total. VoxInvoice uses TallyPrime stock details and lets you set the selling price per invoice. Review handwriting and ambiguous matches against the original.
5. **Issue and download.** Issue the reviewed invoice, then open **All Invoices** to download the PDF once TallyPrime verifies the saved voucher. If the result is uncertain, use **Check existing Tally voucher** before retrying.

## Install

You need Node.js 20 or later and pnpm 11.23.0. Live workspaces also need PostgreSQL, and a Windows computer running TallyPrime is required for live Tally integration.

```sh
git clone https://github.com/vineeth34064/VOXINVOICE.git
cd VOXINVOICE
pnpm install --frozen-lockfile
```

### Try the local demo

```sh
pnpm --filter @voxinvoice/shared build
pnpm dev:preview
```

Open [the local demo](http://127.0.0.1:5173/?preview=1). It uses sample data in memory and can save sample drafts. Live businesses use the PostgreSQL-backed service.

### Run a live workspace locally

1. Create a PostgreSQL database and copy [.env.example](.env.example) to `apps/backend/.env`. Set `DATABASE_URL` to the database connection string and configure unique JWT and connector secrets plus the TOTP encryption key. Keep this file private.
2. Build the shared package and initialize the application database.

   ```sh
   pnpm --filter @voxinvoice/shared build
   pnpm --filter @voxinvoice/backend prisma:generate
   pnpm --filter @voxinvoice/backend prisma:migrate
   ```

3. Open two terminals in the project directory and run one command in each.

   ```sh
   pnpm --filter @voxinvoice/backend dev
   pnpm --filter @voxinvoice/desktop dev
   ```

4. With the default backend port of `4000`, open [the sign-in page](http://127.0.0.1:5173/) and choose **Create a business account**. Use **Configure server endpoint** if the backend uses another address.

### Connect TallyPrime and voice transcription

- Run TallyPrime on the Windows billing computer, load the chosen company, and enable local XML/HTTP server access, generally on port `9000`.
- From **TallyPrime Integration**, use the owner’s connector registration details to configure the Windows connector. Keep connector secrets in its private environment file. Use the [connector and deployment guide](docs/OPERATIONS_AND_DEPLOYMENT.md#3-local-windows-tallyprime-connector-installation) for setup commands and same-PC integration options.
- Each business owner can save their own Sarvam API key under **Security & Privacy → Sarvam speech transcription**. Enable and confirm cloud processing before recording. Typed invoices work without a Sarvam key.
- Bill OCR uses the configured backend OCR provider. See the [operations guide](docs/OPERATIONS_AND_DEPLOYMENT.md) for configuration. A browser needs HTTPS or localhost for camera and microphone access.

## Tests and deployment

```sh
pnpm typecheck
pnpm test:unit
pnpm --filter @voxinvoice/desktop exec playwright install
pnpm --filter @voxinvoice/desktop test:mobile
```

For remote use, deploy through HTTPS, keep PostgreSQL and the Tally XML port private, and follow the [production security and backup instructions](docs/OPERATIONS_AND_DEPLOYMENT.md). Keep a tested backup before handling real invoices.

VoxInvoice currently posts Indian GST invoices. TallyPrime Educational Mode restricts voucher dates. Verify a test voucher and PDF on your own Tally configuration before relying on live billing.
