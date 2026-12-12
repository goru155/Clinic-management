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
  updated_at timestamptz not null default now(),
  unique (clinic_id, id)
);

create table public.doctors (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  staff_id uuid,
  full_name text not null,
  photo_path text,
  qualification text,
  specialization text,
  consultation_notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, id),
  unique (staff_id),
  foreign key (clinic_id, staff_id)
    references public.staff(clinic_id, id)
);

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
  unique (clinic_id, id),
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
  created_at timestamptz not null default now(),
  check (
    (is_verified and verified_at is not null)
    or (not is_verified and verified_at is null)
  )
);

create index patient_contacts_normalized_idx
  on public.patient_contacts(contact_type, normalized_value);

create index patients_name_idx
  on public.patients using btree (clinic_id, full_name);

create table public.medical_history_entries (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_id uuid not null,
  category text not null,
  field_key text not null,
  value_text text,
  value_numeric numeric,
  value_json jsonb,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  recorded_by uuid,
  source text not null default 'registration',
  created_at timestamptz not null default now(),
  check (effective_to is null or effective_to > effective_from),
  foreign key (clinic_id, patient_id)
    references public.patients(clinic_id, id),
  foreign key (clinic_id, recorded_by)
    references public.staff(clinic_id, id)
);

create index medical_history_patient_idx
  on public.medical_history_entries(patient_id, effective_from desc);

create table public.visits (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_id uuid not null,
  doctor_id uuid not null,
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
  updated_at timestamptz not null default now(),
  unique (clinic_id, id),
  foreign key (clinic_id, patient_id)
    references public.patients(clinic_id, id),
  foreign key (clinic_id, doctor_id)
    references public.doctors(clinic_id, id),
  check (queue_position is null or queue_position > 0)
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
  visit_id uuid not null unique,
  token_date date not null,
  sequence_number integer not null check (sequence_number > 0),
  display_token text not null,
  created_at timestamptz not null default now(),
  unique (clinic_id, visit_id),
  unique (clinic_id, token_date, sequence_number),
  unique (clinic_id, display_token),
  foreign key (clinic_id, visit_id)
    references public.visits(clinic_id, id)
);

create index tokens_date_sequence_idx
  on public.tokens(clinic_id, token_date, sequence_number);

create table public.queue_events (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  visit_id uuid not null,
  action text not null check (
    action in (
      'created',
      'called',
      'skipped',
      'repositioned',
      'recalled',
      'started_consultation',
      'completed'
    )
  ),
  previous_status public.queue_status,
  new_status public.queue_status,
  previous_position integer,
  new_position integer,
  reason text,
  actor_staff_id uuid,
  created_at timestamptz not null default now(),
  foreign key (clinic_id, visit_id)
    references public.visits(clinic_id, id),
  foreign key (clinic_id, actor_staff_id)
    references public.staff(clinic_id, id)
);

create index queue_events_visit_idx
  on public.queue_events(visit_id, created_at desc);

create table public.consultations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  visit_id uuid not null,
  doctor_id uuid not null,
  clinical_notes text,
  diagnosis_notes text,
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (visit_id),
  foreign key (clinic_id, visit_id)
    references public.visits(clinic_id, id),
  foreign key (clinic_id, doctor_id)
    references public.doctors(clinic_id, id)
);

create table public.prescriptions (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  visit_id uuid not null,
  doctor_id uuid not null,
  prescription_notes text,
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (clinic_id, visit_id)
    references public.visits(clinic_id, id),
  foreign key (clinic_id, doctor_id)
    references public.doctors(clinic_id, id)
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

create table public.recommended_tests (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  visit_id uuid not null,
  recommended_by uuid,
  test_name text not null,
  instructions text,
  notes text,
  recommended_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  foreign key (clinic_id, visit_id)
    references public.visits(clinic_id, id),
  foreign key (clinic_id, recommended_by)
    references public.staff(clinic_id, id)
);

create index recommended_tests_visit_idx
  on public.recommended_tests(visit_id, recommended_at desc);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_id uuid not null,
  visit_id uuid,
  document_type public.document_type not null,
  storage_bucket text not null default 'patient-documents',
  storage_path text not null,
  mime_type text not null default 'application/pdf',
  file_name text not null,
  generated_by uuid references public.staff(id),
  generated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (clinic_id, id),
  foreign key (clinic_id, patient_id)
    references public.patients(clinic_id, id),
  foreign key (clinic_id, visit_id)
    references public.visits(clinic_id, id),
  foreign key (clinic_id, generated_by)
    references public.staff(clinic_id, id)
);

create index documents_patient_idx
  on public.documents(patient_id, generated_at desc);

create table public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  patient_id uuid,
  visit_id uuid,
  document_id uuid references public.documents(id),
  recipient_number text not null,
  template_name text,
  message_type text not null,
  status public.message_status not null default 'queued',
  provider_message_id text,
  idempotency_key text not null unique,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_error_code text,
  last_error_message text,
  queued_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (clinic_id, patient_id)
    references public.patients(clinic_id, id),
  foreign key (clinic_id, visit_id)
    references public.visits(clinic_id, id),
  foreign key (clinic_id, document_id)
    references public.documents(clinic_id, id)
);

create index whatsapp_messages_status_idx
  on public.whatsapp_messages(status, queued_at);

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
  unique (clinic_id, day_of_week),
  check (
    (is_closed and opens_at is null and closes_at is null)
    or (
      not is_closed
      and opens_at is not null
      and closes_at is not null
      and closes_at > opens_at
    )
  )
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
  unique (clinic_id, holiday_date),
  check (
    (is_closed and special_opens_at is null and special_closes_at is null)
    or (
      not is_closed
      and special_opens_at is not null
      and special_closes_at is not null
      and special_closes_at > special_opens_at
    )
  )
);

create table public.role_permissions (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  role public.staff_role not null,
  permission_key text not null,
  is_allowed boolean not null default false,
  updated_by uuid references public.staff(id),
  updated_at timestamptz not null default now(),
  unique (clinic_id, role, permission_key),
  foreign key (clinic_id, updated_by)
    references public.staff(clinic_id, id)
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id),
  actor_staff_id uuid references public.staff(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (clinic_id, actor_staff_id)
    references public.staff(clinic_id, id)
);

create index audit_logs_clinic_date_idx
  on public.audit_logs(clinic_id, created_at desc);

alter table public.clinics enable row level security;
alter table public.staff enable row level security;
alter table public.doctors enable row level security;
alter table public.patients enable row level security;
alter table public.patient_contacts enable row level security;
alter table public.medical_history_entries enable row level security;
alter table public.visits enable row level security;
alter table public.visit_symptoms enable row level security;
alter table public.daily_token_counters enable row level security;
alter table public.tokens enable row level security;
alter table public.queue_events enable row level security;
alter table public.consultations enable row level security;
alter table public.prescriptions enable row level security;
alter table public.prescription_items enable row level security;
alter table public.recommended_tests enable row level security;
alter table public.documents enable row level security;
alter table public.whatsapp_messages enable row level security;
alter table public.clinic_schedules enable row level security;
alter table public.registration_slots enable row level security;
alter table public.clinic_holidays enable row level security;
alter table public.role_permissions enable row level security;
alter table public.audit_logs enable row level security;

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
begin
  select c.token_prefix
    into v_prefix
    from public.clinics as c
   where c.id = p_clinic_id
     and c.is_active = true;

  if not found then
    raise exception 'Clinic not found or inactive';
  end if;

  perform 1
    from public.visits as v
    join public.doctors as d
      on d.id = v.doctor_id
     and d.clinic_id = v.clinic_id
   where v.id = p_visit_id
     and v.clinic_id = p_clinic_id
     and v.visit_date = p_token_date
     and d.is_active = true;

  if not found then
    raise exception 'Visit is invalid for this clinic and token date';
  end if;

  insert into public.daily_token_counters as counters (
    clinic_id,
    token_date,
    last_sequence
  )
  values (p_clinic_id, p_token_date, 1)
  on conflict (clinic_id, token_date)
  do update
     set last_sequence = counters.last_sequence + 1,
         updated_at = now()
  returning last_sequence into v_sequence;

  insert into public.tokens (
    clinic_id,
    visit_id,
    token_date,
    sequence_number,
    display_token
  )
  values (
    p_clinic_id,
    p_visit_id,
    p_token_date,
    v_sequence,
    v_prefix || '-' || to_char(p_token_date, 'YYYYMMDD') || '-' ||
      lpad(v_sequence::text, 3, '0')
  )
  returning id into v_token_id;

  return query
    select
      v_token_id,
      v_sequence,
      v_prefix || '-' || to_char(p_token_date, 'YYYYMMDD') || '-' ||
        lpad(v_sequence::text, 3, '0');
end;
$$;

revoke all on function public.allocate_daily_token(uuid, uuid, date)
  from public, anon, authenticated;
grant execute on function public.allocate_daily_token(uuid, uuid, date)
  to service_role;
