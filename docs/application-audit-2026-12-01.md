# VOXINVOICE application audit — 1 December 2026

## Outcome

The preview is now usable again and sign-out works correctly: it clears the session and opens the split login screen instead of immediately signing the user back in. The top-bar **Quick jump** control has been removed.

The application has a solid visual shell, usable master-data views, a visible approval model, and a healthy Tally connector status. It is **not yet ready to process real invoices in production**. The remaining work is mostly operational safety, live-integration validation, and completing important management workflows.

## What was checked

Scope: local design preview at `http://127.0.0.1:5173/?preview=1`, owner role, desktop viewport, dark theme. The live preview was also toggled to light theme earlier in the session.

| Area | Result | Notes |
| --- | --- | --- |
| Login and sign-out | Pass | Sign-out now opens the login page and does not auto-authenticate again. A preview reload starts a fresh preview session, as intended for a preview environment. |
| Theme | Pass | Dark and light modes are present and persist in the browser. |
| Header | Pass | The Quick jump control is no longer in the header. Keyboard shortcuts remain available from the sidebar. |
| Dashboard | Pass | Summary cards, shortcut actions, user area, and theme control rendered correctly. |
| Voice Workspace | Partial | The UI, transcript, draft resolution, and safeguards rendered. Microphone recording and transcription were not exercised because that would require granting browser microphone permission. |
| Bill Scanner | Partial | Empty/upload state rendered correctly. OCR was not run because no representative bill image was supplied for upload. |
| Invoice Approvals | Partial | Filtering and empty state rendered correctly. No draft was approved or rejected; those operations can change financial records. |
| All Invoices | Pass, empty data state | Filters and empty-state treatment rendered correctly. No complete invoice existed in the preview to inspect. |
| Customers | Pass, read-only | Seeded customers, ledger details, GSTINs, and status rendered correctly. |
| Products & Inventory | Pass | Product prices, GST rates, and stock now display as real values rather than `[object Object]`. |
| TallyPrime Integration | Partial | Connector showed online and TallyPrime responded; the loaded company was displayed. Posting or verifying a live voucher was deliberately not performed. |
| Communication | Blocked for real use | Email and WhatsApp are configuration-only until provider credentials and delivery tests are completed. |
| Users & Roles | Partial | Owner can view users and roles. The screen has no visible create, edit, deactivate, reset-password, or MFA-management actions. |
| Audit Logs | Pass | Events, filter, pagination, and correlation IDs rendered. Preview logins were recorded. |
| Security & Privacy | Informational only | The page describes controls, but it does not report actual runtime configuration or let an operator verify/change it. |
| System Settings | Partial | Endpoint validation and local draft persistence exist. It is not role-gated in the interface and should not be available to non-administrators. |

### Evidence limits

I inspected each page in the live local preview. I intentionally did not grant microphone access, upload files, send messages, approve/post invoices, or create Tally vouchers, because those actions require real inputs or can alter financial/external records. Those paths still need controlled acceptance testing before release.

## Findings and required work

### P0 — complete before real financial use

1. **Validate the whole financial workflow against a non-production Tally company.**
   Create a representative invoice, calculate GST, approve it as an owner, post it, verify its idempotency/response in TallyPrime, generate the PDF, and exercise a rejected and a changed-after-approval draft. Require an explicit confirmation that the displayed Tally company is the intended company before every first production post.

2. **Deploy the real backend and database; do not use the preview stack.**
   The System Settings page explicitly identifies the current build as an in-memory preview. Production must use the PostgreSQL setup and migrations, durable backups, restore drills, a managed secret store, HTTPS, an explicit production CORS origin list, and monitored health checks.

3. **Configure and test delivery channels before promising invoice sending.**
   Add SMTP credentials and a verified WhatsApp Business Cloud account/template, then test delivery, bounced email, failed WhatsApp delivery, retry rules, and audit entries using test recipients.

### P1 — fix before a broader team rollout

1. **Correct the WhatsApp environment-variable name in the UI.**
   The Communication page tells operators to configure `WHATSAPP_API_TOKEN`, but the backend reads `WHATSAPP_ACCESS_TOKEN`. Following the UI instruction will leave WhatsApp unavailable. Use the backend name in the UI and in deployment documentation.

2. **Finish operational administration.**
   Add owner-only screens/actions to create users, invite/reset credentials, change roles, deactivate accounts, enrol/reset MFA, and manage customers/products. The current Users & Roles, Customers, and Products pages are primarily read-only.

3. **Restrict backend endpoint settings to owners and require HTTPS outside local development.**
   Every visible role can navigate to System Settings, while that screen permits changing the API endpoint. Gate it to an administrator/owner, validate approved hosts, and show a clear environment label.

4. **Make the Security & Privacy page report actual status.**
   It currently marks all claims as “ACTIVE” even when the LLM provider can be `mock` and MFA is merely supported. Display actual configuration, enabled status, last verification time, and actionable remediation instead of static claims.

5. **Improve draft-state clarity in voice and scanner workflows.**
   The saved voice example contains unresolved customer/product text, and the bill scanner can show extracted-looking text before a new bill is scanned. Label restored local work as a draft, show when it was saved, and provide a safe “Start blank” action.

6. **Build browser-level end-to-end coverage.**
   The repository has unit/integration tests but no UI end-to-end test suite for authentication, sign-out, dark/light mode, voice/scanner failure states, owner-only actions, approval, Tally failure recovery, and communication delivery states.

### P2 — quality and release hardening

- Test keyboard-only navigation, screen-reader labels, focus order, contrast in both themes, narrow desktop/mobile breakpoints, and reduced-motion behavior.
- Define supported browser/Windows versions and document how Local Whisper and Windows OCR are installed, updated, and diagnosed.
- Add real-user safeguards: session expiry messaging, password reset/recovery, account lock/unlock administration, export/retention policy, audit-log export, and support diagnostics with sensitive-data redaction.
- Run load, backup/restore, security, and disaster-recovery tests; confirm monitoring/alerting ownership.

## Code review notes

| Priority | Finding | Recommendation |
| --- | --- | --- |
| P1 | `apps/desktop/src/components/AppShell.tsx` advertises `WHATSAPP_API_TOKEN`, while `apps/backend/src/config/env.ts` and `communication.service.ts` require `WHATSAPP_ACCESS_TOKEN`. | Use one documented variable name and add a configuration test. |
| P1 | `System Settings` changes the backend URL in browser storage and is rendered from the standard navigation for all roles. | Owner-only route/UI, HTTPS/allowlist validation outside development, and a confirmation explaining session effects. |
| P1 | `Security & Privacy` renders static “ACTIVE” badges. | Bind badges to runtime health/configuration checks, or label the page as capabilities rather than current status. |
| P1 | No visible user/master-data administration actions are exposed in the reviewed UI. | Implement the necessary role-protected CRUD/admin workflows with audit events. |
| P2 | The desktop test suite is currently very small compared with the financial workflow surface. | Add Playwright/Electron end-to-end tests and use a disposable Postgres/Tally test fixture. |

## Verification completed

- `pnpm --filter @voxinvoice/backend typecheck` — passed
- `pnpm --filter @voxinvoice/backend test` — passed (14 tests)
- `pnpm --filter @voxinvoice/desktop typecheck` — passed
- `pnpm --filter @voxinvoice/desktop test` — passed

The desktop test command needs to run outside the restricted sandbox because Vite resolves workspace configuration above the package directory; that is an environment constraint, not a test failure.
