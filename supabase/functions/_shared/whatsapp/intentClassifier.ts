import type { ConversationStateName, LastQuestionKey, PatientIntent } from "./types.ts";

const STOP_RE = /^(stop|unsubscribe|optout|opt-out|cancel all|stop messages)$/i;
const START_RE = /^(start|resume|subscribe|unstop|optin|opt-in)$/i;
const EMERGENCY_RE =
  /(bleeding heavily|anaphylaxis|can't breathe|cannot breathe|difficulty breathing|throat swelling|severe burn|emergency|unconscious|suicidal|chest pain|saans nahi|behosh)/i;
const MEDICAL_ADVICE_RE =
  /(diagnos(?:e|is)|which\s+(?:medicine|tablet|pill|cream|ointment|gel|antibiotic|steroid)|what\s+(?:medicine|tablet|cream|ointment|drug|dosage)|prescribe|prescription\s+for|dosage|how\s+many\s+mg|recommend\s+(?:a\s+)?(?:medicine|cream|tablet)|treat\s+my|cure\s+(?:my|permanently)|guarantee\s+(?:cure|result|results)|kaun\s*si\s*(?:dawai|dawa|tablet|cream|goli)|kya\s+lagau|dawai\s+batao|goli\s+batao|ilaj\s+batao|side\s+effects?\s+of)/i;
const HANDOVER_RE =
  /(receptionist|human|talk to staff|talk to someone|speak to someone|real person|customer care|complaint|callback|call me|baat karni|staff se baat|manager|agent)/i;

const YES_RE =
  /^(?:that time is fine|that works|works for me|sounds good|go ahead|do it|book it|(?:yes|y|haan|ha|han|hn|ji|hanji|ok|okay|confirm|proceed|sure|fine|theek hai|thik hai|theek|thik|chalega|bilkul|kar do|kardo|please|pls)(?:\s+(?:yes|y|haan|ha|han|hn|ji|hanji|ok|okay|confirm|proceed|sure|fine|theek hai|thik hai|theek|thik|chalega|bilkul|kar do|kardo|please|pls)){0,3})[!.\s]*$/i;
const NO_RE =
  /^(no|n|nahi|na|nope|cancel|abort|stop that|don't book|do not book|nevermind|never mind)[!.\s]*$/i;

const GREETING_RE =
  /^(hi+|hello+|hey+|hii+|namaste|namaskar|good morning|good afternoon|good evening|hlo|helo|menu)[!.\s]*$/i;

export type SlotPreference = "later" | "earlier" | "morning" | "afternoon" | "evening";

export interface ClassificationResult {
  intent: PatientIntent;
  language: "English" | "Hindi" | "Hinglish";
  extractedDateIso: string | null;
  extractedTime24: string | null;
  extractedOrdinal: number | null;
  slotPreference: SlotPreference | null;
  extractedOtp: string | null;
  extractedName: string | null;
  extractedAge: number | null;
  extractedReason: string | null;
  patientTypeHint: "NEW" | "EXISTING" | null;
  isAffirmation: boolean;
  isRejection: boolean;
  isPureGreeting: boolean;
  buttonAction?: string;
}

export function detectLanguage(text: string): "English" | "Hindi" | "Hinglish" {
  if (/[\u0900-\u097F]/.test(text)) return "Hindi";
  if (
    /\b(hai|hain|kya|kal|aaj|parso|kitni|kitna|kab|chahiye|karna|karo|batao|haan|nahi|namaste|kripya|samay|doctor\s+sahab|theek|thik|chalega|shaam|subah|dopahar|mera|naam|baje)\b/i
      .test(text)
  ) {
    return "Hinglish";
  }
  return "English";
}

function toIstDateIso(offsetDays = 0, nowMs = Date.now()): string {
  const istNow = new Date(nowMs + 5.5 * 3600_000 + offsetDays * 86_400_000);
  return istNow.toISOString().slice(0, 10);
}

export function extractDateIso(text: string, nowMs = Date.now()): string | null {
  const lower = text.toLowerCase();
  if (/\b(today|todday|tody|2day|aaj|aj)\b/.test(lower)) return toIstDateIso(0, nowMs);
  if (/\b(tomorrow|tmrw|tommorow|tomorow|tommorw|kal)\b/.test(lower)) return toIstDateIso(1, nowMs);
  if (/\b(day after tomorrow|parso|parson)\b/.test(lower)) return toIstDateIso(2, nowMs);

  const isoMatch = lower.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return isoMatch[0];
  }

  const slashMatch = lower.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})\b/);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const yr = slashMatch[3];
    // Disambiguate DD/MM/YYYY vs MM-DD-YYYY safely
    let day = p1;
    let month = p2;
    if (p1 <= 12 && p2 > 12) {
      month = p1;
      day = p2;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${yr}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  const daySets: Array<[RegExp, number]> = [
    [/\b(sunday|sun|ravivar|itwar)\b/i, 0],
    [/\b(monday|mon|somvar|somwar)\b/i, 1],
    [/\b(tuesday|tue|tues|mangalwar|mangalvar)\b/i, 2],
    [/\b(wednesday|wed|budhwar|budhvar)\b/i, 3],
    [/\b(thursday|thu|thurs|guruwar|guruvar)\b/i, 4],
    [/\b(friday|fri|shukrawar|shukravar)\b/i, 5],
    [/\b(saturday|sat|shaniwar|shanivar)\b/i, 6],
  ];
  for (const [re, targetDow] of daySets) {
    if (re.test(lower)) {
      const istNow = new Date(nowMs + 5.5 * 3600_000);
      const cur = istNow.getUTCDay();
      let diff = (targetDow - cur + 7) % 7;
      if (diff === 0) diff = 7;
      return toIstDateIso(diff, nowMs);
    }
  }
  return null;
}

/**
 * Extracts time in 24h HH:MM:00 format.
 * Clinic hours heuristic: bare hours 1..7 without AM/PM resolve to PM (13:00..19:00),
 * since clinics do not operate between 1:00 AM and 7:59 AM.
 */
export function extractTime24(text: string): string | null {
  const hmMatch = text.match(/\b(1[0-2]|0?[1-9]|1\d|2[0-3])[:.](\d{2})\s*(am|pm)?\b/i);
  if (hmMatch) {
    let hh = Number(hmMatch[1]);
    const mm = Number(hmMatch[2]);
    if (mm >= 60) return null;
    const mer = hmMatch[3]?.toLowerCase();
    if (mer === "pm" && hh < 12) hh += 12;
    else if (mer === "am" && hh === 12) hh = 0;
    else if (!mer && hh >= 1 && hh <= 7) hh += 12;
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`;
  }

  const hrMerMatch = text.match(/\b(1[0-2]|0?[1-9])\s*(am|pm|o'?clock|baje)\b/i);
  if (hrMerMatch) {
    let hh = Number(hrMerMatch[1]);
    const mer = hrMerMatch[2].toLowerCase();
    if (mer === "pm" && hh < 12) hh += 12;
    else if (mer === "am" && hh === 12) hh = 0;
    else if ((mer.includes("clock") || mer === "baje") && hh >= 1 && hh <= 7) hh += 12;
    return `${String(hh).padStart(2, "0")}:00:00`;
  }

  const atHourMatch = text.match(/\b(?:at|around|by)\s+(1[0-2]|0?[1-9])\b/i);
  if (atHourMatch) {
    let hh = Number(atHourMatch[1]);
    if (hh >= 1 && hh <= 7) hh += 12;
    return `${String(hh).padStart(2, "0")}:00:00`;
  }

  return null;
}

export function extractOrdinal(text: string): number | null {
  const clean = text.trim().toLowerCase();
  const numOnly = clean.match(/^#?(\d{1,2})\b/);
  if (numOnly && !extractTime24(clean) && !extractDateIso(clean)) {
    const val = Number(numOnly[1]);
    if (val >= 1 && val <= 12) return val;
  }
  if (/\b(the\s+)?(first|1st|pehla|pehle)\s*(one|slot|option|time)?\b/i.test(clean)) return 1;
  if (/\b(the\s+)?(second|2nd|doosra|dusra)\s*(one|slot|option|time)?\b/i.test(clean)) return 2;
  if (/\b(the\s+)?(third|3rd|teesra|tisra)\s*(one|slot|option|time)?\b/i.test(clean)) return 3;
  if (/\b(the\s+)?(fourth|4th)\s*(one|slot|option|time)?\b/i.test(clean)) return 4;
  if (/\b(the\s+)?(last)\s*(one|slot|option|time)?\b/i.test(clean)) return -1;
  return null;
}

export function extractSlotPreference(text: string): SlotPreference | null {
  const lower = text.toLowerCase();
  if (/(come\s+later|\blater\b|after\s+that|any\s+other\s+time|more\s+slots|baad\s+mein|next\s+slots?)/i.test(lower)) {
    return "later";
  }
  if (/(earlier|subah\s+jaldi|before\s+that)/i.test(lower)) return "earlier";
  if (/(morning|subah)/i.test(lower)) return "morning";
  if (/(afternoon|dopahar)/i.test(lower)) return "afternoon";
  if (/(evening|shaam|sham)/i.test(lower)) return "evening";
  return null;
}

export function extractPatientNameCandidate(text: string): string | null {
  const cleanedName = text
    .replace(/^(?:my\s+name\s+is|i\s+am|i'm|this\s+is|name\s*[:\-]|mera\s+naam|patient\s+name\s*[:\-])\s*/i, "")
    .replace(/\s+(?:hai|hu|hoon)$/i, "")
    .trim();
  let cleaned = cleanedName;

  if (!cleaned || cleaned.length < 2 || cleaned.length > 70) return null;
  if (/\d/.test(cleaned)) return null;
  if (GREETING_RE.test(cleaned) || YES_RE.test(cleaned) || NO_RE.test(cleaned)) return null;
  if (/\b(today|todday|tomorrow|kal|aaj|book|appointment|cancel|reschedule|fees?|timings?|location|help|morning|afternoon|evening|later|actually|change|make it|first|second|third|one|slot|new\s+patient|existing\s+patient)\b/i.test(cleaned)) {
    return null;
  }

  cleaned = cleaned.replace(/[^a-zA-Z\u0900-\u097F\s.']/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length < 2) return null;
  return cleaned;
}

export function extractAgeCandidate(text: string, lastQuestion: LastQuestionKey): number | null {
  const clean = text.trim();
  const explicitMatch = clean.match(/\b(\d{1,3})\s*(?:years?|yrs?|yr|y\/o|saal|sal)\b/i)
    || clean.match(/\bage\s*[:\-]?\s*(\d{1,3})\b/i);
  if (explicitMatch) {
    const age = Number(explicitMatch[1]);
    return age >= 1 && age <= 115 ? age : null;
  }
  if (lastQuestion === "AGE" && /^\d{1,3}$/.test(clean)) {
    const age = Number(clean);
    return age >= 1 && age <= 115 ? age : null;
  }
  return null;
}

export function extractVisitReasonCandidate(text: string, lastQuestion: LastQuestionKey): string | null {
  if (lastQuestion === "REASON") {
    const clean = text.trim();
    if (/^(skip|none|nothing|normal|na|n\/a|regular|no reason)$/i.test(clean)) return "General dermatology consultation";
    if (clean.length >= 3 && clean.length <= 100 && !YES_RE.test(clean) && !NO_RE.test(clean)) {
      return clean;
    }
  }
  const topicMatch = text.match(/\b(acne|pimple|scars?|hair\s*fall|hair\s*loss|alopecia|dandruff|allergy|rash|pigmentation|melasma|eczema|psoriasis|laser|cosmetic|peel|prp|wart|mole|fungal|itching|follow[\s-]?up|consultation|check[\s-]?up)\b/i);
  if (topicMatch) {
    return topicMatch[1].replace(/\s+/g, " ").trim();
  }
  return null;
}

export function classifyPatientMessage(
  rawText: string,
  buttonId?: string | null,
  currentState: ConversationStateName = "IDLE",
  lastQuestion: LastQuestionKey = null,
  nowMs = Date.now(),
): ClassificationResult {
  const text = String(rawText ?? "").trim();
  const cleanBtn = String(buttonId ?? "").trim();
  const language = detectLanguage(text);
  const extractedDateIso = extractDateIso(text, nowMs);
  const extractedTime24 = extractTime24(text);
  const extractedOrdinal = extractOrdinal(text);
  const slotPreference = extractSlotPreference(text);
  const otpMatch = text.match(/^\s*(\d{6})\s*$/);
  const isAffirmation = YES_RE.test(text);
  const isRejection = NO_RE.test(text);
  const isPureGreeting = GREETING_RE.test(text) && !cleanBtn;
  const extractedName = extractPatientNameCandidate(text);
  const extractedAge = extractAgeCandidate(text, lastQuestion);
  const extractedReason = extractVisitReasonCandidate(text, lastQuestion);
  const patientTypeHint: "NEW" | "EXISTING" | null =
    /\b(existing|returning|old patient|follow[\s-]?up|pehle dikhaya|purana)\b/i.test(text)
      ? "EXISTING"
      : /\b(new patient|first time|first visit|naya|pehli baar)\b/i.test(text)
      ? "NEW"
      : null;

  const base = {
    language,
    extractedDateIso,
    extractedTime24,
    extractedOrdinal,
    slotPreference,
    extractedOtp: otpMatch ? otpMatch[1] : null,
    extractedName,
    extractedAge,
    extractedReason,
    patientTypeHint,
    isAffirmation,
    isRejection,
    isPureGreeting,
    buttonAction: cleanBtn || undefined,
  };

  if (STOP_RE.test(text) || cleanBtn === "opt_out") {
    return { ...base, intent: "OPT_OUT" };
  }
  if (START_RE.test(text)) {
    return { ...base, intent: "OPT_IN" };
  }
  if (EMERGENCY_RE.test(text)) {
    return { ...base, intent: "MEDICAL_EMERGENCY" };
  }
  // Enforce medical safety before symptom/booking keyword matching
  if (MEDICAL_ADVICE_RE.test(text)) {
    return { ...base, intent: "MEDICAL_ADVICE_OR_DIAGNOSIS" };
  }
  if (HANDOVER_RE.test(text) || cleanBtn === "menu_staff") {
    return { ...base, intent: "HUMAN_HANDOVER" };
  }

  // Meta interactive buttons
  if (cleanBtn) {
    if (cleanBtn === "menu_book" || cleanBtn === "btn_book") {
      return { ...base, intent: "BOOK_APPOINTMENT" };
    }
    if (cleanBtn === "menu_doctors") {
      return { ...base, intent: "CHECK_AVAILABILITY" };
    }
    if (cleanBtn === "menu_fees") {
      return { ...base, intent: "CONSULTATION_FEES" };
    }
    if (cleanBtn === "menu_timings") {
      return { ...base, intent: "CLINIC_TIMINGS" };
    }
    if (cleanBtn === "menu_location") {
      return { ...base, intent: "CLINIC_LOCATION" };
    }
    if (cleanBtn === "menu_services") {
      return { ...base, intent: "DERMATOLOGY_SERVICES" };
    }
    if (cleanBtn === "menu_reschedule") {
      return { ...base, intent: "RESCHEDULE_APPOINTMENT" };
    }
    if (cleanBtn === "menu_cancel") {
      return { ...base, intent: "CANCEL_APPOINTMENT" };
    }
    if (cleanBtn === "menu_pick_date") {
      return { ...base, intent: "BOOK_APPOINTMENT" };
    }
    if (cleanBtn.startsWith("date:")) {
      const iso = cleanBtn.slice(5).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
        return { ...base, intent: "SELECT_DATE", extractedDateIso: iso };
      }
    }
    if (cleanBtn === "confirm_booking_yes") {
      return { ...base, intent: "CONFIRM_YES", isAffirmation: true };
    }
    if (cleanBtn === "confirm_booking_no") {
      return { ...base, intent: "CONFIRM_NO", isRejection: true };
    }
    if (cleanBtn.startsWith("doc:") || cleanBtn.startsWith("slot:") || cleanBtn.startsWith("appt:")) {
      return { ...base, intent: cleanBtn.startsWith("slot:") ? "SELECT_TIME" : "BOOK_APPOINTMENT" };
    }
  }

  // Optional numbered welcome-menu shortcut ONLY when at GREETING state
  if (currentState === "GREETING" && /^[1-6]$/.test(text)) {
    const numMap: Record<string, PatientIntent> = {
      "1": "BOOK_APPOINTMENT",
      "2": "CHECK_AVAILABILITY",
      "3": "CONSULTATION_FEES",
      "4": "CLINIC_TIMINGS",
      "5": "DERMATOLOGY_SERVICES",
      "6": "RESCHEDULE_APPOINTMENT",
    };
    return { ...base, intent: numMap[text] || "FAQ_GENERAL" };
  }

  const lower = text.toLowerCase();

  // Explicit OTP match when waiting for OTP
  if (otpMatch && (currentState === "CANCELLATION" || currentState === "RESCHEDULING")) {
    return { ...base, intent: "OTP_VERIFICATION" };
  }

  // Explicit cancellation / rescheduling / appointment check
  if (/(cancel.*appointment|cancel.*booking|appointment.*cancel|booking.*radd|cancel karo|^cancel$)/i.test(lower)) {
    if (currentState !== "AWAITING_CONFIRMATION") {
      return { ...base, intent: "CANCEL_APPOINTMENT" };
    }
  }
  if (/(reschedule|postpone|shift.*appointment|doosra din|doosri tarikh|reschedule\s+or\s+cancel)/i.test(lower)) {
    return { ...base, intent: "RESCHEDULE_APPOINTMENT" };
  }
  if (/(my appointment|check appointment|appointment status|booking status|mera appointment|kab hai meri)/i.test(lower)) {
    return { ...base, intent: "CHECK_APPOINTMENT" };
  }

  // Side FAQs (fee / timing / location / services) recognized cleanly even mid-booking
  if (/(fee|fees|charge|charges|price|cost|kitna|kitni|paisa|rupee|follow[\s-]?up\s+fee)/i.test(lower)) {
    return { ...base, intent: "CONSULTATION_FEES" };
  }
  if (/(timing|timings|open|close|hours|kab khulta|kab band|working hours|working days)/i.test(lower)) {
    return { ...base, intent: "CLINIC_TIMINGS" };
  }
  if (/(address|location|where|map|directions|kaha|kahan|kidhar|parking)/i.test(lower)) {
    return { ...base, intent: "CLINIC_LOCATION" };
  }
  if (
    /(services|treatments|what\s+do\s+you\s+treat|do\s+you\s+treat|laser|prp|peel|cosmetic|eczema|psoriasis|pigmentation|melasma|skin allergy)/i.test(lower) &&
    !/(book|appointment|slot|schedule|visit|milna)/i.test(lower)
  ) {
    return { ...base, intent: "DERMATOLOGY_SERVICES" };
  }

  // Confirmation stage
  if (currentState === "AWAITING_CONFIRMATION") {
    if (isAffirmation && !extractedTime24 && !extractedDateIso) {
      return { ...base, intent: "CONFIRM_YES" };
    }
    if (isRejection) {
      return { ...base, intent: "CONFIRM_NO" };
    }
  }

  // Pure greeting
  if (isPureGreeting) {
    return { ...base, intent: "GREETING" };
  }

  // Context-dependent short answers during active booking/rescheduling
  const inSlotOrConfirmFlow =
    currentState === "SELECTING_SLOT" ||
    currentState === "SELECTING_DATE" ||
    currentState === "COLLECTING_PATIENT_DETAILS" ||
    currentState === "AWAITING_CONFIRMATION" ||
    currentState === "RESCHEDULING";

  if (inSlotOrConfirmFlow) {
    if (extractedTime24) {
      return { ...base, intent: "SELECT_TIME" };
    }
    if (slotPreference) {
      return { ...base, intent: "CHANGE_TIME_PREFERENCE" };
    }
    if (extractedOrdinal !== null && currentState !== "COLLECTING_PATIENT_DETAILS") {
      return { ...base, intent: "SELECT_TIME" };
    }
    if (isAffirmation && currentState === "SELECTING_SLOT") {
      return { ...base, intent: "SELECT_TIME" };
    }
    if (extractedDateIso) {
      return { ...base, intent: "SELECT_DATE" };
    }
    if (
      currentState === "COLLECTING_PATIENT_DETAILS" &&
      (lastQuestion === "AGE" || lastQuestion === "REASON" || lastQuestion === "NAME" || extractedName || extractedAge || extractedReason)
    ) {
      return { ...base, intent: "PROVIDE_NAME" };
    }
  }

  // New booking / skin doctor request
  if (/(book|appointment|apointment|consult|schedule|slot|visit|milna|dikhana|likhna|booking|skin doctor|dermatologist|skin specialist|hair doctor|acne|hairfall)/i.test(lower)) {
    return { ...base, intent: "BOOK_APPOINTMENT" };
  }
  if (/(available|availability|doctors?|specialist|qualification|kaun.*doctor|doctor hai)/i.test(lower)) {
    return { ...base, intent: "CHECK_AVAILABILITY" };
  }

  // Standalone time or date
  if (extractedTime24) {
    return { ...base, intent: "SELECT_TIME" };
  }
  if (extractedDateIso) {
    return { ...base, intent: "SELECT_DATE" };
  }

  return { ...base, intent: "FAQ_GENERAL" };
}
