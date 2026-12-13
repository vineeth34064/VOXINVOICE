# Business-use readiness review

## Implementation update

Implemented after this review:

- Posting keys are checked against both business and draft before an existing attempt is returned. Regression coverage includes cross-business and wrong-draft keys.
- Ambiguous customer candidates now carry state codes. The voice preview uses the selected customer's state and loads the business state from the authenticated backend; missing settings prevent a potentially incorrect calculation.
- Unexpected posting exceptions mark the attempt UNKNOWN and the draft POSTING_UNKNOWN. An Owner/Accountant reconciliation endpoint and invoice action verify the existing reference with Tally without reposting. Unconfirmed results remain blocked.
- Server changes clear the access token and return the user to login. Endpoint validation allows HTTPS and loopback HTTP only, rejects embedded credentials/query fragments, and settings controls are owner-only.
- Microphone tracks and recording callbacks are cleaned up on navigation and initialization failure. Transcription and interpretation requests are cancelled on unmount; newer interpretations supersede older responses. Section loads also cancel obsolete requests.
- WhatsApp variable instructions are corrected. Server status exposes configured provider names and delivery configuration booleans without secrets. Static security labels now say CAPABILITY rather than ACTIVE; configuration does not imply delivery has been tested.
- Added customer/product creation and editing, activation controls, and owner-managed user creation, role changes, activation and password reset. Updates are business-scoped and audited. Owner accounts cannot be deactivated/demoted by these controls. Existing requests recheck user activity and role. Preview adapters support these administration operations.

Validation: backend and desktop typechecks passed; backend tests passed (19), including interrupted-post reconciliation and inactive-account enforcement; desktop tests passed (1). Desktop tests required sandbox escalation for Vite configuration access. New administration forms have not had a full browser acceptance walkthrough.

Remaining release work: live tests listed below, PostgreSQL backup/restore verification, production server-host allowlisting, immediate revocation of all existing sessions after password reset, MFA enrolment/recovery administration, and broader browser/concurrency coverage. Password reset changes the credential but does not yet invalidate every already-issued access token. Do not treat these source changes as production certification.

The numbered findings below are the original review evidence; use this update for their current implementation status.

Scope: source review following the earlier preview walkthrough. This change removes Browser STT, its Web Speech implementation, and automatic fallback. Local Whisper and manual entry remain. Desktop TypeScript checks passed. No new live financial posting, delivery, OCR or microphone test was performed; this is not a production certification.

## Findings, in priority order

1. **High: voucher idempotency lookup is not scoped to business/draft.** `apps/backend/src/services/tally-posting.service.ts:37` returns a matching key before validating the requested draft or business. A reused key can return an unrelated voucher. Check ownership and draft binding before returning it; test cross-business and wrong-draft keys.
2. **High: customer selection can show the wrong GST breakdown.** `apps/desktop/src/components/VoiceWorkspace.tsx:348` reads the interpreted selected customer's state or defaults to the business state. The ambiguous-customer selector changes only the selected ID (line 873). Selecting an interstate customer can therefore still preview an intrastate calculation. Load the selected customer's actual state and business settings before calculating; test both supply types. Backend validation does not make an incorrect preview acceptable.
3. **High: uncertain posting recovery is incomplete.** `apps/backend/src/services/tally-posting.service.ts:297` changes status only for an AppError of category UNKNOWN_TRANSACTION_STATUS. Other exceptions after submission can leave POSTING/PENDING indefinitely. Add a reconciliation workflow that queries Tally before any retry, handles interrupted processes, and distinguishes rejection from uncertain delivery. No reconciliation endpoint was found in the application route file.
4. **High: changing backend endpoint retains the existing bearer token.** `apps/desktop/src/api/client.ts:23` saves any endpoint and subsequent requests attach the existing session token. The settings action does not clear the session. Changing server should clear authentication and require a new login; restrict approved production endpoints and protect the setting by role.
5. **Medium: recording cleanup is incomplete.** VoiceWorkspace unmount cleanup closes the audio context but does not explicitly stop MediaRecorder and its media tracks. Navigation during recording can retain microphone capture. Store the stream, stop tracks on unmount and initialization failures, and cancel outstanding transcription/interpretation requests.
6. **Medium: requests can finish out of order.** Voice interpretation has no cancellation or latest-request guard. An older response can overwrite a newer transcript's resolved customer/items. Disable conflicting submissions or use request identity/AbortController; apply the same review to section data loading.
7. **Medium: configuration/status UI is misleading.** Communication advertises WHATSAPP_API_TOKEN while the backend requires WHATSAPP_ACCESS_TOKEN. Security badges and environment labels are static rather than verified runtime status. Correct the variable and expose safe runtime health/configuration information.
8. **Medium: incomplete administration.** User/role and master-data screens lack a complete routine management workflow. Add role-protected editing, activation/deactivation and credential recovery with audit events; verify backend authorization with different roles.

## Acceptance gates for everyday use

- Run the normal persistent PostgreSQL backend, migrations and a tested backup/restore path. The in-memory design preview is unsuitable for business records.
- Exercise draft creation, amendment, approval invalidation, posting, timeout reconciliation and duplicate prevention in a dedicated Tally test company. Confirm company, ledger, item, rounding and invoice totals against representative bills.
- Test Local Whisper with representative accents, product names, quantities and noisy audio. Keep human review before approval; no transcription model guarantees every word.
- Test scanner extraction with representative invoices and require review of quantities, identities and tax fields.
- Configure delivery providers and validate PDF output and email/WhatsApp success/failure with test recipients.
- Add end-to-end coverage for roles, session expiry, logout, wrong endpoint, concurrent actions and failure recovery. Current passing typechecks do not establish those behaviors.

Recommended order: fix the high-priority integrity/authentication issues, add recovery and recording lifecycle handling, finish administration/configuration, then run the acceptance workflow above.
