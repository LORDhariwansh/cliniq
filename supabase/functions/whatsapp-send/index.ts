import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  authenticateStaffCaller,
  createServiceClient,
  getClinicVaultSecrets,
  getCorsHeaders,
  jsonResponse,
  normalizeE164,
  redactPhone,
  timingSafeEqualStr,
  toMetaRecipientDigits,
} from "../_shared/security.ts";

const META_GRAPH_VERSION = "v21.0";

async function dispatchMetaWithRetry(
  phoneNumberId: string,
  accessToken: string,
  payload: Record<string, unknown>,
  maxRetries = 2,
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  let attempt = 0;
  let lastStatus = 500;
  let lastData: any = {};
  let lastErr = "Meta Graph API request failed";

  while (attempt <= maxRetries) {
    try {
      const resp = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        },
      );
      lastStatus = resp.status;
      lastData = await resp.json().catch(() => ({}));
      if (resp.ok) {
        return { ok: true, status: resp.status, data: lastData };
      }
      const eObj = lastData?.error ?? {};
      const detailParts = [
        eObj.message || `Meta HTTP ${resp.status}`,
        eObj.code ? `[code ${eObj.code}${eObj.error_subcode ? `/${eObj.error_subcode}` : ""}]` : "",
        eObj.error_user_msg || eObj.error_data?.details || "",
      ].filter(Boolean);
      lastErr = detailParts.join(" — ");
      if (eObj.code === 100 && String(eObj.message || "").toLowerCase().includes("authorization error")) {
        lastErr = "Meta Authorization Error (code 100): System User/Token lacks asset permission on your WhatsApp Business Account or phone number. In Meta Business Settings -> Users -> System Users -> Assign Assets -> WhatsApp Accounts, grant Full Control and regenerate token.";
      }
      if (resp.status !== 429 && resp.status < 500) {
        return { ok: false, status: resp.status, data: lastData, error: lastErr };
      }
    } catch (err: any) {
      lastErr = err?.message || "Network timeout contacting Meta Graph API";
    }

    attempt++;
    if (attempt <= maxRetries) {
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt - 1)));
    }
  }

  return { ok: false, status: lastStatus, data: lastData, error: lastErr };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: getCorsHeaders(req) });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, req);
  }

  const svc = createServiceClient();
  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400, req);
  }

  // Authenticate caller: Clinic Staff JWT OR verified Internal Service Secret
  const internalSecret = (Deno.env.get("CLINIQ_INTERNAL_SECRET") ?? Deno.env.get("REMINDER_CRON_SECRET") ?? "").trim();
  const providedInternal = req.headers.get("x-cliniq-internal-secret") ?? "";
  const isInternalService = Boolean(
    internalSecret && providedInternal && timingSafeEqualStr(providedInternal, internalSecret),
  );

  let clinicId = "";
  let actorUserId: string | null = null;
  let senderType = "STAFF";

  if (isInternalService) {
    clinicId = String(body?.clinic_id ?? "");
    if (!clinicId) {
      return jsonResponse({ error: "clinic_id required for internal service call" }, 400, req);
    }
    senderType = "SYSTEM";
  } else {
    const authResult = await authenticateStaffCaller(req, svc, ["ADMIN", "DOCTOR", "RECEPTIONIST"]);
    if (authResult instanceof Response) return authResult;
    clinicId = authResult.clinicId;
    actorUserId = authResult.userId;
  }

  const action = String(body?.action ?? "direct");

  const [{ data: config }, vaultSecrets] = await Promise.all([
    svc
      .from("whatsapp_ai_configs")
      .select("whatsapp_enabled, whatsapp_phone_number_id, whatsapp_business_account_id, gemini_model")
      .eq("clinic_id", clinicId)
      .eq("is_deleted", false)
      .limit(1)
      .maybeSingle(),
    getClinicVaultSecrets(svc, clinicId),
  ]);

  const phoneNumberId = String(
    config?.whatsapp_phone_number_id || Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "",
  ).trim();
  const accessToken = String(
    vaultSecrets.whatsapp_access_token || Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "",
  ).trim();
  const appSecretConfigured = Boolean(
    vaultSecrets.whatsapp_app_secret || (Deno.env.get("WHATSAPP_APP_SECRET") ?? "").trim(),
  );
  const hasGemini = Boolean(
    vaultSecrets.gemini_api_key || (Deno.env.get("GEMINI_API_KEY") ?? "").trim(),
  );

  // Connection diagnostics (never returns raw secrets)
  if (action === "test_connection") {
    if (!phoneNumberId || !accessToken) {
      return jsonResponse(
        {
          whatsapp: {
            status: "NOT_CONFIGURED",
            phone_number_id_present: Boolean(phoneNumberId),
            token_present: Boolean(accessToken),
            app_secret_configured: appSecretConfigured,
            hmac_ready: appSecretConfigured,
            message: !phoneNumberId
              ? "Configure WhatsApp Phone Number ID in WhatsApp Config."
              : "Configure WHATSAPP_ACCESS_TOKEN in WhatsApp Config (stored encrypted in Supabase Vault) or Edge Function secrets.",
          },
          gemini: {
            model: config?.gemini_model ?? "gemini-2.5-flash",
            api_key_configured: hasGemini,
          },
        },
        200,
        req,
      );
    }

    try {
      const [resp, permResp, profileResp] = await Promise.all([
        fetch(
          `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name,quality_rating`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        ),
        fetch(
          `https://graph.facebook.com/${META_GRAPH_VERSION}/me/permissions`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        ).catch(() => null),
        fetch(
          `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/whatsapp_business_profile?fields=about,messaging_product`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        ).catch(() => null),
      ]);
      const meta = await resp.json().catch(() => ({}));
      const permData = permResp ? await permResp.json().catch(() => ({})) : {};
      const profileData = profileResp ? await profileResp.json().catch(() => ({})) : {};
      const profileAuthorized = Boolean(profileResp?.ok);
      const grantedPermissions = Array.isArray(permData?.data)
        ? permData.data
            .filter((p: any) => p?.status === "granted" && typeof p?.permission === "string")
            .map((p: any) => String(p.permission))
        : [];
      const rawErr = !resp.ok
        ? String(meta?.error?.message || `Meta Graph API returned HTTP ${resp.status}`)
        : !profileAuthorized
        ? `Meta Asset Permission Missing: ${profileData?.error?.message || "System User/Token not assigned to this WhatsApp Business Account"}`
        : "";
      const safeErr = rawErr.replace(/EAAP[A-Za-z0-9]+/g, "[REDACTED_TOKEN]");

      return jsonResponse(
        {
          whatsapp: {
            status: resp.ok && profileAuthorized ? "CONNECTED" : "ERROR",
            display_phone_number: meta?.display_phone_number ?? null,
            verified_name: meta?.verified_name ?? null,
            quality_rating: meta?.quality_rating ?? null,
            phone_number_id_present: Boolean(phoneNumberId),
            token_present: Boolean(accessToken),
            app_secret_configured: appSecretConfigured,
            hmac_ready: appSecretConfigured,
            messaging_asset_authorized: profileAuthorized,
            permissions_granted: grantedPermissions,
            http_status: resp.ok && !profileAuthorized ? profileResp?.status : resp.status,
            message:
              resp.ok && profileAuthorized
                ? `Verified Meta Business number ${meta?.display_phone_number ?? phoneNumberId}${appSecretConfigured ? "" : " (Warning: App Secret not configured for webhook HMAC)"}`
                : safeErr,
          },
          gemini: {
            model: config?.gemini_model ?? "gemini-2.5-flash",
            api_key_configured: hasGemini,
          },
        },
        200,
        req,
      );
    } catch (err: any) {
      return jsonResponse(
        {
          whatsapp: {
            status: "ERROR",
            phone_number_id_present: Boolean(phoneNumberId),
            token_present: Boolean(accessToken),
            app_secret_configured: appSecretConfigured,
            hmac_ready: appSecretConfigured,
            message: String(err?.message || "Connection error reaching Meta Graph API").replace(
              /EAAP[A-Za-z0-9]+/g,
              "[REDACTED_TOKEN]",
            ),
          },
          gemini: { model: config?.gemini_model ?? "gemini-2.5-flash", api_key_configured: hasGemini },
        },
        200,
        req,
      );
    }
  }

  // Announcements fan-out (respecting consent)
  if (action === "announcement") {
    const messageText = String(body?.message ?? "").trim();
    if (!messageText) {
      return jsonResponse({ error: "Announcement message is required" }, 400, req);
    }
    const { data: contacts } = await svc
      .from("whatsapp_contacts")
      .select("id, phone_number, consent_status")
      .eq("clinic_id", clinicId)
      .eq("consent_status", "OPTED_IN")
      .eq("is_deleted", false)
      .limit(100);

    let queued = 0;
    for (const c of contacts ?? []) {
      const norm = normalizeE164(c.phone_number);
      if (!norm) continue;
      await svc.from("notification_jobs").insert({
        clinic_id: clinicId,
        channel: "WHATSAPP",
        event_type: "ANNOUNCEMENT",
        recipient_phone: norm,
        template_name: String(body?.template_name ?? "clinic_announcement"),
        rendered_message: messageText,
        status: "PENDING",
      });
      queued++;
    }
    return jsonResponse({ ok: true, queued_count: queued }, 200, req);
  }

  // Resolve target recipient + conversation if applicable
  let recipientE164 = normalizeE164(body?.recipient_phone ?? body?.to ?? "");
  let conversationId = body?.conversation_id ? String(body.conversation_id) : null;
  let patientId = body?.patient_id ? String(body.patient_id) : null;

  if (conversationId && !recipientE164) {
    const { data: conv } = await svc
      .from("whatsapp_conversations")
      .select("id, contact_id, whatsapp_contacts(phone_number, patient_id, consent_status, last_inbound_at)")
      .eq("clinic_id", clinicId)
      .eq("id", conversationId)
      .maybeSingle();
    const contactRow = (conv as any)?.whatsapp_contacts;
    if (!conv || !contactRow?.phone_number) {
      return jsonResponse({ error: "Conversation not found in clinic" }, 404, req);
    }
    recipientE164 = normalizeE164(contactRow.phone_number);
    patientId = patientId ?? contactRow.patient_id ?? null;
  }

  if (!recipientE164) {
    return jsonResponse({ error: "Invalid or missing E.164 recipient phone number" }, 400, req);
  }

  // Check WhatsApp opt-out compliance before dispatching
  const { data: contactConsent } = await svc
    .from("whatsapp_contacts")
    .select("id, consent_status, last_inbound_at, patient_id")
    .eq("clinic_id", clinicId)
    .eq("phone_number", recipientE164)
    .maybeSingle();

  if (contactConsent?.consent_status === "OPTED_OUT") {
    return jsonResponse(
      { error: "Recipient has opted out (STOP) of WhatsApp communications", code: "OPTED_OUT" },
      403,
      req,
    );
  }

  const effectivePatientId = patientId ?? contactConsent?.patient_id ?? null;
  if (effectivePatientId) {
    const { data: patConsent } = await svc
      .from("patient_communication_consents")
      .select("whatsapp_opt_in")
      .eq("clinic_id", clinicId)
      .eq("patient_id", effectivePatientId)
      .eq("is_deleted", false)
      .maybeSingle();
    if (patConsent && patConsent.whatsapp_opt_in === false) {
      return jsonResponse(
        { error: "Patient communication consent has WhatsApp opt-in disabled", code: "OPTED_OUT" },
        403,
        req,
      );
    }
  }

  if (!phoneNumberId || !accessToken) {
    return jsonResponse(
      { error: "Missing Meta WhatsApp Cloud API credentials (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID)" },
      503,
      req,
    );
  }

  // Enforce 24-hour customer service window for free-form text unless using an approved template
  const rawTemplateName = body?.template_name ? String(body.template_name).trim() : "";
  const messageText = String(body?.message ?? body?.message_text ?? body?.body ?? "").trim();
  const useMetaTemplate = action === "send_template" || Boolean(body?.use_meta_template && rawTemplateName);
  const templateName = useMetaTemplate ? rawTemplateName : "";
  const jobTemplateLabel = rawTemplateName || String(body?.preset_name ?? "").trim() || (useMetaTemplate ? "meta_template" : "direct_message");

  if (!useMetaTemplate) {
    if (!messageText) {
      return jsonResponse({ error: "Message text or approved template_name is required" }, 400, req);
    }
    const lastInbound = contactConsent?.last_inbound_at
      ? Date.parse(String(contactConsent.last_inbound_at))
      : 0;
    const windowOpen = lastInbound > 0 && Date.now() - lastInbound <= 24 * 60 * 60 * 1000;
    if (!windowOpen && action === "reply_conversation") {
      return jsonResponse(
        {
          error: "24-hour WhatsApp customer service window closed. Select an approved Meta template to initiate outreach.",
          code: "WINDOW_CLOSED",
        },
        400,
        req,
      );
    }
  }

  // Optional signed prescription attachment lookup (private bucket only, short 900s expiry)
  let documentSignedUrl: string | null = null;
  if (action === "send_prescription" && body?.storage_path) {
    const storagePath = String(body.storage_path);
    if (!storagePath.startsWith("clinic/") || storagePath.includes("..")) {
      return jsonResponse({ error: "Invalid prescription storage path" }, 400, req);
    }
    const { data: signed } = await svc.storage
      .from("cliniq-documents")
      .createSignedUrl(storagePath, 900);
    documentSignedUrl = signed?.signedUrl ?? null;
  }

  const graphPayload: Record<string, unknown> = useMetaTemplate
    ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: toMetaRecipientDigits(recipientE164),
        type: "template",
        template: {
          name: templateName,
          language: { code: String(body?.template_language ?? "en_US") },
          ...(Array.isArray(body?.components) ? { components: body.components } : {}),
        },
      }
    : documentSignedUrl
    ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: toMetaRecipientDigits(recipientE164),
        type: "document",
        document: {
          link: documentSignedUrl,
          caption: messageText || "CLINIQ Prescription",
          filename: String(body?.filename ?? "CLINIQ-Prescription.pdf"),
        },
      }
    : {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: toMetaRecipientDigits(recipientE164),
        type: "text",
        text: { preview_url: false, body: messageText },
      };

  const result = await dispatchMetaWithRetry(phoneNumberId, accessToken, graphPayload);
  const wamid = result.data?.messages?.[0]?.id ?? null;
  const safeError = result.error ? String(result.error).replace(/EAAP[A-Za-z0-9]+/g, "[REDACTED_TOKEN]") : null;

  await svc.from("notification_jobs").insert({
    clinic_id: clinicId,
    patient_id: effectivePatientId,
    channel: "WHATSAPP",
    event_type:
      action === "send_prescription"
        ? "PRESCRIPTION_SENT"
        : useMetaTemplate
        ? "TEMPLATE_MESSAGE"
        : "DIRECT_MESSAGE",
    recipient_phone: recipientE164,
    template_name: jobTemplateLabel,
    rendered_message: messageText || `[Template: ${templateName}]`,
    status: result.ok ? "SENT" : "FAILED",
    provider_message_id: wamid,
    sent_at: result.ok ? new Date().toISOString() : null,
    last_error: result.ok ? null : safeError,
    retry_count: result.ok ? 0 : 1,
    max_retries: 3,
    dedup_key: `wa_send_${crypto.randomUUID()}`,
  });

  if (conversationId) {
    await svc.from("whatsapp_messages").insert({
      clinic_id: clinicId,
      conversation_id: conversationId,
      whatsapp_message_id: wamid,
      direction: "OUTBOUND",
      sender_type: senderType,
      message_type: useMetaTemplate ? "TEMPLATE" : documentSignedUrl ? "DOCUMENT" : "TEXT",
      message_content: messageText || `[Template: ${templateName}]`,
      structured_payload: { template_name: jobTemplateLabel },
      delivery_status: result.ok ? "SENT" : "FAILED",
      error_message: result.ok ? null : safeError,
    });
  }

  await svc.from("audit_logs").insert({
    clinic_id: clinicId,
    user_id: actorUserId,
    action: result.ok ? "WHATSAPP_SENT" : "WHATSAPP_SEND_FAILED",
    entity_type: "WhatsApp",
    entity_id: wamid ?? redactPhone(recipientE164),
    details: `${action} to ${redactPhone(recipientE164)} (${result.ok ? "SENT" : safeError})`,
  });

  if (!result.ok) {
    return jsonResponse(
      { ok: false, error: safeError || "Meta Cloud API delivery failed", recipient: redactPhone(recipientE164) },
      result.status >= 400 && result.status < 500 ? result.status : 502,
      req,
    );
  }

  return jsonResponse(
    {
      ok: true,
      message_id: wamid,
      recipient: redactPhone(recipientE164),
      status: "SENT",
    },
    200,
    req,
  );
});
