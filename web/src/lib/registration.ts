import { isDemoMode, supabase } from "./supabase";

type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type DoctorOption = {
  id: string;
  name: string;
  qualification: string | null;
  specialization: string | null;
};

export type SlotOption = {
  id: string;
  date: string;
  starts_at: string;
  ends_at: string;
};

export type RegistrationOptions = {
  clinic_name: string;
  timezone: string;
  consent_version: string;
  consent_text: string;
  doctors: DoctorOption[];
  slots: SlotOption[];
};

export type PatientMatchStatus =
  | "new_patient"
  | "returning_patient"
  | "ambiguous_patient_match"
  | "archived_patient_review_required";

export type RegistrationResult = {
  visit_id: string;
  token: string;
  visit_date: string;
};

export type RegisterPatientPayload = {
  doctor_id: string;
  slot_id: string;
  visit_type: "first_visit" | "follow_up" | "new_problem";
  patient: Record<string, Json>;
  visit: Record<string, Json>;
  symptoms: Array<Record<string, Json>>;
  medical_history: Array<Record<string, Json>>;
  consent: {
    accepted: true;
    version: string;
  };
};

export const DEMO_OTP = "123456";

const demoDoctors: DoctorOption[] = [
  {
    id: "demo-doctor-1",
    name: "Dr. Demo One",
    qualification: "Sample profile",
    specialization: "General Medicine (demo)",
  },
  {
    id: "demo-doctor-2",
    name: "Dr. Demo Two",
    qualification: "Sample profile",
    specialization: "Family Medicine (demo)",
  },
];

let demoTokenSequence = 0;
const demoRegistrations = new Map<string, RegistrationResult>();

function getDemoOptions(): RegistrationOptions {
  const firstDay = new Date();
  firstDay.setUTCHours(0, 0, 0, 0);
  firstDay.setUTCDate(firstDay.getUTCDate() + 1);
  const days = [0, 1, 2].map((offset) => {
    const date = new Date(firstDay);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  });

  return {
    clinic_name: "Example Clinic (Demo)",
    timezone: "UTC",
    consent_version: "demo-only",
    consent_text:
      "Demo only. Use fictional information. Submitting will not create a real appointment or save your details.",
    doctors: demoDoctors,
    slots: days.flatMap((date, dayIndex) =>
      [9, 10].map((hour, slotIndex) => ({
        id: `demo-slot-${dayIndex}-${slotIndex}`,
        date,
        starts_at: `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`,
        ends_at: `${date}T${String(hour).padStart(2, "0")}:30:00.000Z`,
      })),
    ),
  };
}

const publicErrors: Record<string, string> = {
  ambiguous_patient_match: "This number needs a staff review. Please contact the clinic.",
  archived_patient_review_required:
    "This number needs a staff review. Please contact the clinic.",
  clinic_closed: "The clinic is closed for that date. Choose another available time.",
  clinic_unavailable: "Online registration is not available right now.",
  doctor_unavailable: "That doctor is not available. Choose another doctor.",
  idempotency_key_reused:
    "This submission changed after it was sent. Review it and submit again.",
  invalid_consent: "Please review and accept the current consent statement.",
  invalid_medical_history: "Check the medical-history details and try again.",
  invalid_patient_profile: "Check the patient details and try again.",
  invalid_registration: "Some registration details are invalid. Review them and try again.",
  invalid_symptoms: "Check the symptom details and try again.",
  invalid_visit_type: "Choose the correct visit type and try again.",
  registration_cutoff_passed:
    "Registration for that date has closed. Choose another available time.",
  registration_options_unavailable:
    "Doctor and appointment options could not be loaded. Please try again.",
  registration_status_unavailable:
    "We could not confirm the phone match. Please try again.",
  service_unavailable: "The registration service is temporarily unavailable.",
  slot_unavailable: "That appointment time is no longer available. Choose another.",
  verified_phone_required: "Verify your mobile number before continuing.",
};

export class RegistrationError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(publicErrors[code] ?? publicErrors.service_unavailable);
    this.name = "RegistrationError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function getFunctionErrorCode(error: unknown): Promise<string> {
  if (!isRecord(error) || !(error.context instanceof Response)) {
    return "service_unavailable";
  }

  try {
    const body: unknown = await error.context.clone().json();
    if (isRecord(body) && typeof body.error === "string") {
      return body.error;
    }
  } catch {
    return "service_unavailable";
  }
  return "service_unavailable";
}

function parseRegistrationOptions(value: unknown): RegistrationOptions {
  if (
    !isRecord(value) ||
    typeof value.clinic_name !== "string" ||
    typeof value.timezone !== "string" ||
    typeof value.consent_version !== "string" ||
    typeof value.consent_text !== "string" ||
    !Array.isArray(value.doctors) ||
    !Array.isArray(value.slots)
  ) {
    throw new RegistrationError("registration_options_unavailable");
  }

  const doctors = value.doctors.filter(
    (doctor): doctor is DoctorOption =>
      isRecord(doctor) &&
      typeof doctor.id === "string" &&
      typeof doctor.name === "string" &&
      (typeof doctor.qualification === "string" ||
        doctor.qualification === null) &&
      (typeof doctor.specialization === "string" ||
        doctor.specialization === null),
  );
  const slots = value.slots.filter(
    (slot): slot is SlotOption =>
      isRecord(slot) &&
      typeof slot.id === "string" &&
      typeof slot.date === "string" &&
      typeof slot.starts_at === "string" &&
      typeof slot.ends_at === "string",
  );

  if (doctors.length !== value.doctors.length || slots.length !== value.slots.length) {
    throw new RegistrationError("registration_options_unavailable");
  }

  return {
    clinic_name: value.clinic_name,
    timezone: value.timezone,
    consent_version: value.consent_version,
    consent_text: value.consent_text,
    doctors,
    slots,
  };
}

function requireSupabase() {
  if (!supabase) throw new RegistrationError("service_unavailable");
  return supabase;
}

export async function getRegistrationOptions(): Promise<RegistrationOptions> {
  if (isDemoMode) return getDemoOptions();
  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<unknown>(
    "registration-context",
    { method: "GET" },
  );

  if (error) {
    throw new RegistrationError(await getFunctionErrorCode(error));
  }
  return parseRegistrationOptions(data);
}

export async function checkPatientMatch(phoneNumber?: string): Promise<PatientMatchStatus> {
  if (isDemoMode) {
    const digits = phoneNumber?.replace(/\D/g, "") ?? "";
    if (digits.endsWith("9999")) return "ambiguous_patient_match";
    if (digits.endsWith("8888")) return "archived_patient_review_required";
    if (digits.endsWith("0000")) return "returning_patient";
    return "new_patient";
  }

  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<unknown>(
    "registration-context",
    { method: "POST" },
  );

  if (error) {
    throw new RegistrationError(await getFunctionErrorCode(error));
  }
  if (
    !isRecord(data) ||
    data.status !== "new_patient" &&
      data.status !== "returning_patient" &&
      data.status !== "ambiguous_patient_match" &&
      data.status !== "archived_patient_review_required"
  ) {
    throw new RegistrationError("registration_status_unavailable");
  }
  return data.status;
}

export async function registerPatient(
  payload: RegisterPatientPayload,
  idempotencyKey: string,
): Promise<RegistrationResult> {
  if (isDemoMode) {
    const previousResult = demoRegistrations.get(idempotencyKey);
    if (previousResult) return previousResult;

    const slot = getDemoOptions().slots.find(
      (option) => option.id === payload.slot_id,
    );
    if (!slot) throw new RegistrationError("slot_unavailable");

    demoTokenSequence += 1;
    const result = {
      visit_id: `demo-visit-${demoTokenSequence}`,
      token: `DEMO-${slot.date.replace(/-/g, "")}-${String(demoTokenSequence).padStart(3, "0")}`,
      visit_date: slot.date,
    };
    demoRegistrations.set(idempotencyKey, result);
    return result;
  }

  const client = requireSupabase();
  const { data, error } = await client.functions.invoke<unknown>(
    "register-patient",
    {
      body: payload,
      headers: { "Idempotency-Key": idempotencyKey },
    },
  );

  if (error) {
    throw new RegistrationError(await getFunctionErrorCode(error));
  }
  if (
    !isRecord(data) ||
    typeof data.visit_id !== "string" ||
    typeof data.token !== "string" ||
    typeof data.visit_date !== "string"
  ) {
    throw new RegistrationError("service_unavailable");
  }
  return {
    visit_id: data.visit_id,
    token: data.token,
    visit_date: data.visit_date,
  };
}
