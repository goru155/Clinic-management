import { createClient } from "npm:@supabase/supabase-js@2";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const e164Pattern = /^\+[1-9][0-9]{7,14}$/;
const matchStatuses = new Set([
  "new_patient",
  "returning_patient",
  "ambiguous_patient_match",
  "archived_patient_review_required",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function headers(origin: string): HeadersInit {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers":
      "apikey, authorization, content-type, x-client-info",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
    "Vary": "Origin",
  };
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  origin: string,
  requestId: string,
): Response {
  return new Response(JSON.stringify({ ...body, request_id: requestId }), {
    status,
    headers: headers(origin),
  });
}

function normalizePhone(phone: string): string {
  const normalized = phone.replace(/[\s()-]/g, "");
  if (!e164Pattern.test(normalized)) throw new Error("invalid_phone");
  return normalized;
}

Deno.serve(async (request) => {
  const requestId = crypto.randomUUID();
  const origin = request.headers.get("origin");
  const appOrigin = Deno.env.get("APP_ORIGIN");

  if (!origin || !appOrigin || origin !== appOrigin) {
    return new Response("Forbidden", { status: 403 });
  }

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: headers(origin) });
  }

  if (request.method !== "GET" && request.method !== "POST") {
    return jsonResponse(405, { error: "method_not_allowed" }, origin, requestId);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const clinicId = Deno.env.get("CLINIC_ID");
  const consentVersion = Deno.env.get("CONSENT_VERSION");
  const consentText = Deno.env.get("CONSENT_TEXT");

  if (
    !supabaseUrl ||
    !anonKey ||
    !serviceRoleKey ||
    !clinicId ||
    !uuidPattern.test(clinicId) ||
    !consentVersion ||
    !consentText
  ) {
    console.error(JSON.stringify({
      event: "registration_context_misconfigured",
      requestId,
    }));
    return jsonResponse(500, { error: "service_unavailable" }, origin, requestId);
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });

  if (request.method === "GET") {
    try {
      const { data, error } = await serviceClient.rpc(
        "get_public_registration_options",
        { p_clinic_id: clinicId },
      );

      if (error || !isRecord(data)) {
        console.error(JSON.stringify({
          event: "registration_options_unavailable",
          requestId,
          code: error?.code ?? "invalid_response",
        }));
        return jsonResponse(
          503,
          { error: "registration_options_unavailable" },
          origin,
          requestId,
        );
      }

      return jsonResponse(
        200,
        {
          ...data,
          consent_version: consentVersion,
          consent_text: consentText,
        },
        origin,
        requestId,
      );
    } catch (error) {
      console.error(JSON.stringify({
        event: "registration_options_unexpected_error",
        requestId,
        errorType: error instanceof Error ? error.name : "unknown",
      }));
      return jsonResponse(
        503,
        { error: "registration_options_unavailable" },
        origin,
        requestId,
      );
    }
  }

  let requestBody: string;
  try {
    requestBody = await request.text();
  } catch {
    return jsonResponse(400, { error: "invalid_request" }, origin, requestId);
  }
  if (new TextEncoder().encode(requestBody).length > 1024) {
    return jsonResponse(413, { error: "request_too_large" }, origin, requestId);
  }
  if (requestBody.trim()) {
    try {
      const parsedBody: unknown = JSON.parse(requestBody);
      if (!isRecord(parsedBody) || Object.keys(parsedBody).length > 0) {
        return jsonResponse(400, { error: "invalid_request" }, origin, requestId);
      }
    } catch {
      return jsonResponse(400, { error: "invalid_json" }, origin, requestId);
    }
  }

  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return jsonResponse(401, { error: "verified_phone_required" }, origin, requestId);
  }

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
        event: "registration_match_auth_error",
        requestId,
        status: error.status ?? "unknown",
      }));
      return jsonResponse(503, { error: "service_unavailable" }, origin, requestId);
    }

    if (!data.user?.phone || !data.user.phone_confirmed_at) {
      return jsonResponse(401, { error: "verified_phone_required" }, origin, requestId);
    }

    let phone: string;
    try {
      phone = normalizePhone(data.user.phone);
    } catch {
      return jsonResponse(401, { error: "verified_phone_required" }, origin, requestId);
    }

    const { data: status, error: matchError } = await serviceClient.rpc(
      "get_registration_match_status",
      {
        p_clinic_id: clinicId,
        p_verified_phone: phone,
      },
    );

    if (matchError || typeof status !== "string" || !matchStatuses.has(status)) {
      console.error(JSON.stringify({
        event: "registration_match_lookup_error",
        requestId,
        code: matchError?.code ?? "invalid_response",
      }));
      return jsonResponse(503, { error: "registration_status_unavailable" }, origin, requestId);
    }

    return jsonResponse(200, { status }, origin, requestId);
  } catch (error) {
    console.error(JSON.stringify({
      event: "registration_match_unexpected_error",
      requestId,
      errorType: error instanceof Error ? error.name : "unknown",
    }));
    return jsonResponse(503, { error: "service_unavailable" }, origin, requestId);
  }
});
