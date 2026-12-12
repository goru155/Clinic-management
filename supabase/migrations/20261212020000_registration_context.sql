create or replace function public.get_public_registration_options(
  p_clinic_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_clinic_name text;
  v_timezone text;
  v_local_now timestamp without time zone;
  v_doctors jsonb;
  v_slots jsonb;
begin
  select c.name, c.timezone
    into v_clinic_name, v_timezone
    from public.clinics as c
   where c.id = p_clinic_id
     and c.is_active = true;

  if not found then
    raise exception using errcode = 'P0001', message = 'clinic_unavailable';
  end if;

  v_local_now := timezone(v_timezone, now());

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', available_doctors.id,
        'name', available_doctors.full_name,
        'qualification', available_doctors.qualification,
        'specialization', available_doctors.specialization
      )
      order by available_doctors.full_name
    ),
    '[]'::jsonb
  )
    into v_doctors
    from (
      select d.id, d.full_name, d.qualification, d.specialization
        from public.doctors as d
       where d.clinic_id = p_clinic_id
         and d.is_active = true
    ) as available_doctors;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', available_slots.id,
        'date', available_slots.slot_date,
        'starts_at', available_slots.starts_at,
        'ends_at', available_slots.ends_at
      )
      order by available_slots.starts_at
    ),
    '[]'::jsonb
  )
    into v_slots
    from (
      select s.id, s.slot_date, s.starts_at, s.ends_at
        from public.registration_slots as s
        left join public.clinic_schedules as weekly
          on weekly.clinic_id = s.clinic_id
         and weekly.day_of_week = extract(dow from s.slot_date)::integer
        left join public.clinic_holidays as holiday
          on holiday.clinic_id = s.clinic_id
         and holiday.holiday_date = s.slot_date
       where s.clinic_id = p_clinic_id
         and s.is_open = true
         and s.slot_date >= v_local_now::date
         and s.starts_at > now()
         and timezone(v_timezone, s.starts_at)::date = s.slot_date
         and timezone(v_timezone, s.ends_at)::date = s.slot_date
         and (
           (
             holiday.id is not null
             and holiday.is_closed = false
             and timezone(v_timezone, s.starts_at)::time >= holiday.special_opens_at
             and timezone(v_timezone, s.ends_at)::time <= holiday.special_closes_at
           )
           or (
             holiday.id is null
             and weekly.id is not null
             and weekly.is_closed = false
             and timezone(v_timezone, s.starts_at)::time >= weekly.opens_at
             and timezone(v_timezone, s.ends_at)::time <= weekly.closes_at
           )
         )
         and (
           s.slot_date <> v_local_now::date
           or weekly.registration_cutoff is null
           or v_local_now::time < weekly.registration_cutoff
         )
         and (
           s.capacity is null
           or (
             select count(*)
               from public.visits as v
              where v.registration_slot_id = s.id
           ) < s.capacity
         )
    ) as available_slots;

  return jsonb_build_object(
    'clinic_name', v_clinic_name,
    'timezone', v_timezone,
    'doctors', v_doctors,
    'slots', v_slots
  );
end;
$$;

create or replace function public.get_registration_match_status(
  p_clinic_id uuid,
  p_verified_phone text
)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_patient_count bigint;
  v_has_archived_match boolean;
begin
  if p_clinic_id is null
     or p_verified_phone is null
     or p_verified_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception using errcode = 'P0001', message = 'invalid_phone';
  end if;

  perform 1
    from public.clinics as c
   where c.id = p_clinic_id
     and c.is_active = true;

  if not found then
    raise exception using errcode = 'P0001', message = 'clinic_unavailable';
  end if;

  select count(distinct p.id), coalesce(bool_or(p.archived_at is not null), false)
    into v_patient_count, v_has_archived_match
    from public.patients as p
    join public.patient_contacts as pc
      on pc.patient_id = p.id
   where p.clinic_id = p_clinic_id
     and pc.contact_type = 'mobile'
     and pc.normalized_value = p_verified_phone
     and pc.is_verified = true;

  if v_patient_count > 1 then
    return 'ambiguous_patient_match';
  elsif v_patient_count = 1 and v_has_archived_match then
    return 'archived_patient_review_required';
  elsif v_patient_count = 1 then
    return 'returning_patient';
  end if;

  return 'new_patient';
end;
$$;

revoke all on function public.get_public_registration_options(uuid)
  from public, anon, authenticated;
grant execute on function public.get_public_registration_options(uuid)
  to service_role;

revoke all on function public.get_registration_match_status(uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_registration_match_status(uuid, text)
  to service_role;
