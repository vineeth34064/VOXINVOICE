# VOXINVOICE AI — Security Architecture, Test Summary & Residual Risk Report

## 1. Implemented Security Controls

- **Electron Hardening**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, external navigation and `window.open` blocked, IPC sender frame URL validated.
- **Authentication & RBAC**: `bcryptjs` password hashing, 5-attempt account lockout (15m), TOTP MFA (`otpauth`), JWT bearer sessions, role enforcement (`OWNER`, `STAFF`, `ACCOUNTANT`) on every route.
- **Financial Approval Integrity**: Staff cannot approve drafts. Owner approval is cryptographically bound to `(draftVersion, SHA-256 contentHash)`. Editing a draft increments version and invalidates all prior approvals.
- **TallyPrime connector and idempotency**: The application calls the XML listener over loopback. Host firewall policy must restrict TallyPrime's listener separately. The remote connector uses an authenticated outbound WebSocket with short-lived tokens and device revocation. Voucher posting requires `idempotencyKey` and executes mandatory post-submission verification.
- **AI Safety**: Allowlisted structured JSON output only; AI cannot invent SKUs, HSNs, GST rates, or prices, cannot execute SQL/XML, and cannot approve transactions.
- **Privacy controls**: VOXINVOICE keeps uploads in memory during processing, requires a business policy and a versioned operator confirmation for cloud AI, and avoids persisting new raw transcripts on invoice records. Cloud providers' retention depends on the applicable terms.

## 2. Residual Risks & External Dependencies Required for Production

1. **Live TallyPrime Verification**: TallyPrime is not installed in this build environment; XML envelopes were validated via unit tests against TallyPrime's documented XML-over-HTTP schema, but **must be tested against a live TallyPrime test company** before production go-live.
2. **External PostgreSQL Instance**: Migrations (`0001_init/migration.sql`) and Prisma schema are ready; a live PostgreSQL 16+ server must be provisioned in production.
3. **Provider Credentials**: Live `STT_API_KEY` (OpenAI/Deepgram), `LLM_API_KEY` (OpenAI/Gemini/Anthropic), SMTP credentials, and Meta WhatsApp Business Cloud API credentials (`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, approved template) must be supplied in `.env`.
4. **Code Signing**: Windows `electron-builder` NSIS installer requires an EV/OV code-signing certificate for SmartScreen trust on customer Windows PCs.
5. **Legal Review**: See the [regulatory and security audit](./REGULATORY_AND_SECURITY_AUDIT.md) for implemented controls, business decisions, and deployment evidence required before relying on the application for commercial invoices.
