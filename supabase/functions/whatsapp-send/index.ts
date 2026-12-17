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

function sanitizeMetaError(status: number, body: any): Record<string, unknown> {
  const eObj = body?.error ?? {};
  const rawMsg = String(eObj?.message || `Meta Graph API returned HTTP ${status}`);
  const rawDetails = eObj?.error_data?.details ? String(eObj.error_data.details) : null;
  return {
    http_status: status,
    code: eObj?.code ?? null,
    error_subcode: eObj?.error_subcode ?? null,
    type: eObj?.type ?? null,
    error_user_title: eObj?.error_user_title ?? null,
    error_user_msg: eObj?.error_user_msg ?? null,
    details: rawDetails ? rawDetails.replace(/EAAP[A-Za-z0-9]+/g, "[REDACTED_TOKEN]") : null,
    fbtrace_id: eObj?.fbtrace_id ?? null,
    message: rawMsg.replace(/EAAP[A-Za-z0-9]+/g, "[REDACTED_TOKEN]"),
  };
}

async function dispatchMetaWithRetry(
  phoneNumberId: string,
  accessToken: string,
  payload: Record<string, unknown>,
  maxRetries = 2,
): Promise<{ ok: boolean; status: number; data: any; error?: string; meta_error?: Record<string, unknown> }> {
  let attempt = 0;
  let lastStatus = 500;
  let lastData: any = {};
  let lastErr = "Meta Graph API request failed";
  let lastMetaError: Record<string, unknown> | undefined;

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
      lastMetaError = sanitizeMetaError(resp.status, lastData);
      const eObj = lastData?.error ?? {};
      const detailParts = [
        String(lastMetaError.message || `Meta HTTP ${resp.status}`),
        eObj.code ? `[code ${eObj.code}${eObj.error_subcode ? `/${eObj.error_subcode}` : ""}]` : "",
        eObj.error_user_msg || eObj.error_data?.details || "",
        eObj.fbtrace_id ? `(fbtrace_id: ${eObj.fbtrace_id})` : "",
      ].filter(Boolean);
      lastErr = detailParts.join(" — ");
      if (eObj.code === 100 && String(eObj.message || "").toLowerCase().includes("authorization error")) {
        lastErr = `Meta Authorization Error (code 100${eObj.fbtrace_id ? `, fbtrace_id: ${eObj.fbtrace_id}` : ""}): System User/Token lacks asset authorization on WABA or phone number.`;
      }
      if (resp.status !== 429 && resp.status < 500) {
        return { ok: false, status: resp.status, data: lastData, error: lastErr, meta_error: lastMetaError };
      }
    } catch (err: any) {
      lastErr = err?.message || "Network timeout contacting Meta Graph API";
      lastMetaError = { http_status: 0, message: lastErr };
    }

    attempt++;
    if (attempt <= maxRetries) {
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt - 1)));
    }
  }

  return { ok: false, status: lastStatus, data: lastData, error: lastErr, meta_error: lastMetaError };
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
      const wabaId = String(config?.whatsapp_business_account_id || "").trim();
      const [debugResp, permResp, resp, profileResp, wabaPhonesResp, wabaSubsResp, wabaDetailResp] =
        await Promise.all([
          fetch(
            `https://graph.facebook.com/${META_GRAPH_VERSION}/debug_token?input_token=${encodeURIComponent(accessToken)}`,
            { headers: { Authorization: `Bearer ${accessToken}` } },
          ).catch(() => null),
          fetch(
            `https://graph.facebook.com/${META_GRAPH_VERSION}/me/permissions`,
            { headers: { Authorization: `Bearer ${accessToken}` } },
          ).catch(() => null),
          fetch(
            `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name,quality_rating,account_mode,status,code_verification_status`,
            { headers: { Authorization: `Bearer ${accessToken}` } },
          ),
          fetch(
            `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/whatsapp_business_profile?fields=about,messaging_product`,
            { headers: { Authorization: `Bearer ${accessToken}` } },
          ).catch(() => null),
          wabaId
            ? fetch(
                `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(wabaId)}/phone_numbers?fields=id,display_phone_number,verified_name,status`,
                { headers: { Authorization: `Bearer ${accessToken}` } },
              ).catch(() => null)
            : Promise.resolve(null),
          wabaId
            ? fetch(
                `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(wabaId)}/subscribed_apps`,
                { headers: { Authorization: `Bearer ${accessToken}` } },
              ).catch(() => null)
            : Promise.resolve(null),
          wabaId
            ? fetch(
                `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(wabaId)}?fields=id,name,owner_business_info,account_review_status,business_verification_status`,
                { headers: { Authorization: `Bearer ${accessToken}` } },
              ).catch(() => null)
            : Promise.resolve(null),
        ]);

      const debugJson = debugResp ? await debugResp.json().catch(() => ({})) : {};
      const debugData = debugJson?.data ?? {};
      const tokenType = String(debugData?.type || "UNKNOWN");
      const tokenAppId = debugData?.app_id ? String(debugData.app_id) : null;
      const tokenUserId = debugData?.user_id ? String(debugData.user_id) : null;
      const tokenExpiresAt = Number(debugData?.expires_at ?? 0);
      const permData = permResp ? await permResp.json().catch(() => ({})) : {};
      const meta = await resp.json().catch(() => ({}));
      const profileData = profileResp ? await profileResp.json().catch(() => ({})) : {};
      const wabaPhonesJson = wabaPhonesResp ? await wabaPhonesResp.json().catch(() => ({})) : {};
      const wabaSubsJson = wabaSubsResp ? await wabaSubsResp.json().catch(() => ({})) : {};
      const wabaDetailJson = wabaDetailResp ? await wabaDetailResp.json().catch(() => ({})) : {};

      const profileAuthorized = Boolean(profileResp?.ok);
      const phoneInWaba = Array.isArray(wabaPhonesJson?.data)
        ? wabaPhonesJson.data.some((p: any) => String(p?.id) === phoneNumberId)
        : false;
      const subscribedIds: string[] = Array.isArray(wabaSubsJson?.data)
        ? wabaSubsJson.data
            .map((el: any) => String(el?.whatsapp_business_api_data?.id ?? ""))
            .filter(Boolean)
        : [];
      const appSubscribed = Boolean(
        wabaSubsResp?.ok && ((tokenAppId && subscribedIds.includes(tokenAppId)) || subscribedIds.length > 0),
      );
      const wabaAuthorized = Boolean(!wabaId || (wabaPhonesResp?.ok && phoneInWaba && appSubscribed));
      const grantedPermissions = Array.isArray(permData?.data)
        ? permData.data
            .filter((p: any) => p?.status === "granted" && typeof p?.permission === "string")
            .map((p: any) => String(p.permission))
        : [];
      const rawErr = !resp.ok
        ? sanitizeMetaError(resp.status, meta).message
        : !profileAuthorized
        ? sanitizeMetaError(profileResp?.status ?? 400, profileData).message
        : !wabaAuthorized
        ? `WABA verification failed (phone_in_waba=${phoneInWaba}, app_subscribed=${appSubscribed})`
        : tokenType !== "SYSTEM_USER"
        ? `Connected with temporary ${tokenType} token (expires_at=${tokenExpiresAt}). Replace with a permanent System User token.`
        : `Verified System User token for ${meta?.display_phone_number ?? phoneNumberId}`;
      const statusOut = !resp.ok || !profileAuthorized || !wabaAuthorized
        ? "ERROR"
        : tokenType !== "SYSTEM_USER"
        ? "TEMP_USER_TOKEN"
        : "CONNECTED";

      return jsonResponse(
        {
          whatsapp: {
            status: statusOut,
            display_phone_number: meta?.display_phone_number ?? null,
            verified_name: meta?.verified_name ?? null,
            quality_rating: meta?.quality_rating ?? null,
            account_mode: meta?.account_mode ?? null,
            phone_status: meta?.status ?? null,
            token_type: tokenType,
            token_valid: Boolean(debugData?.is_valid),
            token_app_id: tokenAppId,
            token_app_name: debugData?.application ?? null,
            token_user_id: tokenUserId,
            token_expires_at: tokenExpiresAt,
            is_temporary_user_token: tokenType !== "SYSTEM_USER",
            owner_business_id: wabaDetailJson?.owner_business_info?.id ?? null,
            owner_business_name: wabaDetailJson?.owner_business_info?.name ?? null,
            waba_phone_linked: phoneInWaba,
            waba_app_subscribed: appSubscribed,
            subscribed_app_ids: subscribedIds,
            phone_number_id_present: Boolean(phoneNumberId),
            token_present: Boolean(accessToken),
            app_secret_configured: appSecretConfigured,
            hmac_ready: appSecretConfigured,
            messaging_asset_authorized: profileAuthorized,
            permissions_granted: grantedPermissions,
            http_status: !resp.ok ? resp.status : !profileAuthorized ? profileResp?.status : resp.status,
            error_detail: !resp.ok
              ? sanitizeMetaError(resp.status, meta)
              : !profileAuthorized
              ? sanitizeMetaError(profileResp?.status ?? 400, profileData)
              : null,
            message: rawErr,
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

  // Resolve target recipient + conversation / document entity if applicable
  let recipientE164 = normalizeE164(body?.recipient_phone ?? body?.to ?? "");
  let conversationId = body?.conversation_id ? String(body.conversation_id) : null;
  let patientId = body?.patient_id ? String(body.patient_id) : null;
  const reqPrescriptionId = body?.prescription_id ? String(body.prescription_id).trim() : null;
  const reqPaymentId = body?.payment_id ? String(body.payment_id).trim() : null;
  const reqInvoiceId = body?.invoice_id ? String(body.invoice_id).trim() : null;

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

  if (!recipientE164 && reqPrescriptionId) {
    const { data: rxPat } = await svc
      .from("prescriptions")
      .select("patient_id, patients(phone)")
      .eq("clinic_id", clinicId)
      .eq("id", reqPrescriptionId)
      .maybeSingle();
    if (!rxPat) return jsonResponse({ error: "Prescription not found in clinic" }, 404, req);
    patientId = patientId ?? String(rxPat.patient_id ?? "");
    recipientE164 = normalizeE164((rxPat as any)?.patients?.phone ?? "");
  }

  if (!recipientE164 && reqPaymentId) {
    const { data: payPat } = await svc
      .from("payments")
      .select("patient_id, patients(phone)")
      .eq("clinic_id", clinicId)
      .eq("id", reqPaymentId)
      .maybeSingle();
    if (!payPat) return jsonResponse({ error: "Payment not found in clinic" }, 404, req);
    patientId = patientId ?? String(payPat.patient_id ?? "");
    recipientE164 = normalizeE164((payPat as any)?.patients?.phone ?? "");
  }

  if (!recipientE164 && reqInvoiceId) {
    const { data: invPat } = await svc
      .from("invoices")
      .select("patient_id, patients(phone)")
      .eq("clinic_id", clinicId)
      .eq("id", reqInvoiceId)
      .maybeSingle();
    if (!invPat) return jsonResponse({ error: "Invoice not found in clinic" }, 404, req);
    patientId = patientId ?? String(invPat.patient_id ?? "");
    recipientE164 = normalizeE164((invPat as any)?.patients?.phone ?? "");
  }

  if (!recipientE164 && patientId) {
    const { data: ptRow } = await svc
      .from("patients")
      .select("phone")
      .eq("clinic_id", clinicId)
      .eq("id", patientId)
      .maybeSingle();
    recipientE164 = normalizeE164(ptRow?.phone ?? "");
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
  const isDocAction = ["send_prescription", "send_document", "send_receipt"].includes(action);
  const rawTemplateName = body?.template_name ? String(body.template_name).trim() : "";
  const defaultDocCaption =
    action === "send_prescription"
      ? "Hello, please find your signed dermatology prescription PDF attached."
      : action === "send_receipt"
      ? "Hello, please find your CLINIQ payment receipt PDF attached."
      : "Hello, please find your CLINIQ clinic document PDF attached.";
  const messageText = String(body?.message ?? body?.message_text ?? body?.body ?? "").trim() || (isDocAction ? defaultDocCaption : "");
  const useMetaTemplate = action === "send_template" || Boolean(body?.use_meta_template && rawTemplateName);
  const templateName = useMetaTemplate ? rawTemplateName : "";
  const jobTemplateLabel = rawTemplateName || String(body?.preset_name ?? "").trim() || (useMetaTemplate ? "meta_template" : isDocAction ? action : "direct_message");

  const lastInbound = contactConsent?.last_inbound_at
    ? Date.parse(String(contactConsent.last_inbound_at))
    : 0;
  const windowOpen = lastInbound > 0 && Date.now() - lastInbound <= 24 * 60 * 60 * 1000;

  if (!useMetaTemplate) {
    if (!messageText) {
      return jsonResponse({ error: "Message text or approved template_name is required" }, 400, req);
    }
    if (!windowOpen && (action === "reply_conversation" || isDocAction)) {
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

  // Optional signed document attachment lookup (private bucket only, short 900s expiry)
  // Supports Prescriptions, Consultation Summaries, Invoices, Payment Receipts, and Patient Attachments
  let documentSignedUrl: string | null = null;
  let docStoragePath: string | null = body?.storage_path ? String(body.storage_path).trim() : null;
  let docFilename = String(body?.filename ?? "CLINIQ-Document.pdf");
  const prescriptionId = reqPrescriptionId;
  const paymentId = reqPaymentId;
  const invoiceId = reqInvoiceId;

  if (isDocAction && !docStoragePath && prescriptionId) {
    const { data: rxMeta } = await svc
      .from("prescriptions")
      .select("storage_path, prescription_number, is_signed")
      .eq("id", prescriptionId)
      .eq("clinic_id", clinicId)
      .maybeSingle();
    if (!rxMeta) {
      return jsonResponse({ error: "Prescription not found in clinic" }, 404, req);
    }
    if (rxMeta.is_signed === false) {
      return jsonResponse({ error: "Prescription must be signed by a clinician before sending to patient" }, 400, req);
    }
    docStoragePath = rxMeta.storage_path ? String(rxMeta.storage_path) : null;
    docFilename = `${rxMeta.prescription_number || "Prescription"}.pdf`;
  } else if (isDocAction && !docStoragePath && paymentId) {
    const { data: payMeta } = await svc
      .from("payments")
      .select("storage_path, payment_number")
      .eq("id", paymentId)
      .eq("clinic_id", clinicId)
      .maybeSingle();
    docStoragePath = payMeta?.storage_path ? String(payMeta.storage_path) : null;
    docFilename = `${payMeta?.payment_number || "Receipt"}.pdf`;
  } else if (isDocAction && !docStoragePath && invoiceId) {
    const { data: invMeta } = await svc
      .from("invoices")
      .select("patient_id, invoice_number")
      .eq("id", invoiceId)
      .eq("clinic_id", clinicId)
      .maybeSingle();
    if (invMeta) {
      docStoragePath = `clinic/patients/${invMeta.patient_id}/reports/${invMeta.invoice_number}.pdf`;
      docFilename = `${invMeta.invoice_number}.pdf`;
    }
  }

  if (isDocAction && docStoragePath) {
    if (!docStoragePath.startsWith("clinic/") || docStoragePath.includes("..")) {
      return jsonResponse({ error: "Invalid document storage path" }, 400, req);
    }
    const { data: signed, error: signErr } = await svc.storage
      .from("cliniq-documents")
      .createSignedUrl(docStoragePath, 900);
    if (signErr || !signed?.signedUrl) {
      return jsonResponse({ error: "Document PDF has not been generated/uploaded to private storage yet. Open or generate PDF first." }, 404, req);
    }
    documentSignedUrl = signed.signedUrl;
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
          ...(Array.isArray(body?.components)
            ? { components: body.components }
            : documentSignedUrl
            ? { components: [{ type: "header", parameters: [{ type: "document", document: { link: documentSignedUrl, filename: docFilename } }] }] }
            : {}),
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
          caption: messageText || (action === "send_receipt" ? "CLINIQ Payment Receipt" : "CLINIQ Clinical Document"),
          filename: docFilename,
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

  if (prescriptionId) {
    await svc
      .from("prescriptions")
      .update({
        whatsapp_delivery_status: result.ok ? "SENT" : "FAILED",
        whatsapp_message_id: wamid,
        whatsapp_last_error: result.ok ? null : safeError,
      })
      .eq("id", prescriptionId)
      .eq("clinic_id", clinicId);
  }
  if (paymentId) {
    await svc
      .from("payments")
      .update({
        whatsapp_delivery_status: result.ok ? "SENT" : "FAILED",
        whatsapp_message_id: wamid,
        whatsapp_last_error: result.ok ? null : safeError,
      })
      .eq("id", paymentId)
      .eq("clinic_id", clinicId);
  }

  await svc.from("notification_jobs").insert({
    clinic_id: clinicId,
    patient_id: effectivePatientId,
    channel: "WHATSAPP",
    event_type:
      action === "send_prescription"
        ? "PRESCRIPTION_SENT"
        : action === "send_receipt"
        ? "RECEIPT_SENT"
        : action === "send_document"
        ? "DOCUMENT_SENT"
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

    if (action === "reply_conversation") {
      await svc
        .from("whatsapp_conversations")
        .update({
          ai_enabled: false,
          status: "HUMAN_REQUIRED",
          assigned_to: actorUserId,
          handover_reason: "STAFF_MANUAL_REPLY",
          unread_count: 0,
          last_message_preview: (messageText || `[Template: ${templateName}]`).slice(0, 200),
          last_message_at: new Date().toISOString(),
        })
        .eq("clinic_id", clinicId)
        .eq("id", conversationId);
    }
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
      {
        ok: false,
        error: safeError || "Meta Cloud API delivery failed",
        meta_error: result.meta_error || null,
        recipient: redactPhone(recipientE164),
      },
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
