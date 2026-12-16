import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

export const ALLOWED_CORS_HEADERS =
  "authorization, x-client-info, apikey, content-type, x-hub-signature-256, x-cliniq-cron-secret, x-cliniq-router-secret, x-cliniq-internal-secret";

export function getCorsHeaders(req?: Request): Record<string, string> {
  const configured = (Deno.env.get("ALLOWED_ORIGINS") ?? "").trim();
  const reqOrigin = req?.headers.get("origin") ?? "";
  let allowOrigin = "*";
  if (configured && configured !== "*") {
    const allowed = configured
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    allowOrigin = reqOrigin && allowed.includes(reqOrigin) ? reqOrigin : allowed[0] ?? "null";
  }
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": ALLOWED_CORS_HEADERS,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, OPTIONS",
    "Vary": "Origin",
  };
}

export function jsonResponse(
  data: unknown,
  status = 200,
  req?: Request,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...getCorsHeaders(req),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceKey) {
    throw new Error("Supabase runtime environment variables are incomplete");
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

export async function computeHmacSha256Hex(
  payload: Uint8Array,
  secret: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, payload);
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function verifyMetaHmacSha256(
  rawBody: Uint8Array,
  signatureHeader: string | null,
  appSecret: string,
): Promise<boolean> {
  if (!signatureHeader || !appSecret || !signatureHeader.startsWith("sha256=")) {
    return false;
  }
  const provided = signatureHeader.slice(7).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(provided)) {
    return false;
  }
  const expected = await computeHmacSha256Hex(rawBody, appSecret);
  return timingSafeEqualStr(expected, provided);
}

export function normalizeE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let cleaned = String(raw).trim().replace(/[\s\-()]/g, "");
  if (!cleaned) return null;
  if (cleaned.startsWith("00")) {
    cleaned = `+${cleaned.slice(2)}`;
  }
  if (!cleaned.startsWith("+")) {
    if (/^[6-9]\d{9}$/.test(cleaned)) {
      cleaned = `+91${cleaned}`;
    } else if (/^0[6-9]\d{9}$/.test(cleaned)) {
      cleaned = `+91${cleaned.slice(1)}`;
    } else if (/^\d{10,15}$/.test(cleaned)) {
      cleaned = `+${cleaned}`;
    } else {
      return null;
    }
  }
  return /^\+[1-9]\d{7,14}$/.test(cleaned) ? cleaned : null;
}

export function toMetaRecipientDigits(e164: string): string {
  return e164.replace(/^\+/, "");
}

export function redactPhone(phone: string | null | undefined): string {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length <= 4) return "***";
  return `***${digits.slice(-4)}`;
}

export function redactPiiText(input: string): string {
  return String(input ?? "")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[EMAIL]")
    .replace(/(?:\+?\d[\d\s\-()]{7,}\d)/g, "[PHONE]");
}

export interface StaffCaller {
  authUserId: string;
  userId: string;
  clinicId: string;
  fullName: string;
  email: string;
  roles: string[];
  isSuperuser: boolean;
}

export async function authenticateStaffCaller(
  req: Request,
  svc: SupabaseClient,
  allowedRoles?: string[],
): Promise<StaffCaller | Response> {
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Missing Bearer authorization token" }, 401, req);
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return jsonResponse({ error: "Empty Bearer token" }, 401, req);
  }

  const { data: userData, error: authErr } = await svc.auth.getUser(token);
  if (authErr || !userData?.user) {
    return jsonResponse({ error: "Invalid or expired session token" }, 401, req);
  }

  const { data: profile, error: profErr } = await svc
    .from("users")
    .select(
      "id, clinic_id, full_name, email, is_active, is_superuser, is_deleted, user_roles(roles(name))",
    )
    .eq("auth_user_id", userData.user.id)
    .eq("is_deleted", false)
    .maybeSingle();

  if (profErr || !profile) {
    return jsonResponse({ error: "No active clinic staff profile found" }, 403, req);
  }
  if (!profile.is_active) {
    return jsonResponse({ error: "Staff account is deactivated" }, 403, req);
  }

  const roles: string[] = [];
  if (Array.isArray(profile.user_roles)) {
    for (const ur of profile.user_roles as any[]) {
      if (ur?.roles?.name) roles.push(String(ur.roles.name).toUpperCase());
    }
  }
  if (profile.is_superuser && !roles.includes("ADMIN")) {
    roles.push("ADMIN");
  }

  if (allowedRoles && allowedRoles.length > 0) {
    const allowedSet = new Set(allowedRoles.map((r) => r.toUpperCase()));
    const permitted = profile.is_superuser || roles.some((r) => allowedSet.has(r));
    if (!permitted) {
      return jsonResponse({ error: "Insufficient role permissions for this operation" }, 403, req);
    }
  }

  return {
    authUserId: userData.user.id,
    userId: String(profile.id),
    clinicId: String(profile.clinic_id),
    fullName: String(profile.full_name ?? "Staff"),
    email: String(profile.email ?? userData.user.email ?? ""),
    roles,
    isSuperuser: Boolean(profile.is_superuser),
  };
}

export interface ClinicVaultSecrets {
  whatsapp_access_token: string;
  whatsapp_app_secret: string;
  gemini_api_key: string;
}

/**
 * Fetches decrypted server-side secrets from Supabase Vault for a single clinic.
 * Only callable by trusted server contexts using the service-role Supabase client.
 * Never returns or logs raw secrets back to the browser.
 */
export async function getClinicVaultSecrets(
  svc: SupabaseClient,
  clinicId: string,
): Promise<ClinicVaultSecrets> {
  if (!clinicId) {
    return { whatsapp_access_token: "", whatsapp_app_secret: "", gemini_api_key: "" };
  }
  const { data, error } = await svc.rpc("get_clinic_vault_secrets", { p_clinic_id: clinicId });
  if (error || !data) {
    return { whatsapp_access_token: "", whatsapp_app_secret: "", gemini_api_key: "" };
  }
  return {
    whatsapp_access_token: String((data as any).whatsapp_access_token ?? "").trim(),
    whatsapp_app_secret: String((data as any).whatsapp_app_secret ?? "").trim(),
    gemini_api_key: String((data as any).gemini_api_key ?? "").trim(),
  };
}
