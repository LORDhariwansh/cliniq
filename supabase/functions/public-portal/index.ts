import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  createServiceClient,
  getClinicVaultSecrets,
  getCorsHeaders,
  jsonResponse,
  normalizeE164,
  redactPhone,
  toMetaRecipientDigits,
} from "../_shared/security.ts";

const META_GRAPH_VERSION = "v21.0";
const STORAGE_BUCKET = "cliniq-documents";

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return (
    "pt_" +
    Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  );
}

async function sendWhatsappText(
  svc: ReturnType<typeof createServiceClient>,
  clinicId: string,
  phone: string,
  textBody: string,
): Promise<{ sent: boolean; reason?: string }> {
  const e164 = normalizeE164(phone);
  if (!e164) return { sent: false, reason: "Invalid phone format" };

  const [{ data: waCfg }, vault] = await Promise.all([
    svc
      .from("whatsapp_ai_configs")
      .select("whatsapp_phone_number_id")
      .eq("clinic_id", clinicId)
      .eq("is_deleted", false)
      .maybeSingle(),
    getClinicVaultSecrets(svc, clinicId),
  ]);

  const phoneNumberId = String(waCfg?.whatsapp_phone_number_id ?? "").trim();
  const accessToken = vault.whatsapp_access_token;
  if (!phoneNumberId || !accessToken) {
    return { sent: false, reason: "WhatsApp Cloud API not configured for clinic" };
  }

  try {
    const resp = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: toMetaRecipientDigits(e164),
          type: "text",
          text: { preview_url: false, body: textBody },
        }),
      },
    );
    if (!resp.ok) {
      return { sent: false, reason: `Meta Graph HTTP ${resp.status}` };
    }
    return { sent: true };
  } catch (err: any) {
    return { sent: false, reason: String(err?.message || "WhatsApp send failed") };
  }
}

async function sendEmailOtp(
  toEmail: string,
  clinicName: string,
  otpCode: string,
): Promise<{ sent: boolean; reason?: string }> {
  const resendKey = String(Deno.env.get("RESEND_API_KEY") ?? "").trim();
  if (!resendKey) {
    return { sent: false, reason: "Email OTP service (RESEND_API_KEY) not configured" };
  }
  const fromEmail = String(Deno.env.get("RESEND_FROM_EMAIL") ?? "CLINIQ Clinic <noreply@cliniq.aivarsh.in>").trim();
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        subject: `${clinicName} Verification Code`,
        text: `Your ${clinicName} one-time verification code is ${otpCode}. It expires in 10 minutes. Do not share this code with anyone.`,
      }),
    });
    if (!resp.ok) return { sent: false, reason: `Resend HTTP ${resp.status}` };
    return { sent: true };
  } catch (err: any) {
    return { sent: false, reason: String(err?.message || "Email delivery failed") };
  }
}

/**
 * Unauthenticated single-patient & public self-service portal endpoint:
 * 1. Digital Patient Check-In (`/checkin/:token`)
 * 2. Patient Post-Visit Feedback (`/feedback/:token`)
 * 3. Public Online Appointment Booking (`/book`, `/book/:clinicSlug`) with WhatsApp/Email OTP
 * 4. Complete Patient Portal (`/patient/login`, `/patient/*`) via OTP-verified opaque session token
 *
 * Security guarantees:
 * - Never exposes clinic staff lists, multi-patient schedules, or raw OTP codes.
 * - Zero SMS dependencies: OTP delivery uses WhatsApp Cloud API or configured Email provider.
 * - Enforces clinic & patient scoping strictly inside service_role PostgreSQL RPCs.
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
  const svc = createServiceClient();

  // ---------------- 1. CHECK-IN & FEEDBACK (EXISTING TOKEN FLOWS) ----------------
  if (
    action === "get_checkin" ||
    action === "complete_checkin" ||
    action === "get_feedback" ||
    action === "submit_feedback"
  ) {
    const token = String(body?.token ?? "").trim();
    if (!token || token.length < 12) {
      return jsonResponse({ error: "Invalid or malformed access link" }, 400, req);
    }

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
  }

  // ---------------- 2. PUBLIC BOOKING DIRECTORY & SLOTS ----------------
  if (action === "get_booking_clinic") {
    const slug = body?.clinic_slug ? String(body.clinic_slug).trim() : null;
    const { data, error } = await svc.rpc("get_public_booking_clinic_context", { p_slug: slug });
    if (error) return jsonResponse({ valid: false, error: error.message }, 400, req);
    return jsonResponse(data, data?.valid ? 200 : 404, req);
  }

  if (action === "get_booking_slots") {
    const clinicId = String(body?.clinic_id ?? "").trim();
    const doctorId = String(body?.doctor_id ?? "").trim();
    const date = String(body?.date ?? "").trim();
    if (!clinicId || !doctorId || !date) {
      return jsonResponse({ error: "clinic_id, doctor_id, and date are required" }, 400, req);
    }
    const { data, error } = await svc.rpc("get_public_doctor_available_slots", {
      p_clinic_id: clinicId,
      p_doctor_id: doctorId,
      p_date: date,
    });
    if (error) return jsonResponse({ error: error.message }, 400, req);
    return jsonResponse(data, 200, req);
  }

  // ---------------- 3. WHATSAPP / EMAIL OTP VERIFICATION (NO SMS) ----------------
  if (action === "request_otp") {
    const clinicId = String(body?.clinic_id ?? "").trim();
    const phone = String(body?.phone ?? "").trim();
    const email = body?.email ? String(body.email).trim() : null;
    const purpose = String(body?.purpose ?? "BOOKING").toUpperCase();
    const channel = String(body?.channel ?? "WHATSAPP").toUpperCase();

    if (!clinicId || !phone) {
      return jsonResponse({ sent: false, error: "Clinic ID and mobile number are required" }, 400, req);
    }

    const { data: challenge, error } = await svc.rpc("create_patient_otp_challenge_service", {
      p_clinic_id: clinicId,
      p_phone: phone,
      p_email: email,
      p_purpose: purpose,
      p_channel: channel,
    });
    if (error || !challenge?.otp_code) {
      return jsonResponse({ sent: false, error: error?.message || "Failed to generate verification code" }, 400, req);
    }

    const { data: clinic } = await svc.from("clinics").select("name").eq("id", clinicId).maybeSingle();
    const clinicName = String(clinic?.name || "CLINIQ Clinic");
    const otpMessage = `Your ${clinicName} verification code is *${challenge.otp_code}*. Valid for 10 minutes. Never share this code.`;

    let delivered = false;
    let usedChannel = channel;
    let deliveryError = "";

    if (channel === "EMAIL" && email) {
      const emailRes = await sendEmailOtp(email, clinicName, challenge.otp_code);
      delivered = emailRes.sent;
      if (!delivered) deliveryError = emailRes.reason || "Email delivery failed";
    } else {
      const waRes = await sendWhatsappText(svc, clinicId, phone, otpMessage);
      delivered = waRes.sent;
      usedChannel = "WHATSAPP";
      if (!delivered) {
        deliveryError = waRes.reason || "WhatsApp Cloud API unavailable";
        if (email) {
          const emailRes = await sendEmailOtp(email, clinicName, challenge.otp_code);
          if (emailRes.sent) {
            delivered = true;
            usedChannel = "EMAIL";
            deliveryError = "";
          }
        }
      }
    }

    console.info(
      `[public-portal] OTP requested clinic=${clinicId} phone=${redactPhone(phone)} purpose=${purpose} channel=${usedChannel} delivered=${delivered}`,
    );

    if (!delivered) {
      return jsonResponse(
        {
          sent: false,
          delivery_status: "DELIVERY_CHANNEL_UNCONFIGURED",
          channel: usedChannel,
          expires_at: challenge.expires_at,
          error:
            deliveryError ||
            "WhatsApp Business / Email OTP delivery is not configured for this clinic. Please contact reception.",
        },
        503,
        req,
      );
    }

    return jsonResponse(
      {
        sent: true,
        delivery_status: `SENT_${usedChannel}`,
        channel: usedChannel,
        expires_at: challenge.expires_at,
      },
      200,
      req,
    );
  }

  // ---------------- 4. PUBLIC BOOKING CONFIRMATION, RESCHEDULE & CANCEL ----------------
  if (action === "create_public_booking") {
    const clinicId = String(body?.clinic_id ?? "").trim();
    const phone = String(body?.phone ?? "").trim();
    const otpCode = String(body?.otp_code ?? "").trim();
    const sessionToken = String(body?.session_token ?? "").trim();

    if (!clinicId || !phone) {
      return jsonResponse({ success: false, error: "clinic_id and phone are required" }, 400, req);
    }

    if (sessionToken) {
      const sessHash = await sha256Hex(sessionToken);
      const { data: ws } = await svc.rpc("get_patient_portal_workspace_service", {
        p_session_token_hash: sessHash,
      });
      if (!ws?.valid) {
        return jsonResponse({ success: false, error: "Invalid or expired patient session" }, 401, req);
      }
    } else {
      const { error: otpErr } = await svc.rpc("verify_patient_otp_service", {
        p_clinic_id: clinicId,
        p_phone: phone,
        p_otp_code: otpCode,
        p_purpose: "BOOKING",
        p_session_token_hash: null,
        p_full_name: body?.full_name || null,
        p_email: body?.email || null,
        p_gender: body?.gender || "Other",
        p_age: body?.age ? Number(body.age) : null,
      });
      if (otpErr) {
        return jsonResponse({ success: false, error: otpErr.message }, 400, req);
      }
    }

    const { data: booking, error: bookErr } = await svc.rpc("book_public_appointment_atomic", {
      p_clinic_id: clinicId,
      p_payload: body,
    });
    if (bookErr) {
      return jsonResponse({ success: false, error: bookErr.message }, 400, req);
    }

    // Best-effort WhatsApp confirmation with self-service link
    const appOrigin = String(body?.app_origin ?? "").replace(/\/+$/, "");
    const manageUrl = appOrigin && booking?.booking_token ? `${appOrigin}/book?manage=${booking.booking_token}` : "";
    const confirmMsg = `Appointment Confirmed (${booking.appointment_number}) with ${booking.doctor_name} on ${booking.appointment_date} at ${booking.start_time}.${
      manageUrl ? ` Manage / Reschedule: ${manageUrl}` : ""
    }`;
    void sendWhatsappText(svc, clinicId, phone, confirmMsg);

    return jsonResponse({ success: true, booking }, 200, req);
  }

  if (action === "manage_public_booking") {
    const bookingToken = String(body?.booking_token ?? "").trim();
    const actionType = String(body?.action_type ?? "VIEW").toUpperCase();
    const { data, error } = await svc.rpc("manage_public_booking_atomic", {
      p_token: bookingToken,
      p_action: actionType,
      p_payload: body?.payload ?? {},
    });
    if (error) return jsonResponse({ valid: false, error: error.message }, 400, req);
    return jsonResponse(data, data?.valid ? 200 : 404, req);
  }

  // ---------------- 5. PATIENT PORTAL AUTH & WORKSPACE ----------------
  if (action === "verify_portal_login") {
    const clinicId = String(body?.clinic_id ?? "").trim();
    const phone = String(body?.phone ?? "").trim();
    const otpCode = String(body?.otp_code ?? "").trim();
    if (!clinicId || !phone || !otpCode) {
      return jsonResponse({ valid: false, error: "clinic_id, phone, and otp_code are required" }, 400, req);
    }

    const rawSessionToken = generateSessionToken();
    const sessionHash = await sha256Hex(rawSessionToken);

    const { data, error } = await svc.rpc("verify_patient_otp_service", {
      p_clinic_id: clinicId,
      p_phone: phone,
      p_otp_code: otpCode,
      p_purpose: "PORTAL_LOGIN",
      p_session_token_hash: sessionHash,
      p_full_name: body?.full_name || null,
      p_email: body?.email || null,
      p_gender: body?.gender || "Other",
      p_age: body?.age ? Number(body.age) : null,
    });
    if (error) return jsonResponse({ valid: false, error: error.message }, 400, req);
    if (!data?.patient_found) {
      return jsonResponse(
        {
          valid: false,
          needs_registration: true,
          error: "No patient profile matches this number yet. Enter your full name to register.",
        },
        404,
        req,
      );
    }

    return jsonResponse(
      {
        valid: true,
        session_token: rawSessionToken,
        patient: data.patient,
      },
      200,
      req,
    );
  }

  if (action === "portal_get_workspace") {
    const sessionToken = String(body?.session_token ?? "").trim();
    if (!sessionToken) return jsonResponse({ valid: false, error: "Missing session token" }, 401, req);
    const sessionHash = await sha256Hex(sessionToken);
    const [{ data, error }, { data: teleSessions }] = await Promise.all([
      svc.rpc("get_patient_portal_workspace_service", { p_session_token_hash: sessionHash }),
      svc.rpc("get_patient_portal_telemedicine_service", { p_session_token_hash: sessionHash }),
    ]);
    if (error) return jsonResponse({ valid: false, error: error.message }, 400, req);
    return jsonResponse(
      data?.valid ? { ...data, telemedicine_sessions: Array.isArray(teleSessions) ? teleSessions : [] } : data,
      data?.valid ? 200 : 401,
      req,
    );
  }

  if (action === "portal_update_profile_consent") {
    const sessionToken = String(body?.session_token ?? "").trim();
    if (!sessionToken) return jsonResponse({ success: false, error: "Missing session token" }, 401, req);
    const sessionHash = await sha256Hex(sessionToken);
    const { data, error } = await svc.rpc("update_patient_portal_profile_and_consent_service", {
      p_session_token_hash: sessionHash,
      p_payload: body?.payload ?? {},
    });
    if (error) return jsonResponse({ success: false, error: error.message }, 400, req);
    return jsonResponse(data, 200, req);
  }

  if (action === "portal_book_followup") {
    const sessionToken = String(body?.session_token ?? "").trim();
    if (!sessionToken) return jsonResponse({ success: false, error: "Missing session token" }, 401, req);
    const sessionHash = await sha256Hex(sessionToken);
    const { data: ws, error: wsErr } = await svc.rpc("get_patient_portal_workspace_service", {
      p_session_token_hash: sessionHash,
    });
    if (wsErr || !ws?.valid || !ws?.patient?.phone) {
      return jsonResponse({ success: false, error: "Invalid or expired patient session" }, 401, req);
    }

    const { data: booking, error: bookErr } = await svc.rpc("book_public_appointment_atomic", {
      p_clinic_id: ws.clinic.id,
      p_payload: {
        ...(body?.payload ?? {}),
        phone: ws.patient.phone,
        full_name: ws.patient.full_name,
        email: ws.patient.email,
      },
    });
    if (bookErr) return jsonResponse({ success: false, error: bookErr.message }, 400, req);
    return jsonResponse({ success: true, booking }, 200, req);
  }

  if (action === "portal_get_attachment_url") {
    const sessionToken = String(body?.session_token ?? "").trim();
    const attachmentId = String(body?.attachment_id ?? "").trim();
    if (!sessionToken || !attachmentId) {
      return jsonResponse({ error: "session_token and attachment_id are required" }, 400, req);
    }
    const sessionHash = await sha256Hex(sessionToken);
    const { data: ws } = await svc.rpc("get_patient_portal_workspace_service", {
      p_session_token_hash: sessionHash,
    });
    if (!ws?.valid || !ws?.patient?.id) {
      return jsonResponse({ error: "Unauthorized session" }, 401, req);
    }

    const { data: att, error: attErr } = await svc
      .from("patient_attachments")
      .select("storage_path, file_path, file_name")
      .eq("id", attachmentId)
      .eq("clinic_id", ws.clinic.id)
      .eq("patient_id", ws.patient.id)
      .eq("is_deleted", false)
      .single();

    if (attErr || !att) {
      return jsonResponse({ error: "Document not found for your patient profile" }, 404, req);
    }
    const key = att.storage_path || att.file_path;
    const { data: signed, error: signErr } = await svc.storage.from(STORAGE_BUCKET).createSignedUrl(key, 120);
    if (signErr || !signed?.signedUrl) {
      return jsonResponse({ error: signErr?.message || "Unable to generate download link" }, 400, req);
    }
    return jsonResponse({ signed_url: signed.signedUrl, file_name: att.file_name }, 200, req);
  }

  if (action === "get_telemedicine_join") {
    const joinToken = String(body?.join_token ?? "").trim();
    if (!joinToken) return jsonResponse({ valid: false, error: "Missing join_token" }, 400, req);
    const tokenHash = await sha256Hex(joinToken);
    const { data, error } = await svc.rpc("get_telemedicine_join_context_service", {
      p_token_hash: tokenHash,
    });
    if (error) return jsonResponse({ valid: false, error: error.message }, 400, req);
    return jsonResponse(data, data?.valid ? 200 : 404, req);
  }

  if (action === "submit_telemedicine_consent") {
    const joinToken = String(body?.join_token ?? "").trim();
    const consented = body?.consent === true;
    if (!joinToken) return jsonResponse({ valid: false, error: "Missing join_token" }, 400, req);
    const tokenHash = await sha256Hex(joinToken);
    const { data, error } = await svc.rpc("record_telemedicine_patient_consent_service", {
      p_token_hash: tokenHash,
      p_consent: consented,
      p_notes: body?.notes ?? null,
    });
    if (error) return jsonResponse({ valid: false, error: error.message }, 400, req);
    return jsonResponse(data, data?.valid ? 200 : 400, req);
  }

  if (action === "portal_prepare_telemedicine_join") {
    const sessionToken = String(body?.session_token ?? "").trim();
    const teleId = String(body?.telemedicine_session_id ?? "").trim();
    if (!sessionToken || !teleId) {
      return jsonResponse({ valid: false, error: "session_token and telemedicine_session_id required" }, 400, req);
    }
    const sessionHash = await sha256Hex(sessionToken);
    const { data, error } = await svc.rpc("prepare_portal_telemedicine_join_service", {
      p_session_token_hash: sessionHash,
      p_telemedicine_session_id: teleId,
    });
    if (error) return jsonResponse({ valid: false, error: error.message }, 400, req);
    return jsonResponse(data, data?.valid ? 200 : 400, req);
  }

  if (action === "portal_logout") {
    const sessionToken = String(body?.session_token ?? "").trim();
    if (sessionToken) {
      const sessionHash = await sha256Hex(sessionToken);
      await svc
        .from("patient_portal_sessions")
        .update({ revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("token_hash", sessionHash);
    }
    return jsonResponse({ success: true }, 200, req);
  }

  return jsonResponse({ error: `Unsupported portal action: ${action}` }, 400, req);
});
