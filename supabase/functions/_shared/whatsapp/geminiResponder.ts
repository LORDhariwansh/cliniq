import type { ClinicPublicContext, PatientIntent } from "./types.ts";

const SAFE_GEMINI_MODELS = new Set([
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
]);

function normalizeGeminiModel(raw: string | null | undefined): string {
  const candidate = String(raw || "gemini-2.5-flash").trim().replace(/^models\//, "");
  return SAFE_GEMINI_MODELS.has(candidate) ? candidate : "gemini-2.5-flash";
}

function redactPiiLocal(input: string): string {
  return String(input ?? "")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[EMAIL]")
    .replace(/(?:\+?\d[\d\s\-()]{7,}\d)/g, "[PHONE]");
}

const FAKE_BOOKING_CONFIRMATION_RE =
  /\b(your\s+appointment\s+(?:with\s+.*?)?\s*is\s+(?:now\s+)?confirmed|successfully\s+booked|booking\s+confirmed|token\s*#\s*\d+)\b/i;

export interface GeminiStructuredResult {
  intent: PatientIntent;
  language: "English" | "Hindi" | "Hinglish";
  doctor_name: string | null;
  preferred_date: string | null;
  preferred_time_24h: string | null;
  time_of_day_preference: "morning" | "afternoon" | "evening" | "later" | null;
  patient_name: string | null;
  reply: string | null;
  aiUsed: boolean;
  latencyMs: number;
  rateLimited: boolean;
}

/**
 * Structured non-PHI Gemini NLU & natural FAQ responder.
 * Returns validated JSON intent + entities and NEVER permits Gemini to fabricate or confirm bookings.
 */
export async function analyzeAndRespondWithGemini(params: {
  apiKey: string;
  model?: string | null;
  temperature?: number;
  systemInstructions?: string | null;
  language: "English" | "Hindi" | "Hinglish";
  userMessage: string;
  historyLines: string[];
  clinicContext: ClinicPublicContext;
  stateSummary: string;
  todayIstIso: string;
}): Promise<GeminiStructuredResult> {
  const apiKey = params.apiKey.trim();
  const emptyResult: GeminiStructuredResult = {
    intent: "UNKNOWN",
    language: params.language,
    doctor_name: null,
    preferred_date: null,
    preferred_time_24h: null,
    time_of_day_preference: null,
    patient_name: null,
    reply: null,
    aiUsed: false,
    latencyMs: 0,
    rateLimited: false,
  };
  if (!apiKey) return emptyResult;

  const startedAt = Date.now();
  const safeMessage = redactPiiLocal(params.userMessage).slice(0, 600);
  const safeHistory = params.historyLines
    .slice(-6)
    .map((h) => redactPiiLocal(h).slice(0, 220))
    .join("\n");

  const doctorFacts = (params.clinicContext.doctors ?? [])
    .map(
      (d) =>
        `- ${d.full_name} (${d.qualification || "MD"}, ${d.specialization}, ${d.department}) | Fee: ${params.clinicContext.currencySymbol}${d.consultation_fee} (Follow-up: ${params.clinicContext.currencySymbol}${params.clinicContext.defaultFollowUpFee ?? 400})`,
    )
    .join("\n");

  const procFacts = (params.clinicContext.procedures ?? [])
    .slice(0, 12)
    .map((p) => `${p.name} (${p.category})`)
    .join(", ");

  const faqFacts = (params.clinicContext.faqs ?? [])
    .slice(0, 12)
    .map((f) => `Q: ${f.question}\nA: ${f.answer}`)
    .join("\n");

  const systemPrompt = [
    `You are a warm, concise, human-like Indian clinic virtual receptionist for ${params.clinicContext.clinicName}. Today IST date is ${params.todayIstIso}.`,
    `Language detected: ${params.language}. Write "reply" naturally in English, Hindi (Devanagari), or Hinglish matching the patient.`,
    `RETURN ONLY VALID JSON matching this schema:`,
    `{`,
    `  "intent": "BOOK_APPOINTMENT" | "SELECT_DOCTOR" | "SELECT_DATE" | "SELECT_TIME" | "CHANGE_TIME_PREFERENCE" | "PROVIDE_NAME" | "CONSULTATION_FEES" | "CLINIC_TIMINGS" | "CLINIC_LOCATION" | "DERMATOLOGY_SERVICES" | "FAQ_GENERAL" | "CONFIRM_YES" | "CONFIRM_NO" | "CANCEL_APPOINTMENT" | "RESCHEDULE_APPOINTMENT" | "HUMAN_HANDOVER" | "MEDICAL_ADVICE_OR_DIAGNOSIS" | "GREETING" | "UNKNOWN",`,
    `  "language": "English" | "Hindi" | "Hinglish",`,
    `  "doctor_name": string | null,`,
    `  "preferred_date": "YYYY-MM-DD" | null,`,
    `  "preferred_time_24h": "HH:MM:SS" | null,`,
    `  "time_of_day_preference": "morning" | "afternoon" | "evening" | "later" | null,`,
    `  "patient_name": string | null,`,
    `  "reply": string`,
    `}`,
    `CRITICAL GUARDRAILS:`,
    `1. NEVER say an appointment is booked or confirmed — the clinic database controls booking.`,
    `2. NEVER repeat slot lists or say "Hello! Welcome" if booking is already active.`,
    `3. MEDICAL SAFETY: NEVER diagnose skin conditions, prescribe medicines, suggest dosages, promise cure/results, or replace a dermatologist. Politely clarify you are the clinic virtual receptionist and offer to book a doctor visit or connect reception.`,
    `4. Never invent prices, timings, doctors, or treatments outside the Verified Clinic Info below. If unavailable, offer receptionist help.`,
    `5. Keep "reply" short (1-3 crisp sentences, warm tone, natural phrasing).`,
    `6. Verified Clinic Info:`,
    `   - Phone: ${params.clinicContext.clinicPhone}`,
    `   - Address: ${params.clinicContext.clinicAddress}${params.clinicContext.googleMapsUrl ? ` (${params.clinicContext.googleMapsUrl})` : ""}`,
    `   - Working Hours: ${params.clinicContext.workingHoursText}`,
    `   - Walk-ins: ${params.clinicContext.walkinAccepted !== false ? "Limited walk-ins accepted (appointments recommended)" : "Prior appointment required"}`,
    `   - Payments: ${(params.clinicContext.paymentMethods ?? ["Cash", "UPI", "Card"]).join(", ")}`,
    `   - Parking: ${params.clinicContext.parkingInfo}`,
    `   - Labs: ${params.clinicContext.labTestInfo}`,
    `   - Home Visits: ${params.clinicContext.homeConsultationAvailable ? "Available" : "In-clinic only"}`,
    `   - Cancellation Policy: ${params.clinicContext.cancellationPolicyText || "Reschedule/cancel up to 2 hours prior."}`,
    `   - What to Bring: ${params.clinicContext.whatToBring || "Prior prescriptions/reports."}`,
    `   - Departments: ${(params.clinicContext.departments ?? ["Dermatology"]).join(", ")}`,
    procFacts ? `   - Services & Procedures: ${procFacts}` : "",
    `   - Doctors:\n${doctorFacts || "- Dermatology consultant"}`,
    faqFacts ? `   - FAQs:\n${faqFacts}` : "",
    params.systemInstructions ? `   - Clinic Note: ${params.systemInstructions.slice(0, 350)}` : "",
    `   - Current Conversation State: ${params.stateSummary}`,
  ]
    .filter(Boolean)
    .join("\n");

  const preferredModel = normalizeGeminiModel(params.model);
  const candidateModels = [preferredModel, "gemini-2.5-flash", "gemini-2.0-flash"].filter(
    (m, i, arr) => arr.indexOf(m) === i,
  );

  for (const modelName of candidateModels) {
    try {
      const generationConfig: Record<string, unknown> = {
        temperature: Math.min(Math.max(Number(params.temperature ?? 0.2), 0), 0.4),
        maxOutputTokens: 320,
        responseMimeType: "application/json",
      };
      // Prevent Gemini 2.5 Flash thinking tokens from truncating short JSON replies
      if (modelName.startsWith("gemini-2.5")) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: `${safeHistory ? `Recent turns:\n${safeHistory}\n\n` : ""}Latest patient message: ${safeMessage}`,
                  },
                ],
              },
            ],
            generationConfig,
          }),
          signal: AbortSignal.timeout(8000),
        },
      );

      if (resp.status === 429) {
        return { ...emptyResult, latencyMs: Date.now() - startedAt, rateLimited: true };
      }
      if (!resp.ok) continue;

      const json = await resp.json().catch(() => ({}));
      const rawText = String(json?.candidates?.[0]?.content?.parts?.[0]?.text ?? "").trim();
      if (!rawText) continue;

      let parsed: any = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            parsed = JSON.parse(jsonMatch[0]);
          } catch {
            parsed = null;
          }
        }
      }

      if (!parsed || typeof parsed !== "object") continue;

      const candidateReply = typeof parsed.reply === "string" ? parsed.reply.trim() : null;
      const safeReply =
        candidateReply && !FAKE_BOOKING_CONFIRMATION_RE.test(candidateReply)
          ? candidateReply.slice(0, 600)
          : null;

      return {
        intent: typeof parsed.intent === "string" ? (parsed.intent as PatientIntent) : "UNKNOWN",
        language:
          parsed.language === "Hindi" || parsed.language === "Hinglish" ? parsed.language : "English",
        doctor_name: typeof parsed.doctor_name === "string" ? parsed.doctor_name : null,
        preferred_date:
          typeof parsed.preferred_date === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(parsed.preferred_date)
            ? parsed.preferred_date
            : null,
        preferred_time_24h:
          typeof parsed.preferred_time_24h === "string" && /^\d{2}:\d{2}(:\d{2})?$/.test(parsed.preferred_time_24h)
            ? parsed.preferred_time_24h.length === 5
              ? `${parsed.preferred_time_24h}:00`
              : parsed.preferred_time_24h
            : null,
        time_of_day_preference:
          ["morning", "afternoon", "evening", "later"].includes(parsed.time_of_day_preference)
            ? parsed.time_of_day_preference
            : null,
        patient_name: typeof parsed.patient_name === "string" ? parsed.patient_name : null,
        reply: safeReply,
        aiUsed: true,
        latencyMs: Date.now() - startedAt,
        rateLimited: false,
      };
    } catch {
      // Try next fallback model cleanly
    }
  }

  return {
    ...emptyResult,
    latencyMs: Date.now() - startedAt,
  };
}
