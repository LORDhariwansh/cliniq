import {
  classifyPatientMessage,
  type SlotPreference,
} from "./intentClassifier.ts";
import { loadClinicPublicContext, matchClinicFaq } from "./clinicContext.ts";
import {
  createWhatsAppAppointment,
  executeOtpAppointmentMutation,
  findExistingPatientByPhone,
  findExistingSameDayAppointment,
  findUpcomingAppointmentsForPhone,
  formatTime12,
  generateOtpCodeAndHash,
  getAvailableSlotsForDate,
  verifyOtpCodeHash,
} from "./bookingEngine.ts";
import { analyzeAndRespondWithGemini } from "./geminiResponder.ts";
import type {
  ClinicPublicContext,
  ConversationStateContext,
  ConversationStateName,
  EngineOutcome,
  InteractiveButton,
  OfferedSlot,
  SupabaseClientLike,
} from "./types.ts";

function getGraphVersion(): string {
  return (globalThis as any).Deno?.env?.get?.("META_GRAPH_VERSION") ?? "v22.0";
}

function toMetaRecipientDigitsLocal(e164: string): string {
  return String(e164 || "").replace(/^\+/, "");
}

function defaultIstTodayIso(nowMs = Date.now()): string {
  return new Date(nowMs + 5.5 * 3600_000).toISOString().slice(0, 10);
}

function defaultIstTomorrowIso(nowMs = Date.now()): string {
  return new Date(nowMs + 5.5 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
}

function formatHumanDate(dateIso: string, nowMs = Date.now()): string {
  const today = defaultIstTodayIso(nowMs);
  const tmrw = defaultIstTomorrowIso(nowMs);
  const dt = new Date(`${dateIso}T00:00:00Z`);
  const short = dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  if (dateIso === today) return `today (${short})`;
  if (dateIso === tmrw) return `tomorrow (${short})`;
  return short;
}

function normalizeState(raw: any, contactId: string, patientId?: string | null): ConversationStateContext {
  const validStates = new Set<ConversationStateName>([
    "IDLE",
    "GREETING",
    "APPOINTMENT_INTENT",
    "SELECTING_DOCTOR",
    "SELECTING_DATE",
    "SELECTING_SLOT",
    "COLLECTING_PATIENT_DETAILS",
    "AWAITING_CONFIRMATION",
    "BOOKING_IN_PROGRESS",
    "BOOKED",
    "CANCELLATION",
    "RESCHEDULING",
    "HUMAN_HANDOFF",
    "CLOSED",
  ]);
  const rawState = String(raw?.state || "IDLE").toUpperCase();
  const mappedState: ConversationStateName =
    rawState === "NEW"
      ? "IDLE"
      : rawState === "BOOKING"
      ? "BOOKING_IN_PROGRESS"
      : validStates.has(rawState as ConversationStateName)
      ? (rawState as ConversationStateName)
      : "IDLE";

  return {
    ...(raw && typeof raw === "object" ? raw : {}),
    whatsapp_contact_id: raw?.whatsapp_contact_id || contactId,
    patient_id: raw?.patient_id ?? patientId ?? null,
    state: mappedState,
  };
}

function pickConciseSuggestions(allSlots: OfferedSlot[], count = 3): OfferedSlot[] {
  return allSlots.slice(0, count);
}

function filterSlotsByPreference(
  allSlots: OfferedSlot[],
  pref: SlotPreference | null,
  previousOffered: OfferedSlot[],
): OfferedSlot[] {
  if (!pref || allSlots.length === 0) return allSlots.slice(0, 3);
  if (pref === "morning") {
    const m = allSlots.filter((s) => s.start_time < "12:00:00");
    if (m.length > 0) return m.slice(0, 3);
  }
  if (pref === "afternoon") {
    const a = allSlots.filter((s) => s.start_time >= "12:00:00" && s.start_time < "16:00:00");
    if (a.length > 0) return a.slice(0, 3);
  }
  if (pref === "evening") {
    const e = allSlots.filter((s) => s.start_time >= "16:00:00");
    if (e.length > 0) return e.slice(0, 3);
  }
  if (pref === "later") {
    const lastOfferedTime = previousOffered[previousOffered.length - 1]?.start_time || "00:00:00";
    const after = allSlots.filter((s) => s.start_time > lastOfferedTime);
    if (after.length > 0) return after.slice(0, 3);
    return allSlots.slice(-3);
  }
  if (pref === "earlier") {
    return allSlots.slice(0, 3);
  }
  return allSlots.slice(0, 3);
}

function formatSlotPrompt(
  doctorName: string,
  dateIso: string,
  suggestions: OfferedSlot[],
  lang: "English" | "Hindi" | "Hinglish",
  nowMs: number,
  introPrefix?: string,
): { text: string; buttons: InteractiveButton[] } {
  const dateLabel = formatHumanDate(dateIso, nowMs);
  const times = suggestions.map((s) => `*${s.display_time}*`);
  const choiceStr =
    times.length === 1
      ? times[0]
      : times.length === 2
      ? `${times[0]} or ${times[1]}`
      : `${times[0]}, ${times[1]}, or ${times[2]}`;

  const prefix = introPrefix ? `${introPrefix}\n\n` : "";
  const text =
    lang === "Hindi" || lang === "Hinglish"
      ? `${prefix}${doctorName} ${dateLabel} ko available hain 😊 Kya ${choiceStr} aapke liye theek rahega?`
      : `${prefix}${doctorName} is available ${dateLabel} 😊 Would ${choiceStr} work better for you?`;

  const buttons = suggestions.slice(0, 3).map((s) => ({
    id: `slot:${dateIso}|${s.start_time}`,
    title: s.display_time,
  }));
  return { text, buttons };
}

function buildActiveContinuationPrompt(
  state: ConversationStateContext,
  lang: "English" | "Hindi" | "Hinglish",
  nowMs: number,
): { text: string; buttons?: InteractiveButton[] } {
  const isHi = lang === "Hindi" || lang === "Hinglish";
  if (state.state === "AWAITING_CONFIRMATION" && state.selected_slot_label && state.selected_date) {
    return {
      text: isHi
        ? `Ji! Hum ${formatHumanDate(state.selected_date, nowMs)} *${state.selected_slot_label}* (${state.selected_doctor_name}) hold kar rahe hain. Confirm karne ke liye *YES* likhein ya time change batayein.`
        : `Hi! We're still holding *${state.selected_slot_label}* ${formatHumanDate(state.selected_date, nowMs)} with ${state.selected_doctor_name}. Reply *YES* to confirm, or let me know if you want another time.`,
      buttons: [
        { id: "confirm_booking_yes", title: "Confirm Booking" },
        { id: "confirm_booking_no", title: "Cancel" },
      ],
    };
  }
  if (state.state === "COLLECTING_PATIENT_DETAILS" && state.selected_slot_label) {
    return {
      text: isHi
        ? `Ji! ${state.selected_slot_label} ke liye please patient ka poora naam batayein?`
        : `Hi there! Just need the patient's full name to finish your *${state.selected_slot_label}* booking 😊`,
    };
  }
  if (state.state === "SELECTING_SLOT" && state.offered_slots && state.offered_slots.length > 0 && state.selected_date) {
    const s = state.offered_slots.slice(0, 2).map((x) => `*${x.display_time}*`).join(" or ");
    return {
      text: isHi
        ? `Ji! ${formatHumanDate(state.selected_date, nowMs)} ke liye ${s} mein se kaun sa time sahi rahega?`
        : `Hi! Which time works best for you ${formatHumanDate(state.selected_date, nowMs)} — ${s}?`,
      buttons: state.offered_slots.slice(0, 3).map((x) => ({
        id: `slot:${state.selected_date}|${x.start_time}`,
        title: x.display_time,
      })),
    };
  }
  if (state.state === "SELECTING_DATE") {
    return {
      text: isHi
        ? `Ji! Aap kis din aana chahengi/chahenge — aaj ya kal?`
        : `Hi! Which day would you prefer to visit — today or tomorrow?`,
    };
  }
  return {
    text: isHi
      ? `Ji! Batayein kis doctor ya din ke liye booking karni hai?`
      : `Hi! Let me know which date or time you'd like to continue with 😊`,
  };
}

function formatSummaryAndAskConfirm(
  doctorName: string,
  dateIso: string,
  slotLabel: string,
  patientName: string,
  fee: number,
  currencySymbol: string,
  lang: "English" | "Hindi" | "Hinglish",
  nowMs: number,
  leadNote?: string,
): { text: string; buttons: InteractiveButton[] } {
  const dateLabel = formatHumanDate(dateIso, nowMs);
  const head = leadNote ? `${leadNote}\n\n` : "";
  const isHi = lang === "Hindi" || lang === "Hinglish";
  const text = isHi
    ? `${head}Please appointment details confirm karein:\n• Doctor: ${doctorName}\n• Date: ${dateLabel}\n• Time: *${slotLabel}*\n• Patient: ${patientName}\n• Fee: ${currencySymbol}${fee}\n\nConfirm karne ke liye *YES* likhein ya time/date badalna ho to batayein.`
    : `${head}Please confirm your booking details:\n• Doctor: ${doctorName}\n• Date: ${dateLabel}\n• Time: *${slotLabel}*\n• Patient: ${patientName}\n• Fee: ${currencySymbol}${fee}\n\nReply *YES* to book or let me know if you want to change anything.`;
  return {
    text,
    buttons: [
      { id: "confirm_booking_yes", title: "Confirm Booking" },
      { id: "confirm_booking_no", title: "Cancel" },
    ],
  };
}

export async function dispatchMetaConversationReply(params: {
  phoneId: string;
  accessToken: string;
  recipientE164: string;
  text: string;
  buttons?: InteractiveButton[];
}): Promise<{ ok: boolean; wamid?: string; error?: string }> {
  const to = toMetaRecipientDigitsLocal(params.recipientE164);
  const url = `https://graph.facebook.com/${getGraphVersion()}/${encodeURIComponent(params.phoneId)}/messages`;

  const canSendInteractive =
    Array.isArray(params.buttons) &&
    params.buttons.length >= 1 &&
    params.buttons.length <= 3;

  const payload = canSendInteractive
    ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: params.text.slice(0, 1024) },
          action: {
            buttons: params.buttons!.slice(0, 3).map((b) => ({
              type: "reply",
              reply: {
                id: b.id.slice(0, 200),
                title: b.title.slice(0, 20),
              },
            })),
          },
        },
      }
    : {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: { preview_url: false, body: params.text.slice(0, 4096) },
      };

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(9500),
  });

  const data = await resp.json().catch(() => ({}));
  if (resp.ok) {
    return { ok: true, wamid: data?.messages?.[0]?.id };
  }
  const eObj = data?.error ?? {};
  const msg = [
    eObj.message || `Meta HTTP ${resp.status}`,
    eObj.code ? `[code ${eObj.code}${eObj.error_subcode ? `/${eObj.error_subcode}` : ""}]` : "",
    eObj.error_user_msg || eObj.error_data?.details || "",
    eObj.fbtrace_id ? `(fbtrace_id: ${eObj.fbtrace_id})` : "",
  ]
    .filter(Boolean)
    .join(" — ");
  return { ok: false, error: msg.slice(0, 450) };
}

function resolveDoctor(
  clinicCtx: ClinicPublicContext,
  text: string,
  buttonAction?: string,
  prevDoctorId?: string,
  aiDoctorName?: string | null,
) {
  if (buttonAction?.startsWith("doc:")) {
    const id = buttonAction.slice(4);
    const found = clinicCtx.doctors.find((d) => d.id === id);
    if (found) return found;
  }
  const combined = `${text} ${aiDoctorName || ""}`.toLowerCase();
  const byName = clinicCtx.doctors.find((d) => {
    const tokens = d.full_name.toLowerCase().replace(/^dr\.?\s*/i, "").split(/\s+/);
    return tokens.some((t) => t.length >= 3 && combined.includes(t));
  });
  if (byName) return byName;

  if (prevDoctorId) {
    const prev = clinicCtx.doctors.find((d) => d.id === prevDoctorId);
    if (prev) return prev;
  }
  if (clinicCtx.doctors.length === 1) return clinicCtx.doctors[0];
  return null;
}

export async function runConversationTurn(params: {
  svc: SupabaseClientLike;
  clinicId: string;
  conversation: {
    id: string;
    contact_id: string;
    status: string;
    ai_enabled: boolean;
    last_interaction_id?: string | null;
    conversation_state?: any;
  };
  contact: {
    id: string;
    phone_number: string;
    whatsapp_name?: string | null;
    patient_id?: string | null;
    preferred_language?: string | null;
  };
  inboundText: string;
  inboundMessageId?: string | null;
  buttonId?: string | null;
  aiConfig: {
    ai_enabled?: boolean;
    gemini_model?: string | null;
    system_instructions?: string | null;
    greeting_message?: string | null;
    booking_behavior?: {
      max_slots_per_message?: number;
      offer_slot_buttons?: boolean;
      collect_age?: boolean;
      collect_visit_reason?: boolean;
      confirm_before_booking?: boolean;
      allow_walkin_fallback?: boolean;
    } | null;
    temperature?: number;
    max_history_turns?: number;
    auto_handover_on_unknown?: boolean;
    unknown_threshold?: number;
    require_otp_for_cancel_reschedule?: boolean;
    cancellation_cutoff_hours?: number;
    whatsapp_enabled?: boolean;
    whatsapp_phone_number_id?: string | null;
  };
  geminiApiKey: string;
  nowMs?: number;
}): Promise<EngineOutcome> {
  const startedAt = Date.now();
  const nowMs = params.nowMs ?? Date.now();
  const prevState = normalizeState(
    params.conversation.conversation_state,
    params.contact.id,
    params.contact.patient_id,
  );
  const stateBefore = prevState.state;

  // Duplicate message ID guard
  const inboundMsgId = params.inboundMessageId?.trim() || null;
  if (
    inboundMsgId &&
    (prevState.last_processed_message_id === inboundMsgId ||
      params.conversation.last_interaction_id === inboundMsgId)
  ) {
    return {
      duplicate: true,
      reply: "",
      intent: prevState.current_intent || "UNKNOWN",
      stateBefore,
      stateAfter: stateBefore,
      handover: false,
      aiUsed: false,
      aiLatencyMs: 0,
      nextStateContext: prevState,
    };
  }

  let cls = classifyPatientMessage(
    params.inboundText,
    params.buttonId,
    stateBefore,
    prevState.last_question ?? null,
    nowMs,
  );

  const clinicCtx = await loadClinicPublicContext(params.svc, params.clinicId);
  let lang: "English" | "Hindi" | "Hinglish" = cls.language || prevState.language || "English";

  // Check if contact is already an existing registered patient in DB
  const existingPatient = await findExistingPatientByPhone(
    params.svc,
    params.clinicId,
    params.contact.phone_number,
    prevState.patient_id || params.contact.patient_id,
  );

  const activeBookingStates = new Set<ConversationStateName>([
    "APPOINTMENT_INTENT",
    "SELECTING_DOCTOR",
    "SELECTING_DATE",
    "SELECTING_SLOT",
    "COLLECTING_PATIENT_DETAILS",
    "AWAITING_CONFIRMATION",
  ]);
  const inActiveBooking = activeBookingStates.has(stateBefore);

  const nextState: ConversationStateContext = {
    ...prevState,
    whatsapp_contact_id: params.contact.id,
    patient_id: existingPatient?.id ?? prevState.patient_id ?? params.contact.patient_id ?? null,
    patient_name: existingPatient?.full_name || prevState.patient_name,
    patient_type:
      cls.patientTypeHint ||
      prevState.patient_type ||
      (existingPatient ? "EXISTING" : undefined),
    age: cls.extractedAge ?? prevState.age ?? null,
    reason: cls.extractedReason ?? prevState.reason,
    language: lang,
    last_processed_message_id: inboundMsgId ?? prevState.last_processed_message_id ?? null,
  };

  const finalize = (
    partial: Omit<EngineOutcome, "stateBefore" | "aiLatencyMs"> & { aiLatencyMs?: number },
  ): EngineOutcome => ({
    ...partial,
    stateBefore,
    aiLatencyMs: partial.aiLatencyMs ?? Math.max(1, Date.now() - startedAt),
    nextStateContext: {
      ...partial.nextStateContext,
      whatsapp_contact_id: params.contact.id,
      patient_id: partial.nextStateContext.patient_id ?? nextState.patient_id ?? null,
      language: partial.nextStateContext.language || lang,
      current_intent: partial.intent,
      last_processed_message_id: inboundMsgId ?? partial.nextStateContext.last_processed_message_id ?? null,
      last_reply_preview: partial.reply.slice(0, 180),
    },
  });

  const replySameDayLimit = async (
    existingAppt: NonNullable<Awaited<ReturnType<typeof findExistingSameDayAppointment>>>,
    dateIso: string,
    doctorId?: string,
    doctorName?: string,
    aiUsed = false,
    aiLatencyMs?: number,
  ) => {
    const dateLabel = formatHumanDate(dateIso, nowMs);
    const todayIso = defaultIstTodayIso(nowMs);
    const tmrwIso = defaultIstTomorrowIso(nowMs);
    const nextDayIso = dateIso === todayIso ? tmrwIso : null;
    const nextDayFree = nextDayIso
      ? !(await findExistingSameDayAppointment(
          params.svc,
          params.clinicId,
          params.contact.phone_number,
          nextDayIso,
          nextState.patient_id,
        ))
      : false;

    const replyText =
      lang === "Hindi" || lang === "Hinglish"
        ? `Aapka *${dateLabel}* ko pehle se hi appointment (${existingAppt.appointment_number}, *${existingAppt.display_time}* — ${existingAppt.doctor_name}) book hai.\n\nWhatsApp par *ek din mein ek vyakti ke liye keval 1 appointment* book ho sakta hai. Kya aap apna existing appointment *Reschedule* karna chahenge ya *kisi aur din* ke liye book karein?`
        : `You already have an appointment *${dateLabel}* (${existingAppt.appointment_number} at *${existingAppt.display_time}* with ${existingAppt.doctor_name}).\n\nOn WhatsApp, only *1 appointment per person per day* can be booked. Would you like to *Reschedule* this visit or pick *another date*?`;

    const buttons: InteractiveButton[] = [
      { id: "menu_reschedule", title: "Reschedule Visit" },
      nextDayFree && nextDayIso
        ? { id: `date:${nextDayIso}`, title: "Book Tomorrow" }
        : { id: "menu_pick_date", title: "Pick Another Date" },
      { id: "menu_cancel", title: "Cancel Existing" },
    ];

    return finalize({
      reply: replyText,
      buttons,
      intent: "BOOK_APPOINTMENT",
      stateAfter: "SELECTING_DATE",
      handover: false,
      aiUsed,
      aiLatencyMs,
      nextStateContext: {
        ...nextState,
        state: "SELECTING_DATE",
        selected_doctor_id: doctorId || nextState.selected_doctor_id || existingAppt.doctor_id,
        selected_doctor_name: doctorName || nextState.selected_doctor_name || existingAppt.doctor_name,
        selected_date: undefined,
        selected_slot: undefined,
        selected_slot_label: undefined,
        offered_slots: undefined,
        last_question: "DATE",
        pending_action: "BOOK",
      },
    });
  };

  // ------------------------------------------------------------------
  // 1. OPT OUT / OPT IN
  // ------------------------------------------------------------------
  if (cls.intent === "OPT_OUT") {
    return finalize({
      reply: `You have been opted out of automated WhatsApp messages from ${clinicCtx.clinicName}. Reply START anytime to resume.`,
      intent: "OPT_OUT",
      stateAfter: "CLOSED",
      handover: false,
      aiUsed: false,
      nextStateContext: {
        state: "CLOSED",
        language: lang,
        booking_status: "NONE",
        last_question: null,
        pending_action: null,
      },
    });
  }
  if (cls.intent === "OPT_IN") {
    return finalize({
      reply: `Welcome back to ${clinicCtx.clinicName}! Automated messages are resumed. Reply anytime to book or ask a question.`,
      buttons: [
        { id: "menu_book", title: "Book Appointment" },
        { id: "menu_doctors", title: "Doctors & Fees" },
      ],
      intent: "OPT_IN",
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      nextStateContext: {
        state: "GREETING",
        language: lang,
        booking_status: "NONE",
        last_question: null,
        pending_action: null,
      },
    });
  }

  // ------------------------------------------------------------------
  // 2. EMERGENCY / EXPLICIT HUMAN HANDOVER
  // ------------------------------------------------------------------
  if (cls.intent === "MEDICAL_EMERGENCY") {
    return finalize({
      reply: `EMERGENCY NOTICE (${clinicCtx.clinicName}): ${clinicCtx.emergencyInstructions} Emergency Desk: ${clinicCtx.emergencyContact}. Please seek immediate emergency medical care rather than waiting for a WhatsApp reply.`,
      intent: "MEDICAL_EMERGENCY",
      stateAfter: "HUMAN_HANDOFF",
      handover: true,
      aiUsed: false,
      nextStateContext: {
        ...nextState,
        state: "HUMAN_HANDOFF",
        last_question: null,
      },
    });
  }
  if (cls.intent === "MEDICAL_ADVICE_OR_DIAGNOSIS") {
    const isHi = lang === "Hindi" || lang === "Hinglish";
    const safeMedicalReply = isHi
      ? `Main ${clinicCtx.clinicName} ka virtual receptionist hoon — main bimari ka diagnosis, dawai/dosage ya ilaj ki guarantee nahi de sakta 🙏 Sahi checkup ke liye please hamare dermatologist se milen. Kya main aapka appointment book kar doon ya receptionist se baat karwaun?`
      : `I'm the virtual receptionist at ${clinicCtx.clinicName}, so I cannot diagnose skin conditions, prescribe medicines/dosages, or promise treatment results. Let me help book a consultation with our dermatologist or connect you with clinic staff!`;
    return finalize({
      reply: inActiveBooking
        ? `${safeMedicalReply}\n\n${buildActiveContinuationPrompt(nextState, lang, nowMs).text}`
        : safeMedicalReply,
      buttons: [
        { id: "menu_book", title: "Book Consultation" },
        { id: "menu_staff", title: "Talk to Staff" },
      ],
      intent: "MEDICAL_ADVICE_OR_DIAGNOSIS",
      stateAfter: inActiveBooking ? stateBefore : "GREETING",
      handover: false,
      aiUsed: false,
      nextStateContext: {
        ...nextState,
        state: inActiveBooking ? stateBefore : "GREETING",
      },
    });
  }
  if (cls.intent === "HUMAN_HANDOVER") {
    return finalize({
      reply:
        lang === "Hindi" || lang === "Hinglish"
          ? `Bilkul! Main aapki chat ${clinicCtx.clinicName} ke receptionist ko transfer kar raha hoon. Woh abhi aapse baat karenge (Desk: ${clinicCtx.clinicPhone}).`
          : `Of course! I'm passing your chat over to our receptionist at ${clinicCtx.clinicName}, and they will reply shortly (Desk: ${clinicCtx.clinicPhone}).`,
      intent: "HUMAN_HANDOVER",
      stateAfter: "HUMAN_HANDOFF",
      handover: true,
      aiUsed: false,
      nextStateContext: {
        ...nextState,
        state: "HUMAN_HANDOFF",
        last_question: null,
      },
    });
  }

  // ------------------------------------------------------------------
  // 3. CANCELLATION / RESCHEDULING & OTP
  // ------------------------------------------------------------------
  if (cls.intent === "CANCEL_APPOINTMENT" || cls.intent === "RESCHEDULE_APPOINTMENT") {
    const upcoming = await findUpcomingAppointmentsForPhone(
      params.svc,
      params.clinicId,
      params.contact.phone_number,
      nowMs,
    );
    if (upcoming.length === 0) {
      return finalize({
        reply: `I couldn't find any upcoming appointments for this number at ${clinicCtx.clinicName}. Would you like to book a new visit instead?`,
        buttons: [
          { id: "menu_book", title: "Book New" },
          { id: "menu_staff", title: "Talk to Desk" },
        ],
        intent: cls.intent,
        stateAfter: "GREETING",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: "GREETING",
          booking_status: "NONE",
          last_question: null,
        },
      });
    }

    const target = upcoming[0];
    const mode = cls.intent === "CANCEL_APPOINTMENT" ? "CANCEL" : "RESCHEDULE";
    const flowState: ConversationStateName = mode === "CANCEL" ? "CANCELLATION" : "RESCHEDULING";
    const needOtp = params.aiConfig.require_otp_for_cancel_reschedule !== false;

    if (needOtp) {
      const { code, hashHex } = await generateOtpCodeAndHash();
      return finalize({
        reply: `Found your visit ${target.appointment_number} with ${target.doctor_name} (${formatHumanDate(target.appointment_date, nowMs)} at ${target.display_time}).\n\nFor security, please reply with this 6-digit code to ${mode.toLowerCase()}: *${code}*`,
        intent: cls.intent,
        stateAfter: flowState,
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: flowState,
          pending_action: mode,
          last_question: "OTP",
          target_appointment_id: target.id,
          target_appointment_label: `${target.appointment_number} (${target.appointment_date} ${target.display_time})`,
          selected_doctor_id: target.doctor_id,
          selected_doctor_name: target.doctor_name,
          otp_hash: hashHex,
          otp_expires_at: new Date(nowMs + 10 * 60_000).toISOString(),
          otp_attempts: 0,
          otp_verified: false,
        },
      });
    }

    if (mode === "CANCEL") {
      const res = await executeOtpAppointmentMutation({
        svc: params.svc,
        clinicId: params.clinicId,
        appointmentId: target.id,
        action: "CANCEL",
        cutoffHours: Number(params.aiConfig.cancellation_cutoff_hours ?? 2),
        nowMs,
      });
      return finalize({
        reply: res.message,
        intent: cls.intent,
        stateAfter: res.ok ? "CLOSED" : "HUMAN_HANDOFF",
        handover: !res.ok,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: res.ok ? "CLOSED" : "HUMAN_HANDOFF",
          pending_action: null,
          last_question: null,
        },
      });
    }
  }

  if (cls.intent === "OTP_VERIFICATION" && nextState.otp_hash && nextState.target_appointment_id) {
    if (!nextState.otp_expires_at || nowMs > Date.parse(nextState.otp_expires_at)) {
      return finalize({
        reply: "That verification code expired. Reply CANCEL or RESCHEDULE to get a new code.",
        intent: "OTP_VERIFICATION",
        stateAfter: "GREETING",
        handover: false,
        aiUsed: false,
        nextStateContext: { ...nextState, state: "GREETING", last_question: null, pending_action: null },
      });
    }
    const match = await verifyOtpCodeHash(cls.extractedOtp || "", nextState.otp_hash);
    if (!match) {
      const attempts = Number(nextState.otp_attempts || 0) + 1;
      if (attempts >= 3) {
        return finalize({
          reply: "Too many incorrect OTP attempts. Connecting you to our receptionist for safety.",
          intent: "OTP_VERIFICATION",
          stateAfter: "HUMAN_HANDOFF",
          handover: true,
          aiUsed: false,
          nextStateContext: { ...nextState, state: "HUMAN_HANDOFF", last_question: null },
        });
      }
      return finalize({
        reply: `That code didn't match (${3 - attempts} attempt(s) left). Please reply with the 6-digit code.`,
        intent: "OTP_VERIFICATION",
        stateAfter: stateBefore,
        handover: false,
        aiUsed: false,
        nextStateContext: { ...nextState, otp_attempts: attempts },
      });
    }

    if (nextState.pending_action === "CANCEL") {
      const res = await executeOtpAppointmentMutation({
        svc: params.svc,
        clinicId: params.clinicId,
        appointmentId: nextState.target_appointment_id,
        action: "CANCEL",
        cutoffHours: Number(params.aiConfig.cancellation_cutoff_hours ?? 2),
        nowMs,
      });
      return finalize({
        reply: res.message,
        intent: "OTP_VERIFICATION",
        stateAfter: res.ok ? "CLOSED" : "HUMAN_HANDOFF",
        handover: !res.ok,
        aiUsed: false,
        nextStateContext: { ...nextState, state: res.ok ? "CLOSED" : "HUMAN_HANDOFF", last_question: null },
      });
    }

    const docId = nextState.selected_doctor_id || clinicCtx.doctors[0]?.id;
    const targetDate = cls.extractedDateIso || defaultIstTomorrowIso(nowMs);
    const avail = docId
      ? await getAvailableSlotsForDate(params.svc, params.clinicId, docId, targetDate, 3, nowMs)
      : null;
    if (avail && avail.available) {
      const prompt = formatSlotPrompt(
        avail.doctorName,
        targetDate,
        avail.slots,
        lang,
        nowMs,
        "Verified! 👍",
      );
      return finalize({
        reply: prompt.text,
        buttons: prompt.buttons,
        intent: "RESCHEDULE_APPOINTMENT",
        stateAfter: "RESCHEDULING",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: "RESCHEDULING",
          otp_verified: true,
          last_question: "RESCHEDULE_DATE_OR_SLOT",
          selected_date: targetDate,
          offered_slots: avail.slots,
          all_day_slots: avail.allSlots,
        },
      });
    }
  }

  if (stateBefore === "RESCHEDULING" && nextState.otp_verified && nextState.target_appointment_id) {
    let chosenSlot: string | null = cls.extractedTime24;
    let chosenDate = cls.extractedDateIso || nextState.selected_date || defaultIstTomorrowIso(nowMs);

    if (cls.buttonAction?.startsWith("slot:")) {
      const [d, t] = cls.buttonAction.slice(5).split("|");
      if (d) chosenDate = d;
      if (t) chosenSlot = t;
    } else if (cls.extractedOrdinal !== null && Array.isArray(nextState.offered_slots)) {
      const idx = cls.extractedOrdinal === -1 ? nextState.offered_slots.length - 1 : cls.extractedOrdinal - 1;
      if (nextState.offered_slots[idx]) chosenSlot = nextState.offered_slots[idx].start_time;
    }

    if (chosenSlot) {
      const res = await executeOtpAppointmentMutation({
        svc: params.svc,
        clinicId: params.clinicId,
        appointmentId: nextState.target_appointment_id,
        action: "RESCHEDULE",
        cutoffHours: Number(params.aiConfig.cancellation_cutoff_hours ?? 2),
        newDateIso: chosenDate,
        newStartTime: chosenSlot,
        nowMs,
      });
      return finalize({
        reply: res.message,
        intent: "RESCHEDULE_APPOINTMENT",
        stateAfter: res.ok ? "BOOKED" : "RESCHEDULING",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: res.ok ? "BOOKED" : "RESCHEDULING",
          selected_date: chosenDate,
          selected_slot: chosenSlot,
          booking_status: res.ok ? "CONFIRMED" : "FAILED",
          last_question: res.ok ? null : "RESCHEDULE_DATE_OR_SLOT",
        },
      });
    }

    if (cls.extractedDateIso && nextState.selected_doctor_id) {
      const avail = await getAvailableSlotsForDate(
        params.svc,
        params.clinicId,
        nextState.selected_doctor_id,
        cls.extractedDateIso,
        3,
        nowMs,
      );
      if (avail.available) {
        const prompt = formatSlotPrompt(avail.doctorName, cls.extractedDateIso, avail.slots, lang, nowMs);
        return finalize({
          reply: prompt.text,
          buttons: prompt.buttons,
          intent: "RESCHEDULE_APPOINTMENT",
          stateAfter: "RESCHEDULING",
          handover: false,
          aiUsed: false,
          nextStateContext: {
            ...nextState,
            state: "RESCHEDULING",
            selected_date: cls.extractedDateIso,
            offered_slots: avail.slots,
            all_day_slots: avail.allSlots,
          },
        });
      }
      return finalize({
        reply: avail.reason || `No slots are free on ${cls.extractedDateIso}. Would another day work?`,
        intent: "RESCHEDULE_APPOINTMENT",
        stateAfter: "RESCHEDULING",
        handover: false,
        aiUsed: false,
        nextStateContext: nextState,
      });
    }
  }

  // ------------------------------------------------------------------
  // 4. CHECK UPCOMING APPOINTMENTS
  // ------------------------------------------------------------------
  if (cls.intent === "CHECK_APPOINTMENT") {
    const upcoming = await findUpcomingAppointmentsForPhone(
      params.svc,
      params.clinicId,
      params.contact.phone_number,
      nowMs,
    );
    if (upcoming.length === 0) {
      return finalize({
        reply: `You have no upcoming appointments at ${clinicCtx.clinicName} right now. Would you like me to book one?`,
        buttons: [{ id: "menu_book", title: "Book Appointment" }],
        intent: "CHECK_APPOINTMENT",
        stateAfter: "GREETING",
        handover: false,
        aiUsed: false,
        nextStateContext: { ...nextState, state: "GREETING", last_question: null },
      });
    }
    const listText = upcoming
      .map((a) => `• ${a.appointment_number}: ${a.doctor_name}, ${formatHumanDate(a.appointment_date, nowMs)} at ${a.display_time}`)
      .join("\n");
    return finalize({
      reply: `Here are your upcoming visits at ${clinicCtx.clinicName}:\n${listText}\n\nLet me know if you need to reschedule or cancel.`,
      intent: "CHECK_APPOINTMENT",
      stateAfter: "BOOKED",
      handover: false,
      aiUsed: false,
      nextStateContext: { ...nextState, state: "BOOKED", last_question: null },
    });
  }

  // ------------------------------------------------------------------
  // 5. SIDE QUESTIONS (FEES / TIMINGS / LOCATION / FAQ) — PRESERVES ACTIVE BOOKING!
  // ------------------------------------------------------------------
  if (cls.intent === "CONSULTATION_FEES") {
    const activeDoc = nextState.selected_doctor_id
      ? clinicCtx.doctors.find((d) => d.id === nextState.selected_doctor_id)
      : clinicCtx.doctors.length === 1
      ? clinicCtx.doctors[0]
      : null;
    const feeAnswer = activeDoc
      ? lang === "Hindi" || lang === "Hinglish"
        ? `${activeDoc.full_name} (${activeDoc.qualification}) ki consultation fee ${clinicCtx.currencySymbol}${activeDoc.consultation_fee} hai (Follow-up: ${clinicCtx.currencySymbol}${clinicCtx.defaultFollowUpFee}). Payments: ${clinicCtx.paymentMethods.join(", ")}.`
        : `${activeDoc.full_name}'s consultation fee is ${clinicCtx.currencySymbol}${activeDoc.consultation_fee} (Follow-up: ${clinicCtx.currencySymbol}${clinicCtx.defaultFollowUpFee}; ${clinicCtx.paymentMethods.join(", ")} accepted).`
      : clinicCtx.doctors
          .map((d) => `• ${d.full_name}: ${clinicCtx.currencySymbol}${d.consultation_fee}`)
          .join("\n") || `Consultation fee: ${clinicCtx.currencySymbol}${clinicCtx.defaultConsultationFee} (Follow-up: ${clinicCtx.currencySymbol}${clinicCtx.defaultFollowUpFee})`;

    if (inActiveBooking) {
      const follow = buildActiveContinuationPrompt(nextState, lang, nowMs);
      return finalize({
        reply: `${feeAnswer}\n\n${follow.text}`,
        buttons: follow.buttons,
        intent: "CONSULTATION_FEES",
        stateAfter: stateBefore,
        handover: false,
        aiUsed: false,
        nextStateContext: { ...nextState, state: stateBefore },
      });
    }
    return finalize({
      reply: `${feeAnswer} Would you like to book an appointment?`,
      buttons: [{ id: "menu_book", title: "Book Appointment" }],
      intent: "CONSULTATION_FEES",
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      nextStateContext: { ...nextState, state: "GREETING", last_question: null },
    });
  }

  if (cls.intent === "CLINIC_TIMINGS") {
    const walkinNote = clinicCtx.walkinAccepted
      ? " Walk-ins are accommodated when slots permit, though prior booking is recommended."
      : " Prior appointment booking is required.";
    const baseMsg = `${clinicCtx.clinicName} timings: ${clinicCtx.workingHoursText}.${walkinNote}`;
    if (inActiveBooking) {
      const follow = buildActiveContinuationPrompt(nextState, lang, nowMs);
      return finalize({
        reply: `${baseMsg}\n\n${follow.text}`,
        buttons: follow.buttons,
        intent: "CLINIC_TIMINGS",
        stateAfter: stateBefore,
        handover: false,
        aiUsed: false,
        nextStateContext: { ...nextState, state: stateBefore },
      });
    }
    return finalize({
      reply: `${baseMsg} Would you like to book a visit?`,
      buttons: [{ id: "menu_book", title: "Book Appointment" }],
      intent: "CLINIC_TIMINGS",
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      nextStateContext: { ...nextState, state: "GREETING", last_question: null },
    });
  }

  if (cls.intent === "CLINIC_LOCATION") {
    const baseMsg = `${clinicCtx.clinicName} is at ${clinicCtx.clinicAddress} (Desk: ${clinicCtx.clinicPhone}). ${clinicCtx.parkingInfo}${clinicCtx.googleMapsUrl ? ` Map: ${clinicCtx.googleMapsUrl}` : ""}`;
    if (inActiveBooking) {
      const follow = buildActiveContinuationPrompt(nextState, lang, nowMs);
      return finalize({
        reply: `${baseMsg}\n\n${follow.text}`,
        buttons: follow.buttons,
        intent: "CLINIC_LOCATION",
        stateAfter: stateBefore,
        handover: false,
        aiUsed: false,
        nextStateContext: { ...nextState, state: stateBefore },
      });
    }
    return finalize({
      reply: baseMsg,
      buttons: [{ id: "menu_book", title: "Book Appointment" }],
      intent: "CLINIC_LOCATION",
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      nextStateContext: { ...nextState, state: "GREETING", last_question: null },
    });
  }

  if (cls.intent === "DERMATOLOGY_SERVICES") {
    const servicesFaq = clinicCtx.faqs.find((f) =>
      f.category === "DERMATOLOGY_SERVICES" || /services|treatment|acne|laser|hair/i.test(f.question),
    );
    const procNames = clinicCtx.procedures.slice(0, 6).map((p) => p.name).join(", ");
    const svcMsg = servicesFaq?.answer ||
      `${clinicCtx.clinicName} offers ${clinicCtx.departments.join(", ")} consultations${procNames ? ` including ${procNames}` : ""} (Acne, Hair Loss, Skin Allergy, Pigmentation, Eczema/Psoriasis & Cosmetic Dermatology).`;
    if (inActiveBooking) {
      const follow = buildActiveContinuationPrompt(nextState, lang, nowMs);
      return finalize({
        reply: `${svcMsg}\n\n${follow.text}`,
        buttons: follow.buttons,
        intent: "DERMATOLOGY_SERVICES",
        stateAfter: stateBefore,
        handover: false,
        aiUsed: false,
        nextStateContext: { ...nextState, state: stateBefore },
      });
    }
    return finalize({
      reply: `${svcMsg}\n\nWould you like to book a consultation?`,
      buttons: [
        { id: "menu_book", title: "Book Appointment" },
        { id: "menu_doctors", title: "Doctors & Fees" },
      ],
      intent: "DERMATOLOGY_SERVICES",
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      nextStateContext: { ...nextState, state: "GREETING", last_question: null },
    });
  }

  // Never restart or show full greeting if patient says "Hi" inside an active booking flow!
  if (cls.intent === "GREETING" && inActiveBooking) {
    const cont = buildActiveContinuationPrompt(nextState, lang, nowMs);
    return finalize({
      reply: cont.text,
      buttons: cont.buttons,
      intent: "GREETING",
      stateAfter: stateBefore,
      handover: false,
      aiUsed: false,
      nextStateContext: { ...nextState, state: stateBefore },
    });
  }

  // ------------------------------------------------------------------
  // 6. STRUCTURED STATEFUL APPOINTMENT BOOKING WORKFLOW
  // ------------------------------------------------------------------
  // A) Final Confirmation stage
  if (stateBefore === "AWAITING_CONFIRMATION") {
    if (cls.intent === "CONFIRM_NO") {
      return finalize({
        reply:
          lang === "Hindi" || lang === "Hinglish"
            ? "Koi baat nahi! Booking cancel kar di hai. Jab chahein naya time batayein."
            : "No problem at all! I didn't book it. Let me know whenever you'd like another time.",
        buttons: [{ id: "menu_book", title: "Book Again" }],
        intent: "CONFIRM_NO",
        stateAfter: "GREETING",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          whatsapp_contact_id: params.contact.id,
          patient_id: nextState.patient_id,
          state: "GREETING",
          language: lang,
          booking_status: "NONE",
          last_question: null,
          pending_action: null,
        },
      });
    }

    if (
      (cls.intent === "CONFIRM_YES" || cls.isAffirmation) &&
      !cls.extractedTime24 &&
      !cls.extractedDateIso &&
      nextState.selected_doctor_id &&
      nextState.selected_date &&
      nextState.selected_slot
    ) {
      const bookingRes = await createWhatsAppAppointment({
        svc: params.svc,
        clinicId: params.clinicId,
        contactId: params.contact.id,
        patientId: nextState.patient_id ?? null,
        phoneE164: params.contact.phone_number,
        patientName: nextState.patient_name || params.contact.whatsapp_name || "Patient",
        age: nextState.age ?? null,
        patientType: nextState.patient_type || (nextState.patient_id ? "EXISTING" : "NEW"),
        doctorId: nextState.selected_doctor_id,
        doctorName: nextState.selected_doctor_name || "Doctor",
        dateIso: nextState.selected_date,
        startTime: nextState.selected_slot,
        reason: nextState.reason,
      });

      if (bookingRes.ok) {
        const dateLabel = formatHumanDate(nextState.selected_date, nowMs);
        return finalize({
          reply:
            lang === "Hindi" || lang === "Hinglish"
              ? `Badhai ho ${bookingRes.patientName} ji! ✅ Aapka appointment confirm ho gaya hai.\n• Doctor: ${nextState.selected_doctor_name}\n• Date & Time: ${dateLabel}, ${bookingRes.displayTime}\n• Ref: ${bookingRes.appointmentNumber} (Token #${bookingRes.tokenNumber})\n• Address: ${clinicCtx.clinicAddress}\n\nKripya 10 minute pehle pahunchein!`
              : `All set, ${bookingRes.patientName}! ✅ Your appointment is confirmed:\n• Doctor: ${nextState.selected_doctor_name}\n• Date & Time: ${dateLabel} at ${bookingRes.displayTime}\n• Booking Ref: ${bookingRes.appointmentNumber} (Token #${bookingRes.tokenNumber})\n• Address: ${clinicCtx.clinicAddress}\n\nPlease arrive 10 mins early. Reply RESCHEDULE or CANCEL anytime if plans change!`,
          intent: "CONFIRM_YES",
          stateAfter: "BOOKED",
          handover: false,
          aiUsed: false,
          nextStateContext: {
            whatsapp_contact_id: params.contact.id,
            patient_id: bookingRes.patientId,
            state: "BOOKED",
            language: lang,
            patient_name: bookingRes.patientName,
            selected_doctor_id: nextState.selected_doctor_id,
            selected_doctor_name: nextState.selected_doctor_name,
            selected_date: nextState.selected_date,
            selected_slot: nextState.selected_slot,
            selected_slot_label: bookingRes.displayTime,
            booking_status: "CONFIRMED",
            last_question: null,
            pending_action: null,
            last_booked_appointment_number: bookingRes.appointmentNumber,
          },
        });
      }

      if (bookingRes.same_day_limit && bookingRes.existing_appointment) {
        return await replySameDayLimit(
          bookingRes.existing_appointment,
          nextState.selected_date,
          nextState.selected_doctor_id,
          nextState.selected_doctor_name,
        );
      }

      if (bookingRes.collision) {
        const refreshed = await getAvailableSlotsForDate(
          params.svc,
          params.clinicId,
          nextState.selected_doctor_id,
          nextState.selected_date,
          3,
          nowMs,
        );
        if (refreshed.available) {
          const prompt = formatSlotPrompt(
            refreshed.doctorName,
            nextState.selected_date,
            refreshed.slots,
            lang,
            nowMs,
            `Oh! Looks like ${nextState.selected_slot_label || nextState.selected_slot} was just booked a moment ago.`,
          );
          return finalize({
            reply: prompt.text,
            buttons: prompt.buttons,
            intent: "SELECT_TIME",
            stateAfter: "SELECTING_SLOT",
            handover: false,
            aiUsed: false,
            nextStateContext: {
              ...nextState,
              state: "SELECTING_SLOT",
              selected_slot: undefined,
              selected_slot_label: undefined,
              offered_slots: refreshed.slots,
              all_day_slots: refreshed.allSlots,
              last_question: "SLOT",
              booking_status: "NONE",
            },
          });
        }
        return finalize({
          reply: `${bookingRes.reason} Would you like to check another date (e.g. tomorrow)?`,
          intent: "SELECT_DATE",
          stateAfter: "SELECTING_DATE",
          handover: false,
          aiUsed: false,
          nextStateContext: {
            ...nextState,
            state: "SELECTING_DATE",
            selected_slot: undefined,
            last_question: "DATE",
          },
        });
      }

      return finalize({
        reply: `${bookingRes.reason} Let me connect you with reception at ${clinicCtx.clinicPhone} to assist right away.`,
        intent: "BOOK_APPOINTMENT",
        stateAfter: "HUMAN_HANDOFF",
        handover: true,
        aiUsed: false,
        nextStateContext: { ...nextState, state: "HUMAN_HANDOFF", booking_status: "FAILED" },
      });
    }
  }

  // B) Check if patient supplied a different DATE while in any active booking state
  const isDateSwitchMidFlow =
    inActiveBooking &&
    cls.extractedDateIso &&
    cls.extractedDateIso !== nextState.selected_date &&
    !cls.extractedTime24;

  // Or combined date + time in one message (e.g. "for todday 2:30", "tomorrow 4 pm")
  const hasExplicitSlotOrDateChange =
    cls.intent === "SELECT_TIME" ||
    cls.intent === "SELECT_DATE" ||
    cls.intent === "CHANGE_TIME_PREFERENCE" ||
    Boolean(isDateSwitchMidFlow) ||
    (inActiveBooking && (Boolean(cls.extractedTime24) || Boolean(cls.extractedDateIso) || Boolean(cls.slotPreference)));

  // C) Collecting Patient Details (`COLLECTING_PATIENT_DETAILS`) when not changing date/time
  if (
    stateBefore === "COLLECTING_PATIENT_DETAILS" &&
    !hasExplicitSlotOrDateChange &&
    (cls.extractedName || cls.extractedAge !== null || cls.extractedReason)
  ) {
    const resolvedName = nextState.patient_name || cls.extractedName || "";
    const resolvedAge = nextState.age ?? cls.extractedAge ?? null;
    const resolvedReason = nextState.reason || cls.extractedReason || undefined;
    const needAge = Boolean(params.aiConfig.booking_behavior?.collect_age) && resolvedAge === null;
    const needReason = Boolean(params.aiConfig.booking_behavior?.collect_visit_reason) && !resolvedReason;

    if (!resolvedName) {
      return finalize({
        reply:
          lang === "Hindi" || lang === "Hinglish"
            ? "Please booking ke liye patient ka poora naam batayein?"
            : "Could you please share the patient's full name for the booking?",
        intent: "PROVIDE_NAME",
        stateAfter: "COLLECTING_PATIENT_DETAILS",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: "COLLECTING_PATIENT_DETAILS",
          age: resolvedAge,
          reason: resolvedReason,
          last_question: "NAME",
        },
      });
    }

    if (needAge) {
      return finalize({
        reply:
          lang === "Hindi" || lang === "Hinglish"
            ? `Shukriya ${resolvedName} ji! Patient ki umar (age) kya hai?`
            : `Thank you, ${resolvedName}! May I know the patient's age (in years)?`,
        intent: "PROVIDE_NAME",
        stateAfter: "COLLECTING_PATIENT_DETAILS",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: "COLLECTING_PATIENT_DETAILS",
          patient_name: resolvedName,
          reason: resolvedReason,
          last_question: "AGE",
        },
      });
    }

    if (needReason) {
      return finalize({
        reply:
          lang === "Hindi" || lang === "Hinglish"
            ? `Visit ka mukhya kaaran kya hai (jaise acne, hair fall, allergy — ya skip likh sakte hain)?`
            : `What is the brief reason for visit (e.g. acne, hair fall, allergy — or reply "skip")?`,
        intent: "PROVIDE_NAME",
        stateAfter: "COLLECTING_PATIENT_DETAILS",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: "COLLECTING_PATIENT_DETAILS",
          patient_name: resolvedName,
          age: resolvedAge,
          last_question: "REASON",
        },
      });
    }

    const docName = nextState.selected_doctor_name || clinicCtx.doctors[0]?.full_name || "Doctor";
    const docObj = clinicCtx.doctors.find((d) => d.id === nextState.selected_doctor_id) || clinicCtx.doctors[0];
    const summary = formatSummaryAndAskConfirm(
      docName,
      nextState.selected_date!,
      nextState.selected_slot_label || formatTime12(nextState.selected_slot!),
      resolvedName,
      docObj?.consultation_fee ?? clinicCtx.defaultConsultationFee,
      clinicCtx.currencySymbol,
      lang,
      nowMs,
      lang === "Hindi" || lang === "Hinglish" ? `Shukriya, ${resolvedName} ji!` : `Thank you, ${resolvedName}!`,
    );
    return finalize({
      reply: summary.text,
      buttons: summary.buttons,
      intent: "PROVIDE_NAME",
      stateAfter: "AWAITING_CONFIRMATION",
      handover: false,
      aiUsed: false,
      nextStateContext: {
        ...nextState,
        state: "AWAITING_CONFIRMATION",
        patient_name: resolvedName,
        age: resolvedAge,
        reason: resolvedReason,
        last_question: "CONFIRMATION",
        booking_status: "NONE",
      },
    });
  }

  // D) Handle Date / Time Selection or Time Preference Shifts cleanly
  if (hasExplicitSlotOrDateChange || cls.intent === "BOOK_APPOINTMENT" || cls.intent === "CHECK_AVAILABILITY" || stateBefore === "SELECTING_DOCTOR") {
    if (clinicCtx.doctors.length === 0) {
      return finalize({
        reply: `Our consultation roster is being updated. Call ${clinicCtx.clinicPhone} or wait a moment for our receptionist.`,
        intent: "BOOK_APPOINTMENT",
        stateAfter: "HUMAN_HANDOFF",
        handover: true,
        aiUsed: false,
        nextStateContext: { ...nextState, state: "HUMAN_HANDOFF", last_question: null },
      });
    }

    const doc = resolveDoctor(clinicCtx, params.inboundText, cls.buttonAction, nextState.selected_doctor_id);
    if (!doc) {
      const docLines = clinicCtx.doctors
        .map(
          (d, idx) =>
            `${idx + 1}. ${d.full_name} (${d.specialization}) — ${clinicCtx.currencySymbol}${d.consultation_fee}`,
        )
        .join("\n");
      return finalize({
        reply: `Sure! Which doctor would you like to see at ${clinicCtx.clinicName}?\n\n${docLines}`,
        buttons: clinicCtx.doctors.slice(0, 3).map((d) => ({
          id: `doc:${d.id}`,
          title: d.full_name.slice(0, 20),
        })),
        intent: "SELECT_DOCTOR",
        stateAfter: "SELECTING_DOCTOR",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: "SELECTING_DOCTOR",
          pending_action: "BOOK",
          last_question: "DOCTOR",
        },
      });
    }

    // Parse target slot / date
    let targetDate = cls.extractedDateIso || nextState.selected_date;
    let pickedSlotTime: string | null = cls.extractedTime24;

    if (cls.buttonAction?.startsWith("slot:")) {
      const [d, t] = cls.buttonAction.slice(5).split("|");
      if (d) targetDate = d;
      if (t) pickedSlotTime = t;
    } else if (cls.extractedOrdinal !== null && Array.isArray(nextState.offered_slots) && nextState.offered_slots.length > 0) {
      const idx = cls.extractedOrdinal === -1 ? nextState.offered_slots.length - 1 : cls.extractedOrdinal - 1;
      const found = nextState.offered_slots[idx];
      if (found) pickedSlotTime = found.start_time;
    } else if (cls.isAffirmation && stateBefore === "SELECTING_SLOT" && Array.isArray(nextState.offered_slots) && nextState.offered_slots.length > 0) {
      pickedSlotTime = nextState.offered_slots[0].start_time;
    }

    if (cls.buttonAction === "menu_pick_date") {
      return finalize({
        reply:
          lang === "Hindi" || lang === "Hinglish"
            ? `Bilkul! Aap kis tarikh (date) ka appointment chahte hain? (jaise kal ya DD/MM/YYYY)`
            : `Sure! Which date would you like to book with ${doc.full_name}? (e.g. tomorrow or DD/MM/YYYY)`,
        intent: "BOOK_APPOINTMENT",
        stateAfter: "SELECTING_DATE",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: "SELECTING_DATE",
          selected_doctor_id: doc.id,
          selected_doctor_name: doc.full_name,
          selected_date: undefined,
          selected_slot: undefined,
          selected_slot_label: undefined,
          last_question: "DATE",
          pending_action: "BOOK",
        },
      });
    }

    // Handle pure date change (clear old selected_slot)
    if (cls.extractedDateIso && cls.extractedDateIso !== nextState.selected_date && !pickedSlotTime) {
      const sameDayExisting = await findExistingSameDayAppointment(
        params.svc,
        params.clinicId,
        params.contact.phone_number,
        cls.extractedDateIso,
        nextState.patient_id,
      );
      if (sameDayExisting) {
        return await replySameDayLimit(sameDayExisting, cls.extractedDateIso, doc.id, doc.full_name);
      }
      const avail = await getAvailableSlotsForDate(
        params.svc,
        params.clinicId,
        doc.id,
        cls.extractedDateIso,
        3,
        nowMs,
      );
      if (avail.available) {
        const filtered = cls.slotPreference
          ? filterSlotsByPreference(avail.allSlots, cls.slotPreference, [])
          : pickConciseSuggestions(avail.allSlots, 3);
        const prompt = formatSlotPrompt(doc.full_name, cls.extractedDateIso, filtered, lang, nowMs);
        return finalize({
          reply: prompt.text,
          buttons: prompt.buttons,
          intent: "SELECT_DATE",
          stateAfter: "SELECTING_SLOT",
          handover: false,
          aiUsed: false,
          nextStateContext: {
            ...nextState,
            state: "SELECTING_SLOT",
            selected_doctor_id: doc.id,
            selected_doctor_name: doc.full_name,
            selected_date: cls.extractedDateIso,
            selected_slot: undefined,
            selected_slot_label: undefined,
            offered_slots: filtered,
            all_day_slots: avail.allSlots,
            last_question: "SLOT",
            pending_action: "BOOK",
          },
        });
      }
      return finalize({
        reply: `${avail.reason || "No slots are open on that day."} Would another date work for you?`,
        intent: "SELECT_DATE",
        stateAfter: "SELECTING_DATE",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: "SELECTING_DATE",
          selected_doctor_id: doc.id,
          selected_doctor_name: doc.full_name,
          selected_date: undefined,
          selected_slot: undefined,
          last_question: "DATE",
          pending_action: "BOOK",
        },
      });
    }

    // Resolve date if not yet chosen
    if (!targetDate) {
      const todayIso = defaultIstTodayIso(nowMs);
      const tmrwIso = defaultIstTomorrowIso(nowMs);
      const existingToday = await findExistingSameDayAppointment(
        params.svc,
        params.clinicId,
        params.contact.phone_number,
        todayIso,
        nextState.patient_id,
      );
      if (existingToday) {
        return await replySameDayLimit(existingToday, todayIso, doc.id, doc.full_name);
      }
      const todayAvail = await getAvailableSlotsForDate(params.svc, params.clinicId, doc.id, todayIso, 3, nowMs);
      if (todayAvail.available) {
        const suggested = cls.slotPreference
          ? filterSlotsByPreference(todayAvail.allSlots, cls.slotPreference, [])
          : pickConciseSuggestions(todayAvail.allSlots, 2);
        targetDate = todayIso;
        if (!pickedSlotTime) {
          const prompt = formatSlotPrompt(doc.full_name, todayIso, suggested, lang, nowMs);
          return finalize({
            reply: prompt.text,
            buttons: prompt.buttons,
            intent: "BOOK_APPOINTMENT",
            stateAfter: "SELECTING_SLOT",
            handover: false,
            aiUsed: false,
            nextStateContext: {
              ...nextState,
              state: "SELECTING_SLOT",
              selected_doctor_id: doc.id,
              selected_doctor_name: doc.full_name,
              selected_date: todayIso,
              offered_slots: suggested,
              all_day_slots: todayAvail.allSlots,
              last_question: "SLOT",
              pending_action: "BOOK",
            },
          });
        }
      } else {
        const tmrwAvail = await getAvailableSlotsForDate(params.svc, params.clinicId, doc.id, tmrwIso, 3, nowMs);
        if (tmrwAvail.available) {
          const suggested = pickConciseSuggestions(tmrwAvail.allSlots, 2);
          targetDate = tmrwIso;
          if (!pickedSlotTime) {
            const prompt = formatSlotPrompt(
              doc.full_name,
              tmrwIso,
              suggested,
              lang,
              nowMs,
              "Today's schedule is full.",
            );
            return finalize({
              reply: prompt.text,
              buttons: prompt.buttons,
              intent: "BOOK_APPOINTMENT",
              stateAfter: "SELECTING_SLOT",
              handover: false,
              aiUsed: false,
              nextStateContext: {
                ...nextState,
                state: "SELECTING_SLOT",
                selected_doctor_id: doc.id,
                selected_doctor_name: doc.full_name,
                selected_date: tmrwIso,
                offered_slots: suggested,
                all_day_slots: tmrwAvail.allSlots,
                last_question: "SLOT",
                pending_action: "BOOK",
              },
            });
          }
        }
      }
      if (!targetDate) {
        return finalize({
          reply: `Which date would you prefer to see ${doc.full_name}? (You can say tomorrow or send a date like 20/12/2026)`,
          intent: "BOOK_APPOINTMENT",
          stateAfter: "SELECTING_DATE",
          handover: false,
          aiUsed: false,
          nextStateContext: {
            ...nextState,
            state: "SELECTING_DATE",
            selected_doctor_id: doc.id,
            selected_doctor_name: doc.full_name,
            last_question: "DATE",
            pending_action: "BOOK",
          },
        });
      }
    }

    // Enforce strict 1-appointment-per-person-per-day rule on any resolved targetDate
    if (targetDate) {
      const sameDayExisting = await findExistingSameDayAppointment(
        params.svc,
        params.clinicId,
        params.contact.phone_number,
        targetDate,
        nextState.patient_id,
      );
      if (sameDayExisting) {
        return await replySameDayLimit(sameDayExisting, targetDate, doc.id, doc.full_name);
      }
    }

    // Handle slot preference filter ("Can I come later?", "evening", "morning")
    if (cls.slotPreference && !pickedSlotTime && targetDate) {
      const avail = await getAvailableSlotsForDate(params.svc, params.clinicId, doc.id, targetDate, 3, nowMs);
      const filtered = filterSlotsByPreference(
        avail.allSlots,
        cls.slotPreference,
        nextState.offered_slots || [],
      );
      if (filtered.length > 0) {
        const prompt = formatSlotPrompt(
          doc.full_name,
          targetDate,
          filtered,
          lang,
          nowMs,
          lang === "Hindi" || lang === "Hinglish" ? "Zaroor!" : "Sure thing!",
        );
        return finalize({
          reply: prompt.text,
          buttons: prompt.buttons,
          intent: "CHANGE_TIME_PREFERENCE",
          stateAfter: "SELECTING_SLOT",
          handover: false,
          aiUsed: false,
          nextStateContext: {
            ...nextState,
            state: "SELECTING_SLOT",
            selected_doctor_id: doc.id,
            selected_doctor_name: doc.full_name,
            selected_date: targetDate,
            selected_slot: undefined,
            selected_slot_label: undefined,
            offered_slots: filtered,
            all_day_slots: avail.allSlots,
            last_question: "SLOT",
            pending_action: "BOOK",
          },
        });
      }
      return finalize({
        reply: `No ${cls.slotPreference} slots are open ${formatHumanDate(targetDate, nowMs)}. Would you like to try tomorrow instead?`,
        intent: "CHANGE_TIME_PREFERENCE",
        stateAfter: "SELECTING_DATE",
        handover: false,
        aiUsed: false,
        nextStateContext: { ...nextState, state: "SELECTING_DATE", last_question: "DATE" },
      });
    }

    // Handle explicit time selection (e.g. "2:30 PM", "2:30", "1", "the first one")
    if (pickedSlotTime && targetDate) {
      const avail = await getAvailableSlotsForDate(params.svc, params.clinicId, doc.id, targetDate, 3, nowMs);
      const exactMatch = avail.allSlots.find((s) => s.start_time === pickedSlotTime);
      if (!exactMatch) {
        // Slot unavailable (already booked or outside clinic hours) -> offer nearest fresh options WITHOUT repeating old failure!
        const afterTarget = avail.allSlots.filter((s) => s.start_time > pickedSlotTime!);
        const nearSlots = (afterTarget.length > 0 ? afterTarget : avail.allSlots).slice(0, 3);
        if (nearSlots.length > 0) {
          const nearText = nearSlots.map((s) => `*${s.display_time}*`).join(", ");
          return finalize({
            reply: `${formatTime12(pickedSlotTime)} isn't available ${formatHumanDate(targetDate, nowMs)}. The closest open slots are ${nearText}. Would one of those work?`,
            buttons: nearSlots.map((s) => ({
              id: `slot:${targetDate}|${s.start_time}`,
              title: s.display_time,
            })),
            intent: "SELECT_TIME",
            stateAfter: "SELECTING_SLOT",
            handover: false,
            aiUsed: false,
            nextStateContext: {
              ...nextState,
              state: "SELECTING_SLOT",
              selected_doctor_id: doc.id,
              selected_doctor_name: doc.full_name,
              selected_date: targetDate,
              selected_slot: undefined,
              selected_slot_label: undefined,
              offered_slots: nearSlots,
              all_day_slots: avail.allSlots,
              last_question: "SLOT",
              pending_action: "BOOK",
            },
          });
        }
        return finalize({
          reply: avail.reason || `Sorry, ${doc.full_name} has no free slots left ${formatHumanDate(targetDate, nowMs)}. Would tomorrow work?`,
          intent: "SELECT_TIME",
          stateAfter: "SELECTING_DATE",
          handover: false,
          aiUsed: false,
          nextStateContext: {
            ...nextState,
            state: "SELECTING_DATE",
            selected_doctor_id: doc.id,
            selected_doctor_name: doc.full_name,
            last_question: "DATE",
          },
        });
      }

      // Slot IS genuinely available in clinic DB!
      // If clinic policy asks age or visit reason (for new registration), collect missing optional details concisely
      const knownName = existingPatient?.full_name || nextState.patient_name;
      const missingAgeForPolicy =
        !existingPatient &&
        Boolean(params.aiConfig.booking_behavior?.collect_age) &&
        nextState.age == null;
      const missingReasonForPolicy =
        Boolean(params.aiConfig.booking_behavior?.collect_visit_reason) &&
        !nextState.reason;

      if (knownName && !missingAgeForPolicy && !missingReasonForPolicy) {
        const summary = formatSummaryAndAskConfirm(
          doc.full_name,
          targetDate,
          exactMatch.display_time,
          knownName,
          doc.consultation_fee,
          clinicCtx.currencySymbol,
          lang,
          nowMs,
          lang === "Hindi" || lang === "Hinglish"
            ? `Bahut accha, ${exactMatch.display_time} available hai 👍`
            : `Perfect, *${exactMatch.display_time}* ${formatHumanDate(targetDate, nowMs)} is available 👍`,
        );
        return finalize({
          reply: summary.text,
          buttons: summary.buttons,
          intent: "SELECT_TIME",
          stateAfter: "AWAITING_CONFIRMATION",
          handover: false,
          aiUsed: false,
          nextStateContext: {
            ...nextState,
            state: "AWAITING_CONFIRMATION",
            selected_doctor_id: doc.id,
            selected_doctor_name: doc.full_name,
            selected_date: targetDate,
            selected_slot: exactMatch.start_time,
            selected_slot_label: exactMatch.display_time,
            patient_name: knownName,
            all_day_slots: avail.allSlots,
            last_question: "CONFIRMATION",
            pending_action: "BOOK",
          },
        });
      }

      // New unregistered patient -> ask full name once
      return finalize({
        reply:
          lang === "Hindi" || lang === "Hinglish"
            ? `Bahut accha! ${formatHumanDate(targetDate, nowMs)} ko *${exactMatch.display_time}* (${doc.full_name}) ke liye available hai 😊 Booking ke liye please patient ka poora naam batayein?`
            : `Perfect! *${exactMatch.display_time}* ${formatHumanDate(targetDate, nowMs)} with ${doc.full_name} is available 😊 May I know the patient's full name to prepare the booking?`,
        intent: "SELECT_TIME",
        stateAfter: "COLLECTING_PATIENT_DETAILS",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: "COLLECTING_PATIENT_DETAILS",
          selected_doctor_id: doc.id,
          selected_doctor_name: doc.full_name,
          selected_date: targetDate,
          selected_slot: exactMatch.start_time,
          selected_slot_label: exactMatch.display_time,
          all_day_slots: avail.allSlots,
          last_question: "NAME",
          pending_action: "BOOK",
        },
      });
    }

    // Fallback inside booking flow if slots not shown yet
    const avail = await getAvailableSlotsForDate(params.svc, params.clinicId, doc.id, targetDate, 3, nowMs);
    if (avail.available) {
      const prompt = formatSlotPrompt(doc.full_name, targetDate, avail.slots, lang, nowMs);
      return finalize({
        reply: prompt.text,
        buttons: prompt.buttons,
        intent: "BOOK_APPOINTMENT",
        stateAfter: "SELECTING_SLOT",
        handover: false,
        aiUsed: false,
        nextStateContext: {
          ...nextState,
          state: "SELECTING_SLOT",
          selected_doctor_id: doc.id,
          selected_doctor_name: doc.full_name,
          selected_date: targetDate,
          offered_slots: avail.slots,
          all_day_slots: avail.allSlots,
          last_question: "SLOT",
          pending_action: "BOOK",
        },
      });
    }
    return finalize({
      reply: avail.reason || `No slots are free ${formatHumanDate(targetDate, nowMs)}. Please pick another day.`,
      intent: "SELECT_DATE",
      stateAfter: "SELECTING_DATE",
      handover: false,
      aiUsed: false,
      nextStateContext: {
        ...nextState,
        state: "SELECTING_DATE",
        selected_doctor_id: doc.id,
        selected_doctor_name: doc.full_name,
        last_question: "DATE",
      },
    });
  }

  // ------------------------------------------------------------------
  // 7. FRESH GREETING OR FAQ WHEN NOT IN ACTIVE BOOKING
  // ------------------------------------------------------------------
  if (cls.intent === "GREETING") {
    const customGreeting = params.aiConfig.greeting_message?.trim();
    const greetingBody =
      customGreeting ||
      (lang === "Hindi"
        ? `नमस्ते! 👋 ${clinicCtx.clinicName} में आपका स्वागत है।\n\nमैं आपकी वर्चुअल क्लिनिक असिस्टेंट हूँ। मैं आपकी इन कामों में मदद कर सकती हूँ:\n1. अपॉइंटमेंट बुक करें\n2. डॉक्टर की उपलब्धता\n3. कंसल्टेशन फीस\n4. क्लिनिक समय और लोकेशन\n5. त्वचा और बाल सेवाएं\n6. अपॉइंटमेंट रीशेड्यूल या कैंसिल करें\n\nआप सीधे अपनी भाषा में लिख सकते हैं — आज मैं आपकी क्या मदद करूँ?`
        : lang === "Hinglish"
        ? `Namaste! 👋 ${clinicCtx.clinicName} mein aapka swagat hai.\n\nMain aapki virtual clinic assistant hoon. Aap in sab ke liye pooch sakte hain:\n1. Appointment book karna\n2. Doctor availability\n3. Consultation fees\n4. Clinic timings aur address\n5. Dermatology services & treatments\n6. Reschedule ya cancel karna\n\nAap normal message bhej sakte hain — aaj main aapki kaise madad karoon?`
        : `Hello! 👋 Welcome to ${clinicCtx.clinicName}.\n\nI'm your virtual clinic assistant. I can help you with:\n1. Book an appointment\n2. Doctor availability\n3. Consultation fees\n4. Clinic timings and location\n5. Services and treatments\n6. Reschedule or cancel appointments\n\nFeel free to reply naturally in English, Hindi, or Hinglish — how may I help you today?`);
    return finalize({
      reply: greetingBody,
      buttons: [
        { id: "menu_book", title: "Book Appointment" },
        { id: "menu_doctors", title: "Doctors & Fees" },
        { id: "menu_staff", title: "Talk to Reception" },
      ],
      intent: "GREETING",
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      nextStateContext: {
        whatsapp_contact_id: params.contact.id,
        patient_id: nextState.patient_id,
        state: "GREETING",
        language: lang,
        unknown_streak: 0,
        last_question: null,
      },
    });
  }

  const faqHit = matchClinicFaq(clinicCtx, params.inboundText);
  if (faqHit.matched && faqHit.answer) {
    return finalize({
      reply: faqHit.answer,
      buttons: [{ id: "menu_book", title: "Book Appointment" }],
      intent: "FAQ_GENERAL",
      stateAfter: inActiveBooking ? stateBefore : "GREETING",
      handover: false,
      aiUsed: false,
      nextStateContext: { ...nextState, state: inActiveBooking ? stateBefore : "GREETING", unknown_streak: 0 },
    });
  }

  // ------------------------------------------------------------------
  // 8. STRUCTURED NON-PHI GEMINI NLU FALLBACK FOR FREE-FORM QUERIES
  // ------------------------------------------------------------------
  const historyRows = await params.svc
    .from("whatsapp_messages")
    .select("sender_type, message_content")
    .eq("clinic_id", params.clinicId)
    .eq("conversation_id", params.conversation.id)
    .eq("is_deleted", false)
    .order("created_at", { ascending: false })
    .limit(Math.min(Number(params.aiConfig.max_history_turns ?? 8), 8));

  const historyLines = ((historyRows.data || []) as any[])
    .reverse()
    .map((m) => `${m.sender_type === "PATIENT" ? "Patient" : "Assistant"}: ${String(m.message_content || "")}`);

  const aiResult = await analyzeAndRespondWithGemini({
    apiKey: params.geminiApiKey,
    model: params.aiConfig.gemini_model,
    temperature: params.aiConfig.temperature,
    systemInstructions: params.aiConfig.system_instructions,
    language: lang,
    userMessage: params.inboundText,
    historyLines,
    clinicContext: clinicCtx,
    stateSummary: `state=${stateBefore}, last_question=${nextState.last_question || "none"}, doctor=${nextState.selected_doctor_name || "none"}, date=${nextState.selected_date || "none"}, slot=${nextState.selected_slot_label || "none"}`,
    todayIstIso: defaultIstTodayIso(nowMs),
  });

  if (aiResult.language) lang = aiResult.language;

  // If Gemini extracted a structured action/entity (booking, date, time, name, medical safety, handover), execute deterministically!
  if (aiResult.intent === "MEDICAL_ADVICE_OR_DIAGNOSIS") {
    const safeMsg =
      lang === "Hindi" || lang === "Hinglish"
        ? `Main ${clinicCtx.clinicName} ka virtual receptionist hoon — main diagnosis ya dawai prescribe nahi kar sakta 🙏 Sahi checkup ke liye please hamare dermatologist se consult karein.`
        : `I'm ${clinicCtx.clinicName}'s virtual receptionist, so I cannot diagnose conditions, prescribe medicines, or promise treatment results. Would you like to book a consultation with our dermatologist?`;
    return finalize({
      reply: safeMsg,
      buttons: [
        { id: "menu_book", title: "Book Consultation" },
        { id: "menu_staff", title: "Talk to Staff" },
      ],
      intent: "MEDICAL_ADVICE_OR_DIAGNOSIS",
      stateAfter: inActiveBooking ? stateBefore : "GREETING",
      handover: false,
      aiUsed: true,
      aiLatencyMs: aiResult.latencyMs,
      nextStateContext: { ...nextState, state: inActiveBooking ? stateBefore : "GREETING" },
    });
  }

  if (aiResult.intent === "HUMAN_HANDOVER") {
    return finalize({
      reply: `Sure! Let me connect you with our receptionist at ${clinicCtx.clinicName} right away.`,
      intent: "HUMAN_HANDOVER",
      stateAfter: "HUMAN_HANDOFF",
      handover: true,
      aiUsed: true,
      aiLatencyMs: aiResult.latencyMs,
      nextStateContext: { ...nextState, state: "HUMAN_HANDOFF", last_question: null },
    });
  }

  if (
    aiResult.intent === "BOOK_APPOINTMENT" ||
    aiResult.preferred_time_24h ||
    aiResult.preferred_date ||
    aiResult.time_of_day_preference
  ) {
    const doc = resolveDoctor(
      clinicCtx,
      params.inboundText,
      undefined,
      nextState.selected_doctor_id,
      aiResult.doctor_name,
    );
    const targetDate = aiResult.preferred_date || nextState.selected_date || defaultIstTodayIso(nowMs);
    if (doc) {
      const sameDayExistingAi = await findExistingSameDayAppointment(
        params.svc,
        params.clinicId,
        params.contact.phone_number,
        targetDate,
        nextState.patient_id,
      );
      if (sameDayExistingAi) {
        return await replySameDayLimit(
          sameDayExistingAi,
          targetDate,
          doc.id,
          doc.full_name,
          true,
          aiResult.latencyMs,
        );
      }
      const avail = await getAvailableSlotsForDate(params.svc, params.clinicId, doc.id, targetDate, 3, nowMs);
      if (aiResult.preferred_time_24h) {
        const hit = avail.allSlots.find((s) => s.start_time === aiResult.preferred_time_24h);
        if (hit) {
          const knownName = existingPatient?.full_name || nextState.patient_name || aiResult.patient_name;
          if (knownName) {
            const summary = formatSummaryAndAskConfirm(
              doc.full_name,
              targetDate,
              hit.display_time,
              knownName,
              doc.consultation_fee,
              clinicCtx.currencySymbol,
              lang,
              nowMs,
            );
            return finalize({
              reply: summary.text,
              buttons: summary.buttons,
              intent: "SELECT_TIME",
              stateAfter: "AWAITING_CONFIRMATION",
              handover: false,
              aiUsed: true,
              aiLatencyMs: aiResult.latencyMs,
              nextStateContext: {
                ...nextState,
                state: "AWAITING_CONFIRMATION",
                selected_doctor_id: doc.id,
                selected_doctor_name: doc.full_name,
                selected_date: targetDate,
                selected_slot: hit.start_time,
                selected_slot_label: hit.display_time,
                patient_name: knownName,
                last_question: "CONFIRMATION",
              },
            });
          }
          return finalize({
            reply: `${hit.display_time} ${formatHumanDate(targetDate, nowMs)} with ${doc.full_name} is available 😊 May I know the patient's full name?`,
            intent: "SELECT_TIME",
            stateAfter: "COLLECTING_PATIENT_DETAILS",
            handover: false,
            aiUsed: true,
            aiLatencyMs: aiResult.latencyMs,
            nextStateContext: {
              ...nextState,
              state: "COLLECTING_PATIENT_DETAILS",
              selected_doctor_id: doc.id,
              selected_doctor_name: doc.full_name,
              selected_date: targetDate,
              selected_slot: hit.start_time,
              selected_slot_label: hit.display_time,
              last_question: "NAME",
            },
          });
        }
      }
      if (avail.available) {
        const filtered = aiResult.time_of_day_preference
          ? filterSlotsByPreference(avail.allSlots, aiResult.time_of_day_preference, nextState.offered_slots || [])
          : pickConciseSuggestions(avail.allSlots, 3);
        const prompt = formatSlotPrompt(doc.full_name, targetDate, filtered, lang, nowMs);
        return finalize({
          reply: prompt.text,
          buttons: prompt.buttons,
          intent: "BOOK_APPOINTMENT",
          stateAfter: "SELECTING_SLOT",
          handover: false,
          aiUsed: true,
          aiLatencyMs: aiResult.latencyMs,
          nextStateContext: {
            ...nextState,
            state: "SELECTING_SLOT",
            selected_doctor_id: doc.id,
            selected_doctor_name: doc.full_name,
            selected_date: targetDate,
            offered_slots: filtered,
            all_day_slots: avail.allSlots,
            last_question: "SLOT",
          },
        });
      }
    }
  }

  if (aiResult.reply) {
    return finalize({
      reply: aiResult.reply,
      buttons: inActiveBooking
        ? undefined
        : [
            { id: "menu_book", title: "Book Appointment" },
            { id: "menu_staff", title: "Talk to Reception" },
          ],
      intent: "FAQ_GENERAL",
      stateAfter: inActiveBooking ? stateBefore : "GREETING",
      handover: false,
      aiUsed: true,
      aiLatencyMs: aiResult.latencyMs,
      nextStateContext: {
        ...nextState,
        state: inActiveBooking ? stateBefore : "GREETING",
        unknown_streak: 0,
      },
    });
  }

  // ------------------------------------------------------------------
  // 9. UNCLEAR TURN / AUTO HANDOVER TO HUMAN RECEPTIONIST
  // ------------------------------------------------------------------
  const streak = Number(nextState.unknown_streak ?? 0) + 1;
  const threshold = Number(params.aiConfig.unknown_threshold ?? 2);
  if (params.aiConfig.auto_handover_on_unknown !== false && streak >= threshold) {
    return finalize({
      reply: `Let me connect you with our receptionist at ${clinicCtx.clinicName} so we can help you right away 😊`,
      intent: "HUMAN_HANDOVER",
      stateAfter: "HUMAN_HANDOFF",
      handover: true,
      aiUsed: false,
      nextStateContext: { ...nextState, state: "HUMAN_HANDOFF", unknown_streak: streak, last_question: null },
    });
  }

  if (inActiveBooking) {
    const cont = buildActiveContinuationPrompt(nextState, lang, nowMs);
    return finalize({
      reply: `Sorry, I didn't quite catch that — ${cont.text}`,
      buttons: cont.buttons,
      intent: "UNKNOWN",
      stateAfter: stateBefore,
      handover: false,
      aiUsed: false,
      nextStateContext: { ...nextState, state: stateBefore, unknown_streak: streak },
    });
  }

  return finalize({
    reply: `Sorry, I didn't quite catch that! Could you share if you'd like to book an appointment, check fees/timings, or speak with reception?`,
    buttons: [
      { id: "menu_book", title: "Book Appointment" },
      { id: "menu_doctors", title: "Doctors & Fees" },
      { id: "menu_staff", title: "Talk to Reception" },
    ],
    intent: "UNKNOWN",
    stateAfter: "GREETING",
    handover: false,
    aiUsed: false,
    nextStateContext: { ...nextState, state: "GREETING", unknown_streak: streak },
  });
}
