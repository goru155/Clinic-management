# Supabase Edge Functions Security Review

**Review date:** 2026-12-13  
**Scope:** Existing Supabase Edge Functions, their database RPCs and migrations, frontend callers, and function configuration. This report summarizes a source review and the hardening changes made in this worktree; it is not a production penetration test.

## Executive summary

No confirmed exploitable vulnerability was identified in the reviewed source. The existing registration path already verified Supabase Auth identity and phone confirmation, kept the service-role key server-side, delegated atomic registration to `register_patient_visit`, used an HMAC request hash for idempotency, and restricted database RPC execution.

The source had no distributed registration rate limiter. A Postgres-backed limiter has now been added as a new migration and integrated with `register-patient`. The changes are not deployed or runtime-verified. The linked production project previously reported a remote-only migration version (`20261212184541`); that history mismatch must be resolved before pushing the new migration.

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| — | — | — | — | No confirmed source-grounded vulnerability found. Distributed registration rate limiting was absent and is now implemented in source, pending migration and deployment. | — |

## Edge Functions discovered

| Function | Contract and purpose | Authentication | Database access |
|---|---|---|---|
| `registration-context` | `GET` returns public clinic, doctor, slot, and consent options. `POST` returns the match status for the caller's verified phone. | Exact configured origin; `POST` also requires a valid bearer token and `phone_confirmed_at`. Gateway JWT verification is disabled for this function, so the handler's `POST` verification is important. | Service-role client calls `get_public_registration_options` and `get_registration_match_status`. |
| `register-patient` | `POST` accepts the validated registration body and an `Idempotency-Key` header; returns visit/token details. Phone and clinic ID are not trusted from the body. | Gateway JWT verification plus handler-side `auth.getUser()` and confirmed-phone check. | Service-role client calls `register_patient_visit`; new service-only RPC checks rate limits first. |

No separate OTP Edge Function exists; OTP is initiated and verified through Supabase Auth from the frontend. The following requested staff, document, and messaging functions are **not present**: `update-queue`, `save-consultation`, `generate-document`, `send-whatsapp`, and `whatsapp-webhook`.

## Database architecture

The existing RPCs were preserved:

- `get_public_registration_options(p_clinic_id uuid)`
- `get_registration_match_status(p_clinic_id uuid, p_verified_phone text)`
- `register_patient_visit(...)`

The existing registration RPC remains responsible for patient matching/creation, visit and clinical-record creation, token allocation, queue/audit records, and completed-request idempotency. No existing migration or RPC signature was changed.

The new migration, `supabase/migrations/20261213000000_registration_rate_limit.sql`, adds:

- A private, RLS-enabled event table that stores HMAC-derived user/phone identifiers rather than raw phone numbers or patient data.
- `consume_registration_rate_limit(...)`, a security-definer RPC with a fixed search path, executable by `service_role` only.
- Independent sliding-window limits for authenticated user and verified phone. Defaults are 5 per identity per 10 minutes.
- Idempotency replay handling: identical retries do not consume additional attempts; changed data using an admitted key returns a conflict.

## Changes made

- Added bounded streaming body reads, JSON content-type checks, and exact comma-separated origin allowlists in `supabase/functions/_shared/http.ts`, `register-patient/index.ts`, and `registration-context/index.ts`.
- Increased the registration request cap to 2 MiB to avoid rejecting payloads permitted by the existing per-field and collection limits.
- Added validation/normalization for the optional emergency contact number.
- Added the rate-limit RPC call and safe `429 rate_limit_exceeded` response to `register-patient`.
- Added a user-facing rate-limit message in `web/src/lib/registration.ts`.
- Documented required configuration in `resources/01-backend-flow-guide.md`.
- Added focused helper tests in `supabase/functions/_shared/http_test.ts` and SQL assertions in `supabase/tests/registration_rate_limit.test.sql`.

## Required configuration

Configure these as **Edge Function secrets**, never as frontend `VITE_*` variables:

| Name | Requirement |
|---|---|
| `RATE_LIMIT_HMAC_SECRET` | At least 32 characters. Keep stable; rotation resets active rate-limit identity buckets. |
| `REGISTRATION_RATE_LIMIT_USER_MAX` | Optional; default `5`, valid range `1`–`100`. |
| `REGISTRATION_RATE_LIMIT_PHONE_MAX` | Optional; default `5`, valid range `1`–`100`. |
| `REGISTRATION_RATE_LIMIT_WINDOW_SECONDS` | Optional; default `600`, valid range `60`–`86400`. |
| `APP_ORIGIN` | Exact comma-separated trusted origins; no wildcard or trailing slash. |

Existing function configuration also needs `CLINIC_ID`, `CONSENT_VERSION`, `CONSENT_TEXT` (for `registration-context`), `IDEMPOTENCY_HMAC_SECRET`, and Supabase function credentials. Keep service-role credentials server-side.

## Validation and tests

- `git diff --check`: **passed**.
- Added four helper tests for JSON content type and body-size boundaries.
- Added nine SQL assertions for limiter admission, idempotent retry, changed-payload key reuse, user/phone limits, and RPC grants.
- Deno and database test suites: **not run**. This environment did not provide the OS-isolated sandbox required to safely execute target-controlled code. No live endpoint or production database was tested.
- Authentication expiry, unverified-phone behavior, registration success/replay, concurrent slot booking, and database failure cases still require integration tests against an isolated local Supabase stack.

## Remaining security limitations

1. **Production migration history is unresolved.** The linked project reported remote migration `20261212184541` missing locally. Do not mark it reverted or push the new migration until its origin and effects are verified.
2. The new limiter only protects registration by authenticated user and verified phone. OTP-provider throttles and any gateway/IP-level abuse controls must be configured separately.
3. Staff RLS policies and staff-only workflows are not implemented here. Keep direct client access closed until appropriate clinic- and role-scoped policies exist.
4. No document, WhatsApp, webhook, or staff-operation functions exist to review or validate.
5. Supabase Auth provider settings, deployed secrets, allowed production/preview origins, consent values, and database state were not verified.
6. This review is source-based and partial with respect to deployed configuration; it does not establish production readiness.

## Local test and deployment commands

Run tests only against a local Supabase stack with Docker available:

```powershell
npx supabase start
npx supabase test db
deno test .\supabase\functions\_shared\http_test.ts
```

After resolving migration history, applying the migration, and configuring function secrets, deploy to the linked project:

```powershell
npx supabase db push --linked
npx supabase functions deploy registration-context --project-ref glpkkhpotdonvkvywsny
npx supabase functions deploy register-patient --project-ref glpkkhpotdonvkvywsny
```

The commands above were **not run** against production.
