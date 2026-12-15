# Database Schema: How the Clinic Data Fits Together

This guide explains the database plan in [03-database-setup-and-schema.md](./03-database-setup-and-schema.md). The version-controlled migrations are [20261212000000_initial_clinic_schema.sql](../supabase/migrations/20261212000000_initial_clinic_schema.sql) and [20261212010000_atomic_patient_registration.sql](../supabase/migrations/20261212010000_atomic_patient_registration.sql). They create the core schema and patient-registration transaction but have not been applied to a Supabase project.

## 1. Core data model

The schema separates lasting identity from events that happen over time:

```text
Clinic
  ├─ Staff and doctors
  ├─ Patients
  │    ├─ Contacts
  │    └─ Medical history entries
  ├─ Visits
  │    ├─ Token and queue events
  │    ├─ Symptoms and consultation
  │    ├─ Prescriptions and recommended tests
  │    └─ Documents and WhatsApp messages
  └─ Schedules, slots, holidays, permissions and audit logs
```

A patient may have many visits. Each visit belongs to a patient, a clinic and a selected doctor. Visit-specific symptoms, prescriptions and tests stay attached to that visit instead of replacing older information.

## 2. What the SQL sections create

### Extensions and enums

`pgcrypto` supplies UUID generation. The enum types restrict fields such as staff role, visit type, queue status, document type and message status to known values. This prevents accidental spelling variants from becoming separate states.

### Clinics, staff and doctors

- `clinics` stores clinic identity, timezone and token prefix.
- `staff` maps an authenticated Supabase user to a clinic and trusted role.
- `doctors` stores the doctor's profile and links it to staff when the doctor has a login.

The website should read authorization from trusted staff data, not from a role value sent by the browser.

### Patients and contacts

- `patients` stores stable identity and demographic fields.
- `patient_contacts` stores mobile/email contact values and their normalized, verification-aware form.

Contacts are separate because numbers can change or be shared by family members. The indexes speed up searches; they do not prove that a contact uniquely identifies one person.

### Medical history

`medical_history_entries` stores changes as dated entries with a category, field key and typed value columns. This is intended to preserve history rather than silently overwrite the previous value.

For example, a weight measurement can be a new entry while the earlier measurement remains available. Repeated structured items such as medications may later warrant dedicated child tables.

### Visits and symptoms

- `visits` represents one appointment/registration and contains doctor, date, visit type, consent, queue state and visit-specific details.
- `visit_symptoms` stores one or more coded symptoms associated with that visit.

Indexes support common lookups such as a patient's visit timeline and today's clinic queue.

### Daily token counters and tokens

- `daily_token_counters` holds the last sequence per clinic and date.
- `tokens` stores the allocated token, with uniqueness constraints for visit, clinic/date/sequence and display value.

The counter and token tables separate sequence allocation from queue position. Token creation must happen in a trusted transaction; the browser must not choose the number.

The registration migration adds `registration_slot_id` to `visits` so slot capacity can be checked reliably. It also adds a protected `registration_requests` table. That table stores the idempotency key, a keyed request hash, the verified Auth user ID and the resulting record IDs, allowing safe retries without storing the OTP or phone number a second time.

### Queue events

`queue_events` is the audit trail for queue actions. Each row can record the action, previous/new status, previous/new position, reason, acting staff member and timestamp.

The current queue state belongs on `visits`; the event table explains how it got there. Repositioning should update the visit position and append an event, never edit the token.

### Consultations, prescriptions and tests

- `consultations` stores clinical notes for a visit.
- `prescriptions` stores a prescription record for a visit.
- `prescription_items` stores the individual medicines and dosage instructions.
- `recommended_tests` stores tests recommended for a visit.

The foreign keys preserve the relationship between each clinical record and the visit that produced it.

### Documents and WhatsApp messages

- `documents` stores metadata, including private storage bucket/path, type and patient/visit links.
- `whatsapp_messages` stores the delivery job, recipient, idempotency key, provider ID, attempts and status timestamps.

The actual PDF is stored in private object storage. The database stores its path, not a public URL. WhatsApp rows track delivery separately so delivery failure does not erase the clinical document.

### Schedules and permissions

- `clinic_schedules` stores normal weekly hours and registration cut-off.
- `registration_slots` stores dated appointment windows and optional capacity.
- `clinic_holidays` stores closed dates or special hours.
- `role_permissions` supports clinic-configured permission keys.

The backend must decide schedule eligibility in the clinic timezone. Define precedence between a holiday, special hours and the normal weekly schedule before production.

### Audit logs

`audit_logs` records who performed an operation and which entity it affected. Metadata should be limited to what is needed for review; avoid copying secrets or full medical details into it.

## 3. How constraints and indexes help

- **Primary keys** give each row a stable identifier.
- **Foreign keys** prevent records from referring to missing patients, visits or staff.
- **Unique constraints** enforce invariants, such as one token per visit and one sequence per clinic/date.
- **Check constraints** reject invalid values, such as a negative token number or an invalid slot interval.
- **Indexes** speed up expected searches and queue queries; they do not provide authorization.

## 4. Token SQL function and its limits

The initial migration includes `allocate_daily_token`. On its own, it only allocates a token for an existing visit. The registration migration calls it inside `register_patient_visit`, after checking that the visit is valid for the clinic and date. Counter increment, token insertion and visit creation all roll back together if any step fails.

Because these functions are marked `SECURITY DEFINER`, their ownership and execution grants require careful review. The registration transaction verifies clinic/visit scope and creates the visit and token atomically; unique constraints reject duplicate token creation. Both functions are restricted to the trusted backend path and must never be granted to anonymous browser clients.

## 5. RLS and private storage

RLS is enabled on every table in both migrations, with no policies yet. This intentionally denies normal `anon` and `authenticated` access until policies have been reviewed and added. The Edge Function uses a server-only service role to call its restricted registration function; do not expose that key to the browser. Future staff policies should check active membership, clinic, role, visit assignment and permission. A helper that returns a role is not enough on its own: policies must also scope the requested records.

The patient-document bucket must remain private. A backend must authorize a user before returning a short-lived signed link. Realtime subscriptions are not a substitute for RLS.

## 6. Migration and setup order

The migrations organize schema objects in dependency order: base types and clinic/staff, then patients and visits, tokens/queue, clinical records, documents/messages, schedules/permissions, RLS, token allocation and the atomic registration RPC. They have not yet been run against a local or hosted PostgreSQL instance.

Apply and test migrations in development first. Use placeholders in seed data and keep real credentials in managed secrets, not in Git.

## 7. What remains to be implemented

This schema is a starting point, not yet production-ready. Important work remains: complete RLS policies, Storage policies, approved role permissions, clinic-specific consent and retention rules, migration execution, generated TypeScript types, concurrency tests and backup/restore validation.

## Related guides

- Backend workflows that use these tables: [01-backend-flow-guide.md](./01-backend-flow-guide.md)
- Screens that display and edit this data: [03-ui-configuration-guide.md](./03-ui-configuration-guide.md)
