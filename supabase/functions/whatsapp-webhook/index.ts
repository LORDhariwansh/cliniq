import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import {
  createServiceClient,
  getClinicVaultSecrets,
  getCorsHeaders,
  jsonResponse,
  normalizeE164,
  redactPhone,
  timingSafeEqualStr,
  verifyMetaHmacSha256,
} from "../_shared/security.ts";
import { processSingleAiJob } from "../_shared/whatsapp/jobProcessor.ts";

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

// Strict safe config column selection (never queries deprecated or raw encrypted secret columns)
const SAFE_WA_CONFIG_COLUMNS = [
  "clinic_id",
  "ai_enabled",
  "gemini_model",
  "max_history_turns",
  "auto_handover_on_unknown",
  "whatsapp_enabled",
  "whatsapp_phone_number_id",
  "whatsapp_business_account_id",
  "whatsapp_verify_token",
].join(", ");

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL ALL", "OPTOUT", "OPT-OUT"]);
const START_WORDS = new Set(["START", "UNSTOP", "SUBSCRIBE", "RESUME", "OPTIN", "OPT-IN"]);

function extractInboundMessage(msg: any): {
  text: string;
  buttonId: string | null;
  msgType: string;
} {
  const msgType = String(msg?.type ?? "text").toLowerCase();
  if (msgType === "text") {
    return { text: String(msg?.text?.body ?? "").trim(), buttonId: null, msgType };
  }
  if (msgType === "button") {
    return {
      text: String(msg?.button?.text ?? msg?.button?.payload ?? "").trim(),
      buttonId: String(msg?.button?.payload ?? "").trim() || null,
      msgType,
    };
  }
  if (msgType === "interactive") {
    if (msg?.interactive?.button_reply) {
      return {
        text: String(msg.interactive.button_reply.title ?? "").trim(),
        buttonId: String(msg.interactive.button_reply.id ?? "").trim() || null,
        msgType,
      };
    }
    if (msg?.interactive?.list_reply) {
      return {
        text: String(msg.interactive.list_reply.title ?? "").trim(),
        buttonId: String(msg.interactive.list_reply.id ?? "").trim() || null,
        msgType,
      };
    }
  }
  if (msgType === "image" || msgType === "document" || msgType === "video") {
    return {
      text: String(msg?.[msgType]?.caption ?? `[${msgType.toUpperCase()} attachment received]`).trim(),
      buttonId: null,
      msgType,
    };
  }
  return { text: `[${msgType.toUpperCase()} message]`, buttonId: null, msgType };
}

async function resolveClinicByWebhookMetadata(
  svc: SupabaseClient,
  phoneNumberId: string,
  wabaId: string,
): Promise<any | null> {
  if (phoneNumberId) {
    const { data: byPhone } = await svc
      .from("whatsapp_ai_configs")
      .select(SAFE_WA_CONFIG_COLUMNS)
      .eq("whatsapp_phone_number_id", phoneNumberId)
      .eq("is_deleted", false)
      .limit(1)
      .maybeSingle();
    if (byPhone) return byPhone;
  }

  if (wabaId) {
    const { data: byWaba } = await svc
      .from("whatsapp_ai_configs")
      .select(SAFE_WA_CONFIG_COLUMNS)
      .eq("whatsapp_business_account_id", wabaId)
      .eq("is_deleted", false)
      .limit(1)
      .maybeSingle();
    if (byWaba) return byWaba;
  }

  const { data: fallbackList } = await svc
    .from("whatsapp_ai_configs")
    .select(SAFE_WA_CONFIG_COLUMNS)
    .eq("is_deleted", false)
    .order("updated_at", { ascending: false })
    .limit(2);

  if (fallbackList && fallbackList.length === 1) {
    return fallbackList[0];
  }
  return fallbackList?.[0] ?? null;
}

async function resolveOrCreateWhatsAppContact(params: {
  svc: SupabaseClient;
  clinicId: string;
  phoneE164: string;
  waName: string | null;
  consentStatusOnCreate: "OPTED_IN" | "OPTED_OUT";
  consentUpdateOnExisting?: "OPTED_IN" | "OPTED_OUT" | null;
  touchInboundAt?: boolean;
}): Promise<any | null> {
  const { svc, clinicId, phoneE164, waName, consentStatusOnCreate, consentUpdateOnExisting, touchInboundAt } = params;
  const nowIso = new Date().toISOString();

  let { data: contact, error: selErr } = await svc
    .from("whatsapp_contacts")
    .select("*")
    .eq("clinic_id", clinicId)
    .eq("phone_number", phoneE164)
    .eq("is_deleted", false)
    .limit(1)
    .maybeSingle();

  if (selErr) {
    console.error("[whatsapp-webhook] contact lookup error:", selErr.message);
  }

  if (!contact) {
    const digits10 = phoneE164.replace(/\D/g, "").slice(-10);
    const { data: matchingPatient } = digits10.length >= 10
      ? await svc
          .from("patients")
          .select("id")
          .eq("clinic_id", clinicId)
          .eq("is_deleted", false)
          .ilike("phone", `%${digits10}`)
          .limit(1)
          .maybeSingle()
      : { data: null };

    const { data: createdContact, error: createErr } = await svc
      .from("whatsapp_contacts")
      .insert({
        clinic_id: clinicId,
        phone_number: phoneE164,
        whatsapp_name: waName || "Patient",
        patient_id: matchingPatient?.id ?? null,
        consent_status: consentStatusOnCreate,
        preferred_language: "en",
        ...(touchInboundAt ? { last_inbound_at: nowIso } : {}),
      })
      .select("*")
      .single();

    if (createErr) {
      if (createErr.code === "23505") {
        // Recover from concurrent webhook race or previously soft-deleted row
        const { data: recovered, error: recErr } = await svc
          .from("whatsapp_contacts")
          .update({
            is_deleted: false,
            ...(waName ? { whatsapp_name: waName } : {}),
            ...(consentUpdateOnExisting ? { consent_status: consentUpdateOnExisting } : {}),
            ...(touchInboundAt ? { last_inbound_at: nowIso } : {}),
          })
          .eq("clinic_id", clinicId)
          .eq("phone_number", phoneE164)
          .select("*")
          .maybeSingle();
        if (recErr) {
          console.error("[whatsapp-webhook] contact race recovery error:", recErr.message);
        }
        return recovered ?? null;
      }
      console.error("[whatsapp-webhook] CRITICAL contact insert failed:", createErr.message, "phone=", redactPhone(phoneE164));
      return null;
    }
    return createdContact;
  }

  const updates: Record<string, any> = {};
  if (waName && waName !== contact.whatsapp_name) {
    updates.whatsapp_name = waName;
  }
  if (consentUpdateOnExisting) {
    updates.consent_status = consentUpdateOnExisting;
  }
  if (touchInboundAt) {
    updates.last_inbound_at = nowIso;
  }
  if (!contact.preferred_language) {
    updates.preferred_language = "en";
  }
  if (Object.keys(updates).length > 0) {
    const { data: updatedC, error: updErr } = await svc
      .from("whatsapp_contacts")
      .update(updates)
      .eq("id", contact.id)
      .select("*")
      .single();
    if (updErr) {
      console.error("[whatsapp-webhook] contact update error:", updErr.message);
    }
    contact = updatedC ?? contact;
  }
  return contact;
}

serve(async (req: Request) => {
  const ackStartMs = Date.now();
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const svc = createServiceClient();

  // ------------------------------------------------------------------
  // 1. META WEBHOOK VERIFICATION (GET challenge)
  // ------------------------------------------------------------------
  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token") ?? "";
    const challenge = url.searchParams.get("hub.challenge") ?? "";

    if (mode !== "subscribe" || !token || !challenge) {
      return jsonResponse({ error: "Invalid webhook verification parameters" }, 400, req);
    }

    const envToken = (Deno.env.get("WHATSAPP_VERIFY_TOKEN") ?? "").trim();
    const { data: dbTokens } = await svc
      .from("whatsapp_ai_configs")
      .select("clinic_id, whatsapp_verify_token")
      .eq("is_deleted", false);

    const matched =
      (envToken && timingSafeEqualStr(token, envToken)) ||
      (dbTokens ?? []).some(
        (r: any) =>
          r.whatsapp_verify_token &&
          timingSafeEqualStr(token, String(r.whatsapp_verify_token)),
      );

    if (!matched) {
      return jsonResponse({ error: "Webhook verify token mismatch" }, 403, req);
    }

    return new Response(challenge, {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "text/plain" },
    });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, req);
  }

  // ------------------------------------------------------------------
  // 2. READ RAW BYTES & PARSE META WEBHOOK PAYLOAD
  // ------------------------------------------------------------------
  const rawBuf = new Uint8Array(await req.arrayBuffer());
  if (rawBuf.byteLength === 0 || rawBuf.byteLength > 2_097_152) {
    return jsonResponse({ error: "Empty or oversized webhook payload" }, 400, req);
  }

  let body: any;
  try {
    body = JSON.parse(new TextDecoder().decode(rawBuf));
  } catch {
    return jsonResponse({ error: "Invalid JSON webhook payload" }, 400, req);
  }

  const entries = Array.isArray(body?.entry) ? body.entry : [];
  const firstEntry = entries[0] ?? {};
  const firstChange = firstEntry?.changes?.[0] ?? {};
  const firstValue = firstChange?.value ?? {};
  const firstPhoneId = String(firstValue?.metadata?.phone_number_id ?? "").trim();
  const firstWabaId = String(firstEntry?.id ?? "").trim();

  const resolvedConfig = await resolveClinicByWebhookMetadata(svc, firstPhoneId, firstWabaId);
  const clinicVault = resolvedConfig?.clinic_id
    ? await getClinicVaultSecrets(svc, String(resolvedConfig.clinic_id))
    : { whatsapp_access_token: "", whatsapp_app_secret: "", gemini_api_key: "" };

  // ------------------------------------------------------------------
  // 3. STRICT HMAC-SHA256 OR VERIFIED CENTRAL ROUTER SECRET VERIFICATION
  // ------------------------------------------------------------------
  const sigHeader = req.headers.get("x-hub-signature-256");
  const routerSecretHeader = req.headers.get("x-cliniq-router-secret") ?? "";
  const expectedRouterSecret = (Deno.env.get("CLINIQ_ROUTER_SECRET") ?? "").trim();
  const validRouterHop = Boolean(
    expectedRouterSecret && routerSecretHeader && timingSafeEqualStr(routerSecretHeader, expectedRouterSecret),
  );
  const effectiveAppSecret = String(
    clinicVault.whatsapp_app_secret || Deno.env.get("WHATSAPP_APP_SECRET") || "",
  ).trim();

  if (effectiveAppSecret) {
    const validSig = await verifyMetaHmacSha256(rawBuf, sigHeader, effectiveAppSecret);
    if (!validSig && !validRouterHop) {
      return jsonResponse({ error: "Invalid X-Hub-Signature-256 webhook signature" }, 403, req);
    }
  } else if (Deno.env.get("DENO_ENV") === "production" && !validRouterHop) {
    return jsonResponse({ error: "WhatsApp App Secret is not configured for HMAC validation" }, 403, req);
  }

  // ------------------------------------------------------------------
  // 4. DEDUPLICATE, COEXISTENCE ECHOES, STATUSES & ENQUEUE AI JOB
  // ------------------------------------------------------------------
  const workerBaseUrl = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
  const workerUrl = workerBaseUrl ? `${workerBaseUrl}/functions/v1/reminder-worker` : "";
  const internalSecret = String(
    Deno.env.get("REMINDER_CRON_SECRET") ||
      Deno.env.get("CLINIQ_ROUTER_SECRET") ||
      "",
  ).trim();

  let statusesUpdated = 0;
  let queuedJobs = 0;
  let duplicatesSkipped = 0;
  let pausedSkipped = 0;
  let coexistenceEchoesSynced = 0;

  for (const entry of entries) {
    const wabaId = String(entry?.id ?? "").trim();
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];

    for (const change of changes) {
      const changeField = String(change?.field ?? "messages").toLowerCase();
      const value = change?.value ?? {};
      const phoneId = String(value?.metadata?.phone_number_id ?? "").trim();
      const matchesInitial =
        resolvedConfig &&
        ((phoneId && String(resolvedConfig.whatsapp_phone_number_id ?? "") === phoneId) ||
          (wabaId && String(resolvedConfig.whatsapp_business_account_id ?? "") === wabaId));
      const config = matchesInitial
        ? resolvedConfig
        : await resolveClinicByWebhookMetadata(svc, phoneId, wabaId);
      if (!config?.clinic_id) continue;

      const clinicId = String(config.clinic_id);
      const aiEnabledClinic = config.ai_enabled !== false;

      // Coexistence Step A0: WhatsApp Business App state/contact sync & message history sync
      if (changeField === "smb_app_state_sync" || changeField === "history") {
        const stateSyncItems = Array.isArray(value?.state_sync) ? value.state_sync : [];
        for (const item of stateSyncItems) {
          const contactPhone = normalizeE164(String(item?.contact?.phone_number ?? ""));
          const contactFull = String(item?.contact?.full_name ?? item?.contact?.first_name ?? "").trim();
          if (contactPhone && contactFull) {
            await svc
              .from("whatsapp_contacts")
              .update({ whatsapp_name: contactFull })
              .eq("clinic_id", clinicId)
              .eq("phone_number", contactPhone)
              .eq("is_deleted", false);
          }
        }
        continue;
      }

      // Coexistence Step A1: Mobile app outbound echoes (`smb_message_echoes`) pause AI cleanly
      const echoes = Array.isArray(value?.message_echoes) ? value.message_echoes : [];
      for (const echo of echoes) {
        const wamid = String(echo?.id ?? "").trim();
        const toRaw = String(echo?.to ?? echo?.recipient_id ?? "").trim();
        const toE164 = normalizeE164(toRaw);
        if (!wamid || !toE164) continue;

        const { error: dupEchoErr } = await svc.from("whatsapp_webhook_events").insert({
          clinic_id: clinicId,
          event_id: wamid,
          event_type: "SMB_MESSAGE_ECHO",
          processing_status: "SYNCED",
          payload: { wamid, to: redactPhone(toE164), source: "WHATSAPP_BUSINESS_APP" },
        });
        if (dupEchoErr) {
          duplicatesSkipped++;
          continue;
        }

        const { text: echoText, msgType } = extractInboundMessage(echo);
        const contact = await resolveOrCreateWhatsAppContact({
          svc,
          clinicId,
          phoneE164: toE164,
          waName: null,
          consentStatusOnCreate: "OPTED_IN",
        });
        if (!contact) continue;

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
              status: "HUMAN_REQUIRED",
              ai_enabled: false,
              handover_reason: "COEXISTENCE_MOBILE_STAFF_REPLY",
              conversation_state: { state: "HUMAN_HANDOFF", whatsapp_contact_id: contact.id },
              unread_count: 0,
              last_message_preview: echoText.slice(0, 200),
              last_message_at: new Date().toISOString(),
            })
            .select("*")
            .single();
          conv = createdConv;
        } else {
          await svc
            .from("whatsapp_conversations")
            .update({
              ai_enabled: false,
              status: "HUMAN_REQUIRED",
              handover_reason: "COEXISTENCE_MOBILE_STAFF_REPLY",
              unread_count: 0,
              last_message_preview: echoText.slice(0, 200),
              last_message_at: new Date().toISOString(),
            })
            .eq("id", conv.id);
        }

        if (conv) {
          await svc.from("whatsapp_messages").insert({
            clinic_id: clinicId,
            conversation_id: conv.id,
            whatsapp_message_id: wamid,
            direction: "OUTBOUND",
            sender_type: "CLINIC_STAFF",
            message_type: msgType.toUpperCase(),
            message_content: echoText.slice(0, 4000),
            structured_payload: {
              type: msgType,
              coexistence_echo: true,
              source: "WHATSAPP_BUSINESS_APP",
            },
            delivery_status: "SENT",
          });
          coexistenceEchoesSynced++;
        }
      }

      // Step A: Fast delivery/read status tracking
      const statuses = Array.isArray(value?.statuses) ? value.statuses : [];
      for (const st of statuses) {
        const wamid = String(st?.id ?? "").trim();
        const statusVal = String(st?.status ?? "").toUpperCase();
        if (!wamid || !statusVal) continue;

        const errMsg = st?.errors?.[0]?.message || st?.errors?.[0]?.title || null;
        await svc
          .from("whatsapp_messages")
          .update({
            delivery_status: statusVal,
            ...(errMsg ? { error_message: String(errMsg).slice(0, 400) } : {}),
          })
          .eq("clinic_id", clinicId)
          .eq("whatsapp_message_id", wamid);

        if (["SENT", "DELIVERED", "READ", "FAILED"].includes(statusVal)) {
          await svc
            .from("notification_jobs")
            .update({
              status: statusVal,
              ...(errMsg ? { last_error: String(errMsg).slice(0, 400) } : {}),
            })
            .eq("clinic_id", clinicId)
            .eq("provider_message_id", wamid);

          await svc
            .from("automation_jobs")
            .update({
              status: statusVal,
              ...(errMsg ? { last_error: String(errMsg).slice(0, 400) } : {}),
            })
            .eq("clinic_id", clinicId)
            .eq("provider_message_id", wamid);

          await svc
            .from("prescriptions")
            .update({
              whatsapp_delivery_status: statusVal,
              ...(errMsg ? { whatsapp_last_error: String(errMsg).slice(0, 400) } : {}),
            })
            .eq("clinic_id", clinicId)
            .eq("whatsapp_message_id", wamid);

          await svc
            .from("payments")
            .update({
              whatsapp_delivery_status: statusVal,
              ...(errMsg ? { whatsapp_last_error: String(errMsg).slice(0, 400) } : {}),
            })
            .eq("clinic_id", clinicId)
            .eq("whatsapp_message_id", wamid);
        }
        statusesUpdated++;
      }

      // Step B: Inbound patient messages
      const contacts = Array.isArray(value?.contacts) ? value.contacts : [];
      const contactNameMap = new Map<string, string>();
      for (const c of contacts) {
        const waId = String(c?.wa_id ?? "").trim();
        const profName = String(c?.profile?.name ?? "").trim();
        if (waId && profName) contactNameMap.set(waId, profName);
      }

      const businessDisplayE164 = normalizeE164(String(value?.metadata?.display_phone_number ?? ""));
      const inboundMsgs = Array.isArray(value?.messages) ? value.messages : [];
      for (const msg of inboundMsgs) {
        const wamid = String(msg?.id ?? "").trim();
        const fromRaw = String(msg?.from ?? "").trim();
        const fromE164 = normalizeE164(fromRaw);
        if (!wamid || !fromE164) continue;
        // Never confuse clinic's own Business number with a patient sender
        if (businessDisplayE164 && fromE164 === businessDisplayE164) continue;

        // Idempotent duplicate webhook event insert (unique index on clinic_id + event_id prevents concurrent doubles)
        const { error: dupEvtErr } = await svc.from("whatsapp_webhook_events").insert({
          clinic_id: clinicId,
          event_id: wamid,
          event_type: String(msg?.type ?? "MESSAGE").toUpperCase(),
          processing_status: "QUEUED",
          payload: { wamid, from: redactPhone(fromE164), type: msg?.type ?? "text", model: DEFAULT_GEMINI_MODEL },
        });

        if (dupEvtErr) {
          duplicatesSkipped++;
          continue;
        }

        const { text: inboundText, buttonId, msgType } = extractInboundMessage(msg);
        const upperText = inboundText.trim().toUpperCase();
        const waName = contactNameMap.get(fromRaw) || null;

        const consentChoice = STOP_WORDS.has(upperText)
          ? "OPTED_OUT"
          : START_WORDS.has(upperText)
          ? "OPTED_IN"
          : null;

        const contact = await resolveOrCreateWhatsAppContact({
          svc,
          clinicId,
          phoneE164: fromE164,
          waName,
          consentStatusOnCreate: STOP_WORDS.has(upperText) ? "OPTED_OUT" : "OPTED_IN",
          consentUpdateOnExisting: consentChoice,
          touchInboundAt: true,
        });

        if (!contact) continue;

        // Ensure open whatsapp_conversations thread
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
          const { data: createdConv, error: convCreateErr } = await svc
            .from("whatsapp_conversations")
            .insert({
              clinic_id: clinicId,
              contact_id: contact.id,
              status: "OPEN",
              ai_enabled: aiEnabledClinic,
              conversation_state: { state: "IDLE", whatsapp_contact_id: contact.id },
              unread_count: 1,
              last_message_preview: inboundText.slice(0, 200),
              last_message_at: new Date().toISOString(),
            })
            .select("*")
            .single();
          if (convCreateErr) {
            console.error("[whatsapp-webhook] conversation insert error:", convCreateErr.message);
          }
          conv = createdConv;
        } else {
          const { data: updatedConv, error: convUpdateErr } = await svc
            .from("whatsapp_conversations")
            .update({
              unread_count: Number(conv.unread_count ?? 0) + 1,
              last_message_preview: inboundText.slice(0, 200),
              last_message_at: new Date().toISOString(),
              ...(conv.status === "RESOLVED" ? { status: "OPEN" } : {}),
            })
            .eq("id", conv.id)
            .select("*")
            .single();
          if (convUpdateErr) {
            console.error("[whatsapp-webhook] conversation update error:", convUpdateErr.message);
          }
          conv = updatedConv ?? conv;
        }

        if (!conv) continue;

        // Inbound flood guard (max 30 inbound messages/min per conversation)
        const oneMinAgo = new Date(Date.now() - 60_000).toISOString();
        const { count: recentInboundCount } = await svc
          .from("whatsapp_messages")
          .select("id", { count: "exact", head: true })
          .eq("clinic_id", clinicId)
          .eq("conversation_id", conv.id)
          .eq("direction", "INBOUND")
          .gte("created_at", oneMinAgo);

        const ackLatencyMs = Math.max(1, Date.now() - ackStartMs);
        const { data: inboundRow } = await svc
          .from("whatsapp_messages")
          .insert({
            clinic_id: clinicId,
            conversation_id: conv.id,
            whatsapp_message_id: wamid,
            direction: "INBOUND",
            sender_type: "PATIENT",
            message_type: msgType.toUpperCase(),
            message_content: inboundText.slice(0, 4000),
            structured_payload: {
              type: msgType,
              ...(buttonId ? { button_id: buttonId } : {}),
            },
            delivery_status: "RECEIVED",
            ack_latency_ms: ackLatencyMs,
          })
          .select("id")
          .single();

        if ((recentInboundCount ?? 0) >= 30) {
          continue;
        }

        const isComplianceCmd = STOP_WORDS.has(upperText) || START_WORDS.has(upperText);
        if ((!conv.ai_enabled || !aiEnabledClinic) && !isComplianceCmd) {
          pausedSkipped++;
          continue;
        }

        const stateBefore = String(conv.conversation_state?.state ?? "NEW");

        // Capture quick 1-5 WhatsApp post-visit feedback reply cleanly when a pending invite exists
        const ratingMatch = inboundText.trim().match(/^([1-5])(?:\s*(?:stars?|\/5|\*))?$/i);
        if (ratingMatch && contact.patient_id && (stateBefore === "IDLE" || stateBefore === "NEW")) {
          const { data: pendingFb } = await svc
            .from("patient_feedback")
            .select("feedback_token")
            .eq("clinic_id", clinicId)
            .eq("patient_id", contact.patient_id)
            .eq("status", "PENDING")
            .eq("is_deleted", false)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();

          if (pendingFb?.feedback_token) {
            await svc.rpc("submit_patient_feedback", {
              p_token: pendingFb.feedback_token,
              p_rating: Number(ratingMatch[1]),
              p_comment: null,
              p_source: "WHATSAPP",
            });
          }
        }

        // Enqueue durable AI job & wake reminder-worker asynchronously via Postgres pg_net
        const { data: enqueuedJob, error: queueErr } = await svc.rpc("enqueue_whatsapp_ai_job", {
          p_clinic_id: clinicId,
          p_conversation_id: conv.id,
          p_contact_id: contact.id,
          p_inbound_message_id: inboundRow?.id ?? null,
          p_recipient_phone: fromE164,
          p_inbound_text: inboundText.slice(0, 2000),
          p_ack_latency_ms: ackLatencyMs,
          p_state_before: stateBefore,
          p_worker_url: workerUrl || null,
          p_internal_secret: internalSecret || null,
        });

        queuedJobs++;

        // Fallback synchronous execution ONLY if pg_net dispatch wasn't armed (missing internal secret)
        if (!queueErr && enqueuedJob?.job_id && (!workerUrl || !internalSecret || !enqueuedJob?.pg_net_request_id)) {
          await processSingleAiJob(svc, String(enqueuedJob.job_id));
        }

        console.log(
          `[whatsapp-webhook] Queued AI job wamid=${wamid} phone=${redactPhone(fromE164)} ack=${ackLatencyMs}ms`,
        );
      }
    }
  }

  return jsonResponse(
    {
      status: "ok",
      queued_jobs: queuedJobs,
      statuses_updated: statusesUpdated,
      duplicates_skipped: duplicatesSkipped,
      paused_skipped: pausedSkipped,
      coexistence_echoes_synced: coexistenceEchoesSynced,
      ack_latency_ms: Date.now() - ackStartMs,
    },
    200,
    req,
  );
});
