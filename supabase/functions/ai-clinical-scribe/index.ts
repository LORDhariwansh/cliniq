import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import {
  authenticateStaffCaller,
  createServiceClient,
  getClinicVaultSecrets,
  getCorsHeaders,
  jsonResponse,
  redactPiiText,
} from "../_shared/security.ts";

/**
 * Strips extra patient identifiers beyond phone/email before calling Gemini.
 * Note: Doctors must still confirm patient consent prior to AI drafting.
 */
function redactClinicalPhi(input: string, patientName?: string | null): string {
  let clean = String(input ?? "")
    .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, "[AADHAAR_ID]")
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, "[PAN_ID]")
    .replace(/\b(?:dob|date of birth|born on)\s*[:\-]?\s*[\d\/\-]+/gi, "DOB:[REDACTED]")
    .replace(/\b(?:patient\s+name|name\s*:)\s*[A-Za-z\s]{2,40}/gi, "Patient:[PATIENT]");
  clean = redactPiiText(clean).replace(/\b\d{6}\b/g, "[PIN]");

  if (patientName && patientName.trim().length >= 3) {
    for (const part of patientName.trim().split(/\s+/)) {
      if (part.length >= 3) {
        const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        clean = clean.replace(new RegExp(`\\b${escaped}\\b`, "gi"), "[PATIENT]");
      }
    }
  }
  return clean.slice(0, 6000);
}

const DERM_TERMS_RE =
  /\b(papules|pustules|comedones|erythema|melasma|hyperpigmentation|pruritus|urticaria|eczema|dermatitis|psoriasis|alopecia|acne|scarring|seborrheic|macules|plaques|vesicles|dermoscopy|photoprotection|sunscreen|biopsy|follow-up)\b/gi;

function extractClinicalTerms(text: string): string[] {
  const matches = text.match(DERM_TERMS_RE) || [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

function buildDeterministicSoapFallback(sanitizedTranscript: string, vitalsSummary: string) {
  const lines = sanitizedTranscript
    .split(/[\n.;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const subjectiveLines: string[] = [];
  const objectiveLines: string[] = [];
  const assessmentLines: string[] = [];
  const planLines: string[] = [];

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (/(plan|advise|follow[\s-]?up|review|counsel|test|lab|order|caution|instruction)/i.test(lower)) {
      planLines.push(line);
    } else if (/(assessment|impression|differential|suspect|clinician note)/i.test(lower)) {
      assessmentLines.push(line);
    } else if (/(exam|lesion|erythema|papule|pustule|plaque|bp|pulse|temp|spo2|weight|observed|site)/i.test(lower)) {
      objectiveLines.push(line);
    } else {
      subjectiveLines.push(line);
    }
  }

  return {
    draft_subjective: subjectiveLines.join(". ") || sanitizedTranscript,
    draft_objective: [vitalsSummary, objectiveLines.join(". ")].filter(Boolean).join(" | "),
    draft_assessment: assessmentLines.join(". ") || "Awaiting clinician confirmation & diagnosis entry",
    draft_plan: planLines.join(". ") || "To be finalized and prescribed directly by the attending doctor",
    clinical_summary:
      sanitizedTranscript.length > 240 ? `${sanitizedTranscript.slice(0, 237)}...` : sanitizedTranscript,
    medical_terms: extractClinicalTerms(sanitizedTranscript),
    ai_model_used: "deterministic-clinical-formatter",
    fallback_used: true,
    ai_disclaimer:
      "Documentation structuring only. AI never diagnoses patients or prescribes medication; doctor verification required.",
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
  const auth = await authenticateStaffCaller(req, svc, ["DOCTOR", "ADMIN"]);
  if (auth instanceof Response) return auth;

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400, req);
  }

  if (body?.patient_consent_captured !== true) {
    return jsonResponse(
      { error: "Explicit patient consent is required before AI medical scribing." },
      400,
      req,
    );
  }

  const rawTranscript = String(body?.transcript_text ?? "").trim();
  if (!rawTranscript || rawTranscript.length < 5) {
    return jsonResponse({ error: "Provide dictation or clinical observation notes (at least 5 chars)." }, 400, req);
  }

  const sanitizedTranscript = redactClinicalPhi(rawTranscript, body?.patient_name ?? null);
  const vitalsSummary = String(body?.vitals_summary ?? "").trim();
  const specialty = String(body?.specialty ?? "Dermatology & Trichology").trim();

  const vault = await getClinicVaultSecrets(svc, auth.clinicId);
  const geminiKey = (vault.gemini_api_key || Deno.env.get("GEMINI_API_KEY") || "").trim();

  if (!geminiKey) {
    return jsonResponse(buildDeterministicSoapFallback(sanitizedTranscript, vitalsSummary), 200, req);
  }

  const systemInstruction = [
    `You are a structured clinical documentation assistant for a physician in specialty: ${specialty}.`,
    `STRICT PATIENT SAFETY & NON-DIAGNOSTIC GUARDRAILS:`,
    `1. ONLY organize, summarize, and structure what the clinician explicitly stated in the dictated notes.`,
    `2. NEVER generate an independent diagnosis or differential not stated by the clinician.`,
    `3. NEVER recommend, invent, or prescribe medications, dosages, or drug changes.`,
    `4. Keep Assessment strictly to the clinician's stated impression (or "Clinician assessment required" if not dictated).`,
    `5. Keep Plan strictly to the clinician's dictated instructions/labs/follow-up (or "Clinician plan & prescription required").`,
    `6. Support English, Hindi, or Marathi medical terms dictated by Indian clinicians; return clean English clinical prose.`,
    `Respond ONLY with valid JSON matching keys: draft_subjective, draft_objective, draft_assessment, draft_plan, clinical_summary, medical_terms (string array).`,
  ].join("\n");

  const userPrompt = [
    vitalsSummary ? `Recorded Vitals: ${vitalsSummary}` : "",
    `De-identified Dictation:`,
    sanitizedTranscript,
  ]
    .filter(Boolean)
    .join("\n\n");

  const candidateModels = ["gemini-2.5-flash", "gemini-2.0-flash"];
  for (const model of candidateModels) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 14000);
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: "user", parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 900,
              responseMimeType: "application/json",
            },
          }),
          signal: controller.signal,
        },
      );
      clearTimeout(timeout);

      if (!resp.ok) continue;
      const json = await resp.json();
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) continue;

      const parsed = JSON.parse(text);
      return jsonResponse(
        {
          draft_subjective: String(parsed?.draft_subjective ?? ""),
          draft_objective: String(parsed?.draft_objective ?? ""),
          draft_assessment: String(parsed?.draft_assessment ?? "Clinician assessment required"),
          draft_plan: String(parsed?.draft_plan ?? "Clinician plan required"),
          clinical_summary: String(parsed?.clinical_summary ?? ""),
          medical_terms: Array.isArray(parsed?.medical_terms)
            ? parsed.medical_terms.slice(0, 20).map((t: unknown) => String(t))
            : extractClinicalTerms(sanitizedTranscript),
          sanitized_transcript: sanitizedTranscript,
          phi_redacted: true,
          ai_model_used: model,
          fallback_used: false,
          ai_disclaimer:
            "AI-structured clinical scribe draft only. Doctor review and approval are mandatory before saving to EMR.",
        },
        200,
        req,
      );
    } catch {
      // Fall through to next model or deterministic structured fallback
    }
  }

  return jsonResponse(buildDeterministicSoapFallback(sanitizedTranscript, vitalsSummary), 200, req);
});
