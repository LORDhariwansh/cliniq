import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { normalizeE164 } from "../_shared/security.ts";
import { runConversationTurn } from "../_shared/whatsapp/conversationEngine.ts";
import {
  authenticateStaffCaller,
  createServiceClient,
  getClinicVaultSecrets,
  getCorsHeaders,
  jsonResponse,
  redactPiiText,
} from "../_shared/security.ts";

const EMERGENCY_RE =
  /\b(chest pain|difficulty breathing|can't breathe|cannot breathe|severe bleeding|unconscious|fainted|anaphylaxis|swelling of throat|emergency)\b/i;
const HANDOVER_RE =
  /\b(human|agent|receptionist|talk to staff|operator|manager|doctor se baat|complaint)\b/i;
const DIAGNOSIS_RE =
  /\b(diagnose|what medicine should i take|prescribe|which tablet|dosage for me|treat my rash)\b/i;

function buildDeterministicFaqReply(
  query: string,
  clinic: any,
  settings: any,
  doctors: any[],
  faqs: any[],
): { reply: string; matchedBy: string } {
  const q = query.toLowerCase();
  const sym = settings?.currency_symbol ?? "₹";
  const clinicName = clinic?.name ?? "CLINIQ Dermatology Clinic";

  for (const f of faqs) {
    const kws: string[] = Array.isArray(f.keywords) ? f.keywords : [];
    const matched = kws.some((k) => k && q.includes(String(k).toLowerCase()));
    if (matched) {
      return { reply: f.answer, matchedBy: `FAQ:${f.category}` };
    }
  }

  if (q.includes("fee") || q.includes("charge") || q.includes("price") || q.includes("cost")) {
    const list = doctors
      .map((d) => `${d.full_name} (${d.specialization}): ${sym}${d.consultation_fee}`)
      .join("; ");
    return {
      reply: `Consultation fees at ${clinicName} start at ${sym}${settings?.default_consultation_fee ?? 600}.${list ? ` Doctors: ${list}.` : ""}`,
      matchedBy: "CLINIC_FEES",
    };
  }
  if (q.includes("address") || q.includes("location") || q.includes("where") || q.includes("parking")) {
    return {
      reply: `${clinicName} is located at ${clinic?.address ?? ""}, ${clinic?.city ?? ""}.${settings?.parking_info ? ` Parking: ${settings.parking_info}.` : ""}${settings?.google_maps_url ? ` Maps: ${settings.google_maps_url}` : ""}`,
      matchedBy: "CLINIC_LOCATION",
    };
  }
  if (q.includes("doctor") || q.includes("available") || q.includes("slot") || q.includes("book")) {
    const names = doctors.map((d) => `${d.full_name} (${d.specialization})`).join(", ");
    return {
      reply: `Available doctors at ${clinicName}: ${names || "Dermatology Specialists"}. Let me know your preferred doctor and date to check open appointment slots.`,
      matchedBy: "DOCTOR_AVAILABILITY",
    };
  }

  return {
    reply: `Welcome to ${clinicName}! Ask about doctor availability, consultation fees, timings, address/parking, or say "receptionist" to speak with our front desk.`,
    matchedBy: "DEFAULT_MENU",
  };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: getCorsHeaders(req) });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, req);
  }

  const svc = createServiceClient();
  const auth = await authenticateStaffCaller(req, svc, ["ADMIN", "DOCTOR", "RECEPTIONIST"]);
  if (auth instanceof Response) return auth;

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400, req);
  }

  // Handle stateful Reception WhatsApp AI Simulator requests cleanly
  if (body?.action === "simulate") {
    const simPhone = normalizeE164(body?.phone_number) || "+919820111221";
    const simName = String(body?.whatsapp_name ?? "Patient").trim() || "Patient";
    const simText = String(body?.message_text ?? body?.message ?? "").trim() || "Hi";
    const buttonId = typeof body?.button_id === "string" ? body.button_id : null;

    let { data: contact } = await svc
      .from("whatsapp_contacts")
      .select("*")
      .eq("clinic_id", auth.clinicId)
      .eq("phone_number", simPhone)
      .eq("is_deleted", false)
      .limit(1)
      .maybeSingle();

    if (!contact) {
      const digits10 = simPhone.replace(/\D/g, "").slice(-10);
      const { data: matchingPatient } = digits10.length >= 10
        ? await svc
            .from("patients")
            .select("id")
            .eq("clinic_id", auth.clinicId)
            .eq("is_deleted", false)
            .ilike("phone", `%${digits10}`)
            .limit(1)
            .maybeSingle()
        : { data: null };

      const { data: createdC, error: createCErr } = await svc
        .from("whatsapp_contacts")
        .insert({
          clinic_id: auth.clinicId,
          phone_number: simPhone,
          whatsapp_name: simName,
          patient_id: matchingPatient?.id ?? null,
          consent_status: "OPTED_IN",
          preferred_language: "en",
          last_inbound_at: new Date().toISOString(),
        })
        .select("*")
        .single();
      if (createCErr && createCErr.code === "23505") {
        const { data: existingC } = await svc
          .from("whatsapp_contacts")
          .update({
            is_deleted: false,
            whatsapp_name: simName,
            last_inbound_at: new Date().toISOString(),
          })
          .eq("clinic_id", auth.clinicId)
          .eq("phone_number", simPhone)
          .select("*")
          .maybeSingle();
        contact = existingC;
      } else {
        if (createCErr) {
          console.error("[ai-assistant] contact insert error:", createCErr.message);
        }
        contact = createdC;
      }
    }

    if (!contact) {
      return jsonResponse({ error: "Failed to initialize simulator contact" }, 500, req);
    }

    let { data: conv } = await svc
      .from("whatsapp_conversations")
      .select("*")
      .eq("clinic_id", auth.clinicId)
      .eq("contact_id", contact.id)
      .eq("is_deleted", false)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!conv) {
      const { data: createdConv, error: createConvErr } = await svc
        .from("whatsapp_conversations")
        .insert({
          clinic_id: auth.clinicId,
          contact_id: contact.id,
          status: "OPEN",
          ai_enabled: true,
          conversation_state: { state: "IDLE", whatsapp_contact_id: contact.id },
          unread_count: 1,
          last_message_preview: simText.slice(0, 200),
          last_message_at: new Date().toISOString(),
        })
        .select("*")
        .single();
      if (createConvErr) {
        return jsonResponse({ error: createConvErr.message }, 500, req);
      }
      conv = createdConv;
    }

    if (!conv) {
      return jsonResponse({ error: "Failed to initialize simulator conversation" }, 500, req);
    }

    const { data: simMsgRow } = await svc.from("whatsapp_messages").insert({
      clinic_id: auth.clinicId,
      conversation_id: conv.id,
      direction: "INBOUND",
      sender_type: "PATIENT",
      message_type: buttonId ? "INTERACTIVE" : "TEXT",
      message_content: simText.slice(0, 2000),
      structured_payload: { simulated: true, ...(buttonId ? { button_id: buttonId } : {}) },
      delivery_status: "SIMULATED",
    }).select("id").single();

    const [{ data: cfg }, vaultSecrets] = await Promise.all([
      svc
        .from("whatsapp_ai_configs")
        .select("ai_enabled, gemini_model, system_instructions, greeting_message, booking_behavior, temperature, max_history_turns, auto_handover_on_unknown, unknown_threshold, require_otp_for_cancel_reschedule, cancellation_cutoff_hours")
        .eq("clinic_id", auth.clinicId)
        .eq("is_deleted", false)
        .limit(1)
        .maybeSingle(),
      getClinicVaultSecrets(svc, auth.clinicId),
    ]);

    const cleanUpper = simText.trim().toUpperCase();
    const isComplianceToggle = ["STOP", "UNSUBSCRIBE", "OPTOUT", "START", "RESUME", "OPTIN"].includes(cleanUpper);
    if ((!conv.ai_enabled || cfg?.ai_enabled === false) && !isComplianceToggle) {
      await svc
        .from("whatsapp_conversations")
        .update({
          unread_count: Number(conv.unread_count ?? 0) + 1,
          last_message_preview: simText.slice(0, 200),
          last_message_at: new Date().toISOString(),
        })
        .eq("id", conv.id);

      return jsonResponse(
        {
          ok: true,
          paused: true,
          conversation_id: conv.id,
          intent: conv.current_intent || "HUMAN_HANDOFF",
          state: conv.conversation_state?.state || "HUMAN_HANDOFF",
          reply: "[AI Paused — Receptionist Takeover Active] Inbound patient message logged without sending a competing AI reply.",
          handover: true,
          ai_latency_ms: 0,
        },
        200,
        req,
      );
    }

    const geminiKey = String(vaultSecrets.gemini_api_key || Deno.env.get("GEMINI_API_KEY") || "").trim();
    const outcome = await runConversationTurn({
      svc,
      clinicId: auth.clinicId,
      conversation: conv as any,
      contact: contact as any,
      inboundText: simText,
      inboundMessageId: simMsgRow?.id ? String(simMsgRow.id) : null,
      buttonId,
      aiConfig: (cfg || {}) as any,
      geminiApiKey: geminiKey,
    });

    const [{ error: convUpdateErr }] = await Promise.all([
      svc
        .from("whatsapp_conversations")
        .update({
          conversation_state: outcome.nextStateContext,
          current_intent: outcome.intent,
          last_interaction_id: simMsgRow?.id ? String(simMsgRow.id) : conv.last_interaction_id || null,
          status: outcome.handover ? "HUMAN_REQUIRED" : outcome.intent === "OPT_OUT" ? "RESOLVED" : "ACTIVE",
          ai_enabled: outcome.handover || outcome.intent === "OPT_OUT" ? false : true,
          handover_reason: outcome.handover ? outcome.intent : null,
          last_message_preview: outcome.reply.slice(0, 200),
          last_message_at: new Date().toISOString(),
        })
        .eq("id", conv.id),
      svc
        .from("whatsapp_contacts")
        .update({
          preferred_language: outcome.nextStateContext.language === "Hindi" ? "hi" : "en",
          ...(outcome.nextStateContext.patient_id ? { patient_id: outcome.nextStateContext.patient_id } : {}),
        })
        .eq("id", contact.id),
    ]);

    if (convUpdateErr) {
      console.error("[ai-assistant simulate] state save error:", convUpdateErr.message);
    }

    await svc.from("whatsapp_messages").insert({
      clinic_id: auth.clinicId,
      conversation_id: conv.id,
      direction: "OUTBOUND",
      sender_type: outcome.intent === "OPT_OUT" || outcome.intent === "MEDICAL_EMERGENCY" ? "SYSTEM" : "AI_BOT",
      message_type: outcome.buttons ? "INTERACTIVE" : "TEXT",
      message_content: outcome.reply,
      structured_payload: {
        simulated: true,
        intent: outcome.intent,
        state: outcome.stateAfter,
        ...(outcome.buttons ? { buttons: outcome.buttons } : {}),
      },
      delivery_status: "SIMULATED",
      ai_latency_ms: outcome.aiLatencyMs,
    });

    return jsonResponse(
      {
        ok: true,
        conversation_id: conv.id,
        intent: outcome.intent,
        state: outcome.stateAfter,
        reply: outcome.reply,
        buttons: outcome.buttons,
        handover: outcome.handover,
        ai_latency_ms: outcome.aiLatencyMs,
      },
      200,
      req,
    );
  }

  const userMessage = String(body?.message ?? "").trim();
  if (!userMessage) {
    return jsonResponse({ error: "Message is required" }, 400, req);
  }

  // Per-clinic AI simulator abuse limit (<= 20 calls/min recorded in audit logs)
  const oneMinAgo = new Date(Date.now() - 60_000).toISOString();
  const { count: recentAiCalls } = await svc
    .from("audit_logs")
    .select("id", { count: "exact", head: true })
    .eq("clinic_id", auth.clinicId)
    .eq("action", "AI_ASSISTANT_QUERY")
    .gte("created_at", oneMinAgo);

  if ((recentAiCalls ?? 0) >= 20) {
    return jsonResponse(
      { error: "Clinic AI assistant rate limit exceeded (max 20/min). Please retry shortly.", code: "RATE_LIMIT" },
      429,
      req,
    );
  }

  // Fetch strictly public, non-PHI clinic information
  const [{ data: clinic }, { data: settings }, { data: doctors }, { data: faqs }, { data: config }] =
    await Promise.all([
      svc.from("clinics").select("name, phone, address, city, state").eq("id", auth.clinicId).maybeSingle(),
      svc
        .from("clinic_settings")
        .select(
          "currency_symbol, default_consultation_fee, working_hours, weekly_holidays, google_maps_url, emergency_contact, emergency_instructions, parking_info, payment_methods, home_consultation_available, lab_test_info, departments",
        )
        .eq("clinic_id", auth.clinicId)
        .eq("is_deleted", false)
        .maybeSingle(),
      svc
        .from("doctors")
        .select("id, full_name, specialization, department, consultation_fee")
        .eq("clinic_id", auth.clinicId)
        .eq("is_active", true)
        .eq("is_deleted", false),
      svc
        .from("whatsapp_faqs")
        .select("question, answer, category, keywords")
        .eq("clinic_id", auth.clinicId)
        .eq("is_active", true)
        .eq("is_deleted", false)
        .limit(25),
      svc
        .from("whatsapp_ai_configs")
        .select("ai_enabled, gemini_model, system_instructions, temperature")
        .eq("clinic_id", auth.clinicId)
        .eq("is_deleted", false)
        .limit(1)
        .maybeSingle(),
    ]);

  await svc.from("audit_logs").insert({
    clinic_id: auth.clinicId,
    user_id: auth.userId,
    action: "AI_ASSISTANT_QUERY",
    entity_type: "AIAssistant",
    entity_id: auth.clinicId,
    details: `Query (${userMessage.length} chars) processed with non-PHI clinic context`,
  });

  if (EMERGENCY_RE.test(userMessage)) {
    const clinicName = clinic?.name ?? "CLINIQ Dermatology Clinic";
    return jsonResponse(
      {
        reply: `MEDICAL EMERGENCY NOTICE (${clinicName}): ${
          settings?.emergency_instructions ||
          "Please seek immediate care at the nearest hospital emergency department."
        } Emergency desk: ${settings?.emergency_contact || clinic?.phone || "108 / Local EMS"}.`,
        handover_required: true,
        emergency: true,
        model_used: "safety-guardrail",
        phi_transmitted: false,
      },
      200,
      req,
    );
  }

  if (HANDOVER_RE.test(userMessage)) {
    return jsonResponse(
      {
        reply: `I have flagged this chat for a human receptionist at ${clinic?.name ?? "the clinic"}. Staff can respond directly from the CMS inbox.`,
        handover_required: true,
        model_used: "handover-router",
        phi_transmitted: false,
      },
      200,
      req,
    );
  }

  if (DIAGNOSIS_RE.test(userMessage)) {
    return jsonResponse(
      {
        reply: `I cannot diagnose skin conditions or recommend medications. Would you like to check available consultation slots with our dermatologist?`,
        handover_required: false,
        model_used: "clinical-guardrail",
        phi_transmitted: false,
      },
      200,
      req,
    );
  }

  // Strip any accidental phone numbers or email addresses before forwarding prompt to Gemini
  const sanitizedPrompt = redactPiiText(userMessage).slice(0, 800);
  const vaultSecrets = await getClinicVaultSecrets(svc, auth.clinicId);
  const geminiKey = (vaultSecrets.gemini_api_key || Deno.env.get("GEMINI_API_KEY") || "").trim();

  if (!geminiKey) {
    const det = buildDeterministicFaqReply(userMessage, clinic, settings, doctors ?? [], faqs ?? []);
    return jsonResponse(
      {
        reply: det.reply,
        fallback_used: true,
        fallback_reason: "GEMINI_API_KEY_NOT_CONFIGURED",
        matched_by: det.matchedBy,
        phi_transmitted: false,
      },
      200,
      req,
    );
  }

  const candidateModels = Array.from(
    new Set([config?.gemini_model || "gemini-2.5-flash", "gemini-2.5-flash", "gemini-2.0-flash"]),
  );

  // Public non-PHI context ONLY
  const safeDoctors = (doctors ?? []).map((d: any) => ({
    name: d.full_name,
    specialization: d.specialization,
    department: d.department,
    fee: d.consultation_fee,
  }));

  const systemInstruction = [
    `You are the front-desk AI assistant for "${clinic?.name ?? "CLINIQ Dermatology Clinic"}".`,
    `Support English, Hindi, and Hinglish naturally.`,
    `Strict safety rules:`,
    `- NEVER request or output patient health records, diagnoses, or prescriptions.`,
    `- NEVER invent doctor schedules, prices, or clinic policies.`,
    `- Base answers strictly on the non-PHI clinic catalogue below.`,
    `Public Clinic Profile: Address=${clinic?.address ?? ""}, ${clinic?.city ?? ""}, Phone=${clinic?.phone ?? ""}, Fee=${settings?.currency_symbol ?? "₹"}${settings?.default_consultation_fee ?? 600}, Maps=${settings?.google_maps_url ?? "N/A"}, Parking=${settings?.parking_info ?? "N/A"}, HomeConsultation=${Boolean(settings?.home_consultation_available)}, PaymentMethods=${JSON.stringify(settings?.payment_methods ?? [])}, Hours=${JSON.stringify(settings?.working_hours ?? {})}.`,
    `Doctors: ${JSON.stringify(safeDoctors)}`,
    `FAQs: ${JSON.stringify((faqs ?? []).map((f: any) => ({ q: f.question, a: f.answer })))}`,
    config?.system_instructions ? `Additional instructions: ${config.system_instructions}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  for (const model of candidateModels) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 9000);
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: "user", parts: [{ text: sanitizedPrompt }] }],
            generationConfig: {
              temperature: Number(config?.temperature ?? 0.3),
              maxOutputTokens: 320,
            },
          }),
          signal: controller.signal,
        },
      );
      clearTimeout(t);

      if (resp.status === 429) {
        const det = buildDeterministicFaqReply(userMessage, clinic, settings, doctors ?? [], faqs ?? []);
        return jsonResponse(
          {
            reply: det.reply,
            fallback_used: true,
            fallback_reason: "GEMINI_RATE_LIMITED",
            matched_by: det.matchedBy,
            phi_transmitted: false,
          },
          200,
          req,
        );
      }

      if (resp.ok) {
        const json = await resp.json();
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) {
          return jsonResponse(
            {
              reply: text,
              fallback_used: false,
              model_used: model,
              phi_transmitted: false,
            },
            200,
            req,
          );
        }
      }
    } catch {
      // Try next fallback model or deterministic response
    }
  }

  const det = buildDeterministicFaqReply(userMessage, clinic, settings, doctors ?? [], faqs ?? []);
  return jsonResponse(
    {
      reply: det.reply,
      fallback_used: true,
      fallback_reason: "GEMINI_UNAVAILABLE",
      matched_by: det.matchedBy,
      phi_transmitted: false,
    },
    200,
    req,
  );
});
