import type { OfferedSlot, SupabaseClientLike } from "./types.ts";

function toIstDateAndTime(nowMs = Date.now()): { todayIso: string; nowTimeStr: string } {
  const istMs = nowMs + 5.5 * 3600_000;
  const d = new Date(istMs);
  return {
    todayIso: d.toISOString().slice(0, 10),
    nowTimeStr: d.toISOString().slice(11, 19),
  };
}

function addMinutes(time24: string, mins: number): string {
  const [h, m] = time24.split(":").map((v) => Number(v) || 0);
  const total = h * 60 + m + mins;
  const nh = Math.floor(total / 60) % 24;
  const nm = total % 60;
  return `${String(nh).padStart(2, "0")}:${String(nm).padStart(2, "0")}:00`;
}

export function formatTime12(time24: string): string {
  const [hRaw, mRaw] = time24.split(":").map((v) => Number(v) || 0);
  const mer = hRaw >= 12 ? "PM" : "AM";
  const h12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
  return `${h12}:${String(mRaw).padStart(2, "0")} ${mer}`;
}

export async function getAvailableSlotsForDate(
  svc: SupabaseClientLike,
  clinicId: string,
  doctorId: string,
  dateIso: string,
  maxDisplaySlots = 4,
  nowMs = Date.now(),
): Promise<{
  available: boolean;
  doctorName: string;
  durationMinutes: number;
  reason?: string;
  slots: OfferedSlot[];
  allSlots: OfferedSlot[];
}> {
  const { data: doc } = await svc
    .from("doctors")
    .select("id, full_name, appointment_duration, is_active, is_deleted")
    .eq("clinic_id", clinicId)
    .eq("id", doctorId)
    .eq("is_deleted", false)
    .maybeSingle();

  if (!doc || !doc.is_active) {
    return {
      available: false,
      doctorName: "Doctor",
      durationMinutes: 15,
      reason: "Selected doctor is currently unavailable.",
      slots: [],
      allSlots: [],
    };
  }

  const { data: holiday } = await svc
    .from("clinic_holidays")
    .select("name")
    .eq("clinic_id", clinicId)
    .eq("holiday_date", dateIso)
    .eq("is_deleted", false)
    .limit(1)
    .maybeSingle();

  if (holiday) {
    return {
      available: false,
      doctorName: String(doc.full_name),
      durationMinutes: Number(doc.appointment_duration ?? 15),
      reason: `Clinic is closed on ${dateIso} (${holiday.name}).`,
      slots: [],
      allSlots: [],
    };
  }

  const parsedDate = new Date(`${dateIso}T00:00:00Z`);
  const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const dow = dayNames[parsedDate.getUTCDay()] ?? "monday";

  const { data: sched } = await svc
    .from("doctor_schedules")
    .select("start_time, end_time, slot_duration, is_active")
    .eq("clinic_id", clinicId)
    .eq("doctor_id", doctorId)
    .ilike("day_of_week", dow)
    .eq("is_active", true)
    .eq("is_deleted", false)
    .limit(1)
    .maybeSingle();

  if (!sched && dow === "sunday") {
    return {
      available: false,
      doctorName: String(doc.full_name),
      durationMinutes: Number(doc.appointment_duration ?? 15),
      reason: "Our clinic is closed on Sundays. Please pick Monday through Saturday.",
      slots: [],
      allSlots: [],
    };
  }

  const startCursor = String(sched?.start_time || "09:00:00").slice(0, 8);
  const endLimit = String(sched?.end_time || "19:00:00").slice(0, 8);
  const stepMins = Math.max(10, Number(sched?.slot_duration || doc.appointment_duration || 15));

  const { data: bookedRows } = await svc
    .from("appointments")
    .select("start_time")
    .eq("clinic_id", clinicId)
    .eq("doctor_id", doctorId)
    .eq("appointment_date", dateIso)
    .eq("is_deleted", false)
    .eq("is_override", false)
    .not("status", "in", "(CANCELLED,NO_SHOW)");

  const bookedSet = new Set((bookedRows || []).map((r: any) => String(r.start_time).slice(0, 8)));
  const { todayIso, nowTimeStr } = toIstDateAndTime(nowMs);
  if (dateIso < todayIso) {
    return {
      available: false,
      doctorName: String(doc.full_name),
      durationMinutes: stepMins,
      reason: "That date is in the past — please pick today or an upcoming date.",
      slots: [],
      allSlots: [],
    };
  }

  const allSlots: OfferedSlot[] = [];
  let cursor = startCursor;
  let guard = 0;
  while (cursor < endLimit && guard < 100) {
    guard++;
    const slotEnd = addMinutes(cursor, stepMins);
    if (slotEnd > endLimit) break;
    const isFutureEnough = dateIso > todayIso || cursor >= nowTimeStr;
    if (isFutureEnough && !bookedSet.has(cursor)) {
      allSlots.push({
        start_time: cursor,
        end_time: slotEnd,
        display_time: formatTime12(cursor),
      });
    }
    cursor = slotEnd;
  }

  return {
    available: allSlots.length > 0,
    doctorName: String(doc.full_name),
    durationMinutes: stepMins,
    reason: allSlots.length > 0 ? undefined : `All slots with ${doc.full_name} on ${dateIso} are taken.`,
    slots: allSlots.slice(0, maxDisplaySlots),
    allSlots,
  };
}

export async function findExistingPatientByPhone(
  svc: SupabaseClientLike,
  clinicId: string,
  phoneE164: string,
  existingPatientId?: string | null,
): Promise<{ id: string; patient_id: string; full_name: string } | null> {
  if (existingPatientId) {
    const { data: byId } = await svc
      .from("patients")
      .select("id, patient_id, full_name")
      .eq("clinic_id", clinicId)
      .eq("id", existingPatientId)
      .eq("is_deleted", false)
      .maybeSingle();
    if (byId) return byId as any;
  }

  const digits = phoneE164.replace(/\D/g, "").slice(-10);
  if (digits.length < 8) return null;

  const { data: existingList } = await svc
    .from("patients")
    .select("id, patient_id, full_name, phone")
    .eq("clinic_id", clinicId)
    .eq("is_deleted", false)
    .ilike("phone", `%${digits}`)
    .limit(1);

  if (existingList && existingList.length > 0) {
    return {
      id: String(existingList[0].id),
      patient_id: String(existingList[0].patient_id),
      full_name: String(existingList[0].full_name),
    };
  }
  return null;
}

async function safeNextClinicCode(
  svc: SupabaseClientLike,
  clinicId: string,
  counterKey: string,
  prefix: string,
  pad: number,
  fallback: string,
): Promise<string> {
  try {
    const { data, error } = await svc.rpc("next_clinic_code", {
      p_clinic_id: clinicId,
      p_counter_key: counterKey,
      p_prefix: prefix,
      p_pad: pad,
    });
    if (!error && typeof data === "string" && data.trim()) {
      return data.trim();
    }
  } catch {
    // Fall back safely if RPC unavailable in tests
  }
  return fallback;
}

export async function findOrCreatePatientByPhone(
  svc: SupabaseClientLike,
  clinicId: string,
  phoneE164: string,
  fullName: string,
  existingPatientId?: string | null,
): Promise<{ id: string; patient_id: string; full_name: string } | null> {
  const existing = await findExistingPatientByPhone(svc, clinicId, phoneE164, existingPatientId);
  if (existing) return existing;

  const cleanName = fullName.trim() || "WhatsApp Patient";
  const parts = cleanName.split(/\s+/);
  const firstName = parts[0] || "Patient";
  const lastName = parts.slice(1).join(" ") || "-";

  const ptCode = await safeNextClinicCode(
    svc,
    clinicId,
    "PATIENT",
    "PT-",
    4,
    `PT-${String(Date.now()).slice(-5)}`,
  );

  const { data: created, error } = await svc
    .from("patients")
    .insert({
      clinic_id: clinicId,
      patient_id: ptCode,
      first_name: firstName,
      last_name: lastName,
      full_name: cleanName,
      gender: "Other",
      phone: phoneE164,
      referral_source: "WhatsApp",
      patient_category: "General Dermatology",
      status: "ACTIVE",
    })
    .select("id, patient_id, full_name")
    .single();

  if (error || !created) return null;

  await svc.from("patient_medical_histories").insert({
    clinic_id: clinicId,
    patient_id: created.id,
    fitzpatrick_type: "Type III",
    skin_type: "Combination",
  });

  await svc.from("patient_communication_consents").insert({
    clinic_id: clinicId,
    patient_id: created.id,
    whatsapp_opt_in: true,
    sms_opt_in: true,
    promotional_opt_in: false,
    opt_in_timestamp: new Date().toISOString(),
  });

  await svc.from("audit_logs").insert({
    clinic_id: clinicId,
    action: "WHATSAPP_PATIENT_REGISTERED",
    entity_type: "Patient",
    entity_id: String(created.id),
    details: `Auto-registered WhatsApp patient code ${created.patient_id}`,
  });

  return created as any;
}

export interface ExistingSameDayBooking {
  id: string;
  appointment_number: string;
  appointment_date: string;
  start_time: string;
  display_time: string;
  status: string;
  doctor_name: string;
  doctor_id: string;
}

export async function findExistingSameDayAppointment(
  svc: SupabaseClientLike,
  clinicId: string,
  phoneE164: string,
  dateIso: string,
  patientId?: string | null,
): Promise<ExistingSameDayBooking | null> {
  if (!dateIso) return null;

  const patientIds: string[] = [];
  if (patientId) patientIds.push(patientId);

  const digits = phoneE164.replace(/\D/g, "").slice(-10);
  if (digits.length >= 8) {
    const { data: pats } = await svc
      .from("patients")
      .select("id")
      .eq("clinic_id", clinicId)
      .eq("is_deleted", false)
      .ilike("phone", `%${digits}`)
      .limit(5);
    for (const p of pats || []) {
      if (p?.id && !patientIds.includes(String(p.id))) {
        patientIds.push(String(p.id));
      }
    }
  }

  if (patientIds.length === 0) return null;

  const { data: appt } = await svc
    .from("appointments")
    .select("id, appointment_number, appointment_date, start_time, status, doctor_id, doctors(full_name)")
    .eq("clinic_id", clinicId)
    .in("patient_id", patientIds)
    .eq("appointment_date", dateIso)
    .eq("is_deleted", false)
    .not("status", "in", "(CANCELLED,NO_SHOW)")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!appt) return null;

  return {
    id: String(appt.id),
    appointment_number: String(appt.appointment_number || ""),
    appointment_date: String(appt.appointment_date),
    start_time: String(appt.start_time).slice(0, 8),
    display_time: formatTime12(String(appt.start_time)),
    status: String(appt.status),
    doctor_name: String((appt as any).doctors?.full_name || "Clinic Doctor"),
    doctor_id: String(appt.doctor_id),
  };
}

export async function createWhatsAppAppointment(params: {
  svc: SupabaseClientLike;
  clinicId: string;
  contactId: string;
  patientId: string | null;
  phoneE164: string;
  patientName: string;
  age?: number | null;
  patientType?: "NEW" | "EXISTING";
  doctorId: string;
  doctorName: string;
  dateIso: string;
  startTime: string;
  durationMinutes?: number;
  reason?: string;
}): Promise<
  | {
      ok: true;
      appointmentNumber: string;
      appointmentId: string;
      displayTime: string;
      tokenNumber: number;
      patientId: string;
      patientName: string;
    }
  | {
      ok: false;
      collision: boolean;
      same_day_limit?: boolean;
      existing_appointment?: ExistingSameDayBooking;
      reason: string;
    }
> {
  const { svc, clinicId } = params;
  const dur = Math.max(10, Number(params.durationMinutes || 15));

  // Preferred path: atomic Postgres advisory-lock RPC (Migration 0017/0018/0022)
  try {
    const { data: rpcData, error: rpcErr } = await svc.rpc("book_whatsapp_appointment_atomic", {
      p_clinic_id: clinicId,
      p_payload: {
        doctor_id: params.doctorId,
        appointment_date: params.dateIso,
        start_time: params.startTime,
        duration_minutes: dur,
        patient_id: params.patientId,
        contact_id: params.contactId,
        phone: params.phoneE164,
        patient_name: params.patientName,
        age: params.age ?? null,
        patient_type: params.patientType || (params.patientId ? "EXISTING" : "NEW"),
        reason: params.reason || "Dermatology consultation (WhatsApp AI Booking)",
      },
    });

    if (!rpcErr && rpcData && typeof rpcData === "object") {
      if (rpcData.ok) {
        return {
          ok: true,
          appointmentNumber: String(rpcData.appointment_number),
          appointmentId: String(rpcData.appointment_id),
          displayTime: String(rpcData.display_time || formatTime12(params.startTime)),
          tokenNumber: Number(rpcData.token_number),
          patientId: String(rpcData.patient_id),
          patientName: String(rpcData.patient_name || params.patientName),
        };
      }
      return {
        ok: false,
        collision: Boolean(rpcData.collision),
        same_day_limit: Boolean(rpcData.same_day_limit),
        existing_appointment: rpcData.existing_appointment ?? undefined,
        reason: String(rpcData.reason || "Slot is no longer available."),
      };
    }
  } catch {
    // Fallback below only if RPC is unavailable (e.g. unit test mocks)
  }

  // Enforce strict 1 appointment per person per day in TS fallback path too
  const existingSameDay = await findExistingSameDayAppointment(
    svc,
    clinicId,
    params.phoneE164,
    params.dateIso,
    params.patientId,
  );
  if (existingSameDay) {
    return {
      ok: false,
      collision: false,
      same_day_limit: true,
      existing_appointment: existingSameDay,
      reason: `Only 1 appointment per person per day can be booked on WhatsApp. You already have ${existingSameDay.appointment_number} at ${existingSameDay.display_time} on ${params.dateIso} with ${existingSameDay.doctor_name}.`,
    };
  }

  const endTime = addMinutes(params.startTime, dur);

  // Double-booking re-check immediately prior to insert
  const { data: conflict } = await svc
    .from("appointments")
    .select("id")
    .eq("clinic_id", clinicId)
    .eq("doctor_id", params.doctorId)
    .eq("appointment_date", params.dateIso)
    .eq("start_time", params.startTime)
    .eq("is_deleted", false)
    .eq("is_override", false)
    .not("status", "in", "(CANCELLED,NO_SHOW)")
    .limit(1)
    .maybeSingle();

  if (conflict) {
    return {
      ok: false,
      collision: true,
      reason: `That ${formatTime12(params.startTime)} slot on ${params.dateIso} was just booked by someone else.`,
    };
  }

  const patient = await findOrCreatePatientByPhone(
    svc,
    clinicId,
    params.phoneE164,
    params.patientName,
    params.patientId,
  );
  if (!patient) {
    return { ok: false, collision: false, reason: "Could not register patient record for booking." };
  }

  await svc
    .from("whatsapp_contacts")
    .update({ patient_id: patient.id })
    .eq("id", params.contactId);

  const year = params.dateIso.slice(0, 4);
  const appointmentNumber = await safeNextClinicCode(
    svc,
    clinicId,
    `APPT_${year}`,
    `APT-${year}-`,
    4,
    `APT-${year}-${String(Date.now()).slice(-4)}`,
  );

  const { data: maxTokenRow } = await svc
    .from("appointments")
    .select("token_number")
    .eq("clinic_id", clinicId)
    .eq("appointment_date", params.dateIso)
    .eq("is_deleted", false)
    .order("token_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  const tokenNumber = Number(maxTokenRow?.token_number ?? 0) + 1;

  const { data: inserted, error } = await svc
    .from("appointments")
    .insert({
      clinic_id: clinicId,
      patient_id: patient.id,
      doctor_id: params.doctorId,
      appointment_number: appointmentNumber,
      appointment_date: params.dateIso,
      start_time: params.startTime,
      end_time: endTime,
      duration_minutes: dur,
      appointment_type: "NEW_CONSULTATION",
      status: "BOOKED",
      token_number: tokenNumber,
      source: "WHATSAPP",
      chief_complaint: params.reason || "Dermatology consultation (WhatsApp AI Booking)",
      is_override: false,
    })
    .select("id, appointment_number, token_number")
    .single();

  if (error || !inserted) {
    const isDup = error?.code === "23505";
    return {
      ok: false,
      collision: isDup,
      reason: isDup
        ? `Slot ${formatTime12(params.startTime)} on ${params.dateIso} is no longer available.`
        : error?.message || "Failed to save appointment in CMS.",
    };
  }

  await svc.from("audit_logs").insert({
    clinic_id: clinicId,
    action: "WHATSAPP_APPOINTMENT_BOOKED",
    entity_type: "Appointment",
    entity_id: String(inserted.id),
    details: `Booked ${appointmentNumber} (Token #${tokenNumber}) for ${params.dateIso} ${params.startTime}`,
  });

  return {
    ok: true,
    appointmentNumber: String(inserted.appointment_number),
    appointmentId: String(inserted.id),
    displayTime: formatTime12(params.startTime),
    tokenNumber: Number(inserted.token_number),
    patientId: patient.id,
    patientName: patient.full_name,
  };
}

export async function findUpcomingAppointmentsForPhone(
  svc: SupabaseClientLike,
  clinicId: string,
  phoneE164: string,
  nowMs = Date.now(),
): Promise<
  Array<{
    id: string;
    appointment_number: string;
    appointment_date: string;
    start_time: string;
    display_time: string;
    status: string;
    doctor_name: string;
    doctor_id: string;
  }>
> {
  const digits = phoneE164.replace(/\D/g, "").slice(-10);
  const { data: pats } = await svc
    .from("patients")
    .select("id")
    .eq("clinic_id", clinicId)
    .eq("is_deleted", false)
    .ilike("phone", `%${digits}`)
    .limit(5);

  const patientIds = (pats || []).map((p: any) => p.id);
  if (patientIds.length === 0) return [];

  const { todayIso } = toIstDateAndTime(nowMs);
  const { data: appts } = await svc
    .from("appointments")
    .select("id, appointment_number, appointment_date, start_time, status, doctor_id, doctors(full_name)")
    .eq("clinic_id", clinicId)
    .in("patient_id", patientIds)
    .gte("appointment_date", todayIso)
    .in("status", ["BOOKED", "CONFIRMED"])
    .eq("is_deleted", false)
    .order("appointment_date", { ascending: true })
    .order("start_time", { ascending: true })
    .limit(5);

  return (appts || []).map((a: any) => ({
    id: String(a.id),
    appointment_number: String(a.appointment_number || ""),
    appointment_date: String(a.appointment_date),
    start_time: String(a.start_time).slice(0, 8),
    display_time: formatTime12(String(a.start_time)),
    status: String(a.status),
    doctor_name: String(a.doctors?.full_name || "Doctor"),
    doctor_id: String(a.doctor_id),
  }));
}

export async function generateOtpCodeAndHash(): Promise<{ code: string; hashHex: string }> {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const code = String((arr[0] % 900000) + 100000);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  const hashHex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return { code, hashHex };
}

export async function verifyOtpCodeHash(code: string, expectedHash: string): Promise<boolean> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code.trim()));
  const hashHex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return hashHex === expectedHash;
}

export async function executeOtpAppointmentMutation(params: {
  svc: SupabaseClientLike;
  clinicId: string;
  appointmentId: string;
  action: "CANCEL" | "RESCHEDULE";
  cutoffHours: number;
  newDateIso?: string;
  newStartTime?: string;
  nowMs?: number;
}): Promise<{ ok: boolean; message: string }> {
  const { svc, clinicId } = params;
  const nowMs = params.nowMs ?? Date.now();

  const { data: appt } = await svc
    .from("appointments")
    .select("id, patient_id, appointment_number, appointment_date, start_time, duration_minutes, doctor_id, status")
    .eq("clinic_id", clinicId)
    .eq("id", params.appointmentId)
    .eq("is_deleted", false)
    .maybeSingle();

  if (!appt) {
    return { ok: false, message: "Appointment not found." };
  }

  const slotEpoch = Date.parse(`${appt.appointment_date}T${String(appt.start_time).slice(0, 8)}+05:30`);
  const hoursRemaining = (slotEpoch - nowMs) / 3600_000;
  if (params.cutoffHours > 0 && hoursRemaining < params.cutoffHours) {
    return {
      ok: false,
      message: `Self-service changes aren't available within ${params.cutoffHours} hours of your visit. Let me connect you with our receptionist to help.`,
    };
  }

  if (params.action === "CANCEL") {
    const { error } = await svc
      .from("appointments")
      .update({
        status: "CANCELLED",
        cancellation_reason: "Cancelled by patient via WhatsApp OTP verification",
      })
      .eq("id", appt.id);
    if (error) return { ok: false, message: error.message };

    await svc.from("audit_logs").insert({
      clinic_id: clinicId,
      action: "WHATSAPP_APPOINTMENT_CANCELLED",
      entity_type: "Appointment",
      entity_id: String(appt.id),
      details: `Cancelled ${appt.appointment_number} via verified WhatsApp OTP`,
    });
    return {
      ok: true,
      message: `Done — appointment ${appt.appointment_number} (${appt.appointment_date} at ${formatTime12(String(appt.start_time))}) has been cancelled. Let us know anytime if you'd like to rebook.`,
    };
  }

  if (!params.newDateIso || !params.newStartTime) {
    return { ok: false, message: "Please share your preferred new date or time." };
  }

  const dur = Math.max(10, Number(appt.duration_minutes ?? 15));
  const newEndTime = addMinutes(params.newStartTime, dur);

  if (appt.patient_id && params.newDateIso !== String(appt.appointment_date)) {
    const { data: sameDayOther } = await svc
      .from("appointments")
      .select("id, appointment_number, start_time")
      .eq("clinic_id", clinicId)
      .eq("patient_id", appt.patient_id)
      .eq("appointment_date", params.newDateIso)
      .eq("is_deleted", false)
      .neq("id", appt.id)
      .not("status", "in", "(CANCELLED,NO_SHOW)")
      .limit(1)
      .maybeSingle();

    if (sameDayOther) {
      return {
        ok: false,
        message: `You already have appointment ${sameDayOther.appointment_number} (${formatTime12(String(sameDayOther.start_time))}) on ${params.newDateIso}. Only 1 appointment per day can be kept on WhatsApp — please pick another date.`,
      };
    }
  }

  const { data: conflict } = await svc
    .from("appointments")
    .select("id")
    .eq("clinic_id", clinicId)
    .eq("doctor_id", appt.doctor_id)
    .eq("appointment_date", params.newDateIso)
    .eq("start_time", params.newStartTime)
    .eq("is_deleted", false)
    .eq("is_override", false)
    .neq("id", appt.id)
    .not("status", "in", "(CANCELLED,NO_SHOW)")
    .limit(1)
    .maybeSingle();

  if (conflict) {
    return {
      ok: false,
      message: `That ${formatTime12(params.newStartTime)} slot on ${params.newDateIso} is already taken. Would another time work?`,
    };
  }

  const { error } = await svc
    .from("appointments")
    .update({
      appointment_date: params.newDateIso,
      start_time: params.newStartTime,
      end_time: newEndTime,
      status: "BOOKED",
    })
    .eq("id", appt.id);
  if (error) return { ok: false, message: error.message };

  await svc.from("audit_logs").insert({
    clinic_id: clinicId,
    action: "WHATSAPP_APPOINTMENT_RESCHEDULED",
    entity_type: "Appointment",
    entity_id: String(appt.id),
    details: `Rescheduled ${appt.appointment_number} to ${params.newDateIso} ${params.newStartTime}`,
  });

  return {
    ok: true,
    message: `All updated! Your appointment ${appt.appointment_number} is now moved to ${params.newDateIso} at ${formatTime12(params.newStartTime)}. 😊`,
  };
}
