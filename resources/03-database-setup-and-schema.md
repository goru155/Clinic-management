# Clinic Management System --- Database Setup, Configuration and Schema

**Database:** PostgreSQL on Supabase\
**Status:** Proposed implementation schema for review before production\
**Important:** Apply this schema through version-controlled migrations.
Review clinic identity, retention, consent and permissions before using
real patient data.

## 1. Database design principles

The design separates:

-   A permanent patient identity from individual visits.
-   Longitudinal medical history from visit-specific symptoms.
-   Immutable token identity from mutable queue position.
-   Doctor/staff identity from role permissions.
-   Clinical records from generated document files.
-   WhatsApp message attempts from the clinical record itself.

### Main invariants

1.  A patient can have many visits.
2.  Each visit belongs to one patient and one selected doctor.
3.  Token sequence is unique per clinic and date.
4.  Token number never changes when queue position changes.
5.  Queue actions are recorded as events.
6.  Prescriptions and recommended tests belong to a visit.
7.  Documents are private and linked to the relevant patient/visit.
8.  Patient medical history changes must be traceable.
9.  All sensitive tables must have suitable RLS policies.
10. Only trusted server-side code can allocate tokens and call external
    providers.

## 2. Supabase project setup

### Step 1 --- Create project

1.  Open the Supabase dashboard.
2.  Create a new project for development.
3.  Choose a strong database password and store it in a password
    manager.
4.  Select a region appropriate for the clinic's data residency and
    latency needs.
5.  Record the project URL and public anon/publishable key.
6.  Do not put the service-role key in frontend code.

Create separate projects for staging and production before launch.

### Step 2 --- Configure authentication

-   Enable staff authentication methods approved by the clinic.
-   Configure phone OTP using a supported provider.
-   Set OTP expiry, rate limits and abuse controls.
-   Configure allowed redirect URLs.
-   Create staff accounts through a controlled admin process.
-   Patient OTP should verify the phone but must not automatically grant
    access to an existing medical record.

Provider availability, SMS charges and regional support must be verified
before selecting the OTP provider.

### Step 3 --- Create migrations

Use the Supabase CLI and keep migrations in the repository.

``` bash
npm install
npx supabase login
npx supabase init
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase migration new initial_clinic_schema
```

Put the SQL from this document into the generated migration file, review
it, then run:

``` bash
npx supabase db push
```

For local development, use the Supabase CLI local stack and apply
migrations locally before pushing to a remote environment.

### Step 4 --- Configure Storage

Create private buckets, for example:

-   `patient-documents`
-   `clinic-assets` (private by default if assets are not intended for
    public access)

Store document metadata in the `documents` table. Store only the object
path in the database, not a public URL.

### Step 5 --- Configure Realtime

Enable Realtime only for the tables required by the staff UI, such as: -
`visits` - `queue_events` - `tokens` (only if the UI needs token
updates)

Use RLS and authenticated subscriptions. Do not publish unrestricted
patient or medical-history tables to anonymous clients.

### Step 6 --- Configure Edge Functions

Recommended functions:

-   `register-patient`
-   `update-queue`
-   `save-consultation`
-   `generate-document`
-   `send-whatsapp`
-   `whatsapp-webhook`

Set provider secrets using Supabase Edge Function secrets. Never commit
secrets to Git.

### Step 7 --- Create first admin

Create the first admin through a trusted setup process. Do not allow a
public registration form to assign itself the admin role.

## 3. Entity relationship overview

``` mermaid
erDiagram
    CLINICS ||--o{ DOCTORS : has
    CLINICS ||--o{ PATIENTS : registers
    CLINICS ||--o{ VISITS : handles
    PATIENTS ||--o{ PATIENT_CONTACTS : has
    PATIENTS ||--o{ MEDICAL_HISTORY_ENTRIES : has
    PATIENTS ||--o{ VISITS : attends
    DOCTORS ||--o{ VISITS : handles
    VISITS ||--o| TOKENS : receives
    VISITS ||--o{ VISIT_SYMPTOMS : records
    VISITS ||--o{ CONSULTATIONS : has
    VISITS ||--o{ PRESCRIPTIONS : has
    PRESCRIPTIONS ||--o{ PRESCRIPTION_ITEMS : contains
    VISITS ||--o{ RECOMMENDED_TESTS : has
    VISITS ||--o{ DOCUMENTS : generates
    VISITS ||--o{ QUEUE_EVENTS : tracks
    VISITS ||--o{ WHATSAPP_MESSAGES : triggers
    CLINICS ||--o{ CLINIC_SCHEDULES : configures
    CLINICS ||--o{ DAILY_TOKEN_COUNTERS : sequences
    STAFF ||--o{ AUDIT_LOGS : creates
```

## 4. Recommended schema

The following is a starting migration. Review and adapt it with the
clinic before production. It uses UUID keys, timestamps and foreign
keys.

### 4.1 Extensions and enums

``` sql
create extension if not exists pgcrypto;

create type public.staff_role as enum (
  'admin',
  'doctor',
  'receptionist'
);

create type public.visit_type as enum (
  'first_visit',
  'follow_up',
  'new_problem'
);

create type public.queue_status as enum (
  'waiting',
  'skipped',
  'in_consultation',
  'completed'
);

create type public.document_type as enum (
  'patient_record',
  'prescription',
  'recommended_tests'
);

create type public.message_status as enum (
  'queued',
  'sending',
  'sent',
  'delivered',
  'read',
  'failed',
  'cancelled'
);
```

### 4.2 Clinic and staff

``` sql
create table public.clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique,
  phone text,
  email text,
  address text,
  timezone text not null default 'Asia/Kolkata',
  token_prefix text not null default 'CLN',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.staff (
  id uuid primary key references auth.users(id) on delete restrict,
  clinic_id uuid not null references public.clinics(id),
  full_name text not null,
  role public.staff_role not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.doctors (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  staff_id uuid unique references public.staff(id),
  full_name text not null,
  photo_path text,
  qualification text,
  specialization text,
  consultation_notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
```

### 4.3 Patient profile and contacts

``` sql
create table public.patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_number bigint generated always as identity,
  full_name text not null,
  date_of_birth date,
  gender text,
  email text,
  residential_address text,
  blood_group text,
  emergency_contact_number text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (clinic_id, patient_number)
);

create table public.patient_contacts (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id) on delete restrict,
  contact_type text not null check (contact_type in ('mobile', 'email')),
  contact_value text not null,
  normalized_value text not null,
  is_primary boolean not null default false,
  is_verified boolean not null default false,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create index patient_contacts_normalized_idx
  on public.patient_contacts(contact_type, normalized_value);

create index patients_name_idx
  on public.patients using btree (clinic_id, full_name);
```

Do not assume that a phone number is globally unique to a patient.
Shared family phones and changed numbers are possible. Resolve ambiguous
matches through an authorized staff workflow.

### 4.4 Medical history

Store historical changes as separate entries rather than overwriting the
only copy.

``` sql
create table public.medical_history_entries (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients(id) on delete restrict,
  category text not null,
  field_key text not null,
  value_text text,
  value_numeric numeric,
  value_json jsonb,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  recorded_by uuid references public.staff(id),
  source text not null default 'registration',
  created_at timestamptz not null default now()
);

create index medical_history_patient_idx
  on public.medical_history_entries(patient_id, effective_from desc);
```

Suggested `category` / `field_key` values include:

-   `measurement.height`
-   `measurement.weight`
-   `medication.current`
-   `allergy.known`
-   `lifestyle.smoking`
-   `lifestyle.alcohol`
-   `lifestyle.physical_activity`
-   `condition.existing`
-   `surgery.previous`

For complex repeated items such as multiple medications, allergies and
conditions, use normalized child tables in a later migration if
structured querying is required. Avoid storing all clinical history as
one unvalidated JSON blob.

### 4.5 Visits and symptoms

``` sql
create table public.visits (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_id uuid not null references public.patients(id) on delete restrict,
  doctor_id uuid not null references public.doctors(id),
  visit_type public.visit_type not null,
  visit_date date not null,
  scheduled_slot_start timestamptz,
  reason_for_visit text,
  symptom_duration text,
  symptom_severity text,
  medication_taken_for_symptoms text,
  consent_version text not null,
  consented_at timestamptz not null,
  queue_status public.queue_status not null default 'waiting',
  queue_position integer,
  checked_in_at timestamptz,
  consultation_started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index visits_patient_date_idx
  on public.visits(patient_id, visit_date desc);

create index visits_clinic_date_status_idx
  on public.visits(clinic_id, visit_date, queue_status);

create index visits_doctor_date_idx
  on public.visits(doctor_id, visit_date);

create table public.visit_symptoms (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.visits(id) on delete restrict,
  symptom_code text not null,
  symptom_label text not null,
  details text,
  created_at timestamptz not null default now()
);

create index visit_symptoms_visit_idx
  on public.visit_symptoms(visit_id);
```

Suggested symptom codes:

`headache`, `sore_throat`, `joint_pain`, `nausea`, `fever`, `cough`,
`runny_nose`, `chest_pain`, `difficulty_breathing`, `stomach_pain`,
`vomiting`, `fatigue`, `dizziness`, `skin_irritation_rashes`, `other`.

### 4.6 Daily token counters and tokens

``` sql
create table public.daily_token_counters (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  token_date date not null,
  last_sequence integer not null default 0 check (last_sequence >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, token_date)
);

create table public.tokens (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  visit_id uuid not null unique references public.visits(id) on delete restrict,
  token_date date not null,
  sequence_number integer not null check (sequence_number > 0),
  display_token text not null,
  created_at timestamptz not null default now(),
  unique (clinic_id, token_date, sequence_number),
  unique (clinic_id, display_token)
);

create index tokens_date_sequence_idx
  on public.tokens(clinic_id, token_date, sequence_number);
```

### 4.7 Queue event history

``` sql
create table public.queue_events (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.visits(id) on delete restrict,
  action text not null check (
    action in ('created', 'called', 'skipped', 'repositioned',
               'recalled', 'started_consultation', 'completed')
  ),
  previous_status public.queue_status,
  new_status public.queue_status,
  previous_position integer,
  new_position integer,
  reason text,
  actor_staff_id uuid references public.staff(id),
  created_at timestamptz not null default now()
);

create index queue_events_visit_idx
  on public.queue_events(visit_id, created_at desc);
```

The token table is immutable for ordinary queue operations.
Repositioning updates the visit's current `queue_position` and inserts a
queue event. Never modify `tokens.sequence_number` to move a patient in
the queue.

### 4.8 Consultation, prescriptions and medicines

``` sql
create table public.consultations (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null unique references public.visits(id) on delete restrict,
  doctor_id uuid not null references public.doctors(id),
  clinical_notes text,
  diagnosis_notes text,
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.prescriptions (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.visits(id) on delete restrict,
  doctor_id uuid not null references public.doctors(id),
  prescription_notes text,
  finalized_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.prescription_items (
  id uuid primary key default gen_random_uuid(),
  prescription_id uuid not null references public.prescriptions(id) on delete restrict,
  medicine_name text not null,
  dosage text,
  frequency text,
  duration text,
  instructions text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
```

### 4.9 Recommended tests

``` sql
create table public.recommended_tests (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.visits(id) on delete restrict,
  recommended_by uuid references public.staff(id),
  test_name text not null,
  instructions text,
  notes text,
  recommended_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index recommended_tests_visit_idx
  on public.recommended_tests(visit_id, recommended_at desc);
```

The final permission to create test recommendations should be controlled
by the role/permission configuration approved by the clinic.

### 4.10 Documents

``` sql
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_id uuid not null references public.patients(id) on delete restrict,
  visit_id uuid references public.visits(id) on delete restrict,
  document_type public.document_type not null,
  storage_bucket text not null default 'patient-documents',
  storage_path text not null,
  mime_type text not null default 'application/pdf',
  file_name text not null,
  generated_by uuid references public.staff(id),
  generated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index documents_patient_idx
  on public.documents(patient_id, generated_at desc);
```

Never store a permanent public URL for a medical document. Store a
private object path and authorize access before issuing a short-lived
signed URL.

### 4.11 WhatsApp messages and outbox

``` sql
create table public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_id uuid references public.patients(id),
  visit_id uuid references public.visits(id),
  document_id uuid references public.documents(id),
  recipient_number text not null,
  template_name text,
  message_type text not null,
  status public.message_status not null default 'queued',
  provider_message_id text,
  idempotency_key text not null unique,
  attempt_count integer not null default 0,
  last_error_code text,
  last_error_message text,
  queued_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  updated_at timestamptz not null default now()
);

create index whatsapp_messages_status_idx
  on public.whatsapp_messages(status, queued_at);
```

Avoid storing OTP values or unnecessary message-body medical details in
this table. Restrict access to delivery metadata.

### 4.12 Clinic schedules and registration slots

``` sql
create table public.clinic_schedules (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  day_of_week integer not null check (day_of_week between 0 and 6),
  opens_at time,
  closes_at time,
  registration_cutoff time,
  is_closed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, day_of_week)
);

create table public.registration_slots (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  slot_date date not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  capacity integer check (capacity is null or capacity > 0),
  is_open boolean not null default true,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create index registration_slots_date_idx
  on public.registration_slots(clinic_id, slot_date, starts_at);

create table public.clinic_holidays (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  holiday_date date not null,
  title text,
  is_closed boolean not null default true,
  special_opens_at time,
  special_closes_at time,
  created_at timestamptz not null default now(),
  unique (clinic_id, holiday_date)
);
```

There is one clinic-wide cut-off setting. If the clinic needs
special-day overrides, model them explicitly and define precedence
between special schedule, holiday and normal weekly schedule.

### 4.13 Role permissions and audit logs

``` sql
create table public.role_permissions (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  role public.staff_role not null,
  permission_key text not null,
  is_allowed boolean not null default false,
  updated_by uuid references public.staff(id),
  updated_at timestamptz not null default now(),
  unique (clinic_id, role, permission_key)
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  actor_staff_id uuid references public.staff(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_clinic_date_idx
  on public.audit_logs(clinic_id, created_at desc);
```

Audit metadata should contain minimal operational details. Avoid copying
full medical histories or secrets into audit logs.

## 5. Atomic token allocation function

The following is an illustrative database function. Call it only from a
trusted backend workflow after schedule and registration validation. The
function serializes concurrent allocations for the same clinic/date.

``` sql
create or replace function public.allocate_daily_token(
  p_clinic_id uuid,
  p_visit_id uuid,
  p_token_date date
)
returns table (
  token_id uuid,
  token_number integer,
  token_display text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sequence integer;
  v_prefix text;
  v_token_id uuid;
  v_display text;
begin
  select token_prefix
    into v_prefix
    from public.clinics
   where id = p_clinic_id
     and is_active = true;

  if v_prefix is null then
    raise exception 'Clinic not found or inactive';
  end if;

  insert into public.daily_token_counters (
    clinic_id, token_date, last_sequence
  )
  values (p_clinic_id, p_token_date, 0)
  on conflict (clinic_id, token_date) do nothing;

  update public.daily_token_counters
     set last_sequence = last_sequence + 1,
         updated_at = now()
   where clinic_id = p_clinic_id
     and token_date = p_token_date
  returning last_sequence into v_sequence;

  v_display := v_prefix || '-' ||
               to_char(p_token_date, 'YYYYMMDD') || '-' ||
               lpad(v_sequence::text, 3, '0');

  insert into public.tokens (
    clinic_id, visit_id, token_date, sequence_number, display_token
  )
  values (
    p_clinic_id, p_visit_id, p_token_date, v_sequence, v_display
  )
  returning id into v_token_id;

  return query select v_token_id, v_sequence, v_display;
end;
$$;
```

### Token function hardening

Before production:

-   Revoke execution from `anon` and `authenticated` unless a carefully
    authorized path is intended.
-   Grant execution only to the trusted server-side role/function path.
-   Ensure the function's owner and `SECURITY DEFINER` permissions are
    reviewed.
-   Ensure the visit belongs to the supplied clinic.
-   Ensure the visit does not already have a token.
-   Ensure the clinic is open and before cut-off before allocation.
-   Wrap visit creation and token allocation in one transaction or one
    trusted RPC so a failed token insert cannot leave an orphan visit.
-   Test concurrent registrations.
-   Confirm the clinic timezone determines `p_token_date`.

Example privilege hardening (adapt to the actual function invocation
design):

``` sql
revoke all on function public.allocate_daily_token(uuid, uuid, date)
  from public, anon, authenticated;
```

Do not grant this function to browser roles simply to make the frontend
work.

## 6. RLS and access-control setup

Enable RLS on every table containing clinic, patient, staff, clinical,
token, document, messaging or audit data.

Example:

``` sql
alter table public.patients enable row level security;
alter table public.patient_contacts enable row level security;
alter table public.medical_history_entries enable row level security;
alter table public.visits enable row level security;
alter table public.visit_symptoms enable row level security;
alter table public.tokens enable row level security;
alter table public.queue_events enable row level security;
alter table public.consultations enable row level security;
alter table public.prescriptions enable row level security;
alter table public.prescription_items enable row level security;
alter table public.recommended_tests enable row level security;
alter table public.documents enable row level security;
alter table public.whatsapp_messages enable row level security;
alter table public.staff enable row level security;
alter table public.doctors enable row level security;
alter table public.role_permissions enable row level security;
alter table public.audit_logs enable row level security;
```

### RLS implementation rules

Do not deploy permissive policies such as `using (true)` for sensitive
tables.

Build and test policies around:

-   Authenticated staff identity.
-   Active staff membership.
-   Clinic membership.
-   Role.
-   Doctor-to-visit assignment or approved clinic scope.
-   Permission keys for sensitive actions.
-   Private document ownership and visit access.

Use a small, reviewed helper function to resolve the current staff
record and role if needed. Be careful to avoid RLS recursion when helper
functions query protected tables.

### Example helper function

This example returns the current authenticated staff role. Its security
model must be reviewed with the policies that call it.

``` sql
create or replace function public.current_staff_role()
returns public.staff_role
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select s.role
    from public.staff s
   where s.id = auth.uid()
     and s.is_active = true
   limit 1;
$$;

revoke all on function public.current_staff_role() from public, anon;
grant execute on function public.current_staff_role() to authenticated;
```

Do not treat this helper alone as sufficient authorization. Policies
must also scope access to the clinic and relevant records.

### Storage policies

-   Keep `patient-documents` private.
-   Deny anonymous listing and reading.
-   Permit access only through a trusted backend or narrowly scoped
    authenticated policies.
-   Generate signed URLs only after checking the user's authorization.
-   Do not put patient documents in a public bucket.

## 7. Seed data and first configuration

Create the first clinic row through a controlled migration or admin
setup function.

Example seed (replace values before use):

``` sql
insert into public.clinics (
  name, code, phone, email, address, timezone, token_prefix
)
values (
  'REPLACE WITH CLINIC NAME',
  'MAIN',
  null,
  null,
  null,
  'Asia/Kolkata',
  'CLN'
);
```

Then:

1.  Create the first admin Supabase Auth user.
2.  Insert the matching `staff` row with role `admin`.
3.  Create doctor profiles and link doctor staff accounts.
4.  Create receptionist accounts.
5.  Configure weekly clinic schedules.
6.  Configure registration slots and holidays.
7.  Configure the clinic-wide cut-off.
8.  Configure role permissions.
9.  Add clinic logo and approved assets.
10. Configure WhatsApp and OTP provider secrets outside the database.

Do not commit real patient data or production credentials into seed
files.

## 8. Required indexes and query patterns

Frequently used searches:

-   Patient by normalized mobile
-   Patient by normalized email
-   Visit by token
-   Visits by patient and date
-   Today's queue by clinic and status
-   Doctor's visits by date
-   Documents by patient
-   WhatsApp messages by status
-   Audit logs by clinic and date

Use indexes only for actual query patterns and review query plans as
data grows. Add a unique normalized contact constraint only if the
clinic has approved a strict uniqueness rule; shared family numbers may
make global uniqueness inappropriate.

## 9. Data validation rules

Validate in both frontend and backend, with backend validation
authoritative.

Examples:

-   Full name is required.
-   Doctor must exist, be active and belong to the clinic.
-   Date of birth cannot be in the future.
-   Mobile number must be normalized.
-   OTP must be verified.
-   Symptom severity must use an approved set or validated clinic
    configuration.
-   Visit type must be one of the defined values.
-   Registration must fall within schedule/cut-off rules.
-   Prescription item must have a medicine name.
-   Document type must be valid.
-   Queue position must be a valid positive integer when set.
-   Patient/visit/doctor/clinic references must be consistent.

The clinic should approve the accepted gender values, blood-group
values, symptom severity scale and required/optional fields.

## 10. Migration order

Recommended migration sequence:

1.  Extensions and enum types
2.  Clinics
3.  Staff and doctors
4.  Patients and patient contacts
5.  Medical history
6.  Visits and visit symptoms
7.  Token counters and tokens
8.  Queue events
9.  Consultations and prescriptions
10. Recommended tests
11. Documents
12. WhatsApp messages
13. Schedules, slots and holidays
14. Role permissions and audit logs
15. Indexes and constraints
16. Token allocation function
17. RLS helper functions and policies
18. Storage bucket policies
19. Seed/configuration data

Keep each logical stage in a migration file so changes can be reviewed
and rolled forward safely.

## 11. Database test checklist

### Patient and visit integrity

-   [ ] One patient can have multiple visits.
-   [ ] Each visit belongs to the correct clinic, patient and doctor.
-   [ ] Returning patient registration does not overwrite history.
-   [ ] Ambiguous patient matches are not auto-merged.

### Token integrity

-   [ ] Token numbering resets on the clinic's local date.
-   [ ] All doctors share one daily sequence.
-   [ ] Concurrent registrations never receive the same sequence.
-   [ ] Duplicate submission does not create duplicate visits/tokens.
-   [ ] Queue movement does not change token identity.

### Queue integrity

-   [ ] Skip creates an event.
-   [ ] Reposition creates an event.
-   [ ] Recall creates an event.
-   [ ] Invalid state transitions are rejected.
-   [ ] Queue is recoverable after a realtime disconnect.

### Clinical record integrity

-   [ ] Prescription belongs to the correct visit.
-   [ ] Prescription items belong to the correct prescription.
-   [ ] Recommended tests belong to the correct visit.
-   [ ] Historical entries remain available.
-   [ ] Unauthorized staff cannot read or alter restricted records.

### Document and messaging integrity

-   [ ] Documents are stored in private buckets.
-   [ ] Unauthorized users cannot retrieve signed links.
-   [ ] WhatsApp retries do not duplicate messages.
-   [ ] Delivery webhook updates the correct message.
-   [ ] Failed WhatsApp delivery does not delete clinical data.

### Security and recovery

-   [ ] Anonymous access to sensitive tables is denied.
-   [ ] Doctor access is appropriately scoped.
-   [ ] Receptionist access is appropriately scoped.
-   [ ] Admin role cannot be self-assigned.
-   [ ] Audit events are recorded.
-   [ ] Backup restoration has been tested.

## 12. Production-readiness warnings

This schema is a strong starting point, not a substitute for a formal
clinical data model and security review.

Before production:

-   Review the exact patient identity and duplicate-resolution workflow.
-   Decide whether multiple clinics/branches are in scope. The schema
    includes `clinic_id` to support clinic scoping, but multi-branch
    behavior is not fully specified.
-   Finalize the role permission matrix.
-   Finalize consent wording and versions.
-   Define medical-record retention and correction policies.
-   Review applicable Indian privacy and healthcare obligations.
-   Review Supabase region, plan, backups and recovery guarantees.
-   Verify OTP and WhatsApp provider availability, costs and contractual
    terms.
-   Test RLS with separate admin, doctor, receptionist, anonymous and
    unauthorized accounts.
-   Perform an independent security review before entering real patient
    records.

## 13. Recommended next database deliverables

After this schema is approved, create:

1.  A migration set split into small files.
2.  Complete RLS policies for every table.
3.  Storage bucket policies.
4.  Seed script for clinic settings and sample doctors.
5.  Token allocation RPC/Edge Function with concurrency tests.
6.  Database type generation for the TypeScript frontend.
7.  Automated migration and backup-restore tests.
