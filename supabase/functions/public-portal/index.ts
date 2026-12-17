import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createServiceClient, getCorsHeaders, jsonResponse } from "../_shared/security.ts";

/**
 * Unauthenticated single-patient scoped portal endpoint for:
 * 1. Digital Patient Check-In (`/checkin/:token`)
 * 2. Patient Post-Visit Feedback (`/feedback/:token`)
 *
 * Security guarantees:
 * - Exposes ZERO clinic patient lists, schedules, or clinical records.
 * - Requires cryptographically random 144-bit opaque token generated in Postgres.
 * - Enforces expiration, idempotency, and duplicate prevention strictly inside SQL RPCs.
 */
serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: getCorsHeaders(req) });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, req);
  }

  let body: Record<string, any> = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400, req);
  }

  const action = String(body?.action ?? "").trim();
  const token = String(body?.token ?? "").trim();
  if (!token || token.length < 12) {
    return jsonResponse({ error: "Invalid or malformed access link" }, 400, req);
  }

  const svc = createServiceClient();

  if (action === "get_checkin") {
    const { data, error } = await svc.rpc("get_digital_checkin_context", { p_token: token });
    if (error) return jsonResponse({ valid: false, error: error.message }, 400, req);
    return jsonResponse(data, data?.valid ? 200 : 404, req);
  }

  if (action === "complete_checkin") {
    const { data, error } = await svc.rpc("complete_digital_checkin", { p_token: token });
    if (error) return jsonResponse({ success: false, error: error.message }, 400, req);
    return jsonResponse(data, data?.success ? 200 : 400, req);
  }

  if (action === "get_feedback") {
    const { data, error } = await svc.rpc("get_feedback_context", { p_token: token });
    if (error) return jsonResponse({ valid: false, error: error.message }, 400, req);
    return jsonResponse(data, data?.valid ? 200 : 404, req);
  }

  if (action === "submit_feedback") {
    const rating = Number(body?.rating ?? 0);
    const comment = body?.comment ? String(body.comment).slice(0, 1200) : null;
    const { data, error } = await svc.rpc("submit_patient_feedback", {
      p_token: token,
      p_rating: rating,
      p_comment: comment,
      p_source: "LINK",
    });
    if (error) return jsonResponse({ success: false, error: error.message }, 400, req);
    return jsonResponse(data, data?.success ? 200 : 400, req);
  }

  return jsonResponse({ error: `Unsupported portal action: ${action}` }, 400, req);
});
