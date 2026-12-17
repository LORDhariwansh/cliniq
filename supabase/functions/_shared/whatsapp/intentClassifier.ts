import { ConversationStateName, PatientIntent } from "./types.ts";

const STOP_RE = /^(stop|unsubscribe|optout|opt-out|cancel all|stop messages)$/i;
const START_RE = /^(start|resume|subscribe|unstop|optin|opt-in)$/i;
const EMERGENCY_RE =
  /(bleeding heavily|anaphylaxis|can't breathe|cannot breathe|difficulty breathing|throat swelling|severe burn|emergency|unconscious|suicidal|chest pain)/i;
const HANDOVER_RE =
  /(receptionist|human|talk to staff|speak to someone|real person|customer care|complaint|callback|call me|baat karni|staff se baat|manager)/i;

const YES_RE = /^(yes|y|haan|ha|han|ji|ok|okay|confirm|book it|proceed|sure|1)$/i;
const NO_RE = /^(no|n|nahi|na|cancel|abort|stop that|change|back)$/i;

export interface ClassificationResult {
  intent: PatientIntent;
  language: "English" | "Hindi" | "Hinglish";
  extractedDateIso: string | null;
  extractedTime24: string | null;
  extractedOrdinal: number | null;
  extractedOtp: string | null;
  buttonAction?: string;
}

export function detectLanguage(text: string): "English" | "Hindi" | "Hinglish" {
  if (/[\u0900-\u097F]/.test(text)) return "Hindi";
  if (
    /\b(hai|hain|kya|kal|aaj|kitni|kab|chahiye|karna|karo|batao|haan|nahi|namaste|kripya|samay|doctor\s+sahab)\b/i
      .test(text)
  ) {
    return "Hinglish";
  }
  return "English";
}

function toIstDateIso(offsetDays = 0): string {
  const istNow = new Date(Date.now() + 5.5 * 3600_000 + offsetDays * 86_400_000);
  return istNow.toISOString().slice(0, 10);
}

export function extractDateIso(text: string): string | null {
  const lower = text.toLowerCase();
  if (/\b(today|aaj)\b/.test(lower)) return toIstDateIso(0);
  if (/\b(tomorrow|tmrw|tommorow|kal)\b/.test(lower)) return toIstDateIso(1);
  if (/\b(day after tomorrow|parso)\b/.test(lower)) return toIstDateIso(2);

  const isoMatch = lower.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  const dmyMatch = lower.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})\b/);
  if (dmyMatch) {
    const dd = dmyMatch[1].padStart(2, "0");
    const mm = dmyMatch[2].padStart(2, "0");
    return `${dmyMatch[3]}-${mm}-${dd}`;
  }

  const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  for (let i = 0; i < days.length; i++) {
    if (new RegExp(`\\b${days[i]}\\b`, "i").test(lower)) {
      const istNow = new Date(Date.now() + 5.5 * 3600_000);
      const cur = istNow.getUTCDay();
      let diff = (i - cur + 7) % 7;
      if (diff === 0) diff = 7;
      return toIstDateIso(diff);
    }
  }
  return null;
}

export function extractTime24(text: string): string | null {
  const m = text.match(/\b(1[0-2]|0?[1-9]|1\d|2[0-3]):([0-5]\d)\s*(am|pm)?\b/i);
  if (m) {
    let hh = Number(m[1]);
    const mm = Number(m[2]);
    const mer = m[3]?.toLowerCase();
    if (mer === "pm" && hh < 12) hh += 12;
    if (mer === "am" && hh === 12) hh = 0;
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`;
  }
  const hrOnly = text.match(/\b(1[0-2]|0?[1-9])\s*(am|pm)\b/i);
  if (hrOnly) {
    let hh = Number(hrOnly[1]);
    const mer = hrOnly[2].toLowerCase();
    if (mer === "pm" && hh < 12) hh += 12;
    if (mer === "am" && hh === 12) hh = 0;
    return `${String(hh).padStart(2, "0")}:00:00`;
  }
  return null;
}

export function classifyPatientMessage(
  rawText: string,
  buttonId?: string | null,
  currentState: ConversationStateName = "NEW",
): ClassificationResult {
  const text = String(rawText ?? "").trim();
  const cleanBtn = String(buttonId ?? "").trim();
  const language = detectLanguage(text);
  const extractedDateIso = extractDateIso(text);
  const extractedTime24 = extractTime24(text);
  const otpMatch = text.match(/^\s*(\d{6})\s*$/);
  const ordinalMatch = text.match(/^\s*#?(\d{1,2})\s*$/);

  if (STOP_RE.test(text) || cleanBtn === "opt_out") {
    return {
      intent: "OPT_OUT",
      language,
      extractedDateIso,
      extractedTime24,
      extractedOrdinal: null,
      extractedOtp: null,
    };
  }
  if (START_RE.test(text)) {
    return {
      intent: "OPT_IN",
      language,
      extractedDateIso,
      extractedTime24,
      extractedOrdinal: null,
      extractedOtp: null,
    };
  }
  if (EMERGENCY_RE.test(text)) {
    return {
      intent: "MEDICAL_EMERGENCY",
      language,
      extractedDateIso,
      extractedTime24,
      extractedOrdinal: null,
      extractedOtp: null,
    };
  }
  if (HANDOVER_RE.test(text) || cleanBtn === "menu_staff") {
    return {
      intent: "HUMAN_HANDOVER",
      language,
      extractedDateIso,
      extractedTime24,
      extractedOrdinal: null,
      extractedOtp: null,
    };
  }

  // Handle interactive button IDs explicitly
  if (cleanBtn) {
    if (cleanBtn === "menu_book" || cleanBtn === "btn_book") {
      return { intent: "BOOK_APPOINTMENT", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null, buttonAction: cleanBtn };
    }
    if (cleanBtn === "menu_doctors") {
      return { intent: "CHECK_AVAILABILITY", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null, buttonAction: cleanBtn };
    }
    if (cleanBtn === "menu_fees") {
      return { intent: "CONSULTATION_FEES", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null, buttonAction: cleanBtn };
    }
    if (cleanBtn === "menu_timings") {
      return { intent: "CLINIC_TIMINGS", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null, buttonAction: cleanBtn };
    }
    if (cleanBtn === "menu_location") {
      return { intent: "CLINIC_LOCATION", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null, buttonAction: cleanBtn };
    }
    if (cleanBtn === "confirm_booking_yes") {
      return { intent: "CONFIRM_YES", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null, buttonAction: cleanBtn };
    }
    if (cleanBtn === "confirm_booking_no") {
      return { intent: "CONFIRM_NO", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null, buttonAction: cleanBtn };
    }
    if (cleanBtn.startsWith("doc:") || cleanBtn.startsWith("slot:") || cleanBtn.startsWith("appt:")) {
      return {
        intent: "BOOK_APPOINTMENT",
        language,
        extractedDateIso,
        extractedTime24,
        extractedOrdinal: null,
        extractedOtp: null,
        buttonAction: cleanBtn,
      };
    }
  }

  if (otpMatch && (currentState === "CANCELLATION" || currentState === "RESCHEDULING")) {
    return {
      intent: "OTP_VERIFICATION",
      language,
      extractedDateIso,
      extractedTime24,
      extractedOrdinal: null,
      extractedOtp: otpMatch[1],
    };
  }

  if (currentState === "AWAITING_CONFIRMATION") {
    if (YES_RE.test(text)) {
      return { intent: "CONFIRM_YES", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null };
    }
    if (NO_RE.test(text)) {
      return { intent: "CONFIRM_NO", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null };
    }
  }

  const lower = text.toLowerCase();

  // Explicit intents
  if (/(cancel.*appointment|cancel.*booking|appointment.*cancel|booking.*radd|cancel karo)/i.test(lower)) {
    return { intent: "CANCEL_APPOINTMENT", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null };
  }
  if (/(reschedule|postpone|change.*slot|change.*time|shift.*appointment|badalna|doosra time)/i.test(lower)) {
    return { intent: "RESCHEDULE_APPOINTMENT", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null };
  }
  if (/(my appointment|check appointment|appointment status|booking status|mera appointment|kab hai meri)/i.test(lower)) {
    return { intent: "CHECK_APPOINTMENT", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null };
  }
  if (/(book|appointment|apointment|consult|schedule|slot|visit|milna|dikhana|likhna|booking)/i.test(lower)) {
    return {
      intent: "BOOK_APPOINTMENT",
      language,
      extractedDateIso,
      extractedTime24,
      extractedOrdinal: ordinalMatch ? Number(ordinalMatch[1]) : null,
      extractedOtp: null,
    };
  }
  if (/(available|availability|doctors?|specialist|kaun.*doctor|doctor hai)/i.test(lower)) {
    return { intent: "CHECK_AVAILABILITY", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null };
  }
  if (/(fee|fees|charge|charges|price|cost|kitna|kitni|paisa|rupee)/i.test(lower)) {
    return { intent: "CONSULTATION_FEES", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null };
  }
  if (/(timing|timings|open|close|hours|kab khulta|kab band|working hours)/i.test(lower)) {
    return { intent: "CLINIC_TIMINGS", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null };
  }
  if (/(address|location|where|map|directions|kaha|kahan|kidhar|parking)/i.test(lower)) {
    return { intent: "CLINIC_LOCATION", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null };
  }
  if (/^(hi|hello|hey|namaste|namaskar|hii+|good morning|good afternoon|good evening|menu|help)[!.\s]*$/i.test(lower)) {
    return { intent: "GREETING", language, extractedDateIso, extractedTime24, extractedOrdinal: null, extractedOtp: null };
  }

  return {
    intent: "FAQ_GENERAL",
    language,
    extractedDateIso,
    extractedTime24,
    extractedOrdinal: ordinalMatch ? Number(ordinalMatch[1]) : null,
    extractedOtp: otpMatch ? otpMatch[1] : null,
  };
}
