import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { getClinicVaultSecrets, redactPhone } from "../security.ts";
import {
  dispatchMetaConversationReply,
  runConversationTurn,
} from "./conversationEngine.ts";

const SAFE_CONFIG_COLUMNS = [
  "clinic_id",
  "ai_enabled",
  "gemini_model",
  "system_instructions",
  "greeting_message",
  "booking_behavior",
  "temperature",
  "max_history_turns",
  "auto_handover_on_unknown",
  "unknown_threshold",
  "require_otp_for_cancel_reschedule",
  "cancellation_cutoff_hours",
  "whatsapp_enabled",
  "whatsapp_phone_number_id",
].join(", ");

export async function processSingleAiJob(
  svc: SupabaseClient,
  jobId: string,
): Promise<{ ok: boolean; status: string; totalLatencyMs?: number }> {
  const { data: job } = await svc
    .from("whatsapp_ai_jobs")
    .update({
      status: "PROCESSING",
      started_at: new Date().toISOString(),
    })
    .eq("id", jobId)
    .in("status", ["PENDING", "FAILED"])
    .select("*")
    .maybeSingle();

  if (!job) {
    return { ok: true, status: "ALREADY_CLAIMED_OR_DONE" };
  }

  const jobCreatedMs = Date.parse(String(job.created_at)) || Date.now();
  const clinicId = String(job.clinic_id);

  try {
    // Wait briefly if an earlier job on this same conversation is still finishing so state stays ordered
    for (let waitAttempt = 0; waitAttempt < 8; waitAttempt++) {
      const { count: earlierActive } = await svc
        .from("whatsapp_ai_jobs")
        .select("id", { count: "exact", head: true })
        .eq("clinic_id", clinicId)
        .eq("conversation_id", job.conversation_id)
        .in("status", ["PENDING", "PROCESSING"])
        .lt("created_at", job.created_at)
        .neq("id", jobId);
      if (!earlierActive || earlierActive === 0) break;
      await new Promise((r) => setTimeout(r, 250));
    }

    const [{ data: conv, error: convLoadErr }, { data: contact }, { data: config }, { data: inboundMsg }, vaultSecrets] =
      await Promise.all([
        svc
          .from("whatsapp_conversations")
          .select("*")
          .eq("clinic_id", clinicId)
          .eq("id", job.conversation_id)
          .maybeSingle(),
        svc
          .from("whatsapp_contacts")
          .select("*")
          .eq("clinic_id", clinicId)
          .eq("id", job.contact_id)
          .maybeSingle(),
        svc
          .from("whatsapp_ai_configs")
          .select(SAFE_CONFIG_COLUMNS)
          .eq("clinic_id", clinicId)
          .eq("is_deleted", false)
          .limit(1)
          .maybeSingle(),
        job.inbound_message_id
          ? svc
              .from("whatsapp_messages")
              .select("id, whatsapp_message_id, structured_payload")
              .eq("clinic_id", clinicId)
              .eq("id", job.inbound_message_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        getClinicVaultSecrets(svc, clinicId),
      ]);

    if (convLoadErr || !conv || !contact) {
      await svc
        .from("whatsapp_ai_jobs")
        .update({
          status: "FAILED",
          error_message: convLoadErr?.message || "Conversation or contact missing",
          completed_at: new Date().toISOString(),
        })
        .eq("id", jobId);
      return { ok: false, status: "FAILED" };
    }

    const aiConfig = config ?? {
      ai_enabled: true,
      gemini_model: "gemini-2.5-flash",
      temperature: 0.2,
      max_history_turns: 8,
      auto_handover_on_unknown: true,
      unknown_threshold: 2,
      require_otp_for_cancel_reschedule: true,
      cancellation_cutoff_hours: 2,
      whatsapp_enabled: true,
    };

    const buttonId =
      typeof (inboundMsg as any)?.structured_payload?.button_id === "string"
        ? (inboundMsg as any).structured_payload.button_id
        : null;

    if (!conv.ai_enabled || aiConfig.ai_enabled === false) {
      const cleanUpper = String(job.inbound_text || "").trim().toUpperCase();
      if (!["STOP", "UNSUBSCRIBE", "OPTOUT", "START", "RESUME"].includes(cleanUpper)) {
        await svc
          .from("whatsapp_ai_jobs")
          .update({
            status: "SKIPPED_PAUSED",
            completed_at: new Date().toISOString(),
          })
          .eq("id", jobId);
        return { ok: true, status: "SKIPPED_PAUSED" };
      }
    }

    const activeAccessToken = String(
      vaultSecrets.whatsapp_access_token || Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "",
    ).trim();
    const activeGeminiKey = String(
      vaultSecrets.gemini_api_key || Deno.env.get("GEMINI_API_KEY") || "",
    ).trim();
    const activePhoneId = String(
      aiConfig.whatsapp_phone_number_id || Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "",
    ).trim();

    const inboundMsgIdentifier =
      String((inboundMsg as any)?.whatsapp_message_id || job.inbound_message_id || "");

    const outcome = await runConversationTurn({
      svc,
      clinicId,
      conversation: conv as any,
      contact: contact as any,
      inboundText: String(job.inbound_text || ""),
      inboundMessageId: inboundMsgIdentifier || null,
      buttonId,
      aiConfig: aiConfig as any,
      geminiApiKey: activeGeminiKey,
    });

    if (outcome.duplicate) {
      await svc
        .from("whatsapp_ai_jobs")
        .update({
          status: "SKIPPED_DUPLICATE",
          completed_at: new Date().toISOString(),
        })
        .eq("id", jobId);
      return { ok: true, status: "SKIPPED_DUPLICATE" };
    }

    // Write ONLY real columns on whatsapp_conversations; store preferred_language cleanly on whatsapp_contacts
    const convUpdates: Record<string, any> = {
      conversation_state: outcome.nextStateContext,
      current_intent: outcome.intent,
      last_interaction_id: inboundMsgIdentifier || conv.last_interaction_id || null,
      last_message_preview: outcome.reply.slice(0, 200),
      last_message_at: new Date().toISOString(),
    };

    const contactUpdates: Record<string, any> = {
      preferred_language: outcome.nextStateContext.language === "Hindi" ? "hi" : "en",
      last_inbound_at: new Date().toISOString(),
    };
    if (outcome.nextStateContext.patient_id && !contact.patient_id) {
      contactUpdates.patient_id = outcome.nextStateContext.patient_id;
    }

    if (outcome.intent === "OPT_OUT") {
      convUpdates.ai_enabled = false;
      convUpdates.status = "RESOLVED";
      contactUpdates.consent_status = "OPTED_OUT";
    } else if (outcome.intent === "OPT_IN") {
      convUpdates.ai_enabled = true;
      convUpdates.status = "OPEN";
      contactUpdates.consent_status = "OPTED_IN";
    } else if (outcome.handover) {
      convUpdates.status = "HUMAN_REQUIRED";
      convUpdates.ai_enabled = false;
      convUpdates.handover_reason = outcome.intent;
    } else {
      convUpdates.status = "ACTIVE";
    }

    const [{ error: convSaveErr }, { error: contactSaveErr }] = await Promise.all([
      svc.from("whatsapp_conversations").update(convUpdates).eq("id", conv.id),
      svc.from("whatsapp_contacts").update(contactUpdates).eq("id", contact.id),
    ]);

    if (convSaveErr) {
      console.error("[wa-ai-worker] CRITICAL conversation_state save error:", convSaveErr.message);
    }
    if (contactSaveErr) {
      console.error("[wa-ai-worker] contact update error:", contactSaveErr.message);
    }

    let sendRes: { ok: boolean; wamid?: string; error?: string } = {
      ok: false,
      error: "WhatsApp outbound token or Phone Number ID missing",
    };

    if (activePhoneId && activeAccessToken && aiConfig.whatsapp_enabled !== false) {
      sendRes = await dispatchMetaConversationReply({
        phoneId: activePhoneId,
        accessToken: activeAccessToken,
        recipientE164: String(contact.phone_number),
        text: outcome.reply,
        buttons: outcome.buttons,
      });
    }

    const totalLatencyMs = Math.max(1, Date.now() - jobCreatedMs);
    await svc.from("whatsapp_messages").insert({
      clinic_id: clinicId,
      conversation_id: conv.id,
      whatsapp_message_id: sendRes.wamid ?? null,
      direction: "OUTBOUND",
      sender_type:
        outcome.intent === "OPT_OUT" || outcome.intent === "MEDICAL_EMERGENCY"
          ? "SYSTEM"
          : "AI_BOT",
      message_type:
        Array.isArray(outcome.buttons) && outcome.buttons.length >= 1 && outcome.buttons.length <= 3
          ? "INTERACTIVE"
          : "TEXT",
      message_content: outcome.reply,
      structured_payload: {
        intent: outcome.intent,
        handover: outcome.handover,
        state: outcome.stateAfter,
        ...(outcome.buttons ? { buttons: outcome.buttons } : {}),
      },
      delivery_status: sendRes.ok
        ? "SENT"
        : activePhoneId && activeAccessToken
        ? "FAILED"
        : "LOGGED_NO_TOKEN",
      error_message: sendRes.ok ? null : sendRes.error,
      ack_latency_ms: job.ack_latency_ms ?? null,
      ai_latency_ms: outcome.aiLatencyMs,
      total_latency_ms: totalLatencyMs,
    });

    await svc
      .from("whatsapp_ai_jobs")
      .update({
        status: "COMPLETED",
        state_before: outcome.stateBefore,
        state_after: outcome.stateAfter,
        intent: outcome.intent,
        ai_latency_ms: outcome.aiLatencyMs,
        total_latency_ms: totalLatencyMs,
        error_message: sendRes.ok || !activePhoneId ? null : sendRes.error,
        completed_at: new Date().toISOString(),
      })
      .eq("id", jobId);

    console.log(
      `[wa-ai-worker] Job ${jobId} phone=${redactPhone(String(contact.phone_number))} state=${outcome.stateBefore}->${outcome.stateAfter} latency=${totalLatencyMs}ms`,
    );
    return { ok: true, status: "COMPLETED", totalLatencyMs };
  } catch (err: any) {
    const nextRetry = Number(job.retry_count ?? 0) + 1;
    const maxRetries = Number(job.max_retries ?? 3);
    await svc
      .from("whatsapp_ai_jobs")
      .update({
        status: nextRetry >= maxRetries ? "PERMANENTLY_FAILED" : "FAILED",
        retry_count: nextRetry,
        error_message: String(err?.message || "AI job error").slice(0, 500),
      })
      .eq("id", jobId);
    return { ok: false, status: "ERROR" };
  }
}

export async function sweepPendingAiJobs(
  svc: SupabaseClient,
  scopedClinicId?: string | null,
  limit = 15,
): Promise<{ processed: number; succeeded: number; failed: number }> {
  let query = svc
    .from("whatsapp_ai_jobs")
    .select("id")
    .in("status", ["PENDING", "FAILED"])
    .eq("is_deleted", false)
    .order("created_at", { ascending: true })
    .limit(limit);

  if (scopedClinicId) {
    query = query.eq("clinic_id", scopedClinicId);
  }

  const { data: rows } = await query;
  let processed = 0;
  let succeeded = 0;
  let failed = 0;

  for (const row of rows || []) {
    processed++;
    const res = await processSingleAiJob(svc, String(row.id));
    if (res.ok) succeeded++;
    else failed++;
  }
  return { processed, succeeded, failed };
}
