# VOXINVOICE security checklist

| Checklist item | Finding and implementation |
| --- | --- |
| Row-level security | PostgreSQL policies cover all 20 business and related tables. Prisma binds the verified tenant to each database transaction. Production startup requires a restricted runtime role and forced RLS. |
| Authentication on every API route | Business routes require an expiring access token and recheck the account, current role, and credential state. Password resets invalidate existing access and pending MFA challenges. The public phone preview uses an isolated sample account. |
| Never trust the frontend | The server checks permissions, parses inputs, refreshes live Tally stock where applicable, calculates financial totals, and binds issuance to the reviewed draft version. Final documents require Tally verification. |
| Rate limiting | Credential exchange has an IP limit. Authenticated APIs and inference routes have per-user limits. Upload bodies are also bounded. |
| Sanitize user input | Structured input validation covers business records, device registration, commands and metadata. React renders descriptions and other input as text. Tally serialization escapes XML. |
| Parameterized queries | Prisma model queries and tagged templates bind values as parameters, including the tenant setting. |
| Lock down CORS | The API rejects origins outside an exact allowlist. Production accepts configured HTTPS origins and the packaged desktop origin. |
| HTTPS everywhere | Production rejects plaintext app API calls and WebSocket upgrades. The connector and desktop require TLS for remote endpoints. The Tally XML connection uses loopback HTTP. TallyPrime's own listener needs host firewall isolation. |
| Stop IDOR bugs | Tenant filters and RLS protect business records. Device registration and revocation require an owner. Connector replies are accepted only from the connection that received the request. |
| Debug mode off in production | API errors omit internal details, and packaged Electron windows disable developer tools. |
| CAPTCHA on public forms | No anonymous sign-up or contact form is exposed. Staff sign-in has rate limiting and failed-attempt lockout. |
| Log admin actions | User changes, customer and product edits, manual Tally imports, approvals, and connector device registration and revocation are audited. Runtime audit access is append-only. |
| Private storage buckets | The application uses a private filesystem volume. PDF reads require tenant authorization, a verified voucher, and a file inside the configured directory. API responses omit server paths. |
| Hide admin pages properly | The sidebar, command palette and restored navigation all respect role restrictions. The backend independently authorizes the corresponding routes. |
| Update vulnerable packages | Updated direct dependencies and patched transitive packages in the lockfile. Run `pnpm audit` before release. |
| Check file upload types | The server checks audio, image, and PDF contents and applies size, field and part limits before inference. PDF rendering uses a restricted environment, a whole-document deadline, and a per-process concurrency limit. |
| Independent security review | This review covered source, dependencies, specific regression cases, and a read-only host configuration check. An independent assessment of the production deployment is still pending. |
| Security headers | The API sends Helmet security headers and disables caching of responses. The desktop renderer has a restrictive script policy, an isolated sandbox, and scoped navigation and microphone permissions. |
| Verify webhook signatures | The app exposes no inbound webhook route. Connector WebSockets use signed tokens and tenant-bound sessions. |

The private database role and TLS deployment are configured as described in [Operations and Deployment](./OPERATIONS_AND_DEPLOYMENT.md#production-security-configuration).
