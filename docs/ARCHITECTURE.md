# VOXINVOICE AI — Technical Architecture & Implementation Checklist

## 1. Hybrid Deployment Topology

```
+-------------------------------+       HTTPS / WSS       +----------------------------------+
| Authorized Desktop Clients    | ----------------------> | Central Application Backend      |
| (Electron + React + TS)       |   JWT + Device Header   | (Node.js + Express + TS + WS)    |
| - Owner PC (Local)            |                         | - Auth & RBAC (Owner/Staff/Acct) |
| - Authorized Staff PCs        |                         | - AI Voice Orchestrator          |
+-------------------------------+                         | - Deterministic Invoice Engine   |
                                                          | - Approval & Hash Enforcement    |
                                                          | - PDFKit + Email/WhatsApp        |
                                                          +----------------------------------+
                                                                   ^                |
                                               Outbound WSS        |                | Prisma ORM
                                               (mTLS/HMAC + JWT)   |                v
+-------------------------------+                         +----------------------------------+
| Local Windows Tally Connector |                         | PostgreSQL Database              |
| (Windows Service on Owner PC) |                         | - 20 Relational Tables           |
| - Auto-reconnect w/ backoff   |                         | - Tenant Isolation (business_id) |
| - Local XML/HTTP to Tally     |                         | - Immutable Audit Logs           |
+-------------------------------+                         +----------------------------------+
        |
        | HTTP XML (127.0.0.1:9000 — never exposed publicly)
        v
+-------------------------------+
| TallyPrime (Owner Windows PC) |
| - Accounting Source of Truth  |
+-------------------------------+
```

## 2. Core Architectural Boundaries

1. **AI vs. Deterministic Financial Boundary**:
   - The AI orchestrator only extracts structured intent (`intent`, `customer_name`, `items[]`) using an allowlisted tool-calling interface.
   - All product SKUs, HSN codes, GST rates, prices, customer ledgers, and totals are resolved from verified database records and computed by `@voxinvoice/shared`'s `Decimal`-based calculation engine.
2. **Owner Approval & Cryptographic Hash Boundary**:
   - An `invoice_draft` computes a canonical SHA-256 hash (`contentHash`) over its customer, items, quantities, rates, discounts, tax breakdown, and total.
   - Only an authenticated `OWNER` (or explicitly configured role) can create an `approval` record bound to `(draftId, version, contentHash)`.
   - Any mutation to the draft increments `version`, recomputes `contentHash`, and invalidates prior approvals.
   - The Tally posting endpoint independently verifies user authorization, active approval, matching `contentHash`, valid mappings, and idempotency key.
3. **Outbound-Only Tally Connector**:
   - TallyPrime's HTTP XML port (`9000` by default) is bound strictly to `127.0.0.1`.
   - The Local Windows Connector initiates an outbound WebSocket connection to the Central Backend using `deviceId` + HMAC-signed challenge + short-lived JWT.
   - Voucher posting follows a strict two-phase protocol: `POST Sales Voucher` -> `Parse Response` -> `Query & Verify Voucher in TallyPrime`. Timeouts trigger reconciliation before any retry.
4. **Post-Verification PDF & Delivery**:
   - Final A4 PDF generation via `PDFKit` is gated on `tally_vouchers.verificationStatus === 'VERIFIED'`.

## 3. Monorepo Package Layout

- `packages/shared`: Types, Zod schemas, `decimal.js` invoice calculation engine, GST place-of-supply rules, canonical SHA-256 draft hashing, structured error codes.
- `apps/backend`: Express REST API, WebSocket gateway (for desktop real-time updates & connector RPC), Prisma PostgreSQL schema & migrations, RBAC/MFA auth, STT/LLM provider abstractions, PDFKit generator, Nodemailer & Meta WhatsApp Cloud API clients, audit logger.
- `apps/connector`: Windows service daemon, outbound WS client with exponential backoff, TallyPrime XML builder & parser, voucher verification & reconciliation, Windows service install/uninstall scripts.
- `apps/desktop`: Electron main process (sandboxed, contextIsolation, strict CSP, IPC Zod validation), React + Vite + Tailwind + Framer Motion renderer with dark financial UI (`#101820` / `#141F29` / `#1B2935` / `#2D8C72` / `#C5A879`).

## 4. Phased Implementation Checklist

- [x] Phase 1: Repository initialization, monorepo setup, architecture doc
- [ ] Phase 2: `@voxinvoice/shared` domain models, calculation engine, hashing, unit tests
- [ ] Phase 3: `@voxinvoice/backend` PostgreSQL Prisma schema, migrations, RBAC/MFA auth, CRUD APIs, audit logs
- [ ] Phase 4: `@voxinvoice/connector` outbound WS, TallyPrime XML integration, verification & reconciliation
- [ ] Phase 5: Voice STT + AI tool-calling orchestration + ambiguity resolution
- [ ] Phase 6: Deterministic invoice draft, editing, cryptographic approval workflow
- [ ] Phase 7: Server-side approval enforcement & Tally voucher posting + reconciliation
- [ ] Phase 8: PDFKit A4 invoice generation + Email & WhatsApp Business delivery
- [ ] Phase 9: Comprehensive unit, integration, E2E, negative, security, and reliability tests
- [ ] Phase 10: Electron Builder Windows installer, Connector Windows service installer, deployment & user docs
