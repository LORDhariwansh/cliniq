import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  type ClinicVaultSecrets,
  createServiceClient,
  getClinicVaultSecrets,
  getCorsHeaders,
  jsonResponse,
  normalizeE164,
  redactPhone,
  timingSafeEqualStr,
  toMetaRecipientDigits,
  verifyMetaHmacSha256,
} from "../_shared/security.ts";

const MAX_WEBHOOK_BYTES = 262_144; // 256 KB
const META_GRAPH_VERSION = "v21.0";

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCELWA", "OPTOUT", "OPT OUT"]);
const START_WORDS = new Set(["START", "UNSTOP", "SUBSCRIBE", "OPTIN", "OPT IN"]);
const EMERGENCY_RE =
  /\b(chest pain|difficulty breathing|can't breathe|cannot breathe|severe bleeding|unconscious|fainted|anaphylaxis|swelling of throat|suicide|emergency)\b/i;
const HANDOVER_RE =
  /\b(human|agent|receptionist|talk to staff|operator|manager|doctor se baat|complaint|real person)\b/i;

function extractInboundText(msg: any): string {
  if (msg?.type === "text") return String(msg.text?.body ?? "").trim();
  if (msg?.type === "button") return String(msg.button?.text ?? msg.button?.payload ?? "").trim();
  if (msg?.type === "interactive") {
    return String(
      msg.interactive?.button_reply?.title ??
        msg.interactive?.list_reply?.title ??
        msg.interactive?.button_reply?.id ??
        msg.interactive?.list_reply?.id ??
        "",
    ).trim();
  }
  if (msg?.type === "image") return String(msg.image?.caption ?? "[Image attachment]").trim();
  if (msg?.type === "document") return String(msg.document?.caption ?? msg.document?.filename ?? "[Document]").trim();
  return `[${String(msg?.type ?? "message")}]`;
}

const SAFE_WA_CONFIG_COLUMNS =
  "id, clinic_id, ai_enabled, gemini_model, system_instructions, supported_languages, temperature, max_history_turns, auto_handover_on_unknown, unknown_threshold, whatsapp_enabled, whatsapp_phone_number_id, whatsapp_business_account_id, whatsapp_verify_token";

async function resolveClinicConfigByWebhookMetadata(
  svc: ReturnType<typeof createServiceClient>,
  phoneNumberId?: string,
  wabaId?: string,
) {
  if (phoneNumberId) {
    const { data, error } = await svc
      .from("whatsapp_ai_configs")
      .select(SAFE_WA_CONFIG_COLUMNS)
      .eq("whatsapp_phone_number_id", phoneNumberId)
      .eq("is_deleted", false)
      .limit(1)
      .maybeSingle();
    if (error) console.error("[whatsapp-webhook] config phone lookup error:", error.message);
    if (data) return data;
  }
  if (wabaId) {
    const { data, error } = await svc
      .from("whatsapp_ai_configs")
      .select(SAFE_WA_CONFIG_COLUMNS)
      .eq("whatsapp_business_account_id", wabaId)
      .eq("is_deleted", false)
      .limit(1)
      .maybeSingle();
    if (error) console.error("[whatsapp-webhook] config waba lookup error:", error.message);
    if (data) return data;
  }
  // Only fall back when the project hosts a single clinic configuration cleanly
  const { data: rows, error: fallbackErr } = await svc
    .from("whatsapp_ai_configs")
    .select(SAFE_WA_CONFIG_COLUMNS)
    .eq("is_deleted", false)
    .limit(2);
  if (fallbackErr) console.error("[whatsapp-webhook] config fallback lookup error:", fallbackErr.message);
  if (rows && rows.length === 1) {
    return rows[0];
  }
  return null;
}

async function generateDeterministicOrGeminiReply(
  svc: ReturnType<typeof createServiceClient>,
  clinicId: string,
  config: any,
  userText: string,
  vaultGeminiKey = "",
): Promise<{ reply: string; intent: string; handover: boolean }> {
  const [{ data: clinic }, { data: settings }, { data: doctors }, { data: faqs }] = await Promise.all([
    svc.from("clinics").select("name, phone, address, city, state").eq("id", clinicId).maybeSingle(),
    svc
      .from("clinic_settings")
      .select(
        "currency_symbol, default_consultation_fee, working_hours, weekly_holidays, google_maps_url, emergency_contact, emergency_instructions, parking_info, payment_methods, departments",
      )
      .eq("clinic_id", clinicId)
      .eq("is_deleted", false)
      .maybeSingle(),
    svc
      .from("doctors")
      .select("full_name, specialization, department, consultation_fee")
      .eq("clinic_id", clinicId)
      .eq("is_active", true)
      .eq("is_deleted", false),
    svc
      .from("whatsapp_faqs")
      .select("question, answer, category")
      .eq("clinic_id", clinicId)
      .eq("is_active", true)
      .eq("is_deleted", false)
      .limit(20),
  ]);

  const clinicName = clinic?.name ?? "CLINIQ Dermatology Clinic";
  if (EMERGENCY_RE.test(userText)) {
    const emgContact = settings?.emergency_contact || clinic?.phone || "nearest hospital emergency";
    const emgInstr =
      settings?.emergency_instructions ||
      "If this is a medical emergency, please visit the nearest hospital emergency department immediately or call emergency services.";
    return {
      reply: `IMPORTANT: ${emgInstr}\nEmergency Contact (${clinicName}): ${emgContact}. Our reception team has also been alerted.`,
      intent: "EMERGENCY",
      handover: true,
    };
  }

  if (HANDOVER_RE.test(userText)) {
    return {
      reply: `Sure — I am connecting you with our reception team at ${clinicName}. A staff member will reply to you here shortly.${clinic?.phone ? ` Urgent desk line: ${clinic.phone}` : ""}`,
      intent: "HUMAN_HANDOVER",
      handover: true,
    };
  }

  const lower = userText.toLowerCase();
  const safeDoctors = (doctors ?? []).map((d: any) => ({
    name: d.full_name,
    specialization: d.specialization,
    department: d.department,
    fee: d.consultation_fee,
  }));

  const geminiKey = (vaultGeminiKey || Deno.env.get("GEMINI_API_KEY") || "").trim();
  if (geminiKey && config?.ai_enabled !== false) {
    const candidateModels = Array.from(
      new Set([config?.gemini_model || "gemini-2.5-flash", "gemini-2.5-flash", "gemini-2.0-flash"]),
    );
    // Strictly non-PHI context: public clinic details, doctors, and FAQs ONLY.
    const systemPrompt = [
      `You are the polite automated clinic receptionist for "${clinicName}".`,
      `Supported languages: English, Hindi, Hinglish (reply in the patient's language).`,
      `Rules:`,
      `1. NEVER diagnose, prescribe medicines, or offer medical treatment advice.`,
      `2. Use ONLY the verified clinic details below; never invent fees, hours, or doctor names.`,
      `3. Keep answers under 450 characters, clear, and polite.`,
      `4. Offer options: Book appointment, Doctor availability, Fees, Timings, Location, or Talk to receptionist.`,
      `Clinic Info: Address=${clinic?.address ?? ""}, ${clinic?.city ?? ""}, Phone=${clinic?.phone ?? ""}, Fee=${settings?.currency_symbol ?? "₹"}${settings?.default_consultation_fee ?? 600}, Hours=${JSON.stringify(settings?.working_hours ?? {})}, Maps=${settings?.google_maps_url ?? "N/A"}, Parking=${settings?.parking_info ?? "Available"}.`,
      `Doctors: ${JSON.stringify(safeDoctors)}`,
      `FAQs: ${JSON.stringify(faqs ?? [])}`,
      config?.system_instructions ? `Custom Instructions: ${config.system_instructions}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    for (const model of candidateModels) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 9000);
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: "user", parts: [{ text: userText.slice(0, 600) }] }],
              generationConfig: {
                temperature: Number(config?.temperature ?? 0.3),
                maxOutputTokens: 320,
              },
            }),
            signal: controller.signal,
          },
        );
        clearTimeout(timeoutId);

        if (resp.ok) {
          const data = await resp.json();
          const aiText = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (aiText) {
            return { reply: aiText, intent: "AI_REPLY", handover: false };
          }
        } else {
          console.warn(`[whatsapp-webhook] Gemini model=${model} HTTP ${resp.status}`);
        }
      } catch {
        console.warn(`[whatsapp-webhook] Gemini model=${model} request failed`);
      }
    }
  }

  // Deterministic non-AI fallback using real CMS data
  if (lower.includes("fee") || lower.includes("price") || lower.includes("cost") || lower.includes("charges")) {
    const sym = settings?.currency_symbol ?? "₹";
    const docList = safeDoctors.map((d) => `• ${d.name} (${d.specialization}): ${sym}${d.fee}`).join("\n");
    return {
      reply: `Consultation fees at ${clinicName} start at ${sym}${settings?.default_consultation_fee ?? 600}.\n${docList || ""}\nReply "Book" to schedule an appointment or "Human" for reception.`,
      intent: "FEES",
      handover: false,
    };
  }
  if (lower.includes("address") || lower.includes("location") || lower.includes("where") || lower.includes("map")) {
    return {
      reply: `${clinicName} is located at ${clinic?.address ?? "our clinic center"}, ${clinic?.city ?? ""}.${settings?.google_maps_url ? ` Maps: ${settings.google_maps_url}` : ""}`,
      intent: "LOCATION",
      handover: false,
    };
  }
  if (lower.includes("time") || lower.includes("hour") || lower.includes("open") || lower.includes("timing")) {
    return {
      reply: `${clinicName} hours: Monday–Saturday (by doctor schedule). Phone: ${clinic?.phone ?? "clinic desk"}. Reply with a preferred date to check slots or say "Human" for reception.`,
      intent: "TIMINGS",
      handover: false,
    };
  }
  if (lower.includes("book") || lower.includes("appointment") || lower.includes("slot")) {
    const docNames = safeDoctors.map((d) => d.name).join(", ") || "our dermatologist";
    return {
      reply: `We would be happy to book your visit at ${clinicName} with ${docNames}. Reply with your preferred doctor and date (or reply "Human" and reception will confirm your slot immediately).`,
      intent: "BOOKING",
      handover: false,
    };
  }
  return {
    reply: `Hello! Welcome to ${clinicName}.\nPlease reply with a number or question:\n1. Book appointment\n2. Available doctors & fees\n3. Clinic timings & address\n4. Talk to receptionist\n(Reply STOP anytime to opt out.)`,
    intent: "WELCOME",
    handover: false,
  };
}

async function sendMetaTextMessage(
  phoneNumberId: string,
  accessToken: string,
  toE164: string,
  body: string,
): Promise<{ ok: boolean; wamid?: string; error?: string }> {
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
          to: toMetaRecipientDigits(toE164),
          type: "text",
          text: { preview_url: false, body },
        }),
      },
    );
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const eObj = json?.error ?? {};
      const detail = [
        eObj.message || `Meta HTTP ${resp.status}`,
        eObj.code ? `[code ${eObj.code}${eObj.error_subcode ? `/${eObj.error_subcode}` : ""}]` : "",
        eObj.error_user_msg || eObj.error_data?.details || "",
      ].filter(Boolean).join(" — ");
      return { ok: false, error: detail };
    }
    return { ok: true, wamid: json?.messages?.[0]?.id };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Network error sending Meta WhatsApp message" };
  }
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: getCorsHeaders(req) });
  }

  const svc = createServiceClient();

  // 1. Meta Webhook Verification Challenge (GET)
  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token") ?? "";
    const challenge = url.searchParams.get("hub.challenge") ?? "";

    if (mode !== "subscribe" || !token || !challenge) {
      return new Response("Invalid webhook verification request", { status: 400 });
    }

    const envVerify = (Deno.env.get("WHATSAPP_VERIFY_TOKEN") ?? "").trim();
    let verified = Boolean(envVerify && timingSafeEqualStr(token, envVerify));

    if (!verified) {
      const { data: cfg } = await svc
        .from("whatsapp_ai_configs")
        .select("id")
        .eq("whatsapp_verify_token", token)
        .eq("is_deleted", false)
        .limit(1)
        .maybeSingle();
      verified = Boolean(cfg);
    }

    if (!verified) {
      return new Response("Forbidden: verify token mismatch", { status: 403 });
    }
    return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, req);
  }

  // 2. Enforce strict body size limit before parsing
  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (contentLength > MAX_WEBHOOK_BYTES) {
    return jsonResponse({ error: "Payload too large" }, 413, req);
  }
  const rawBuf = new Uint8Array(await req.arrayBuffer());
  if (rawBuf.byteLength === 0 || rawBuf.byteLength > MAX_WEBHOOK_BYTES) {
    return jsonResponse({ error: rawBuf.byteLength === 0 ? "Empty payload" : "Payload too large" }, rawBuf.byteLength === 0 ? 400 : 413, req);
  }

  let body: any;
  try {
    body = JSON.parse(new TextDecoder().decode(rawBuf));
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400, req);
  }

  // 3. Resolve target clinic configs (read-only) & fetch decrypted Vault HMAC secrets
  const entries = Array.isArray(body?.entry) ? body.entry : [];
  const resolvedItems: Array<{
    value: any;
    phoneNumberId?: string;
    config: any;
    vault: ClinicVaultSecrets;
  }> = [];
  const vaultCache = new Map<string, ClinicVaultSecrets>();

  for (const entry of entries) {
    const wabaId = entry?.id ? String(entry.id) : undefined;
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value ?? {};
      const phoneNumberId = value?.metadata?.phone_number_id
        ? String(value.metadata.phone_number_id)
        : undefined;

      const config = await resolveClinicConfigByWebhookMetadata(svc, phoneNumberId, wabaId);
      if (!config) {
        console.warn("[whatsapp-webhook] Unknown clinic metadata; skipped event");
        continue;
      }
      const cid = String(config.clinic_id);
      let vault = vaultCache.get(cid);
      if (!vault) {
        vault = await getClinicVaultSecrets(svc, cid);
        vaultCache.set(cid, vault);
      }
      resolvedItems.push({ value, phoneNumberId, config, vault });
    }
  }

  // 4. Strictly verify Meta X-Hub-Signature-256 against clinic Vault App Secret (or env fallback)
  const routerSecret = (Deno.env.get("CLINIQ_ROUTER_SECRET") ?? "").trim();
  const providedRouterSecret = req.headers.get("x-cliniq-router-secret") ?? "";
  const isTrustedCentralRouter = Boolean(
    routerSecret && providedRouterSecret && timingSafeEqualStr(providedRouterSecret, routerSecret),
  );

  const envAppSecret = (Deno.env.get("WHATSAPP_APP_SECRET") ?? "").trim();
  const sigHeader = req.headers.get("x-hub-signature-256");

  if (!isTrustedCentralRouter) {
    const secretsToVerify = Array.from(vaultCache.values()).map((v) => v.whatsapp_app_secret || envAppSecret);
    if (secretsToVerify.length === 0) {
      if (!envAppSecret) {
        console.error("[whatsapp-webhook] Rejected webhook because WHATSAPP_APP_SECRET is not configured");
        return jsonResponse({ error: "Webhook signature verification secret not configured" }, 503, req);
      }
      const ok = await verifyMetaHmacSha256(rawBuf, sigHeader, envAppSecret);
      if (!ok) {
        console.warn("[whatsapp-webhook] Rejected forged/invalid X-Hub-Signature-256");
        return jsonResponse({ error: "Invalid webhook signature" }, 401, req);
      }
    } else {
      for (const secret of secretsToVerify) {
        if (!secret) {
          console.error("[whatsapp-webhook] Rejected webhook because WHATSAPP_APP_SECRET is not configured for matched clinic");
          return jsonResponse({ error: "Webhook signature verification secret not configured" }, 503, req);
        }
        const ok = await verifyMetaHmacSha256(rawBuf, sigHeader, secret);
        if (!ok) {
          console.warn("[whatsapp-webhook] Rejected forged/invalid X-Hub-Signature-256");
          return jsonResponse({ error: "Invalid webhook signature" }, 401, req);
        }
      }
    }
  }

  let processedMessages = 0;
  let processedStatuses = 0;
  let duplicatesSkipped = 0;

  for (const item of resolvedItems) {
    const { value, phoneNumberId, config, vault } = item;
    if (true) {
      const clinicId = String(config.clinic_id);

      // Delivery / Read Status Updates
      const statuses = Array.isArray(value?.statuses) ? value.statuses : [];
      for (const st of statuses) {
        const wamid = String(st?.id ?? "");
        const stName = String(st?.status ?? "unknown").toUpperCase();
        const eventId = `status:${wamid}:${stName}:${st?.timestamp ?? ""}`;

        const { error: dupErr } = await svc.from("whatsapp_webhook_events").insert({
          clinic_id: clinicId,
          event_id: eventId,
          event_type: "STATUS",
          processing_status: "PROCESSED",
          payload: { wamid, status: stName, timestamp: st?.timestamp ?? null },
        });
        if (dupErr?.code === "23505") {
          duplicatesSkipped++;
          continue;
        }

        const errMsg = st?.errors?.[0]?.title || st?.errors?.[0]?.message || null;
        if (wamid) {
          await svc
            .from("whatsapp_messages")
            .update({ delivery_status: stName, ...(errMsg ? { error_message: String(errMsg) } : {}) })
            .eq("clinic_id", clinicId)
            .eq("whatsapp_message_id", wamid);

          const jobPatch: Record<string, unknown> = { status: stName };
          if (stName === "DELIVERED" || stName === "READ") {
            jobPatch.delivered_at = new Date().toISOString();
          }
          if (errMsg) jobPatch.last_error = String(errMsg);
          await svc
            .from("notification_jobs")
            .update(jobPatch)
            .eq("clinic_id", clinicId)
            .eq("provider_message_id", wamid);
        }
        processedStatuses++;
      }

      // Incoming Messages
      const contacts = Array.isArray(value?.contacts) ? value.contacts : [];
      const waNameMap = new Map<string, string>();
      for (const c of contacts) {
        const norm = normalizeE164(c?.wa_id);
        if (norm && c?.profile?.name) waNameMap.set(norm, String(c.profile.name));
      }

      const messages = Array.isArray(value?.messages) ? value.messages : [];
      for (const msg of messages) {
        const wamid = String(msg?.id ?? `msg-${crypto.randomUUID()}`);
        const fromE164 = normalizeE164(msg?.from);
        if (!fromE164) continue;

        const eventId = `msg:${wamid}`;
        const { error: dedupErr } = await svc.from("whatsapp_webhook_events").insert({
          clinic_id: clinicId,
          event_id: eventId,
          event_type: "MESSAGE",
          processing_status: "PROCESSED",
          payload: { wamid, type: msg?.type ?? "unknown", from_redacted: redactPhone(fromE164) },
        });
        if (dedupErr?.code === "23505") {
          duplicatesSkipped++;
          continue;
        }

        const textBody = extractInboundText(msg);
        const upperText = textBody.toUpperCase();
        const waDisplayName = waNameMap.get(fromE164) ?? null;

        // Try linking unique existing clinic patient by phone
        const digits10 = fromE164.replace(/\D/g, "").slice(-10);
        const { data: matchedPatients } = await svc
          .from("patients")
          .select("id")
          .eq("clinic_id", clinicId)
          .eq("is_deleted", false)
          .ilike("phone", `%${digits10}`)
          .limit(2);
        const linkedPatientId = matchedPatients && matchedPatients.length === 1 ? matchedPatients[0].id : null;

        const isStop = STOP_WORDS.has(upperText);
        const isStart = START_WORDS.has(upperText);
        const consentStatus = isStop ? "OPTED_OUT" : isStart ? "OPTED_IN" : undefined;

        const { data: existingContact } = await svc
          .from("whatsapp_contacts")
          .select("*")
          .eq("clinic_id", clinicId)
          .eq("phone_number", fromE164)
          .maybeSingle();

        let contact = existingContact;
        if (!contact) {
          const { data: inserted } = await svc
            .from("whatsapp_contacts")
            .insert({
              clinic_id: clinicId,
              patient_id: linkedPatientId,
              phone_number: fromE164,
              whatsapp_name: waDisplayName,
              consent_status: consentStatus ?? "OPTED_IN",
              preferred_language: "en",
              last_inbound_at: new Date().toISOString(),
            })
            .select("*")
            .single();
          contact = inserted;
        } else {
          const patch: Record<string, unknown> = { last_inbound_at: new Date().toISOString() };
          if (waDisplayName && !contact.whatsapp_name) patch.whatsapp_name = waDisplayName;
          if (linkedPatientId && !contact.patient_id) patch.patient_id = linkedPatientId;
          if (consentStatus) patch.consent_status = consentStatus;
          const { data: updated } = await svc
            .from("whatsapp_contacts")
            .update(patch)
            .eq("id", contact.id)
            .select("*")
            .single();
          contact = updated ?? contact;
        }

        if (!contact) continue;

        if ((isStop || isStart) && contact.patient_id) {
          await svc
            .from("patient_communication_consents")
            .update({ whatsapp_opt_in: isStart })
            .eq("clinic_id", clinicId)
            .eq("patient_id", contact.patient_id);
        }

        // Locate or open conversation
        let { data: conv } = await svc
          .from("whatsapp_conversations")
          .select("*")
          .eq("clinic_id", clinicId)
          .eq("contact_id", contact.id)
          .eq("is_deleted", false)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!conv) {
          const { data: createdConv } = await svc
            .from("whatsapp_conversations")
            .insert({
              clinic_id: clinicId,
              contact_id: contact.id,
              status: "OPEN",
              ai_enabled: config.ai_enabled !== false,
              conversation_state: {},
              unread_count: 1,
              last_message_at: new Date().toISOString(),
            })
            .select("*")
            .single();
          conv = createdConv;
        } else {
          const { data: updatedConv } = await svc
            .from("whatsapp_conversations")
            .update({
              unread_count: Number(conv.unread_count ?? 0) + 1,
              last_message_at: new Date().toISOString(),
              ...(conv.status === "RESOLVED" ? { status: "OPEN" } : {}),
            })
            .eq("id", conv.id)
            .select("*")
            .single();
          conv = updatedConv ?? conv;
        }

        if (!conv) continue;

        // Per-conversation abuse protection (> 15 inbound messages in 60s disables auto-AI temporarily)
        const oneMinAgo = new Date(Date.now() - 60_000).toISOString();
        const { count: recentCount } = await svc
          .from("whatsapp_messages")
          .select("id", { count: "exact", head: true })
          .eq("clinic_id", clinicId)
          .eq("conversation_id", conv.id)
          .eq("direction", "INBOUND")
          .gte("created_at", oneMinAgo);

        await svc.from("whatsapp_messages").insert({
          clinic_id: clinicId,
          conversation_id: conv.id,
          whatsapp_message_id: wamid,
          direction: "INBOUND",
          sender_type: "PATIENT",
          message_type: String(msg?.type ?? "text").toUpperCase(),
          message_content: textBody.slice(0, 4000),
          structured_payload: { type: msg?.type ?? "text" },
          delivery_status: "RECEIVED",
        });

        processedMessages++;

        const activeAccessToken = (
          vault.whatsapp_access_token || Deno.env.get("WHATSAPP_ACCESS_TOKEN") || ""
        ).trim();
        const activePhoneId = String(
          phoneNumberId || Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || config.whatsapp_phone_number_id || "",
        ).trim();

        if (isStop) {
          await svc
            .from("whatsapp_conversations")
            .update({ ai_enabled: false, current_intent: "OPT_OUT" })
            .eq("id", conv.id);

          const ack = "You have been opted out of automated WhatsApp messages from this clinic. Reply START anytime to resume.";
          if (activePhoneId && activeAccessToken) {
            await sendMetaTextMessage(activePhoneId, activeAccessToken, fromE164, ack);
          }
          await svc.from("whatsapp_messages").insert({
            clinic_id: clinicId,
            conversation_id: conv.id,
            direction: "OUTBOUND",
            sender_type: "SYSTEM",
            message_type: "TEXT",
            message_content: ack,
            structured_payload: { reason: "STOP_ACK" },
            delivery_status: activePhoneId && activeAccessToken ? "SENT" : "LOGGED_NO_TOKEN",
          });
          continue;
        }

        if ((recentCount ?? 0) >= 15) {
          console.warn(`[whatsapp-webhook] Rate guard triggered for ${redactPhone(fromE164)}`);
          continue;
        }

        if (conv.ai_enabled && config.ai_enabled !== false && contact.consent_status !== "OPTED_OUT") {
          const outcome = await generateDeterministicOrGeminiReply(
            svc,
            clinicId,
            config,
            textBody,
            vault.gemini_api_key,
          );
          if (outcome.handover) {
            await svc
              .from("whatsapp_conversations")
              .update({
                status: "HUMAN_REQUIRED",
                ai_enabled: false,
                handover_reason: outcome.intent,
                current_intent: outcome.intent,
              })
              .eq("id", conv.id);
          } else {
            await svc
              .from("whatsapp_conversations")
              .update({ current_intent: outcome.intent })
              .eq("id", conv.id);
          }

          let sendRes: { ok: boolean; wamid?: string; error?: string } = {
            ok: false,
            error: "WhatsApp outbound token or phone ID missing",
          };
          if (activePhoneId && activeAccessToken) {
            sendRes = await sendMetaTextMessage(activePhoneId, activeAccessToken, fromE164, outcome.reply);
          }

          await svc.from("whatsapp_messages").insert({
            clinic_id: clinicId,
            conversation_id: conv.id,
            whatsapp_message_id: sendRes.wamid ?? null,
            direction: "OUTBOUND",
            sender_type: "AI_BOT",
            message_type: "TEXT",
            message_content: outcome.reply,
            structured_payload: { intent: outcome.intent, handover: outcome.handover },
            delivery_status: sendRes.ok ? "SENT" : "FAILED",
            error_message: sendRes.ok ? null : sendRes.error,
          });
        }
      }
    }
  }

  return jsonResponse(
    {
      ok: true,
      processed_messages: processedMessages,
      processed_statuses: processedStatuses,
      duplicates_skipped: duplicatesSkipped,
    },
    200,
    req,
  );
});
