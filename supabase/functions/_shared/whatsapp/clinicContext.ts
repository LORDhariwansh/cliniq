import type { ClinicPublicContext, SupabaseClientLike } from "./types.ts";

/**
 * Loads strictly non-PHI clinic operational information (name, hours, doctors, fees, FAQs).
 * Never fetches patient clinical records, diagnoses, prescriptions, or invoices.
 */
export async function loadClinicPublicContext(
  svc: SupabaseClientLike,
  clinicId: string,
): Promise<ClinicPublicContext> {
  const [{ data: clinic }, { data: settings }, { data: doctors }, { data: faqs }, { data: procedures }] =
    await Promise.all([
      svc
        .from("clinics")
        .select("name, phone, address, city, state")
        .eq("id", clinicId)
        .maybeSingle(),
      svc
        .from("clinic_settings")
        .select(
          "currency_symbol, default_consultation_fee, default_follow_up_fee, working_hours, weekly_holidays, google_maps_url, emergency_contact, emergency_instructions, parking_info, payment_methods, home_consultation_available, lab_test_info, walkin_accepted, what_to_bring, cancellation_policy_text, departments",
        )
        .eq("clinic_id", clinicId)
        .eq("is_deleted", false)
        .maybeSingle(),
      svc
        .from("doctors")
        .select("id, full_name, qualification, specialization, department, consultation_fee, appointment_duration")
        .eq("clinic_id", clinicId)
        .eq("is_active", true)
        .eq("is_deleted", false)
        .order("full_name", { ascending: true }),
      svc
        .from("whatsapp_faqs")
        .select("question, answer, category, keywords")
        .eq("clinic_id", clinicId)
        .eq("is_active", true)
        .eq("is_deleted", false)
        .limit(40),
      svc
        .from("procedure_catalogues")
        .select("name, category, default_price")
        .eq("clinic_id", clinicId)
        .eq("is_active", true)
        .eq("is_deleted", false)
        .order("name", { ascending: true })
        .limit(20),
    ]);

  const addressParts = [clinic?.address, clinic?.city, clinic?.state].filter(Boolean);
  const workingHoursRaw = settings?.working_hours;
  const workingHoursText =
    typeof workingHoursRaw === "string" && workingHoursRaw.trim()
      ? workingHoursRaw
      : workingHoursRaw && typeof workingHoursRaw === "object"
      ? Object.entries(workingHoursRaw as Record<string, any>)
          .map(
            ([d, v]) => {
              const s = v?.start || v?.open;
              const e = v?.end || v?.close;
              const capDay = d.charAt(0).toUpperCase() + d.slice(1);
              return `${capDay}: ${
                typeof v === "string" ? v : s && e ? `${s}-${e}` : JSON.stringify(v)
              }`;
            },
          )
          .join(", ")
      : "Mon-Sat, 9:00 AM - 7:00 PM (Sunday Closed)";

  const paymentMethods = Array.isArray(settings?.payment_methods)
    ? settings.payment_methods.map(String)
    : ["Cash", "UPI", "Card"];
  const departments = Array.isArray(settings?.departments)
    ? settings.departments.map(String)
    : ["Dermatology", "Trichology", "Cosmetology"];

  return {
    clinicName: String(clinic?.name || "CLINIQ Dermatology Clinic"),
    clinicPhone: String(clinic?.phone || "Clinic Reception"),
    clinicAddress: addressParts.join(", ") || "Main Clinic Branch",
    currencySymbol: String(settings?.currency_symbol || "Rs."),
    defaultConsultationFee: Number(settings?.default_consultation_fee ?? 500),
    defaultFollowUpFee: Number(settings?.default_follow_up_fee ?? 400),
    googleMapsUrl: String(settings?.google_maps_url || ""),
    emergencyContact: String(settings?.emergency_contact || clinic?.phone || ""),
    emergencyInstructions: String(
      settings?.emergency_instructions ||
        "For medical emergencies, please visit the nearest hospital emergency department immediately or call clinic emergency support.",
    ),
    parkingInfo: String(settings?.parking_info || "Patient parking available at clinic entrance."),
    labTestInfo: String(settings?.lab_test_info || "Dermatology lab tests & skin panels available."),
    homeConsultationAvailable: Boolean(settings?.home_consultation_available),
    walkinAccepted: settings?.walkin_accepted !== false,
    whatToBring: String(
      settings?.what_to_bring ||
        "Please carry any prior prescriptions, current skincare products, or recent lab reports.",
    ),
    cancellationPolicyText: String(
      settings?.cancellation_policy_text ||
        "You can reschedule or cancel free of charge up to 2 hours before your visit.",
    ),
    departments,
    paymentMethods,
    workingHoursText,
    doctors: (doctors || []).map((d: any) => ({
      id: String(d.id),
      full_name: String(d.full_name || "Doctor"),
      qualification: String(d.qualification || "MBBS, MD (Dermatology)"),
      specialization: String(d.specialization || "Dermatologist"),
      department: String(d.department || "Dermatology"),
      consultation_fee: Number(d.consultation_fee ?? settings?.default_consultation_fee ?? 500),
      appointment_duration: Number(d.appointment_duration ?? 15),
    })),
    procedures: (procedures || []).map((p: any) => ({
      name: String(p.name || "Dermatology Procedure"),
      category: String(p.category || "Dermatology"),
      default_price: Number(p.default_price ?? 0),
    })),
    faqs: (faqs || []).map((f: any) => ({
      question: String(f.question || ""),
      answer: String(f.answer || ""),
      category: String(f.category || "GENERAL"),
      keywords: Array.isArray(f.keywords) ? f.keywords.map(String) : [],
    })),
  };
}

export function matchClinicFaq(
  ctx: ClinicPublicContext,
  userMessage: string,
): { matched: boolean; answer: string | null; question?: string } {
  const lower = userMessage.toLowerCase();
  const tokens = lower.split(/[^a-z0-9\u0900-\u097F]+/).filter((t) => t.length >= 3);
  let bestScore = 0;
  let bestFaq: { question: string; answer: string } | null = null;

  for (const faq of ctx.faqs) {
    let score = 0;
    for (const kw of faq.keywords) {
      if (kw && lower.includes(kw.toLowerCase())) score += 3;
    }
    for (const t of tokens) {
      if (faq.question.toLowerCase().includes(t)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestFaq = faq;
    }
  }

  if (bestScore >= 2 && bestFaq) {
    return { matched: true, answer: bestFaq.answer, question: bestFaq.question };
  }
  return { matched: false, answer: null };
}
