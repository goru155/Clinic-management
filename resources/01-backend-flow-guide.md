# Backend Flow: How to Build the Clinic App

This guide explains the backend plan in [02-backend-architecture-and-flow.md](./02-backend-architecture-and-flow.md) and turns it into an implementation sequence.

> **Implementation status:** The schema and first registration workflow are represented by [the initial schema migration](../supabase/migrations/20261212000000_initial_clinic_schema.sql), [the atomic registration migration](../supabase/migrations/20261212010000_atomic_patient_registration.sql), and [the register-patient Edge Function](../supabase/functions/register-patient/index.ts). They have not been applied or deployed to a Supabase project. Staff RLS policies, OTP provider setup, clinic seed/configuration, other Edge Functions and frontend integration remain outstanding.

## 1. What the backend does

The backend is the source of truth for patient, visit, token, queue and clinical data. The browser asks it to perform operations; it must not decide who can access records or allocate authoritative tokens.

The planned system uses:

- **Supabase Auth** for staff sign-in and configured mobile OTP verification.
- **PostgreSQL** for persistent clinic and patient data.
- **Row Level Security (RLS)** to constrain database access.
- **Supabase Edge Functions and trusted database functions** for sensitive workflows.
- **Supabase Realtime** to notify authorized staff clients about changes.
- **Private Supabase Storage** for generated medical documents.
- **External providers** for PDF generation and WhatsApp delivery.

## 2. Build the backend in this order

### Step 1: Configure separate environments

Create development, staging and production Supabase projects. Keep public frontend configuration (project URL and anon/publishable key) separate from server-only secrets. Never put a service-role key, OTP-provider secret or WhatsApp token in browser code or a `VITE_*` variable.

### Step 2: Apply and secure the database schema

The version-controlled migrations create clinics, staff, doctors, patients, contacts, medical history, visits, tokens, queue events, consultations, prescriptions, tests, documents, schedules, messages and audit logs. Sensitive tables have RLS enabled but no client policies yet, so direct browser access remains closed. The details and relationships are explained in [03-database-setup-and-schema.md](./03-database-setup-and-schema.md).

Enable RLS and write policies before exposing data to the frontend. Scope policies by active staff membership, clinic, role, visit authorization and specific permissions. A role shown in the UI is not proof of permission.

### Step 3: Set up staff authentication and patient OTP

Configure staff sign-in and the approved OTP provider. OTP verification establishes control of a phone number; it must not expose a patient's historical medical records. Public registration should only submit the information required to register or request a visit.

### Step 4: Implement registration as one trusted workflow

The `register-patient` Edge Function and `register_patient_visit` database function implement the initial registration workflow:

1. Validate the request and OTP-verification state.
2. Confirm the selected doctor is active and belongs to the clinic.
3. Check the clinic timezone, date, schedule, cut-off and slot capacity.
4. Normalize the contact number and look for verified matches.
5. Reuse an unambiguous patient match, create a new patient if appropriate, or flag an ambiguous match for staff review.
6. Preserve existing profile values; add submitted history entries as traceable records.
7. Create the visit and symptoms.
8. Allocate and return a token within the same transaction.
9. Record consent version and timestamp.
10. Queue a confirmation message separately from the registration transaction (not yet implemented).

Use an idempotency key so a browser retry does not create another visit or token. A failed WhatsApp send must not undo the visit.

The Edge Function requires a Supabase Auth access token whose phone is confirmed. It takes the phone from that verified identity rather than trusting a request-body number. The server-side clinic ID, consent version, explicitly allowed browser origins, Supabase keys and HMAC secrets must be configured before deployment.

The function is configured to require a valid JWT at the Supabase gateway and independently calls Auth to confirm the user's phone. Supabase Auth phone OTP must be configured before the endpoint can be used.

`register_patient_visit` is one PostgreSQL transaction: it checks clinic, doctor, schedule, cut-off and slot capacity; matches or creates the patient; records the visit and submitted symptoms/history; allocates the token; and writes queue/audit events. Its idempotency key returns the original result only for the same verified Auth user and request. The service-role client is used only inside the Edge Function to call the restricted database function.

Ambiguous or archived patient matches return a safe error for later staff handling. WhatsApp sending is not yet implemented. Public `anon`/`authenticated` table access remains disabled by RLS.

#### Required server configuration

Configure these values as Supabase Edge Function secrets; never expose them as frontend variables:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `CLINIC_ID`
- `CONSENT_VERSION`
- `CONSENT_TEXT`
- `APP_ORIGIN` (comma-separated exact origins, without trailing slashes or wildcards)
- `IDEMPOTENCY_HMAC_SECRET` (at least 32 characters; keep stable while idempotency records are retained)
- `RATE_LIMIT_HMAC_SECRET` (at least 32 characters; used to pseudonymize user and phone identifiers; keep stable or active limits reset on rotation)
- `REGISTRATION_RATE_LIMIT_USER_MAX` (default `5`)
- `REGISTRATION_RATE_LIMIT_PHONE_MAX` (default `5`)
- `REGISTRATION_RATE_LIMIT_WINDOW_SECONDS` (default `600`; valid range `60`-`86400`)

The registration limiter defaults to 5 requests per authenticated user and verified phone in a 10-minute sliding window. It uses Postgres and stores HMAC-derived identifiers, not phone numbers or patient profiles; limiter entries become eligible for bounded cleanup after 24 hours. Identical retries with the same idempotency key and payload are allowed without incrementing the limit. This does not replace OTP-provider or gateway-level protections. Apply the rate-limit migration before deploying `register-patient`.

The registration endpoint caps request bodies at 2 MiB so valid payloads within the configured medical-history and symptom limits are not rejected solely by the transport limit.

The project also needs a working Supabase phone OTP provider and clinic, active doctor, schedule and registration-slot records. Configure OTP-provider rate limits as well; those limits are separate from registration throttling.

#### Registration request contract

The website calls `POST /functions/v1/register-patient` only after successful phone OTP verification. It sends the verified Supabase access token and a fresh UUID in the `Idempotency-Key` header. The phone number and clinic ID are intentionally omitted from the body: the server derives the phone from the verified Auth user and the clinic ID from its secret configuration.

```json
{
  "doctor_id": "doctor-uuid",
  "slot_id": "registration-slot-uuid",
  "visit_type": "first_visit",
  "patient": {
    "full_name": "Patient name",
    "date_of_birth": "1990-01-15"
  },
  "visit": {
    "reason_for_visit": "Reason for visit"
  },
  "symptoms": [
    { "code": "fever" }
  ],
  "medical_history": [],
  "consent": {
    "accepted": true,
    "version": "clinic-approved-version"
  }
}
```

The success response contains `visit_id`, `token`, `visit_date` and `request_id`; it does not return the patient profile or medical history. Retry the same submission with the same idempotency key; use a new key if the user edits and resubmits. Returning patients use `follow_up` or `new_problem`; the database chooses the patient from the verified phone match and does not overwrite that patient's profile.

### Step 5: Allocate tokens atomically

Tokens are daily, clinic-wide, and shared across doctors. A trusted database operation increments the counter for the clinic and local date, inserts the token, and returns its display value, such as `CLN-YYYYMMDD-001`.

The database's unique constraints and transaction locking prevent two simultaneous registrations from receiving the same sequence. Never calculate `MAX(token) + 1` in the browser.

### Step 6: Implement queue actions

Create an authorized backend operation for calling, skipping, repositioning, recalling, starting consultation and completing a visit. It must validate each state transition, update the visit's queue status/position and insert a queue event containing the actor, timestamp and before/after state.

Changing queue position must never change the token. If the client disconnects from Realtime, it should re-fetch the current authorized queue before allowing further actions.

### Step 7: Implement clinical record operations

Add endpoints for consultation notes, prescriptions and recommended tests. Verify the staff identity, permission and visit scope on the server. Keep each clinical record attached to its visit so later visits cannot overwrite it.

### Step 8: Generate and deliver documents

For finalized records, authorize the request, load data server-side, generate the PDF, store it in a private bucket, and create document metadata. Then create an outbox message for WhatsApp. Track provider IDs and delivery status, process webhooks, retry temporary failures with bounded backoff, and use idempotency to prevent duplicate sends.

Never save permanent public URLs for medical records. Issue a short-lived signed URL only after authorization.

### Step 9: Add auditing, errors and operational monitoring

Record sensitive actions such as patient matching, profile/history changes, queue transitions, consultation finalization, document access, message attempts and role changes. Keep logs minimal: do not log OTPs, credentials, access tokens or full medical histories.

Return clear, safe errors for invalid/expired OTPs, ambiguous matches, full slots, cut-off changes, duplicate requests, authorization failures, storage/PDF errors and provider rejections.

### Step 10: Validate before launch

Test each role's RLS access, registration idempotency, concurrent token allocation, queue transitions, document privacy, WhatsApp retries/webhooks and backup restoration. Do not use real patient data in development or demo environments.

## 3. Main request flows

### Patient registration

```text
Browser form
  -> OTP verification
  -> validated registration request
  -> patient match/new patient decision
  -> visit + symptoms + token transaction
  -> token confirmation in browser
  -> asynchronous WhatsApp confirmation
```

### Staff queue

```text
Staff signs in
  -> role and clinic checked
  -> authorized queue query
  -> queue action request
  -> backend validates and records event
  -> Realtime notification
  -> clients refresh authorized queue data
```

### Consultation and document

```text
Doctor opens authorized visit
  -> saves notes/prescription/tests
  -> finalizes records
  -> server generates private PDF
  -> document metadata and WhatsApp outbox job saved
  -> provider delivery updates arrive by webhook
```

## 4. What the architecture document specifies

The source backend document is organized around:

1. System goals and architecture layers.
2. Browser/server trust boundaries.
3. Patient and staff authentication and permission expectations.
4. Registration, patient matching, token and queue workflows.
5. Consultation, PDF and WhatsApp workflows.
6. Schedule/cut-off rules and suggested function contracts.
7. Error handling, idempotency, auditing, configuration, testing and deployment.

Treat its function names and workflows as proposed contracts. They only become website behavior after implementation, migration, configuration and testing.

## 5. Related guides

- Database structures and SQL concepts: [02-database-schema-guide.md](./02-database-schema-guide.md)
- Screens and UI behavior: [03-ui-configuration-guide.md](./03-ui-configuration-guide.md)
