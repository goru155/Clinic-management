import { createClient } from "npm:@supabase/supabase-js@2";

type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

type JsonObject = { [key: string]: JsonValue };

type RegistrationRequest = {
  doctorId: string;
  slotId: string;
  visitType: "first_visit" | "follow_up" | "new_problem";
  patient: JsonObject;
  visit: JsonObject;
  symptoms: JsonValue[];
  medicalHistory: JsonValue[];
  consentVersion: string;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const e164Pattern = /^\+[1-9][0-9]{7,14}$/;
const symptomLabels: Record<string, string> = {
  headache: "Headache",
  sore_throat: "Sore throat",
  joint_pain: "Joint pain",
  nausea: "Nausea",
  fever: "Fever",
  cough: "Cough",
  runny_nose: "Runny nose",
  chest_pain: "Chest pain",
  difficulty_breathing: "Difficulty breathing",
  stomach_pain: "Stomach pain",
  vomiting: "Vomiting",
  fatigue: "Fatigue",
  dizziness: "Dizziness",
  skin_irritation_rashes: "Skin irritation/rashes",
  other: "Other",
};
const historyFields: Record<string, string[]> = {
  measurement: ["height", "weight"],
  medication: ["current"],
  allergy: ["known"],
  lifestyle: ["smoking", "alcohol", "physical_activity"],
  condition: ["existing"],
  surgery: ["previous"],
};
const validationErrors: Record<string, string> = {
  invalid_consent: "invalid_consent",
  invalid_medical_history: "invalid_medical_history",
  invalid_patient_profile: "invalid_patient_profile",
  invalid_request: "invalid_request",
  invalid_symptoms: "invalid_symptoms",
  invalid_visit_details: "invalid_visit_details",
  invalid_visit_type: "invalid_visit_type",
  unverified_phone: "unverified_phone",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  allowedKeys: string[],
): boolean {
  return Object.keys(value).every((key) => allowedKeys.includes(key));
}

function optionalText(
  value: unknown,
  field: string,
  maxLength: number,
): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new Error(`invalid_${field}`);

  const trimmed = value.trim();
  if (trimmed.length > maxLength) throw new Error(`invalid_${field}`);
  return trimmed || null;
}

function requiredText(
  value: unknown,
  field: string,
  maxLength: number,
): string {
  const text = optionalText(value, field, maxLength);
  if (!text) throw new Error(`invalid_${field}`);
  return text;
}

function normalizePhone(value: string): string {
  const normalized = value.replace(/[\s()-]/g, "");
  if (!e164Pattern.test(normalized)) throw new Error("unverified_phone");
  return normalized;
}

function parseRegistration(value: unknown): RegistrationRequest {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "doctor_id",
      "slot_id",
      "visit_type",
      "patient",
      "visit",
      "symptoms",
      "medical_history",
      "consent",
    ])
  ) {
    throw new Error("invalid_request");
  }

  if (
    typeof value.doctor_id !== "string" ||
    !uuidPattern.test(value.doctor_id) ||
    typeof value.slot_id !== "string" ||
    !uuidPattern.test(value.slot_id)
  ) {
    throw new Error("invalid_request");
  }

  if (
    value.visit_type !== "first_visit" &&
    value.visit_type !== "follow_up" &&
    value.visit_type !== "new_problem"
  ) {
    throw new Error("invalid_visit_type");
  }

  if (
    !isRecord(value.patient) ||
    !hasOnlyKeys(value.patient, [
      "full_name",
      "date_of_birth",
      "gender",
      "email",
      "residential_address",
      "blood_group",
      "emergency_contact_number",
    ]) ||
    !isRecord(value.visit) ||
    !hasOnlyKeys(value.visit, [
      "reason_for_visit",
      "symptom_duration",
      "symptom_severity",
      "medication_taken_for_symptoms",
    ]) ||
    !isRecord(value.consent) ||
    !hasOnlyKeys(value.consent, ["accepted", "version"]) ||
    value.consent.accepted !== true
  ) {
    throw new Error("invalid_request");
  }

  const patient: JsonObject = {
    full_name: optionalText(value.patient.full_name, "patient_profile", 200),
    date_of_birth: optionalText(value.patient.date_of_birth, "patient_profile", 10),
    gender: optionalText(value.patient.gender, "patient_profile", 50),
    email: optionalText(value.patient.email, "patient_profile", 254),
    residential_address: optionalText(
      value.patient.residential_address,
      "patient_profile",
      1000,
    ),
    blood_group: optionalText(value.patient.blood_group, "patient_profile", 20),
    emergency_contact_number: optionalText(
      value.patient.emergency_contact_number,
      "patient_profile",
      30,
    ),
  };

  if (patient.date_of_birth !== null) {
    const date = patient.date_of_birth;
    const parsedDate =
      typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? new Date(`${date}T00:00:00.000Z`)
        : null;
    if (
      typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number(date.slice(0, 4)) < 1 ||
      !parsedDate ||
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date
    ) {
      throw new Error("invalid_patient_profile");
    }
  }

  if (
    patient.email !== null &&
    (typeof patient.email !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patient.email))
  ) {
    throw new Error("invalid_patient_profile");
  }

  const visit: JsonObject = {
    reason_for_visit: optionalText(
      value.visit.reason_for_visit,
      "visit_details",
      2000,
    ),
    symptom_duration: optionalText(
      value.visit.symptom_duration,
      "visit_details",
      100,
    ),
    symptom_severity: optionalText(
      value.visit.symptom_severity,
      "visit_details",
      50,
    ),
    medication_taken_for_symptoms: optionalText(
      value.visit.medication_taken_for_symptoms,
      "visit_details",
      1000,
    ),
  };

  const symptomsInput = value.symptoms ?? [];
  if (!Array.isArray(symptomsInput) || symptomsInput.length > 32) {
    throw new Error("invalid_symptoms");
  }

  const symptoms: JsonValue[] = symptomsInput.map((item) => {
    if (
      !isRecord(item) ||
      !hasOnlyKeys(item, ["code", "details"]) ||
      typeof item.code !== "string" ||
      !Object.prototype.hasOwnProperty.call(symptomLabels, item.code)
    ) {
      throw new Error("invalid_symptoms");
    }

    const details = optionalText(item.details, "symptoms", 1000);
    if (item.code === "other" && !details) {
      throw new Error("invalid_symptoms");
    }

    return {
      code: item.code,
      label: symptomLabels[item.code],
      details,
    };
  });

  const historyInput = value.medical_history ?? [];
  if (!Array.isArray(historyInput) || historyInput.length > 100) {
    throw new Error("invalid_medical_history");
  }

  const medicalHistory: JsonValue[] = historyInput.map((item) => {
    if (
      !isRecord(item) ||
      !hasOnlyKeys(item, [
        "category",
        "field_key",
        "value_text",
        "value_numeric",
      ]) ||
      typeof item.category !== "string" ||
      typeof item.field_key !== "string" ||
      !Object.prototype.hasOwnProperty.call(historyFields, item.category) ||
      !historyFields[item.category].includes(item.field_key)
    ) {
      throw new Error("invalid_medical_history");
    }

    const isMeasurement = item.category === "measurement";
    if (isMeasurement) {
      if (
        typeof item.value_numeric !== "number" ||
        !Number.isFinite(item.value_numeric) ||
        item.value_numeric <= 0 ||
        item.value_numeric > 1000 ||
        item.value_text !== undefined
      ) {
        throw new Error("invalid_medical_history");
      }

      return {
        category: item.category,
        field_key: item.field_key,
        value_numeric: item.value_numeric,
        value_text: null,
      };
    }

    if (item.value_numeric !== undefined) {
      throw new Error("invalid_medical_history");
    }

    return {
      category: item.category,
      field_key: item.field_key,
      value_text: requiredText(item.value_text, "medical_history", 2000),
      value_numeric: null,
    };
  });

  return {
    doctorId: value.doctor_id,
    slotId: value.slot_id,
    visitType: value.visit_type,
    patient,
    visit,
    symptoms,
    medicalHistory,
    consentVersion: requiredText(value.consent.version, "consent", 100),
  };
}

function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }

  const keys = Object.keys(value).sort();
  return `{${keys.map((key) =>
    `${JSON.stringify(key)}:${canonicalJson(value[key])}`
  ).join(",")}}`;
}

async function hmacSha256(value: string): Promise<string> {
  const secret = Deno.env.get("IDEMPOTENCY_HMAC_SECRET");
  if (!secret || secret.length < 32) throw new Error("Missing HMAC secret");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function jsonResponse(
  status: number,
  body: JsonObject,
  origin: string,
  requestId: string,
): Response {
  return new Response(JSON.stringify({ ...body, request_id: requestId }), {
    status,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers":
        "apikey, authorization, content-type, idempotency-key, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Max-Age": "86400",
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
      "Vary": "Origin",
    },
  });
}

const databaseErrors: Record<string, { status: number; error: string }> = {
  archived_patient_review_required: {
    status: 409,
    error: "staff_review_required",
  },
  ambiguous_patient_match: { status: 409, error: "ambiguous_patient_match" },
  clinic_closed: { status: 409, error: "clinic_closed" },
  clinic_unavailable: { status: 409, error: "clinic_unavailable" },
  doctor_unavailable: { status: 409, error: "doctor_unavailable" },
  idempotency_key_reused: { status: 409, error: "idempotency_key_reused" },
  invalid_medical_history: { status: 400, error: "invalid_medical_history" },
  invalid_patient_profile: { status: 400, error: "invalid_patient_profile" },
  invalid_registration: { status: 400, error: "invalid_registration" },
  invalid_symptoms: { status: 400, error: "invalid_symptoms" },
  invalid_visit_type: { status: 400, error: "invalid_visit_type" },
  registration_cutoff_passed: {
    status: 409,
    error: "registration_cutoff_passed",
  },
  slot_unavailable: { status: 409, error: "slot_unavailable" },
};

Deno.serve(async (request) => {
  const requestId = crypto.randomUUID();
  const appOrigin = Deno.env.get("APP_ORIGIN");
  const origin = request.headers.get("origin");

  if (!appOrigin || !origin || origin !== appOrigin) {
    return new Response("Forbidden", { status: 403 });
  }

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers":
          "apikey, authorization, content-type, idempotency-key, x-client-info",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin",
      },
    });
  }

  if (request.method !== "POST") {
    return jsonResponse(405, { error: "method_not_allowed" }, origin, requestId);
  }

  const authorization = request.headers.get("authorization");
  const idempotencyKey = request.headers.get("idempotency-key");
  if (
    !authorization?.startsWith("Bearer ") ||
    !idempotencyKey ||
    !uuidPattern.test(idempotencyKey)
  ) {
    return jsonResponse(400, { error: "invalid_request" }, origin, requestId);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const clinicId = Deno.env.get("CLINIC_ID");
  const consentVersion = Deno.env.get("CONSENT_VERSION");
  const idempotencyHmacSecret = Deno.env.get("IDEMPOTENCY_HMAC_SECRET");

  if (
    !supabaseUrl ||
    !anonKey ||
    !serviceRoleKey ||
    !clinicId ||
    !uuidPattern.test(clinicId) ||
    !consentVersion ||
    !idempotencyHmacSecret ||
    idempotencyHmacSecret.length < 32
  ) {
    console.error(JSON.stringify({
      event: "register_patient_misconfigured",
      requestId,
    }));
    return jsonResponse(500, { error: "service_unavailable" }, origin, requestId);
  }

  let body: unknown;
  try {
    const bodyText = await request.text();
    if (new TextEncoder().encode(bodyText).length > 65536) {
      return jsonResponse(413, { error: "request_too_large" }, origin, requestId);
    }
    body = JSON.parse(bodyText);
  } catch {
    return jsonResponse(400, { error: "invalid_json" }, origin, requestId);
  }

  let registration: RegistrationRequest;
  try {
    registration = parseRegistration(body);
  } catch (error) {
    const errorCode = error instanceof Error ? error.message : "invalid_request";
    const publicError = validationErrors[errorCode];
    if (!publicError) {
      console.error(JSON.stringify({
        event: "register_patient_validation_error",
        requestId,
        errorType: error instanceof Error ? error.name : "unknown",
      }));
      return jsonResponse(500, { error: "registration_failed" }, origin, requestId);
    }
    return jsonResponse(
      400,
      { error: publicError },
      origin,
      requestId,
    );
  }

  if (registration.consentVersion !== consentVersion) {
    return jsonResponse(400, { error: "invalid_consent" }, origin, requestId);
  }

  let userPhone: string;
  let authUserId: string;
  try {
    const authClient = createClient(supabaseUrl, anonKey, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
      global: { headers: { Authorization: authorization } },
    });
    const { data, error } = await authClient.auth.getUser();
    if (error) {
      if (error.status === 401 || error.status === 403) {
        return jsonResponse(401, { error: "verified_phone_required" }, origin, requestId);
      }
      console.error(JSON.stringify({
        event: "register_patient_auth_service_error",
        requestId,
        status: error.status ?? "unknown",
      }));
      return jsonResponse(503, { error: "service_unavailable" }, origin, requestId);
    }
    if (
      !data.user ||
      !data.user.phone ||
      !data.user.phone_confirmed_at
    ) {
      return jsonResponse(401, { error: "verified_phone_required" }, origin, requestId);
    }
    authUserId = data.user.id;
    try {
      userPhone = normalizePhone(data.user.phone);
    } catch {
      return jsonResponse(401, { error: "verified_phone_required" }, origin, requestId);
    }
  } catch (error) {
    console.error(JSON.stringify({
      event: "register_patient_auth_unexpected_error",
      requestId,
      errorType: error instanceof Error ? error.name : "unknown",
    }));
    return jsonResponse(503, { error: "service_unavailable" }, origin, requestId);
  }

  let requestHash: string;
  try {
    requestHash = await hmacSha256(canonicalJson({
      clinic_id: clinicId,
      phone: userPhone,
      doctor_id: registration.doctorId,
      slot_id: registration.slotId,
      visit_type: registration.visitType,
      patient: registration.patient,
      visit: registration.visit,
      symptoms: registration.symptoms,
      medical_history: registration.medicalHistory,
      consent_version: registration.consentVersion,
    }));
  } catch (error) {
    console.error(JSON.stringify({
      event: "register_patient_hmac_error",
      requestId,
      errorType: error instanceof Error ? error.name : "unknown",
    }));
    return jsonResponse(500, { error: "registration_failed" }, origin, requestId);
  }

  try {
    const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    });
    const { data, error } = await serviceClient.rpc("register_patient_visit", {
      p_idempotency_key: idempotencyKey.toLowerCase(),
      p_request_hash: requestHash,
      p_auth_user_id: authUserId,
      p_clinic_id: clinicId,
      p_doctor_id: registration.doctorId,
      p_slot_id: registration.slotId,
      p_verified_phone: userPhone,
      p_visit_type: registration.visitType,
      p_patient: registration.patient,
      p_visit: registration.visit,
      p_symptoms: registration.symptoms,
      p_medical_history: registration.medicalHistory,
      p_consent_version: registration.consentVersion,
    });

    if (error) {
      console.error(JSON.stringify({
        event: "register_patient_database_error",
        requestId,
        code: error.code ?? "unknown",
      }));
      const knownError = databaseErrors[error.message];
      return jsonResponse(
        knownError?.status ?? 500,
        { error: knownError?.error ?? "registration_failed" },
        origin,
        requestId,
      );
    }

    const result = Array.isArray(data) ? data[0] : data;
    if (
      !isRecord(result) ||
      typeof result.visit_id !== "string" ||
      typeof result.token_display !== "string" ||
      typeof result.visit_date !== "string" ||
      typeof result.replayed !== "boolean"
    ) {
      console.error(JSON.stringify({
        event: "register_patient_invalid_database_response",
        requestId,
      }));
      return jsonResponse(500, { error: "registration_failed" }, origin, requestId);
    }

    return jsonResponse(
      result.replayed ? 200 : 201,
      {
        visit_id: result.visit_id,
        token: result.token_display,
        visit_date: result.visit_date,
      },
      origin,
      requestId,
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "register_patient_unexpected_error",
      requestId,
      errorType: error instanceof Error ? error.name : "unknown",
    }));
    return jsonResponse(500, { error: "registration_failed" }, origin, requestId);
  }
});
