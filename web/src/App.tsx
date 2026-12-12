import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, ArrowRight, Check, Stethoscope } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  checkPatientMatch,
  DEMO_OTP,
  getRegistrationOptions,
  registerPatient,
  RegistrationError,
  type PatientMatchStatus,
  type RegistrationOptions,
  type RegisterPatientPayload,
  type RegistrationResult,
} from "./lib/registration";
import { isDemoMode, isSupabaseConfigured, supabase } from "./lib/supabase";

const symptoms = [
  ["headache", "Headache"],
  ["sore_throat", "Sore throat"],
  ["joint_pain", "Joint pain"],
  ["nausea", "Nausea"],
  ["fever", "Fever"],
  ["cough", "Cough"],
  ["runny_nose", "Runny nose"],
  ["chest_pain", "Chest pain"],
  ["difficulty_breathing", "Difficulty breathing"],
  ["stomach_pain", "Stomach pain"],
  ["vomiting", "Vomiting"],
  ["fatigue", "Fatigue"],
  ["dizziness", "Dizziness"],
  ["skin_irritation_rashes", "Skin irritation or rashes"],
  ["other", "Other"],
] as const;

const schema = z.object({
  doctorId: z.string().min(1, "Choose a doctor."),
  slotId: z.string().min(1, "Choose an available time."),
  phone: z.string().min(8, "Enter your mobile number with country code."),
  otp: z.string().regex(/^\d{4,8}$/, "Enter the numeric verification code."),
  visitType: z.enum(["first_visit", "follow_up", "new_problem"]),
  patient: z.object({
    full_name: z.string().max(200),
    date_of_birth: z.string(),
    gender: z.string().max(50),
    email: z.string().max(254).refine(
      (value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
      "Enter a valid email address.",
    ),
    residential_address: z.string().max(1000),
    blood_group: z.string().max(20),
    emergency_contact_number: z.string().max(30),
  }),
  visit: z.object({
    reason_for_visit: z.string().min(2, "Tell us briefly why you are visiting").max(2000),
    symptom_duration: z.string().max(100),
    symptom_severity: z.string().max(50),
    medication_taken_for_symptoms: z.string().max(1000),
  }),
  symptoms: z.array(z.string()).max(32),
  otherSymptomDetails: z.string().max(1000),
  medicalHistory: z.object({
    height: z.string(),
    weight: z.string(),
    currentMedications: z.string().max(2000),
    knownAllergies: z.string().max(2000),
    smoking: z.string().max(2000),
    alcohol: z.string().max(2000),
    physicalActivity: z.string().max(2000),
    conditions: z.string().max(2000),
    surgeries: z.string().max(2000),
  }),
  consentAccepted: z.boolean().refine(Boolean, "Consent is required."),
});

type Values = z.infer<typeof schema>;
type Stage =
  | "appointment"
  | "phone"
  | "otp"
  | "patient"
  | "visit"
  | "review"
  | "complete"
  | "blocked";

const emptyValues: Values = {
  doctorId: "",
  slotId: "",
  phone: "",
  otp: "",
  visitType: "first_visit",
  patient: {
    full_name: "",
    date_of_birth: "",
    gender: "",
    email: "",
    residential_address: "",
    blood_group: "",
    emergency_contact_number: "",
  },
  visit: {
    reason_for_visit: "",
    symptom_duration: "",
    symptom_severity: "",
    medication_taken_for_symptoms: "",
  },
  symptoms: [],
  otherSymptomDetails: "",
  medicalHistory: {
    height: "",
    weight: "",
    currentMedications: "",
    knownAllergies: "",
    smoking: "",
    alcohol: "",
    physicalActivity: "",
    conditions: "",
    surgeries: "",
  },
  consentAccepted: false,
};

function phone(value: string): string | null {
  const normalized = value.trim().replace(/[\s()-]/g, "");
  return /^\+[1-9][0-9]{7,14}$/.test(normalized) ? normalized : null;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof RegistrationError ? error.message : fallback;
}

function formatSlot(slot: { starts_at: string; ends_at: string }, timezone: string) {
  const start = new Intl.DateTimeFormat(undefined, {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: timezone,
  }).format(new Date(slot.starts_at));
  const end = new Intl.DateTimeFormat(undefined, {
    timeStyle: "short",
    timeZone: timezone,
  }).format(new Date(slot.ends_at));
  return `${start}-${end}`;
}

function medicalHistory(values: Values["medicalHistory"]) {
  const entries: RegisterPatientPayload["medical_history"] = [];
  for (const [fieldKey, value] of [
    ["height", values.height],
    ["weight", values.weight],
  ] as const) {
    if (!value.trim()) continue;
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0 || number > 1000) {
      throw new RegistrationError("invalid_medical_history");
    }
    entries.push({ category: "measurement", field_key: fieldKey, value_numeric: number });
  }

  for (const [category, fieldKey, value] of [
    ["medication", "current", values.currentMedications],
    ["allergy", "known", values.knownAllergies],
    ["lifestyle", "smoking", values.smoking],
    ["lifestyle", "alcohol", values.alcohol],
    ["lifestyle", "physical_activity", values.physicalActivity],
    ["condition", "existing", values.conditions],
    ["surgery", "previous", values.surgeries],
  ] as const) {
    if (value.trim()) {
      entries.push({ category, field_key: fieldKey, value_text: value.trim() });
    }
  }
  return entries;
}

function Field({
  label,
  error,
  required,
  children,
}: {
  label: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-neutral-800">
        <span className="mb-1.5 block">
          {label}{required && <span aria-hidden="true"> *</span>}
        </span>
        {children}
      </label>
      {error && <p className="text-sm text-neutral-700" role="alert">{error}</p>}
    </div>
  );
}

const inputClass =
  "min-h-11 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-base text-neutral-900 outline-none focus-visible:ring-2 focus-visible:ring-neutral-700 disabled:bg-neutral-100";

function App() {
  const [stage, setStage] = useState<Stage>("appointment");
  const [options, setOptions] = useState<RegistrationOptions | null>(null);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState("");
  const [requestError, setRequestError] = useState("");
  const [patientStatus, setPatientStatus] = useState<PatientMatchStatus | null>(null);
  const [verifiedPhone, setVerifiedPhone] = useState("");
  const [resendSeconds, setResendSeconds] = useState(0);
  const [result, setResult] = useState<RegistrationResult | null>(null);
  const idempotencyKey = useRef<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: emptyValues,
    mode: "onBlur",
  });
  const { register, watch, trigger, getValues, setValue, reset } = form;
  const selectedSymptoms = watch("symptoms");
  const selectedDoctor = options?.doctors.find((doctor) => doctor.id === watch("doctorId"));
  const selectedSlot = options?.slots.find((slot) => slot.id === watch("slotId"));
  const errors = form.formState.errors;

  async function loadOptions() {
    setOptionsLoading(true);
    setOptionsError("");
    try {
      setOptions(await getRegistrationOptions());
    } catch (error) {
      setOptions(null);
      setOptionsError(errorMessage(error, "Registration options are unavailable right now."));
    } finally {
      setOptionsLoading(false);
    }
  }

  async function clearPhoneSession() {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) console.error("Patient auth session cleanup failed", error.message);
  }

  useEffect(() => {
    if (isSupabaseConfigured || isDemoMode) void loadOptions();
    else setOptionsLoading(false);
  }, []);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session) void clearPhoneSession();
    });
  }, []);

  useEffect(() => {
    const subscription = watch(() => {
      idempotencyKey.current = null;
    });
    return () => subscription.unsubscribe();
  }, [watch]);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(() => setResendSeconds((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  function back() {
    setRequestError("");
    if (stage === "phone") setStage("appointment");
    else if (stage === "otp") setStage("phone");
    else if (stage === "patient") setStage("otp");
    else if (stage === "visit") setStage("patient");
    else if (stage === "review") setStage("visit");
  }

  function restart() {
    idempotencyKey.current = null;
    setResult(null);
    setPatientStatus(null);
    setRequestError("");
    reset(emptyValues);
    setStage("appointment");
    void clearPhoneSession();
  }

  async function requestOtp() {
    setRequestError("");
    if (!(await trigger("phone"))) return;
    const normalized = phone(getValues("phone"));
    if (!normalized) {
      setRequestError("Enter a valid mobile number in international format.");
      return;
    }
    if (isDemoMode) {
      setVerifiedPhone(normalized);
      setValue("otp", "");
      setResendSeconds(30);
      setStage("otp");
      return;
    }
    if (!supabase) {
      setRequestError("Connect Supabase to enable mobile verification.");
      return;
    }

    const { error } = await supabase.auth.signInWithOtp({
      phone: normalized,
      options: { shouldCreateUser: true },
    });
    if (error) {
      setRequestError(error.status === 429
        ? "Too many code requests. Wait before trying again."
        : "We could not send a verification code.");
      return;
    }
    setVerifiedPhone(normalized);
    setValue("otp", "");
    setResendSeconds(30);
    setStage("otp");
  }

  async function resendOtp() {
    if (resendSeconds > 0) return;
    setRequestError("");
    if (isDemoMode) {
      setResendSeconds(30);
      return;
    }
    if (!supabase) {
      setRequestError("Connect Supabase to enable mobile verification.");
      return;
    }
    const { error } = await supabase.auth.signInWithOtp({
      phone: verifiedPhone,
      options: { shouldCreateUser: true },
    });
    if (error) setRequestError("We could not resend the code. Try again shortly.");
    else setResendSeconds(30);
  }

  async function verifyOtp() {
    setRequestError("");
    if (!(await trigger("otp"))) return;
    if (isDemoMode) {
      if (getValues("otp") !== DEMO_OTP) {
        setRequestError("Use the demo verification code shown above.");
        return;
      }
      try {
        const status = await checkPatientMatch(verifiedPhone);
        if (status === "ambiguous_patient_match" || status === "archived_patient_review_required") {
          setPatientStatus(status);
          setStage("blocked");
          return;
        }
        setPatientStatus(status);
        setValue("visitType", status === "new_patient" ? "first_visit" : "follow_up");
        setStage("patient");
      } catch (matchError) {
        setRequestError(errorMessage(matchError, "We could not verify your number."));
      }
      return;
    }
    if (!supabase) {
      setRequestError("Connect Supabase to enable mobile verification.");
      return;
    }
    const { data, error } = await supabase.auth.verifyOtp({
      phone: verifiedPhone,
      token: getValues("otp"),
      type: "sms",
    });
    if (error || !data.user?.phone_confirmed_at) {
      setRequestError("We could not verify the code. Check it and try again.");
      return;
    }

    try {
      const status = await checkPatientMatch();
      if (status === "ambiguous_patient_match" || status === "archived_patient_review_required") {
        setPatientStatus(status);
        setStage("blocked");
        await clearPhoneSession();
        return;
      }
      setPatientStatus(status);
      setValue("visitType", status === "new_patient" ? "first_visit" : "follow_up");
      setStage("patient");
    } catch (matchError) {
      setRequestError(errorMessage(matchError, "We could not verify your number."));
    }
  }

  async function review(values: Values) {
    setRequestError("");
    const payload: RegisterPatientPayload = {
      doctor_id: values.doctorId,
      slot_id: values.slotId,
      visit_type: values.visitType,
      patient: {
        full_name: values.patient.full_name.trim() || null,
        date_of_birth: values.patient.date_of_birth || null,
        gender: values.patient.gender.trim() || null,
        email: values.patient.email.trim() || null,
        residential_address: values.patient.residential_address.trim() || null,
        blood_group: values.patient.blood_group.trim() || null,
        emergency_contact_number: values.patient.emergency_contact_number.trim() || null,
      },
      visit: {
        reason_for_visit: values.visit.reason_for_visit.trim(),
        symptom_duration: values.visit.symptom_duration.trim() || null,
        symptom_severity: values.visit.symptom_severity.trim() || null,
        medication_taken_for_symptoms: values.visit.medication_taken_for_symptoms.trim() || null,
      },
      symptoms: values.symptoms.map((code) => ({
        code,
        ...(code === "other" ? { details: values.otherSymptomDetails.trim() } : {}),
      })),
      medical_history: medicalHistory(values.medicalHistory),
      consent: { accepted: true, version: options!.consent_version },
    };

    try {
      const response = await registerPatient(
        payload,
        idempotencyKey.current ?? (idempotencyKey.current = crypto.randomUUID()),
      );
      setResult(response);
      setStage("complete");
    } catch (submitError) {
      setRequestError(errorMessage(submitError, "Registration could not be completed."));
      return;
    }
    await clearPhoneSession();
  }

  function toggleSymptom(code: string) {
    setValue(
      "symptoms",
      getValues("symptoms").includes(code)
        ? getValues("symptoms").filter((value) => value !== code)
        : [...getValues("symptoms"), code],
      { shouldDirty: true, shouldValidate: true },
    );
  }

  return (
    <main className="min-h-screen bg-neutral-50 text-neutral-950">
      <header className="border-b border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-4">
          <div className="flex size-10 items-center justify-center rounded-full border border-neutral-300">
            <Stethoscope aria-hidden="true" size={20} />
          </div>
          <div>
            <p className="font-semibold">{options?.clinic_name || "Clinic Registration"}</p>
            <p className="text-sm text-neutral-600">Patient appointment form</p>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Book a clinic visit</h1>
        <p className="mt-3 text-base leading-7 text-neutral-700">
          Choose a doctor and time, verify your mobile number, then review your visit details.
        </p>

        {isDemoMode ? (
          <div className="mt-6 space-y-1 rounded-md border border-amber-400 bg-amber-50 p-4 text-sm" role="status">
            <p className="font-semibold">Local demo mode — no Supabase connection</p>
            <p>Use fictional details only. Data stays in browser memory and is not saved or sent.</p>
            <p>Demo OTP: <code className="rounded bg-white px-1.5 py-0.5 font-semibold">{DEMO_OTP}</code></p>
            <p>Phone endings: <code>0000</code> returning patient; <code>9999</code> or <code>8888</code> staff review; anything else new patient.</p>
          </div>
        ) : !isSupabaseConfigured && (
          <div className="mt-6 rounded-md border border-neutral-300 bg-white p-4" role="status">
            <p className="font-medium">Supabase configuration is required</p>
            <p className="mt-1 text-sm text-neutral-700">
              Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to web/.env.
            </p>
          </div>
        )}
        {optionsError && (
          <div className="mt-6 flex justify-between gap-4 rounded-md border border-neutral-300 bg-white p-4" role="alert">
            <p className="text-sm">{optionsError}</p>
            <button className="shrink-0 text-sm font-semibold underline" onClick={() => void loadOptions()} type="button">Retry</button>
          </div>
        )}
        {requestError && (
          <div className="mt-6 rounded-md border border-neutral-400 bg-white p-4 text-sm" role="alert">
            {requestError}
          </div>
        )}

        {stage === "complete" && result ? (
          <section className="mt-8 rounded-lg border border-neutral-300 bg-white p-6">
            <div className="flex size-12 items-center justify-center rounded-full border border-neutral-300">
              <Check aria-hidden="true" size={24} />
            </div>
            <h2 className="mt-5 text-2xl font-semibold">Registration complete</h2>
            <p className="mt-2 text-neutral-700">Keep this token for your clinic visit.</p>
            <p className="my-6 rounded-md border border-neutral-300 px-4 py-5 text-center text-3xl font-semibold tracking-wide">{result.token}</p>
            <p className="text-sm text-neutral-700">Visit date: {result.visit_date}</p>
            <button className={buttonSecondary + " mt-7"} onClick={restart} type="button">Start another registration</button>
          </section>
        ) : stage === "blocked" ? (
          <section className="mt-8 rounded-lg border border-neutral-300 bg-white p-6">
            <h2 className="text-xl font-semibold">Please contact the clinic</h2>
            <p className="mt-3 leading-7 text-neutral-700">
              This phone number needs staff review before a new visit can be registered.
            </p>
            <button className={buttonSecondary + " mt-6"} onClick={restart} type="button">Start again</button>
          </section>
        ) : (
          <form className="mt-8 rounded-lg border border-neutral-300 bg-white p-5 sm:p-8" onSubmit={form.handleSubmit(review)} noValidate>
            {stage === "appointment" && (
              <section>
                <h2 className="text-xl font-semibold">Choose your appointment</h2>
                <p className="mt-1 text-sm text-neutral-600">
                  Times use the clinic timezone: {options?.timezone ?? "local clinic time"}.
                </p>
                <div className="mt-6 space-y-5">
                  <Field label="Doctor" required error={errors.doctorId?.message as string | undefined}>
                    <select className={inputClass} disabled={!options || optionsLoading} {...register("doctorId")}>
                      <option value="">Select a doctor</option>
                      {options?.doctors.map((doctor) => (
                        <option key={doctor.id} value={doctor.id}>{doctor.name}{doctor.specialization ? ` - ${doctor.specialization}` : ""}</option>
                      ))}
                    </select>
                  </Field>
                  {selectedDoctor && (
                    <p className="-mt-3 text-sm text-neutral-600">
                      {[selectedDoctor.qualification, selectedDoctor.specialization].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  <Field label="Available date and time" required error={errors.slotId?.message as string | undefined}>
                    <select className={inputClass} disabled={!options || optionsLoading} {...register("slotId")}>
                      <option value="">{options?.slots.length ? "Select a time" : "No available times"}</option>
                      {options?.slots.map((slot) => (
                        <option key={slot.id} value={slot.id}>{formatSlot(slot, options.timezone)}</option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Actions>
                  <button className={buttonPrimary} disabled={!options || optionsLoading} onClick={async (event) => {
                    event.preventDefault();
                    if (await trigger(["doctorId", "slotId"])) setStage("phone");
                  }} type="button">
                    Continue <ArrowRight aria-hidden="true" size={17} />
                  </button>
                </Actions>
              </section>
            )}

            {stage === "phone" && (
              <section>
                <h2 className="text-xl font-semibold">Verify your mobile number</h2>
                <p className="mt-2 text-sm text-neutral-700">We use a one-time code to confirm control of this number.</p>
                <div className="mt-6">
                  <Field label="Mobile number with country code" required error={errors.phone?.message as string | undefined}>
                    <input className={inputClass} autoComplete="tel" inputMode="tel" placeholder="+91 98765 43210" {...register("phone")} />
                  </Field>
                </div>
                <Actions back={back}>
                  <button className={buttonPrimary} onClick={() => void requestOtp()} type="button">Send verification code</button>
                </Actions>
              </section>
            )}

            {stage === "otp" && (
              <section>
                <h2 className="text-xl font-semibold">Enter your verification code</h2>
                <p className="mt-2 text-sm text-neutral-700">Code sent to <span className="font-medium">{verifiedPhone}</span>.</p>
                <div className="mt-6 max-w-xs">
                  <Field label="One-time code" required error={errors.otp?.message as string | undefined}>
                    <input className={inputClass} autoComplete="one-time-code" inputMode="numeric" maxLength={8} {...register("otp")} />
                  </Field>
                </div>
                <button className="mt-3 text-sm font-medium underline disabled:opacity-50" disabled={resendSeconds > 0} onClick={() => void resendOtp()} type="button">
                  {resendSeconds > 0 ? `Resend code in ${resendSeconds}s` : "Resend code"}
                </button>
                <Actions back={back}>
                  <button className={buttonPrimary} onClick={() => void verifyOtp()} type="button">Verify number <ArrowRight aria-hidden="true" size={17} /></button>
                </Actions>
              </section>
            )}

            {stage === "patient" && (
              <section>
                <h2 className="text-xl font-semibold">{patientStatus === "new_patient" ? "Your details" : "Returning patient"}</h2>
                {patientStatus === "new_patient" ? (
                  <div className="mt-6 grid gap-5 sm:grid-cols-2">
                    <Field label="Full name" required error={errors.patient?.full_name?.message as string | undefined}>
                      <input className={inputClass} autoComplete="name" {...register("patient.full_name")} />
                    </Field>
                    <Field label="Date of birth"><input className={inputClass} type="date" {...register("patient.date_of_birth")} /></Field>
                    <Field label="Gender"><input className={inputClass} {...register("patient.gender")} /></Field>
                    <Field label="Email" error={errors.patient?.email?.message as string | undefined}><input className={inputClass} autoComplete="email" type="email" {...register("patient.email")} /></Field>
                    <Field label="Blood group"><input className={inputClass} {...register("patient.blood_group")} /></Field>
                    <Field label="Emergency contact number"><input className={inputClass} inputMode="tel" {...register("patient.emergency_contact_number")} /></Field>
                    <div className="sm:col-span-2"><Field label="Residential address"><input className={inputClass} autoComplete="street-address" {...register("patient.residential_address")} /></Field></div>
                  </div>
                ) : (
                  <p className="mt-4 rounded-md border border-neutral-300 p-4 text-sm leading-6 text-neutral-700">
                    This verified number matches an existing patient record. Previous details are not shown or changed here.
                  </p>
                )}
                <Actions back={back}>
                  <button className={buttonPrimary} onClick={async () => {
                    setRequestError("");
                    if (patientStatus === "new_patient" && getValues("patient.full_name").trim().length < 2) {
                      setRequestError("Enter your full name.");
                      return;
                    }
                    if (patientStatus === "new_patient" && !(await trigger("patient.full_name"))) return;
                    setStage("visit");
                  }} type="button">Continue <ArrowRight aria-hidden="true" size={17} /></button>
                </Actions>
              </section>
            )}

            {stage === "visit" && (
              <section>
                <h2 className="text-xl font-semibold">Visit information</h2>
                <div className="mt-6 space-y-6">
                  {patientStatus === "returning_patient" && (
                    <Field label="Visit type" required>
                      <select className={inputClass} {...register("visitType")}><option value="follow_up">Follow-up</option><option value="new_problem">New problem</option></select>
                    </Field>
                  )}
                  <Field label="Reason for visit" required error={errors.visit?.reason_for_visit?.message as string | undefined}>
                    <textarea className="min-h-24 w-full rounded-md border border-neutral-300 px-3 py-2" {...register("visit.reason_for_visit")} />
                  </Field>
                  <fieldset>
                    <legend className="text-sm font-medium text-neutral-800">Current symptoms</legend>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {symptoms.map(([code, label]) => (
                        <label className="flex min-h-11 items-center gap-3 rounded-md border border-neutral-200 px-3 py-2 text-sm" key={code}>
                          <input checked={selectedSymptoms.includes(code)} onChange={() => toggleSymptom(code)} type="checkbox" />{label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  {selectedSymptoms.includes("other") && (
                    <Field label="Describe the other symptom" required>
                      <input className={inputClass} {...register("otherSymptomDetails")} />
                    </Field>
                  )}
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="Symptom duration"><input className={inputClass} {...register("visit.symptom_duration")} /></Field>
                    <Field label="Symptom severity">
                      <select className={inputClass} {...register("visit.symptom_severity")}><option value="">Select if known</option><option value="mild">Mild</option><option value="moderate">Moderate</option><option value="severe">Severe</option></select>
                    </Field>
                  </div>
                  <Field label="Medication already taken"><input className={inputClass} {...register("visit.medication_taken_for_symptoms")} /></Field>
                  <details className="rounded-md border border-neutral-300 p-4">
                    <summary className="cursor-pointer font-medium">Medical history and updates (optional)</summary>
                    <p className="mt-2 text-sm text-neutral-600">New entries are recorded as history; previous information is not overwritten.</p>
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      <Field label="Height (cm)"><input className={inputClass} inputMode="decimal" {...register("medicalHistory.height")} /></Field>
                      <Field label="Weight (kg)"><input className={inputClass} inputMode="decimal" {...register("medicalHistory.weight")} /></Field>
                      <Field label="Current medications"><input className={inputClass} {...register("medicalHistory.currentMedications")} /></Field>
                      <Field label="Known allergies"><input className={inputClass} {...register("medicalHistory.knownAllergies")} /></Field>
                      <Field label="Smoking"><input className={inputClass} {...register("medicalHistory.smoking")} /></Field>
                      <Field label="Alcohol consumption"><input className={inputClass} {...register("medicalHistory.alcohol")} /></Field>
                      <Field label="Physical activity"><input className={inputClass} {...register("medicalHistory.physicalActivity")} /></Field>
                      <Field label="Existing conditions"><input className={inputClass} {...register("medicalHistory.conditions")} /></Field>
                      <Field label="Previous surgeries"><input className={inputClass} {...register("medicalHistory.surgeries")} /></Field>
                    </div>
                  </details>
                </div>
                <Actions back={back}>
                  <button className={buttonPrimary} onClick={async () => {
                    setRequestError("");
                    if (!(await trigger(["visit.reason_for_visit"]))) return;
                    if (selectedSymptoms.includes("other") && !getValues("otherSymptomDetails").trim()) {
                      setRequestError("Add a short description for the other symptom.");
                      return;
                    }
                    try {
                      medicalHistory(getValues("medicalHistory"));
                    } catch (historyError) {
                      setRequestError(errorMessage(historyError, "Check the medical-history details."));
                      return;
                    }
                    setStage("review");
                  }} type="button">Review <ArrowRight aria-hidden="true" size={17} /></button>
                </Actions>
              </section>
            )}

            {stage === "review" && (
              <section>
                <h2 className="text-xl font-semibold">Review and consent</h2>
                <dl className="mt-5 grid gap-4 rounded-md border border-neutral-300 p-4 text-sm sm:grid-cols-2">
                  <div><dt className="text-neutral-600">Doctor</dt><dd className="mt-1 font-medium">{selectedDoctor?.name ?? "Not selected"}</dd></div>
                  <div><dt className="text-neutral-600">Appointment</dt><dd className="mt-1 font-medium">{selectedSlot && options ? formatSlot(selectedSlot, options.timezone) : "Not selected"}</dd></div>
                  <div><dt className="text-neutral-600">Visit type</dt><dd className="mt-1 font-medium">{getValues("visitType").replaceAll("_", " ")}</dd></div>
                  <div><dt className="text-neutral-600">Mobile</dt><dd className="mt-1 font-medium">{verifiedPhone}</dd></div>
                  {patientStatus === "new_patient" && <div><dt className="text-neutral-600">Patient</dt><dd className="mt-1 font-medium">{getValues("patient.full_name")}</dd></div>}
                  <div className="sm:col-span-2"><dt className="text-neutral-600">Reason for visit</dt><dd className="mt-1 font-medium">{getValues("visit.reason_for_visit")}</dd></div>
                </dl>
                {options?.consent_text && <div className="mt-6 rounded-md border border-neutral-300 p-4 text-sm leading-6 text-neutral-700">{options.consent_text}</div>}
                <label className="mt-5 flex items-start gap-3 text-sm leading-6">
                  <input className="mt-1 size-4" type="checkbox" {...register("consentAccepted")} />
                  <span>I have read and agree to the consent statement above.</span>
                </label>
                {errors.consentAccepted?.message && <p className="mt-2 text-sm" role="alert">{errors.consentAccepted.message}</p>}
                <Actions back={back}>
                  <button className={buttonPrimary} disabled={form.formState.isSubmitting || !options?.consent_text} type="submit">
                    {form.formState.isSubmitting ? "Submitting…" : "Submit registration"}
                  </button>
                </Actions>
              </section>
            )}
          </form>
        )}
      </div>
    </main>
  );
}

const buttonPrimary =
  "inline-flex min-h-11 items-center gap-2 rounded-md border border-neutral-800 bg-neutral-900 px-4 font-medium text-white hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50";
const buttonSecondary =
  "inline-flex min-h-11 items-center gap-2 rounded-md border border-neutral-400 px-4 font-medium hover:bg-neutral-100";

function Actions({ back, children }: { back?: () => void; children: ReactNode }) {
  return (
    <div className="mt-8 flex items-center justify-between gap-3">
      {back ? (
        <button className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 font-medium hover:bg-neutral-100" onClick={back} type="button">
          <ArrowLeft aria-hidden="true" size={17} /> Back
        </button>
      ) : <span />}
      {children}
    </div>
  );
}

export default App;
