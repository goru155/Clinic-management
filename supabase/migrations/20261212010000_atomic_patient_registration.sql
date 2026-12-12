alter table public.registration_slots
  add constraint registration_slots_clinic_id_id_key unique (clinic_id, id);

alter table public.tokens
  add constraint tokens_clinic_id_id_key unique (clinic_id, id);

alter table public.visits
  add column registration_slot_id uuid;

alter table public.visits
  add constraint visits_clinic_slot_fkey
  foreign key (clinic_id, registration_slot_id)
  references public.registration_slots(clinic_id, id);

create index visits_registration_slot_idx
  on public.visits(registration_slot_id);

create table public.registration_requests (
  idempotency_key uuid primary key,
  clinic_id uuid not null references public.clinics(id),
  auth_user_id uuid not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  patient_id uuid not null,
  visit_id uuid not null,
  token_id uuid not null,
  visit_date date not null,
  created_at timestamptz not null default now(),
  foreign key (clinic_id, patient_id)
    references public.patients(clinic_id, id),
  foreign key (clinic_id, visit_id)
    references public.visits(clinic_id, id),
  foreign key (clinic_id, token_id)
    references public.tokens(clinic_id, id)
);

alter table public.registration_requests enable row level security;

create or replace function public.register_patient_visit(
  p_idempotency_key uuid,
  p_request_hash text,
  p_auth_user_id uuid,
  p_clinic_id uuid,
  p_doctor_id uuid,
  p_slot_id uuid,
  p_verified_phone text,
  p_visit_type public.visit_type,
  p_patient jsonb,
  p_visit jsonb,
  p_symptoms jsonb,
  p_medical_history jsonb,
  p_consent_version text
)
returns table (
  patient_id uuid,
  visit_id uuid,
  token_id uuid,
  token_display text,
  visit_date date,
  replayed boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_previous public.registration_requests%rowtype;
  v_slot public.registration_slots%rowtype;
  v_schedule public.clinic_schedules%rowtype;
  v_holiday public.clinic_holidays%rowtype;
  v_timezone text;
  v_now_local timestamp without time zone;
  v_slot_start_local timestamp without time zone;
  v_slot_end_local timestamp without time zone;
  v_opens_at time;
  v_closes_at time;
  v_schedule_found boolean;
  v_patient_id uuid;
  v_patient_archived boolean;
  v_visit_id uuid;
  v_token_id uuid;
  v_token_number integer;
  v_token_display text;
  v_visit_date date;
  v_patient_count bigint;
  v_match_method text;
  v_full_name text;
  v_date_of_birth date;
  v_symptom jsonb;
  v_history jsonb;
  v_booking_count bigint;
begin
  if p_idempotency_key is null
     or p_auth_user_id is null
     or p_clinic_id is null
     or p_doctor_id is null
     or p_slot_id is null
     or p_visit_type is null
     or p_request_hash is null
     or p_request_hash !~ '^[0-9a-f]{64}$'
     or p_verified_phone is null
     or p_verified_phone !~ '^\+[1-9][0-9]{7,14}$'
     or jsonb_typeof(p_patient) is distinct from 'object'
     or jsonb_typeof(p_visit) is distinct from 'object'
     or jsonb_typeof(p_symptoms) is distinct from 'array'
     or jsonb_typeof(p_medical_history) is distinct from 'array'
     or p_consent_version is null
     or length(btrim(p_consent_version)) = 0 then
    raise exception using errcode = 'P0001', message = 'invalid_registration';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_idempotency_key::text, 0));

  select r.*
    into v_previous
    from public.registration_requests as r
   where r.idempotency_key = p_idempotency_key;

  if found then
    if v_previous.auth_user_id <> p_auth_user_id
       or v_previous.request_hash <> p_request_hash then
      raise exception using errcode = 'P0001', message = 'idempotency_key_reused';
    end if;

    return query
      select
        r.patient_id,
        r.visit_id,
        r.token_id,
        t.display_token,
        r.visit_date,
        true
      from public.registration_requests as r
      join public.tokens as t
        on t.id = r.token_id
       and t.clinic_id = r.clinic_id
      where r.idempotency_key = p_idempotency_key;
    return;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_clinic_id::text || ':' || p_verified_phone, 0)
  );

  select c.timezone
    into v_timezone
    from public.clinics as c
   where c.id = p_clinic_id
     and c.is_active = true
   for share;

  if not found then
    raise exception using errcode = 'P0001', message = 'clinic_unavailable';
  end if;

  perform 1
    from public.doctors as d
   where d.id = p_doctor_id
     and d.clinic_id = p_clinic_id
     and d.is_active = true
   for share;

  if not found then
    raise exception using errcode = 'P0001', message = 'doctor_unavailable';
  end if;

  select s.*
    into v_slot
    from public.registration_slots as s
   where s.id = p_slot_id
     and s.clinic_id = p_clinic_id
   for update;

  if not found or not v_slot.is_open then
    raise exception using errcode = 'P0001', message = 'slot_unavailable';
  end if;

  v_visit_date := v_slot.slot_date;
  v_now_local := timezone(v_timezone, now());
  v_slot_start_local := timezone(v_timezone, v_slot.starts_at);
  v_slot_end_local := timezone(v_timezone, v_slot.ends_at);

  if v_slot.starts_at <= now()
     or v_slot_start_local::date <> v_visit_date
     or v_slot_end_local::date <> v_visit_date then
    raise exception using errcode = 'P0001', message = 'slot_unavailable';
  end if;

  select s.*
    into v_schedule
    from public.clinic_schedules as s
   where s.clinic_id = p_clinic_id
     and s.day_of_week = extract(dow from v_visit_date)::integer
   for share;
  v_schedule_found := found;

  select h.*
    into v_holiday
    from public.clinic_holidays as h
   where h.clinic_id = p_clinic_id
     and h.holiday_date = v_visit_date
   for share;

  if found then
    if v_holiday.is_closed then
      raise exception using errcode = 'P0001', message = 'clinic_closed';
    end if;
    v_opens_at := v_holiday.special_opens_at;
    v_closes_at := v_holiday.special_closes_at;
  else
    if not v_schedule_found or v_schedule.is_closed then
      raise exception using errcode = 'P0001', message = 'clinic_closed';
    end if;
    v_opens_at := v_schedule.opens_at;
    v_closes_at := v_schedule.closes_at;
  end if;

  if v_opens_at is null
     or v_closes_at is null
     or v_slot_start_local::time < v_opens_at
     or v_slot_end_local::time > v_closes_at then
    raise exception using errcode = 'P0001', message = 'slot_unavailable';
  end if;

  if v_visit_date = v_now_local::date
     and v_schedule.registration_cutoff is not null
     and v_now_local::time >= v_schedule.registration_cutoff then
    raise exception using errcode = 'P0001', message = 'registration_cutoff_passed';
  end if;

  if v_slot.capacity is not null then
    select count(*)
      into v_booking_count
      from public.visits as v
     where v.registration_slot_id = v_slot.id;

    if v_booking_count >= v_slot.capacity then
      raise exception using errcode = 'P0001', message = 'slot_unavailable';
    end if;
  end if;

  select count(distinct p.id)
    into v_patient_count
    from public.patients as p
    join public.patient_contacts as pc
      on pc.patient_id = p.id
   where p.clinic_id = p_clinic_id
     and pc.contact_type = 'mobile'
     and pc.normalized_value = p_verified_phone
     and pc.is_verified = true;

  if v_patient_count > 1 then
    raise exception using errcode = 'P0001', message = 'ambiguous_patient_match';
  elsif v_patient_count = 1 then
    select p.id, p.archived_at is not null
      into v_patient_id, v_patient_archived
      from public.patients as p
      join public.patient_contacts as pc
        on pc.patient_id = p.id
     where p.clinic_id = p_clinic_id
       and pc.contact_type = 'mobile'
       and pc.normalized_value = p_verified_phone
       and pc.is_verified = true
     limit 1;

    if v_patient_archived then
      raise exception using errcode = 'P0001', message = 'archived_patient_review_required';
    end if;
    v_match_method := 'verified_mobile';

    if p_visit_type = 'first_visit' then
      raise exception using errcode = 'P0001', message = 'invalid_visit_type';
    end if;
  else
    if p_visit_type <> 'first_visit' then
      raise exception using errcode = 'P0001', message = 'invalid_visit_type';
    end if;

    v_full_name := nullif(btrim(p_patient->>'full_name'), '');
    if v_full_name is null or length(v_full_name) > 200 then
      raise exception using errcode = 'P0001', message = 'invalid_patient_profile';
    end if;

    if coalesce(p_patient->>'date_of_birth', '') <> '' then
      v_date_of_birth := (p_patient->>'date_of_birth')::date;
      if v_date_of_birth > v_now_local::date then
        raise exception using errcode = 'P0001', message = 'invalid_patient_profile';
      end if;
    end if;

    insert into public.patients (
      clinic_id,
      full_name,
      date_of_birth,
      gender,
      email,
      residential_address,
      blood_group,
      emergency_contact_number
    )
    values (
      p_clinic_id,
      v_full_name,
      v_date_of_birth,
      nullif(btrim(p_patient->>'gender'), ''),
      nullif(btrim(p_patient->>'email'), ''),
      nullif(btrim(p_patient->>'residential_address'), ''),
      nullif(btrim(p_patient->>'blood_group'), ''),
      nullif(btrim(p_patient->>'emergency_contact_number'), '')
    )
    returning id into v_patient_id;
    v_match_method := 'new_patient';

    insert into public.patient_contacts (
      patient_id,
      contact_type,
      contact_value,
      normalized_value,
      is_primary,
      is_verified,
      verified_at
    )
    values (
      v_patient_id,
      'mobile',
      p_verified_phone,
      p_verified_phone,
      true,
      true,
      now()
    );
  end if;

  if jsonb_array_length(p_symptoms) > 32
     or jsonb_array_length(p_medical_history) > 100 then
    raise exception using errcode = 'P0001', message = 'invalid_registration';
  end if;

  insert into public.visits (
    clinic_id,
    patient_id,
    doctor_id,
    registration_slot_id,
    visit_type,
    visit_date,
    scheduled_slot_start,
    reason_for_visit,
    symptom_duration,
    symptom_severity,
    medication_taken_for_symptoms,
    consent_version,
    consented_at,
    queue_status
  )
  values (
    p_clinic_id,
    v_patient_id,
    p_doctor_id,
    v_slot.id,
    p_visit_type,
    v_visit_date,
    v_slot.starts_at,
    nullif(btrim(p_visit->>'reason_for_visit'), ''),
    nullif(btrim(p_visit->>'symptom_duration'), ''),
    nullif(btrim(p_visit->>'symptom_severity'), ''),
    nullif(btrim(p_visit->>'medication_taken_for_symptoms'), ''),
    btrim(p_consent_version),
    now(),
    'waiting'
  )
  returning id into v_visit_id;

  for v_symptom in
    select value from jsonb_array_elements(p_symptoms)
  loop
    if coalesce(v_symptom->>'code' not in (
      'headache',
      'sore_throat',
      'joint_pain',
      'nausea',
      'fever',
      'cough',
      'runny_nose',
      'chest_pain',
      'difficulty_breathing',
      'stomach_pain',
      'vomiting',
      'fatigue',
      'dizziness',
      'skin_irritation_rashes',
      'other'
    ), true)
       or nullif(btrim(v_symptom->>'label'), '') is null then
      raise exception using errcode = 'P0001', message = 'invalid_symptoms';
    end if;

    insert into public.visit_symptoms (
      visit_id,
      symptom_code,
      symptom_label,
      details
    )
    values (
      v_visit_id,
      v_symptom->>'code',
      v_symptom->>'label',
      nullif(btrim(v_symptom->>'details'), '')
    );
  end loop;

  for v_history in
    select value from jsonb_array_elements(p_medical_history)
  loop
    if not coalesce((
      (v_history->>'category' = 'measurement'
        and v_history->>'field_key' in ('height', 'weight'))
      or (v_history->>'category' = 'medication'
        and v_history->>'field_key' = 'current')
      or (v_history->>'category' = 'allergy'
        and v_history->>'field_key' = 'known')
      or (v_history->>'category' = 'lifestyle'
        and v_history->>'field_key' in ('smoking', 'alcohol', 'physical_activity'))
      or (v_history->>'category' = 'condition'
        and v_history->>'field_key' = 'existing')
      or (v_history->>'category' = 'surgery'
        and v_history->>'field_key' = 'previous')
    ), false) then
      raise exception using errcode = 'P0001', message = 'invalid_medical_history';
    end if;

    insert into public.medical_history_entries (
      clinic_id,
      patient_id,
      category,
      field_key,
      value_text,
      value_numeric,
      recorded_by,
      source
    )
    values (
      p_clinic_id,
      v_patient_id,
      v_history->>'category',
      v_history->>'field_key',
      nullif(btrim(v_history->>'value_text'), ''),
      nullif(v_history->>'value_numeric', '')::numeric,
      null,
      'patient_registration'
    );
  end loop;

  select t.token_id, t.token_number, t.token_display
    into v_token_id, v_token_number, v_token_display
    from public.allocate_daily_token(p_clinic_id, v_visit_id, v_visit_date) as t;

  update public.visits as v
     set queue_position = v_token_number,
         updated_at = now()
   where v.id = v_visit_id
     and v.clinic_id = p_clinic_id;

  insert into public.queue_events (
    clinic_id,
    visit_id,
    action,
    new_status,
    new_position
  )
  values (
    p_clinic_id,
    v_visit_id,
    'created',
    'waiting',
    v_token_number
  );

  insert into public.audit_logs (
    clinic_id,
    action,
    entity_type,
    entity_id,
    metadata
  )
  values (
    p_clinic_id,
    'registration.created',
    'visit',
    v_visit_id,
    jsonb_build_object(
      'source', 'public_registration',
      'patient_match', v_match_method
    )
  );

  insert into public.registration_requests (
    idempotency_key,
    clinic_id,
    auth_user_id,
    request_hash,
    patient_id,
    visit_id,
    token_id,
    visit_date
  )
  values (
    p_idempotency_key,
    p_clinic_id,
    p_auth_user_id,
    p_request_hash,
    v_patient_id,
    v_visit_id,
    v_token_id,
    v_visit_date
  );

  return query
    select v_patient_id, v_visit_id, v_token_id, v_token_display, v_visit_date, false;
end;
$$;

revoke all on function public.register_patient_visit(
  uuid, text, uuid, uuid, uuid, uuid, text, public.visit_type,
  jsonb, jsonb, jsonb, jsonb, text
) from public, anon, authenticated;

grant execute on function public.register_patient_visit(
  uuid, text, uuid, uuid, uuid, uuid, text, public.visit_type,
  jsonb, jsonb, jsonb, jsonb, text
) to service_role;
