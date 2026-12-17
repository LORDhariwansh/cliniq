import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { toMetaRecipientDigits } from "../security.ts";
import { classifyPatientMessage } from "./intentClassifier.ts";
import { loadClinicPublicContext, matchClinicFaq } from "./clinicContext.ts";
import {
  createWhatsAppAppointment,
  executeOtpAppointmentMutation,
  findUpcomingAppointmentsForPhone,
  generateOtpCodeAndHash,
  getAvailableSlotsForDate,
  verifyOtpCodeHash,
} from "./bookingEngine.ts";
import { generateNonPhiGeminiReply } from "./geminiResponder.ts";
import {
  ConversationStateContext,
  ConversationStateName,
  EngineOutcome,
  InteractiveButton,
} from "./types.ts";

const META_GRAPH_VERSION = Deno.env.get("META_GRAPH_VERSION") ?? "v22.0";

function safeParseState(raw: any): ConversationStateContext {
  if (raw && typeof raw === "object" && typeof raw.state === "string") {
    return raw as ConversationStateContext;
  }
  return { state: "NEW" };
}

function defaultIstTomorrowIso(): string {
  return new Date(Date.now() + 5.5 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
}

function defaultIstTodayIso(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

export async function dispatchMetaConversationReply(params: {
  phoneId: string;
  accessToken: string;
  recipientE164: string;
  text: string;
  buttons?: InteractiveButton[];
}): Promise<{ ok: boolean; wamid?: string; error?: string }> {
  const to = toMetaRecipientDigits(params.recipientE164);
  const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(params.phoneId)}/messages`;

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
  return { ok: false, error: data?.error?.message || `Meta HTTP ${resp.status}` };
}

export async function runConversationTurn(params: {
  svc: SupabaseClient;
  clinicId: string;
  conversation: {
    id: string;
    contact_id: string;
    status: string;
    ai_enabled: boolean;
    preferred_language?: string;
    conversation_state?: any;
  };
  contact: {
    id: string;
    phone_number: string;
    whatsapp_name?: string | null;
    patient_id?: string | null;
  };
  inboundText: string;
  buttonId?: string | null;
  aiConfig: {
    ai_enabled?: boolean;
    gemini_model?: string | null;
    system_instructions?: string | null;
    greeting_message?: string | null;
    booking_behavior?: { max_slots_per_message?: number; offer_slot_buttons?: boolean } | null;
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
}): Promise<EngineOutcome> {
  const startedAt = Date.now();
  const prevState = safeParseState(params.conversation.conversation_state);
  const stateBefore: ConversationStateName = prevState.state || "NEW";
  const cls = classifyPatientMessage(params.inboundText, params.buttonId, stateBefore);
  const clinicCtx = await loadClinicPublicContext(params.svc, params.clinicId);
  const lang = cls.language || prevState.language || "English";
  const maxSlots = Number(params.aiConfig.booking_behavior?.max_slots_per_message || 6);

  const nextState: ConversationStateContext = {
    ...prevState,
    language: lang,
  };

  // 1. OPT OUT / OPT IN
  if (cls.intent === "OPT_OUT") {
    return {
      reply:
        "You have been opted out of automated WhatsApp messages from " +
        clinicCtx.clinicName +
        ". Reply START anytime to resume.",
      intent: "OPT_OUT",
      stateBefore,
      stateAfter: "CLOSED",
      handover: false,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { state: "CLOSED", language: lang },
    };
  }
  if (cls.intent === "OPT_IN") {
    return {
      reply: `Welcome back to ${clinicCtx.clinicName}! Automated WhatsApp messages are resumed. Reply BOOK to schedule an appointment.`,
      buttons: [
        { id: "menu_book", title: "Book Appointment" },
        { id: "menu_doctors", title: "Doctors & Fees" },
        { id: "menu_timings", title: "Timings" },
      ],
      intent: "OPT_IN",
      stateBefore,
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { state: "GREETING", language: lang },
    };
  }

  // 2. MEDICAL EMERGENCY / EXPLICIT HUMAN HANDOVER
  if (cls.intent === "MEDICAL_EMERGENCY") {
    return {
      reply: `EMERGENCY NOTICE (${clinicCtx.clinicName}): ${clinicCtx.emergencyInstructions} Emergency Desk: ${clinicCtx.emergencyContact}. I have alerted our clinic team immediately.`,
      intent: "MEDICAL_EMERGENCY",
      stateBefore,
      stateAfter: "HUMAN_HANDOFF",
      handover: true,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { ...nextState, state: "HUMAN_HANDOFF" },
    };
  }
  if (cls.intent === "HUMAN_HANDOVER") {
    return {
      reply: `Certainly! I am connecting your chat with our clinic receptionist at ${clinicCtx.clinicName}. A staff member will reply shortly (Urgent Desk: ${clinicCtx.clinicPhone}).`,
      intent: "HUMAN_HANDOVER",
      stateBefore,
      stateAfter: "HUMAN_HANDOFF",
      handover: true,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { ...nextState, state: "HUMAN_HANDOFF" },
    };
  }

  // 3. HANDLE CANCELLATION / RESCHEDULING WITH OTP VERIFICATION
  if (cls.intent === "CANCEL_APPOINTMENT" || cls.intent === "RESCHEDULE_APPOINTMENT") {
    const upcoming = await findUpcomingAppointmentsForPhone(
      params.svc,
      params.clinicId,
      params.contact.phone_number,
    );
    if (upcoming.length === 0) {
      return {
        reply: `No upcoming appointments were found for your mobile number at ${clinicCtx.clinicName}. Would you like to book a new appointment or speak with reception?`,
        buttons: [
          { id: "menu_book", title: "Book New" },
          { id: "menu_staff", title: "Talk to Desk" },
        ],
        intent: cls.intent,
        stateBefore,
        stateAfter: "GREETING",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { state: "GREETING", language: lang },
      };
    }

    const target = upcoming[0];
    const mode = cls.intent === "CANCEL_APPOINTMENT" ? "CANCEL" : "RESCHEDULE";
    const flowState: ConversationStateName = mode === "CANCEL" ? "CANCELLATION" : "RESCHEDULING";
    const needOtp = params.aiConfig.require_otp_for_cancel_reschedule !== false;

    if (needOtp) {
      const { code, hashHex } = await generateOtpCodeAndHash();
      return {
        reply: `Found your appointment ${target.appointment_number} with ${target.doctor_name} on ${target.appointment_date} at ${target.display_time}.\n\nFor security, reply with this 6-digit verification code to ${mode.toLowerCase()}: *${code}* (valid for 10 minutes).`,
        intent: cls.intent,
        stateBefore,
        stateAfter: flowState,
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: {
          state: flowState,
          language: lang,
          pending_action: mode,
          target_appointment_id: target.id,
          target_appointment_label: `${target.appointment_number} (${target.appointment_date} ${target.display_time})`,
          selected_doctor_id: target.doctor_id,
          selected_doctor_name: target.doctor_name,
          otp_hash: hashHex,
          otp_expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
          otp_attempts: 0,
          otp_verified: false,
        },
      };
    }

    // Direct mode when OTP disabled
    if (mode === "CANCEL") {
      const res = await executeOtpAppointmentMutation({
        svc: params.svc,
        clinicId: params.clinicId,
        appointmentId: target.id,
        action: "CANCEL",
        cutoffHours: Number(params.aiConfig.cancellation_cutoff_hours ?? 2),
      });
      return {
        reply: res.message,
        intent: cls.intent,
        stateBefore,
        stateAfter: res.ok ? "BOOKED" : "HUMAN_HANDOFF",
        handover: !res.ok,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { state: res.ok ? "BOOKED" : "HUMAN_HANDOFF", language: lang },
      };
    }
  }

  if (cls.intent === "OTP_VERIFICATION" && nextState.otp_hash && nextState.target_appointment_id) {
    if (!nextState.otp_expires_at || Date.now() > Date.parse(nextState.otp_expires_at)) {
      return {
        reply: "That verification code has expired. Please say CANCEL or RESCHEDULE to request a fresh code.",
        intent: "OTP_VERIFICATION",
        stateBefore,
        stateAfter: "GREETING",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { state: "GREETING", language: lang },
      };
    }
    const match = await verifyOtpCodeHash(cls.extractedOtp || "", nextState.otp_hash);
    if (!match) {
      const attempts = Number(nextState.otp_attempts || 0) + 1;
      if (attempts >= 3) {
        return {
          reply: "Maximum verification attempts reached. Connecting you to our receptionist for security.",
          intent: "OTP_VERIFICATION",
          stateBefore,
          stateAfter: "HUMAN_HANDOFF",
          handover: true,
          aiUsed: false,
          aiLatencyMs: Date.now() - startedAt,
          nextStateContext: { state: "HUMAN_HANDOFF", language: lang },
        };
      }
      return {
        reply: `Incorrect 6-digit code (${3 - attempts} attempt(s) left). Please reply with the exact 6-digit code sent above.`,
        intent: "OTP_VERIFICATION",
        stateBefore,
        stateAfter: stateBefore,
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { ...nextState, otp_attempts: attempts },
      };
    }

    if (nextState.pending_action === "CANCEL") {
      const res = await executeOtpAppointmentMutation({
        svc: params.svc,
        clinicId: params.clinicId,
        appointmentId: nextState.target_appointment_id,
        action: "CANCEL",
        cutoffHours: Number(params.aiConfig.cancellation_cutoff_hours ?? 2),
      });
      return {
        reply: res.message,
        intent: "OTP_VERIFICATION",
        stateBefore,
        stateAfter: res.ok ? "CLOSED" : "HUMAN_HANDOFF",
        handover: !res.ok,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { state: res.ok ? "CLOSED" : "HUMAN_HANDOFF", language: lang },
      };
    }

    // Reschedule OTP verified -> ask preferred date/show tomorrow's slots
    const docId = nextState.selected_doctor_id || clinicCtx.doctors[0]?.id;
    const targetDate = cls.extractedDateIso || defaultIstTomorrowIso();
    const avail = docId ? await getAvailableSlotsForDate(params.svc, params.clinicId, docId, targetDate, maxSlots) : null;
    if (avail && avail.available) {
      const slotList = avail.slots.map((s, idx) => `${idx + 1}. ${s.display_time}`).join("\n");
      return {
        reply: `OTP verified! Available slots with ${avail.doctorName} on ${targetDate}:\n${slotList}\n\nReply with the slot number or time (e.g. "1" or "${avail.slots[0].display_time}"), or send another date (DD/MM/YYYY).`,
        buttons: avail.slots.slice(0, 3).map((s) => ({
          id: `slot:${targetDate}|${s.start_time}`,
          title: s.display_time,
        })),
        intent: "RESCHEDULE_APPOINTMENT",
        stateBefore,
        stateAfter: "RESCHEDULING",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: {
          ...nextState,
          state: "RESCHEDULING",
          otp_verified: true,
          selected_date: targetDate,
          offered_slots: avail.slots,
        },
      };
    }
  }

  // Handle verified RESCHEDULING slot selection
  if (stateBefore === "RESCHEDULING" && nextState.otp_verified && nextState.target_appointment_id) {
    let chosenSlot: string | null = cls.extractedTime24;
    let chosenDate = cls.extractedDateIso || nextState.selected_date || defaultIstTomorrowIso();

    if (cls.buttonAction?.startsWith("slot:")) {
      const raw = cls.buttonAction.slice(5);
      const [d, t] = raw.split("|");
      if (d) chosenDate = d;
      if (t) chosenSlot = t;
    } else if (cls.extractedOrdinal && Array.isArray(nextState.offered_slots)) {
      const picked = nextState.offered_slots[cls.extractedOrdinal - 1];
      if (picked) chosenSlot = picked.start_time;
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
      });
      return {
        reply: res.message,
        intent: "RESCHEDULE_APPOINTMENT",
        stateBefore,
        stateAfter: res.ok ? "BOOKED" : "RESCHEDULING",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { state: res.ok ? "BOOKED" : "RESCHEDULING", language: lang },
      };
    }

    if (cls.extractedDateIso && nextState.selected_doctor_id) {
      const avail = await getAvailableSlotsForDate(
        params.svc,
        params.clinicId,
        nextState.selected_doctor_id,
        cls.extractedDateIso,
        maxSlots,
      );
      if (avail.available) {
        const slotList = avail.slots.map((s, idx) => `${idx + 1}. ${s.display_time}`).join("\n");
        return {
          reply: `Available slots with ${avail.doctorName} on ${cls.extractedDateIso}:\n${slotList}\n\nReply with a slot number or time.`,
          buttons: avail.slots.slice(0, 3).map((s) => ({
            id: `slot:${cls.extractedDateIso}|${s.start_time}`,
            title: s.display_time,
          })),
          intent: "RESCHEDULE_APPOINTMENT",
          stateBefore,
          stateAfter: "RESCHEDULING",
          handover: false,
          aiUsed: false,
          aiLatencyMs: Date.now() - startedAt,
          nextStateContext: {
            ...nextState,
            selected_date: cls.extractedDateIso,
            offered_slots: avail.slots,
          },
        };
      }
      return {
        reply: avail.reason || `No slots available on ${cls.extractedDateIso}. Please try another date.`,
        intent: "RESCHEDULE_APPOINTMENT",
        stateBefore,
        stateAfter: "RESCHEDULING",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: nextState,
      };
    }
  }

  // 4. CHECK UPCOMING APPOINTMENTS
  if (cls.intent === "CHECK_APPOINTMENT") {
    const upcoming = await findUpcomingAppointmentsForPhone(
      params.svc,
      params.clinicId,
      params.contact.phone_number,
    );
    if (upcoming.length === 0) {
      return {
        reply: `You currently have no upcoming appointments at ${clinicCtx.clinicName}. Would you like to book one?`,
        buttons: [{ id: "menu_book", title: "Book Appointment" }],
        intent: "CHECK_APPOINTMENT",
        stateBefore,
        stateAfter: "GREETING",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { state: "GREETING", language: lang },
      };
    }
    const listText = upcoming
      .map((a) => `• ${a.appointment_number}: ${a.doctor_name} on ${a.appointment_date} at ${a.display_time} (${a.status})`)
      .join("\n");
    return {
      reply: `Your upcoming appointments at ${clinicCtx.clinicName}:\n${listText}\n\nReply RESCHEDULE or CANCEL anytime.`,
      intent: "CHECK_APPOINTMENT",
      stateBefore,
      stateAfter: "BOOKED",
      handover: false,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { state: "BOOKED", language: lang },
    };
  }

  // 5. STRUCTURED MULTI-STEP BOOKING STATE MACHINE
  // Step E: Confirm booking when in AWAITING_CONFIRMATION
  if (stateBefore === "AWAITING_CONFIRMATION") {
    if (cls.intent === "CONFIRM_NO") {
      return {
        reply: "No problem! Your booking request was cancelled. Reply BOOK anytime to pick another slot.",
        buttons: [
          { id: "menu_book", title: "Book Again" },
          { id: "menu_doctors", title: "Doctors & Fees" },
        ],
        intent: "CONFIRM_NO",
        stateBefore,
        stateAfter: "GREETING",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { state: "GREETING", language: lang },
      };
    }
    if (cls.intent === "CONFIRM_YES" && nextState.selected_doctor_id && nextState.selected_date && nextState.selected_slot) {
      const bookingRes = await createWhatsAppAppointment({
        svc: params.svc,
        clinicId: params.clinicId,
        contactId: params.contact.id,
        patientId: params.contact.patient_id ?? null,
        phoneE164: params.contact.phone_number,
        patientName: nextState.patient_name || params.contact.whatsapp_name || "Patient",
        doctorId: nextState.selected_doctor_id,
        doctorName: nextState.selected_doctor_name || "Doctor",
        dateIso: nextState.selected_date,
        startTime: nextState.selected_slot,
        reason: nextState.reason,
      });

      if (bookingRes.ok) {
        return {
          reply:
            `Your appointment is confirmed!\n\n` +
            `Clinic: ${clinicCtx.clinicName}\n` +
            `Doctor: ${nextState.selected_doctor_name}\n` +
            `Date: ${nextState.selected_date}\n` +
            `Time: ${bookingRes.displayTime}\n` +
            `Patient: ${nextState.patient_name || params.contact.whatsapp_name || "Patient"}\n` +
            `Booking Ref: ${bookingRes.appointmentNumber} (Token #${bookingRes.tokenNumber})\n\n` +
            `Please arrive 10 mins early. Reply RESCHEDULE or CANCEL if needed.`,
          intent: "BOOK_APPOINTMENT",
          stateBefore,
          stateAfter: "BOOKED",
          handover: false,
          aiUsed: false,
          aiLatencyMs: Date.now() - startedAt,
          nextStateContext: {
            state: "BOOKED",
            language: lang,
            last_booked_appointment_number: bookingRes.appointmentNumber,
          },
        };
      }

      if (bookingRes.collision) {
        const refreshed = await getAvailableSlotsForDate(
          params.svc,
          params.clinicId,
          nextState.selected_doctor_id,
          nextState.selected_date,
          maxSlots,
        );
        const altText = refreshed.slots.map((s, idx) => `${idx + 1}. ${s.display_time}`).join("\n");
        return {
          reply: `${bookingRes.reason}\n${refreshed.available ? `Open slots:\n${altText}\nReply with a slot number.` : "Please send another date (DD/MM/YYYY)."}`,
          buttons: refreshed.slots.slice(0, 3).map((s) => ({
            id: `slot:${nextState.selected_date}|${s.start_time}`,
            title: s.display_time,
          })),
          intent: "BOOK_APPOINTMENT",
          stateBefore,
          stateAfter: "SELECTING_SLOT",
          handover: false,
          aiUsed: false,
          aiLatencyMs: Date.now() - startedAt,
          nextStateContext: {
            ...nextState,
            state: "SELECTING_SLOT",
            offered_slots: refreshed.slots,
          },
        };
      }

      return {
        reply: `${bookingRes.reason} Please contact ${clinicCtx.clinicPhone} if you need help.`,
        intent: "BOOK_APPOINTMENT",
        stateBefore,
        stateAfter: "HUMAN_HANDOFF",
        handover: true,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { ...nextState, state: "HUMAN_HANDOFF" },
      };
    }
  }

  // Step D: Collecting Patient Full Name before confirmation
  if (stateBefore === "COLLECTING_PATIENT_DETAILS" && cls.intent !== "BOOK_APPOINTMENT" && cls.intent !== "HUMAN_HANDOVER") {
    const cleanText = params.inboundText.trim();
    if (cleanText.length >= 2 && cleanText.length <= 80) {
      const candidateName = cleanText.replace(/[^a-zA-Z\u0900-\u097F\s.]/g, "").trim() || params.contact.whatsapp_name || "Patient";
      return {
        reply:
          `Please confirm your appointment details:\n\n` +
          `Doctor: ${nextState.selected_doctor_name}\n` +
          `Date: ${nextState.selected_date}\n` +
          `Time: ${nextState.selected_slot_label || nextState.selected_slot}\n` +
          `Patient Name: ${candidateName}\n\n` +
          `Reply YES to confirm or NO to cancel.`,
        buttons: [
          { id: "confirm_booking_yes", title: "Confirm Booking" },
          { id: "confirm_booking_no", title: "Cancel" },
        ],
        intent: "BOOK_APPOINTMENT",
        stateBefore,
        stateAfter: "AWAITING_CONFIRMATION",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: {
          ...nextState,
          state: "AWAITING_CONFIRMATION",
          patient_name: candidateName,
        },
      };
    }
  }

  // Step C: Selecting Slot
  if (
    (stateBefore === "SELECTING_SLOT" || cls.buttonAction?.startsWith("slot:")) &&
    nextState.selected_doctor_id
  ) {
    let pickedSlot: string | null = cls.extractedTime24;
    let pickedLabel = "";
    let targetDate = cls.extractedDateIso || nextState.selected_date || defaultIstTomorrowIso();

    if (cls.buttonAction?.startsWith("slot:")) {
      const [d, t] = cls.buttonAction.slice(5).split("|");
      if (d) targetDate = d;
      if (t) pickedSlot = t;
    } else if (cls.extractedOrdinal && Array.isArray(nextState.offered_slots)) {
      const found = nextState.offered_slots[cls.extractedOrdinal - 1];
      if (found) {
        pickedSlot = found.start_time;
        pickedLabel = found.display_time;
      }
    }

    if (pickedSlot) {
      if (!pickedLabel) {
        const matched = (nextState.offered_slots || []).find((s) => s.start_time === pickedSlot);
        pickedLabel = matched?.display_time || pickedSlot.slice(0, 5);
      }
      const existingName = nextState.patient_name || params.contact.whatsapp_name;
      if (!existingName || existingName === "Patient" || existingName === "WhatsApp Contact") {
        return {
          reply: `Great! Holding ${pickedLabel} on ${targetDate} with ${nextState.selected_doctor_name}. Please reply with the patient's full name to proceed.`,
          intent: "BOOK_APPOINTMENT",
          stateBefore,
          stateAfter: "COLLECTING_PATIENT_DETAILS",
          handover: false,
          aiUsed: false,
          aiLatencyMs: Date.now() - startedAt,
          nextStateContext: {
            ...nextState,
            state: "COLLECTING_PATIENT_DETAILS",
            selected_date: targetDate,
            selected_slot: pickedSlot,
            selected_slot_label: pickedLabel,
          },
        };
      }

      return {
        reply:
          `Please confirm your appointment details:\n\n` +
          `Doctor: ${nextState.selected_doctor_name}\n` +
          `Date: ${targetDate}\n` +
          `Time: ${pickedLabel}\n` +
          `Patient Name: ${existingName}\n\n` +
          `Reply YES to confirm or NO to change.`,
        buttons: [
          { id: "confirm_booking_yes", title: "Confirm Booking" },
          { id: "confirm_booking_no", title: "Cancel" },
        ],
        intent: "BOOK_APPOINTMENT",
        stateBefore,
        stateAfter: "AWAITING_CONFIRMATION",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: {
          ...nextState,
          state: "AWAITING_CONFIRMATION",
          selected_date: targetDate,
          selected_slot: pickedSlot,
          selected_slot_label: pickedLabel,
          patient_name: existingName,
        },
      };
    }

    // If they supplied a different date instead of picking a slot yet
    if (cls.extractedDateIso) {
      const avail = await getAvailableSlotsForDate(
        params.svc,
        params.clinicId,
        nextState.selected_doctor_id,
        cls.extractedDateIso,
        maxSlots,
      );
      if (avail.available) {
        const list = avail.slots.map((s, idx) => `${idx + 1}. ${s.display_time}`).join("\n");
        return {
          reply: `Available slots with ${avail.doctorName} on ${cls.extractedDateIso}:\n${list}\n\nReply with the slot number or tap below.`,
          buttons: avail.slots.slice(0, 3).map((s) => ({
            id: `slot:${cls.extractedDateIso}|${s.start_time}`,
            title: s.display_time,
          })),
          intent: "BOOK_APPOINTMENT",
          stateBefore,
          stateAfter: "SELECTING_SLOT",
          handover: false,
          aiUsed: false,
          aiLatencyMs: Date.now() - startedAt,
          nextStateContext: {
            ...nextState,
            state: "SELECTING_SLOT",
            selected_date: cls.extractedDateIso,
            offered_slots: avail.slots,
          },
        };
      }
      return {
        reply: `${avail.reason || "No slots available."} Please send another date (e.g. Tomorrow or DD/MM/YYYY).`,
        intent: "BOOK_APPOINTMENT",
        stateBefore,
        stateAfter: "SELECTING_SLOT",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: nextState,
      };
    }
  }

  // Step B: Selecting Doctor / Fetching Availability
  const matchedDocByBtn = cls.buttonAction?.startsWith("doc:")
    ? clinicCtx.doctors.find((d) => d.id === cls.buttonAction!.slice(4))
    : undefined;
  const matchedDocByText = clinicCtx.doctors.find((d) => {
    const tokens = d.full_name.toLowerCase().replace(/^dr\.?\s*/i, "").split(/\s+/);
    return tokens.some((t) => t.length >= 3 && params.inboundText.toLowerCase().includes(t));
  });
  const selectedDoc = matchedDocByBtn || matchedDocByText;

  if (
    cls.intent === "BOOK_APPOINTMENT" ||
    cls.intent === "CHECK_AVAILABILITY" ||
    stateBefore === "SELECTING_DOCTOR" ||
    Boolean(matchedDocByBtn)
  ) {
    if (clinicCtx.doctors.length === 0) {
      return {
        reply: `Our consultation schedule is updated daily by reception. Call ${clinicCtx.clinicPhone} or wait for a receptionist reply.`,
        intent: cls.intent,
        stateBefore,
        stateAfter: "HUMAN_HANDOFF",
        handover: true,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { state: "HUMAN_HANDOFF", language: lang },
      };
    }

    const doc = selectedDoc || (clinicCtx.doctors.length === 1 ? clinicCtx.doctors[0] : null);
    if (!doc) {
      const docLines = clinicCtx.doctors
        .map(
          (d, idx) =>
            `${idx + 1}. ${d.full_name} (${d.specialization}) — ${clinicCtx.currencySymbol}${d.consultation_fee}`,
        )
        .join("\n");
      return {
        reply: `Which doctor would you like to consult at ${clinicCtx.clinicName}?\n\n${docLines}\n\nReply with the doctor's name or tap below.`,
        buttons: clinicCtx.doctors.slice(0, 3).map((d) => ({
          id: `doc:${d.id}`,
          title: d.full_name.slice(0, 20),
        })),
        intent: "BOOK_APPOINTMENT",
        stateBefore,
        stateAfter: "SELECTING_DOCTOR",
        handover: false,
        aiUsed: false,
        aiLatencyMs: Date.now() - startedAt,
        nextStateContext: { ...nextState, state: "SELECTING_DOCTOR" },
      };
    }

    // Have doctor -> fetch slots for requested date or Today/Tomorrow
    const candidateDates = cls.extractedDateIso
      ? [cls.extractedDateIso]
      : [defaultIstTodayIso(), defaultIstTomorrowIso()];

    for (const dt of candidateDates) {
      const avail = await getAvailableSlotsForDate(params.svc, params.clinicId, doc.id, dt, maxSlots);
      if (avail.available) {
        const list = avail.slots.map((s, idx) => `${idx + 1}. ${s.display_time}`).join("\n");
        return {
          reply: `${doc.full_name} (${doc.specialization}, Fee: ${clinicCtx.currencySymbol}${doc.consultation_fee}) has slots on ${dt}:\n\n${list}\n\nReply with the slot number (e.g. "1") or preferred date (DD/MM/YYYY).`,
          buttons: avail.slots.slice(0, 3).map((s) => ({
            id: `slot:${dt}|${s.start_time}`,
            title: s.display_time,
          })),
          intent: "BOOK_APPOINTMENT",
          stateBefore,
          stateAfter: "SELECTING_SLOT",
          handover: false,
          aiUsed: false,
          aiLatencyMs: Date.now() - startedAt,
          nextStateContext: {
            ...nextState,
            state: "SELECTING_SLOT",
            selected_doctor_id: doc.id,
            selected_doctor_name: doc.full_name,
            selected_date: dt,
            offered_slots: avail.slots,
          },
        };
      }
    }

    return {
      reply: `Sorry, ${doc.full_name} has no open slots on ${candidateDates[0]}. Please reply with another preferred date (DD/MM/YYYY) or tap Talk to Reception.`,
      buttons: [{ id: "menu_staff", title: "Talk to Reception" }],
      intent: cls.intent,
      stateBefore,
      stateAfter: "SELECTING_SLOT",
      handover: false,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: {
        ...nextState,
        state: "SELECTING_SLOT",
        selected_doctor_id: doc.id,
        selected_doctor_name: doc.full_name,
      },
    };
  }

  // 6. DETERMINISTIC FACTUAL REPLIES FOR FEES / TIMINGS / LOCATION / GREETING / CUSTOM FAQS
  if (cls.intent === "GREETING") {
    const customGreeting = params.aiConfig.greeting_message?.trim();
    const greetingBody =
      customGreeting ||
      (lang === "Hindi" || lang === "Hinglish"
        ? `Namaste! ${clinicCtx.clinicName} mein aapka swagat hai. Aaj main aapki kaise madad kar sakta hoon?\n\n1. Book Appointment\n2. Doctors & Fees\n3. Clinic Timings\n4. Location\n5. Talk to Receptionist`
        : `Hello! Welcome to ${clinicCtx.clinicName}. How can I help you today?\n\n1. Book an appointment\n2. Available doctors & fees\n3. Clinic timings & location\n4. Talk to receptionist`);
    return {
      reply: greetingBody,
      buttons: [
        { id: "menu_book", title: "Book Appointment" },
        { id: "menu_doctors", title: "Doctors & Fees" },
        { id: "menu_staff", title: "Talk to Reception" },
      ],
      intent: "GREETING",
      stateBefore,
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { state: "GREETING", language: lang, unknown_streak: 0 },
    };
  }

  if (cls.intent === "CONSULTATION_FEES") {
    const feeLines =
      clinicCtx.doctors.length > 0
        ? clinicCtx.doctors.map((d) => `• ${d.full_name} (${d.specialization}): ${clinicCtx.currencySymbol}${d.consultation_fee}`).join("\n")
        : `Standard consultation fee: ${clinicCtx.currencySymbol}${clinicCtx.defaultConsultationFee}`;
    return {
      reply: `Consultation Fees at ${clinicCtx.clinicName}:\n${feeLines}\nPayment accepted: ${clinicCtx.paymentMethods.join(", ")}.`,
      buttons: [{ id: "menu_book", title: "Book Appointment" }],
      intent: "CONSULTATION_FEES",
      stateBefore,
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { ...nextState, state: "GREETING" },
    };
  }

  if (cls.intent === "CLINIC_TIMINGS") {
    return {
      reply: `${clinicCtx.clinicName} Working Hours:\n${clinicCtx.workingHoursText}\n\nContact: ${clinicCtx.clinicPhone}`,
      buttons: [{ id: "menu_book", title: "Book Appointment" }],
      intent: "CLINIC_TIMINGS",
      stateBefore,
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { ...nextState, state: "GREETING" },
    };
  }

  if (cls.intent === "CLINIC_LOCATION") {
    return {
      reply: `${clinicCtx.clinicName}\nAddress: ${clinicCtx.clinicAddress}\nParking: ${clinicCtx.parkingInfo}${clinicCtx.googleMapsUrl ? `\nMap: ${clinicCtx.googleMapsUrl}` : ""}`,
      buttons: [{ id: "menu_book", title: "Book Appointment" }],
      intent: "CLINIC_LOCATION",
      stateBefore,
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { ...nextState, state: "GREETING" },
    };
  }

  // Exact CMS FAQ keyword match before spending Gemini quota
  const faqHit = matchClinicFaq(clinicCtx, params.inboundText);
  if (faqHit.matched && faqHit.answer) {
    return {
      reply: faqHit.answer,
      buttons: [{ id: "menu_book", title: "Book Appointment" }],
      intent: "FAQ_GENERAL",
      stateBefore,
      stateAfter: "GREETING",
      handover: false,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { ...nextState, state: "GREETING", unknown_streak: 0 },
    };
  }

  // 7. NON-PHI GEMINI FALLBACK FOR NATURAL-LANGUAGE QUESTIONS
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

  const aiResult = await generateNonPhiGeminiReply({
    apiKey: params.geminiApiKey,
    model: params.aiConfig.gemini_model,
    temperature: params.aiConfig.temperature,
    systemInstructions: params.aiConfig.system_instructions,
    language: lang,
    userMessage: params.inboundText,
    historyLines,
    clinicContext: clinicCtx,
    stateSummary: `State=${stateBefore}`,
  });

  if (aiResult.text) {
    return {
      reply: aiResult.text,
      buttons: [
        { id: "menu_book", title: "Book Appointment" },
        { id: "menu_staff", title: "Talk to Reception" },
      ],
      intent: "FAQ_GENERAL",
      stateBefore,
      stateAfter: "GREETING",
      handover: false,
      aiUsed: true,
      aiLatencyMs: aiResult.latencyMs || Date.now() - startedAt,
      nextStateContext: { ...nextState, state: "GREETING", unknown_streak: 0 },
    };
  }

  // Unresolved turn counter & auto handover rule
  const streak = Number(nextState.unknown_streak ?? 0) + 1;
  const threshold = Number(params.aiConfig.unknown_threshold ?? 2);
  if (params.aiConfig.auto_handover_on_unknown !== false && streak >= threshold) {
    return {
      reply: `I want to make sure you get accurate help from our team. I am handing this chat over to a receptionist at ${clinicCtx.clinicName} now.`,
      intent: "HUMAN_HANDOVER",
      stateBefore,
      stateAfter: "HUMAN_HANDOFF",
      handover: true,
      aiUsed: false,
      aiLatencyMs: Date.now() - startedAt,
      nextStateContext: { ...nextState, state: "HUMAN_HANDOFF", unknown_streak: streak },
    };
  }

  return {
    reply: `Thank you for messaging ${clinicCtx.clinicName}. I can help you book, reschedule, or check appointments, doctor fees, timings, or location. Reply BOOK or TALK TO RECEPTIONIST.`,
    buttons: [
      { id: "menu_book", title: "Book Appointment" },
      { id: "menu_doctors", title: "Doctors & Fees" },
      { id: "menu_staff", title: "Talk to Reception" },
    ],
    intent: "UNKNOWN",
    stateBefore,
    stateAfter: "GREETING",
    handover: false,
    aiUsed: false,
    aiLatencyMs: Date.now() - startedAt,
    nextStateContext: { ...nextState, state: "GREETING", unknown_streak: streak },
  };
}
