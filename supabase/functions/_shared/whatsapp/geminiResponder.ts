import { redactPiiText } from "../security.ts";
import { ClinicPublicContext } from "./types.ts";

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

export interface GeminiResult {
  text: string | null;
  aiUsed: boolean;
  latencyMs: number;
  rateLimited: boolean;
}

/**
 * Generates a short, factual, non-PHI WhatsApp receptionist reply via Google Gemini API.
 * Never receives patient clinical records, prescriptions, phone numbers, or emails.
 */
export async function generateNonPhiGeminiReply(params: {
  apiKey: string;
  model?: string | null;
  temperature?: number;
  systemInstructions?: string | null;
  language: "English" | "Hindi" | "Hinglish";
  userMessage: string;
  historyLines: string[];
  clinicContext: ClinicPublicContext;
  stateSummary: string;
}): Promise<GeminiResult> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    return { text: null, aiUsed: false, latencyMs: 0, rateLimited: false };
  }

  const startedAt = Date.now();
  const safeMessage = redactPiiText(params.userMessage).slice(0, 600);
  const safeHistory = params.historyLines
    .slice(-6)
    .map((h) => redactPiiText(h).slice(0, 250))
    .join("\n");

  const doctorFacts = params.clinicContext.doctors
    .map(
      (d) =>
        `- ${d.full_name} (${d.specialization}, ${d.department}) — Consultation fee: ${params.clinicContext.currencySymbol}${d.consultation_fee}`,
    )
    .join("\n");

  const faqFacts = params.clinicContext.faqs
    .slice(0, 10)
    .map((f) => `Q: ${f.question}\nA: ${f.answer}`)
    .join("\n");

  const systemPrompt = [
    `You are the polite, concise WhatsApp receptionist for ${params.clinicContext.clinicName}.`,
    `Language preference detected: ${params.language}. Reply in ${params.language} naturally (keep under 380 characters).`,
    `STRICT SAFETY RULES:`,
    `1. Never give medical advice, diagnose skin conditions, or suggest medicines/treatments.`,
    `2. Never invent doctor availability, timings, prices, or clinic services beyond the verified facts below.`,
    `3. Never ask for sensitive medical photos or IDs over WhatsApp; for booking, guide them politely.`,
    `4. Clinic Facts:`,
    `   - Address: ${params.clinicContext.clinicAddress}${params.clinicContext.googleMapsUrl ? ` (Maps: ${params.clinicContext.googleMapsUrl})` : ""}`,
    `   - Working Hours: ${params.clinicContext.workingHoursText}`,
    `   - Payment Methods: ${params.clinicContext.paymentMethods.join(", ")}`,
    `   - Parking: ${params.clinicContext.parkingInfo}`,
    `   - Labs: ${params.clinicContext.labTestInfo}`,
    `   - Home Visits: ${params.clinicContext.homeConsultationAvailable ? "Available" : "Not available (in-clinic visits only)"}`,
    `   - Active Doctors:\n${doctorFacts || "- Dermatology team available"}`,
    faqFacts ? `   - Clinic FAQs:\n${faqFacts}` : "",
    params.systemInstructions ? `   - Clinic Extra Instructions: ${params.systemInstructions.slice(0, 400)}` : "",
    `   - Booking State: ${params.stateSummary}`,
  ]
    .filter(Boolean)
    .join("\n");

  const preferredModel = normalizeGeminiModel(params.model);
  const candidateModels = [preferredModel, "gemini-2.5-flash", "gemini-2.0-flash"].filter(
    (m, i, arr) => arr.indexOf(m) === i,
  );

  for (const modelName of candidateModels) {
    try {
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
                    text: `${safeHistory ? `Recent context:\n${safeHistory}\n\n` : ""}Patient message: ${safeMessage}`,
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: Math.min(Math.max(Number(params.temperature ?? 0.2), 0), 0.5),
              maxOutputTokens: 240,
            },
          }),
          signal: AbortSignal.timeout(8500),
        },
      );

      if (resp.status === 429) {
        return { text: null, aiUsed: false, latencyMs: Date.now() - startedAt, rateLimited: true };
      }

      if (!resp.ok) continue;
      const json = await resp.json().catch(() => ({}));
      const rawReply = String(json?.candidates?.[0]?.content?.parts?.[0]?.text ?? "").trim();
      if (rawReply.length > 0 && rawReply.length <= 1200) {
        return {
          text: rawReply,
          aiUsed: true,
          latencyMs: Date.now() - startedAt,
          rateLimited: false,
        };
      }
    } catch {
      // Try next fallback model silently
    }
  }

  return {
    text: null,
    aiUsed: false,
    latencyMs: Date.now() - startedAt,
    rateLimited: false,
  };
}
