import { requireSupabase, STORAGE_BUCKET, getFunctionUrl } from './supabase';
import {
  stripExifAndCreateThumbnail,
  uploadPrivateDocument,
  getSignedDocumentUrl,
  openSignedUrlInBrowser,
  sanitizeFilename,
} from './storageHelper';
import {
  generateAndOpenPrescriptionPdf,
  generateAndOpenInvoicePdf,
  generateAndOpenPaymentReceiptPdf,
  imageUrlToDataUrl,
} from './pdfGenerator';
import {
  ensurePaymentReceiptPdfStored,
  ensurePrescriptionPdfStored,
  handleExtendedSupabaseRoute,
} from './supabaseAutomationRoutes';
import {
  routeOpenPhase2File,
  routeSupabasePhase2Request,
} from './supabasePhase2Routes';
import {
  routeOpenPhase3File,
  routeSupabasePhase3Request,
} from './supabasePhase3Routes';
import { routeSupabasePhase5Request } from './supabasePhase5Routes';
import { routeSupabasePhase6Request } from './supabasePhase6Routes';
import { routeSupabasePhase7Request } from './supabasePhase7Routes';

const CLINICAL_TEMPLATES = [
  {
    id: 'acne-vulgaris',
    name: 'Acne Vulgaris (Grade II)',
    category: 'Acne',
    chief_complaint: 'Facial acne breakout, comedones & inflammatory papules',
    primary_lesion: 'Papule',
    secondary_lesion: 'Pustule',
    distribution: 'Facial (Forehead & Cheeks)',
    suggested_diagnoses: ['Acne Vulgaris (Grade II)', 'Post-inflammatory Erythema'],
    treatment_plan:
      'Gentle non-comedogenic cleanser twice daily. Topical adapalene/clindamycin gel at night. Broad-spectrum non-comedogenic SPF 50 sunscreen in the morning.',
  },
  {
    id: 'melasma-pigmentation',
    name: 'Melasma & Pigmentation',
    category: 'Pigmentation',
    chief_complaint: 'Symmetrical hyperpigmented macules on malar region',
    primary_lesion: 'Patch',
    secondary_lesion: 'None',
    distribution: 'Centrofacial / Malar',
    suggested_diagnoses: ['Epidermal Melasma', 'Photodamage Hyperpigmentation'],
    treatment_plan:
      'Strict UV protection with tinted mineral SPF 50+. Azelaic acid / Kojic acid serum as advised. Avoid unprescribed steroid creams.',
  },
  {
    id: 'atopic-dermatitis',
    name: 'Atopic Dermatitis / Eczema',
    category: 'Eczema',
    chief_complaint: 'Dry, pruritic erythematous plaques',
    primary_lesion: 'Plaque',
    secondary_lesion: 'Excoriation',
    distribution: 'Flexural / Localized',
    suggested_diagnoses: ['Atopic Dermatitis', 'Allergic Contact Dermatitis'],
    treatment_plan:
      'Liberal ceramide-based emollient thrice daily on damp skin. Soap-free syndet bar. Short tapered topical therapy if flared.',
  },
  {
    id: 'alopecia-hair-loss',
    name: 'Alopecia (Hair Loss)',
    category: 'Trichology',
    chief_complaint: 'Increased daily hair shedding & patterned thinning',
    primary_lesion: 'Macule',
    secondary_lesion: 'None',
    distribution: 'Scalp (Fronto-parietal / Crown)',
    suggested_diagnoses: ['Androgenetic Alopecia', 'Telogen Effluvium'],
    treatment_plan:
      'Targeted scalp serum nightly. Nutritional evaluation (Ferritin, Vit D, B12, TSH). Consider PRP sessions if indicated.',
  },
  {
    id: 'tinea-fungal',
    name: 'Tinea / Fungal Infection',
    category: 'Infectious',
    chief_complaint: 'Annular itchy scaly rash with active raised border',
    primary_lesion: 'Plaque',
    secondary_lesion: 'Scale',
    distribution: 'Flexural / Truncal',
    suggested_diagnoses: ['Tinea Corporis / Cruris', 'Superficial Dermatophytosis'],
    treatment_plan:
      'Strict avoidance of over-the-counter steroid combinations. Keep fold areas dry. Loose cotton clothing and wash clothes in hot water.',
  },
];

const DIAGNOSES_CATALOGUE = [
  { name: 'Acne Vulgaris (Grade I–III)', category: 'Acne' },
  { name: 'Epidermal / Mixed Melasma', category: 'Pigmentation' },
  { name: 'Post-Inflammatory Hyperpigmentation', category: 'Pigmentation' },
  { name: 'Atopic Dermatitis / Eczema', category: 'Eczema' },
  { name: 'Seborrheic Dermatitis', category: 'Eczema' },
  { name: 'Androgenetic Alopecia', category: 'Trichology' },
  { name: 'Telogen Effluvium', category: 'Trichology' },
  { name: 'Tinea Corporis / Dermatophytosis', category: 'Fungal' },
  { name: 'Psoriasis Vulgaris', category: 'Papulosquamous' },
  { name: 'Chronic Spontaneous Urticaria', category: 'Allergy' },
  { name: 'Keloid / Hypertrophic Scar', category: 'Cosmetic' },
];

export interface RouterResult {
  handled: boolean;
  data?: any;
}

function localTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseJsonBody(body: BodyInit | null | undefined): any {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      return JSON.parse(body);
    } catch {
      return {};
    }
  }
  return body;
}

function computeWaitMins(startTime: string | null | undefined): number {
  if (!startTime) return 0;
  const parts = String(startTime).split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return 0;
  const now = new Date();
  const slot = new Date();
  slot.setHours(parts[0], parts[1], 0, 0);
  const diff = Math.floor((now.getTime() - slot.getTime()) / 60000);
  return diff > 0 ? diff : 0;
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function getMyContext(): Promise<{ userId: string; clinicId: string; clinicName: string; roles: string[] }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_my_profile');
  if (error || !data) {
    throw new Error(error?.message || 'Session expired or unauthorized. Please sign in again.');
  }
  return {
    userId: String(data.id),
    clinicId: String(data.clinic_id),
    clinicName: String(data.clinic_name || 'CLINIQ Clinic'),
    roles: Array.isArray(data.roles) ? data.roles : [],
  };
}

async function invokeEdgeFunction(name: string, payload: any): Promise<any> {
  const client = requireSupabase();
  const { data: sessionData } = await client.auth.getSession();
  const token = sessionData?.session?.access_token;
  const url = getFunctionUrl(name);

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload || {}),
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err: any = new Error(data?.error || data?.message || `Edge Function ${name} returned HTTP ${resp.status}`);
    err.httpStatus = resp.status;
    throw err;
  }
  return data;
}

export async function routeSupabaseRequest(endpoint: string, options: RequestInit = {}): Promise<any> {
  const client = requireSupabase();
  const method = (options.method || 'GET').toUpperCase();
  const [rawPath, rawQuery] = endpoint.split('?');
  const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const query = new URLSearchParams(rawQuery || '');
  const bodyObj = options.body instanceof FormData ? options.body : parseJsonBody(options.body);

  // ---------------- HEALTH ----------------
  if (path === '/health' && method === 'GET') {
    const ctx = await getMyContext().catch(() => null);
    return {
      status: 'healthy',
      service: 'CLINIQ Supabase Cloud',
      version: '1.0.0',
      environment: 'supabase-free',
      timestamp: new Date().toISOString(),
      database: 'CONNECTED',
      free_disk_space_gb: 1.0,
      offline_ready: false,
      clinic_name: ctx?.clinicName || 'CLINIQ Dermatology Clinic',
      integrations: { whatsapp_configured: true, sms_configured: false },
    };
  }

  // ---------------- DASHBOARD ----------------
  if (path === '/dashboard/stats' && method === 'GET') {
    const ctx = await getMyContext();
    const todayIso = localTodayIso();
    const [statsRes, apptsRes] = await Promise.all([
      client.rpc('get_dashboard_stats'),
      client
        .from('appointments')
        .select('id, appointment_number, token_number, patient_id, doctor_id, appointment_type, status, start_time, patients(id, patient_id, full_name, age, gender, phone), doctors(full_name)')
        .eq('clinic_id', ctx.clinicId)
        .eq('appointment_date', todayIso)
        .eq('is_deleted', false)
        .order('token_number', { ascending: true }),
    ]);
    if (statsRes.error) throw new Error(statsRes.error.message);
    const s: any = statsRes.data || {};
    const appts = apptsRes.data || [];

    const liveQueue = appts
      .filter((a: any) => ['ARRIVED', 'WAITING', 'IN_CONSULTATION', 'BOOKED', 'CONFIRMED'].includes(a.status))
      .map((a: any) => ({
        appointment_id: a.id,
        token_number: a.token_number,
        patient_id: a.patient_id,
        patient_name: a.patients?.full_name || 'Patient',
        patient_code: a.patients?.patient_id || '',
        patient_age: a.patients?.age ?? undefined,
        patient_gender: a.patients?.gender || 'Other',
        doctor_name: a.doctors?.full_name || 'Clinic Doctor',
        appointment_type: a.appointment_type,
        status: a.status,
        start_time: a.start_time,
        wait_time_minutes: ['ARRIVED', 'WAITING'].includes(a.status) ? computeWaitMins(a.start_time) : 0,
      }));

    const upcoming = appts
      .filter((a: any) => a.status === 'BOOKED' || a.status === 'CONFIRMED')
      .map((a: any) => ({
        appointment_id: a.id,
        appointment_number: a.appointment_number,
        patient_name: a.patients?.full_name || 'Patient',
        doctor_name: a.doctors?.full_name || 'Clinic Doctor',
        start_time: a.start_time,
        appointment_type: a.appointment_type,
        status: a.status,
      }));

    const recentActivity = [
      ...appts.slice(0, 6).map((a: any) => ({
        id: `appt-${a.id}`,
        title: `${a.patients?.full_name || 'Patient'} (${a.appointment_number})`,
        detail: `${a.status} • ${a.start_time ? String(a.start_time).slice(0, 5) : 'Walk-in'} with ${a.doctors?.full_name || 'Doctor'}`,
        type: 'APPOINTMENT',
        status: a.status,
      })),
    ];

    return {
      ...s,
      patients_waiting: s.waiting_patients ?? 0,
      cancelled_appointments: appts.filter((a: any) => a.status === 'CANCELLED').length,
      live_queue: liveQueue,
      upcoming_appointments: upcoming,
      recent_activity: recentActivity,
    };
  }

  if (path === '/auth/me' && (method === 'PUT' || method === 'PATCH')) {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('users')
      .update({
        ...(bodyObj.full_name !== undefined ? { full_name: String(bodyObj.full_name).trim() } : {}),
        ...(bodyObj.phone !== undefined ? { phone: String(bodyObj.phone).trim() } : {}),
      })
      .eq('id', ctx.userId)
      .eq('clinic_id', ctx.clinicId)
      .select('id, clinic_id, full_name, email, phone')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  // ---------------- CLINIC & SETTINGS ----------------
  if (path === '/clinic' && method === 'GET') {
    const ctx = await getMyContext();
    const [{ data: clinic, error: cErr }, { data: settings }] = await Promise.all([
      client.from('clinics').select('*').eq('id', ctx.clinicId).single(),
      client.from('clinic_settings').select('*').eq('clinic_id', ctx.clinicId).eq('is_deleted', false).maybeSingle(),
    ]);
    if (cErr) throw new Error(cErr.message);
    return { ...clinic, settings: settings || undefined };
  }

  if (path === '/clinic' && method === 'PUT') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('clinics')
      .update({
        name: bodyObj.name,
        phone: bodyObj.phone,
        email: bodyObj.email,
        address: bodyObj.address,
        city: bodyObj.city,
        state: bodyObj.state,
        postal_code: bodyObj.postal_code,
        tax_id: bodyObj.tax_id,
      })
      .eq('id', ctx.clinicId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/clinic/settings' && method === 'GET') {
    const ctx = await getMyContext();
    const [{ data: clinic }, { data: settings, error }] = await Promise.all([
      client.from('clinics').select('name, phone, address, city, state').eq('id', ctx.clinicId).maybeSingle(),
      client.from('clinic_settings').select('*').eq('clinic_id', ctx.clinicId).eq('is_deleted', false).maybeSingle(),
    ]);
    if (error) throw new Error(error.message);
    return {
      ...(settings || {}),
      clinic_id: ctx.clinicId,
      clinic_name: clinic?.name || 'CLINIQ Clinic',
      phone: clinic?.phone || null,
      address: [clinic?.address, clinic?.city, clinic?.state].filter(Boolean).join(', ') || null,
    };
  }

  if (path === '/clinic/settings' && method === 'PUT') {
    const ctx = await getMyContext();
    const allowed: Record<string, any> = {
      currency: bodyObj.currency,
      currency_symbol: bodyObj.currency_symbol,
      timezone: bodyObj.timezone,
      default_consultation_fee: bodyObj.default_consultation_fee,
      default_follow_up_fee: bodyObj.default_follow_up_fee,
      default_appointment_duration: bodyObj.default_appointment_duration,
      working_hours: bodyObj.working_hours,
      weekly_holidays: bodyObj.weekly_holidays,
      invoice_prefix: bodyObj.invoice_prefix,
      patient_id_prefix: bodyObj.patient_id_prefix,
      prescription_prefix: bodyObj.prescription_prefix,
      receipt_prefix: bodyObj.receipt_prefix,
      default_tax_rate: bodyObj.default_tax_rate,
      prescription_footer: bodyObj.prescription_footer,
      invoice_footer: bodyObj.invoice_footer,
      payment_methods: bodyObj.payment_methods,
      print_format: bodyObj.print_format,
      default_prescription_language: bodyObj.default_prescription_language,
      google_maps_url: bodyObj.google_maps_url,
      emergency_contact: bodyObj.emergency_contact,
      emergency_instructions: bodyObj.emergency_instructions,
      parking_info: bodyObj.parking_info,
      home_consultation_available: bodyObj.home_consultation_available,
      walkin_accepted: bodyObj.walkin_accepted,
      what_to_bring: bodyObj.what_to_bring,
      cancellation_policy_text: bodyObj.cancellation_policy_text,
      lab_test_info: bodyObj.lab_test_info,
      departments: bodyObj.departments,
      auto_share_prescription_whatsapp: bodyObj.auto_share_prescription_whatsapp,
      auto_share_receipt_whatsapp: bodyObj.auto_share_receipt_whatsapp,
      auto_send_checkin_link: bodyObj.auto_send_checkin_link,
      feedback_delay_minutes: bodyObj.feedback_delay_minutes !== undefined ? Number(bodyObj.feedback_delay_minutes) : undefined,
      daily_report_time: bodyObj.daily_report_time,
      owner_report_phone: bodyObj.owner_report_phone,
      payment_overdue_days: bodyObj.payment_overdue_days !== undefined ? Number(bodyObj.payment_overdue_days) : undefined,
      gst_enabled: bodyObj.gst_enabled,
      gst_mode: bodyObj.gst_mode,
      default_sac_code: bodyObj.default_sac_code,
      place_of_supply_state: bodyObj.place_of_supply_state,
    };
    Object.keys(allowed).forEach((k) => allowed[k] === undefined && delete allowed[k]);
    const { data, error } = await client
      .from('clinic_settings')
      .update(allowed)
      .eq('clinic_id', ctx.clinicId)
      .select('*')
      .single();
    if (error) {
      if (String(error.message || '').toLowerCase().includes('column')) {
        delete allowed.gst_enabled;
        delete allowed.gst_mode;
        delete allowed.default_sac_code;
        delete allowed.place_of_supply_state;
        const retry = await client
          .from('clinic_settings')
          .update(allowed)
          .eq('clinic_id', ctx.clinicId)
          .select('*')
          .single();
        if (retry.error) throw new Error(retry.error.message);
        return retry.data;
      }
      throw new Error(error.message);
    }
    return data;
  }

  if (path === '/clinic/doctors' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('doctors')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    return data || [];
  }

  if (path === '/clinic/doctors' && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('doctors')
      .insert({
        clinic_id: ctx.clinicId,
        full_name: bodyObj.full_name,
        qualification: bodyObj.qualification || 'MBBS, MD (Dermatology)',
        specialization: bodyObj.specialization || 'Consultant Dermatologist',
        department: bodyObj.department || 'Dermatology',
        registration_number: bodyObj.registration_number || 'MMC-REG',
        phone: bodyObj.phone || '',
        email: bodyObj.email || '',
        consultation_fee: Number(bodyObj.consultation_fee || 600),
        appointment_duration: Number(bodyObj.appointment_duration || 15),
        is_active: true,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  const docUpdateMatch = path.match(/^\/clinic\/doctors\/([0-9a-f-]+)$/i);
  if (docUpdateMatch && (method === 'PUT' || method === 'PATCH')) {
    const ctx = await getMyContext();
    const patch: Record<string, any> = {
      ...(bodyObj.full_name !== undefined ? { full_name: bodyObj.full_name } : {}),
      ...(bodyObj.qualification !== undefined ? { qualification: bodyObj.qualification } : {}),
      ...(bodyObj.specialization !== undefined ? { specialization: bodyObj.specialization } : {}),
      ...(bodyObj.registration_number !== undefined ? { registration_number: bodyObj.registration_number } : {}),
      ...(bodyObj.consultation_fee !== undefined ? { consultation_fee: Number(bodyObj.consultation_fee) } : {}),
      ...(bodyObj.appointment_duration !== undefined ? { appointment_duration: Number(bodyObj.appointment_duration) } : {}),
      ...(bodyObj.signature_image_url !== undefined ? { signature_image_url: bodyObj.signature_image_url } : {}),
      ...(bodyObj.phone !== undefined ? { phone: bodyObj.phone } : {}),
      ...(bodyObj.email !== undefined ? { email: bodyObj.email } : {}),
      ...(bodyObj.is_active !== undefined ? { is_active: Boolean(bodyObj.is_active) } : {}),
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await client
      .from('doctors')
      .update(patch)
      .eq('clinic_id', ctx.clinicId)
      .eq('id', docUpdateMatch[1])
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/clinic/rooms' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('rooms')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('name', { ascending: true });
    if (error) throw new Error(error.message);
    return data || [];
  }

  if (path === '/clinic/schedules' && method === 'GET') {
    const ctx = await getMyContext();
    const [{ data: schedules, error: sErr }, { data: holidays }] = await Promise.all([
      client
        .from('doctor_schedules')
        .select('*, doctors(full_name, specialization)')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .order('day_of_week', { ascending: true }),
      client
        .from('clinic_holidays')
        .select('*')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .order('holiday_date', { ascending: true }),
    ]);
    if (sErr) throw new Error(sErr.message);
    return {
      schedules: (schedules || []).map((row: any) => ({
        ...row,
        doctor_name: row.doctors?.full_name || 'Clinic Doctor',
        specialization: row.doctors?.specialization || 'Dermatology',
      })),
      holidays: holidays || [],
    };
  }

  if (path === '/clinic/rooms' && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('rooms')
      .insert({
        clinic_id: ctx.clinicId,
        name: bodyObj.name,
        room_type: bodyObj.room_type || 'Consultation',
        is_active: true,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  // ---------------- PATIENTS & ATTACHMENTS ----------------
  if (path === '/patients/check-duplicates' && method === 'GET') {
    const ctx = await getMyContext();
    const phone = (query.get('phone') || '').trim();
    if (!phone) return { is_duplicate: false, matches: [] };
    const digits = phone.replace(/\D/g, '').slice(-10);
    const { data, error } = await client
      .from('patients')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .or(`phone.ilike.%${digits}%,alternate_phone.ilike.%${digits}%`)
      .limit(5);
    if (error) throw new Error(error.message);
    const matches = data || [];
    return { is_duplicate: matches.length > 0, matches };
  }

  if (path === '/patients' && method === 'GET') {
    const ctx = await getMyContext();
    const q = (query.get('q') || '').trim();
    const limit = Math.min(Number(query.get('limit') || 100), 250);
    let req = client
      .from('patients')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .neq('status', 'MERGED')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (q) {
      const safe = q.replace(/[,%()]/g, ' ').trim();
      req = req.or(`full_name.ilike.%${safe}%,phone.ilike.%${safe}%,patient_id.ilike.%${safe}%`);
    }
    const { data, error } = await req;
    if (error) throw new Error(error.message);
    return data || [];
  }

  if (path === '/patients' && method === 'POST') {
    const mh = bodyObj.medical_history || {};
    const flatPayload = {
      ...bodyObj,
      fitzpatrick_type: bodyObj.fitzpatrick_type || mh.fitzpatrick_type,
      skin_type: bodyObj.skin_type || mh.skin_type,
      chief_complaint: bodyObj.chief_complaint || mh.chief_complaint,
      known_allergies: bodyObj.known_allergies || mh.known_allergies,
      current_medications: bodyObj.current_medications || mh.current_medications,
    };
    const { data, error } = await client.rpc('register_patient_atomic', { p_payload: flatPayload });
    if (error) throw new Error(error.message);
    return data;
  }

  const patAttachMatch = path.match(/^\/patients\/([0-9a-f-]+)\/attachments$/i);
  if (patAttachMatch) {
    const patientId = patAttachMatch[1];
    const ctx = await getMyContext();
    if (method === 'GET') {
      const { data, error } = await client
        .from('patient_attachments')
        .select('*')
        .eq('clinic_id', ctx.clinicId)
        .eq('patient_id', patientId)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return data || [];
    }
    if (method === 'POST' && bodyObj instanceof FormData) {
      const file = bodyObj.get('file') as File | null;
      if (!file) throw new Error('No document file selected');
      const category = String(bodyObj.get('category') || 'OTHER');
      const notes = bodyObj.get('notes') ? String(bodyObj.get('notes')) : null;
      const isConsentSigned = String(bodyObj.get('is_consent_signed') || 'false') === 'true';
      const extractedText = bodyObj.get('extracted_text') ? String(bodyObj.get('extracted_text')) : null;
      const ocrConfidence = bodyObj.get('ocr_confidence') ? Number(bodyObj.get('ocr_confidence')) : null;
      const ocrEngine = bodyObj.get('ocr_engine') ? String(bodyObj.get('ocr_engine')) : null;
      const scanSource = bodyObj.get('scan_source') ? String(bodyObj.get('scan_source')) : 'FILE_UPLOAD';
      const rotationDegrees = bodyObj.get('rotation_degrees') ? Number(bodyObj.get('rotation_degrees')) : 0;
      const croppedApplied = String(bodyObj.get('cropped_applied') || 'false') === 'true';
      const safeName = sanitizeFilename(file.name);
      const storagePath = `clinic/patients/${patientId}/documents/${generateUuid()}_${safeName}`;
      await uploadPrivateDocument(storagePath, file, file.type || 'application/pdf');

      const baseRow = {
        clinic_id: ctx.clinicId,
        patient_id: patientId,
        file_name: file.name,
        file_path: storagePath,
        storage_bucket: STORAGE_BUCKET,
        storage_path: storagePath,
        file_size_bytes: file.size,
        mime_type: file.type || 'application/pdf',
        category,
        notes,
        is_consent_signed: isConsentSigned,
      };
      const extendedRow = {
        ...baseRow,
        extracted_text: extractedText,
        ocr_confidence: ocrConfidence,
        ocr_engine: ocrEngine,
        scan_source: scanSource,
        rotation_degrees: rotationDegrees,
        cropped_applied: croppedApplied,
      };

      let { data, error } = await client
        .from('patient_attachments')
        .insert(extendedRow)
        .select('*')
        .single();
      if (error && String(error.message || '').toLowerCase().includes('column')) {
        const retry = await client
          .from('patient_attachments')
          .insert(baseRow)
          .select('*')
          .single();
        data = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(error.message);
      return data;
    }
  }

  const singlePatMatch = path.match(/^\/patients\/([0-9a-f-]+)$/i);
  if (singlePatMatch) {
    const patId = singlePatMatch[1];
    const ctx = await getMyContext();
    if (method === 'GET') {
      const [{ data: pt, error: ptErr }, { data: mh }, { data: allergies, error: algErr }] = await Promise.all([
        client.from('patients').select('*').eq('clinic_id', ctx.clinicId).eq('id', patId).single(),
        client
          .from('patient_medical_histories')
          .select('*')
          .eq('clinic_id', ctx.clinicId)
          .eq('patient_id', patId)
          .eq('is_deleted', false)
          .maybeSingle(),
        client
          .from('patient_allergies')
          .select('*')
          .eq('clinic_id', ctx.clinicId)
          .eq('patient_id', patId)
          .eq('is_deleted', false)
          .order('created_at', { ascending: false }),
      ]);
      if (ptErr) throw new Error(ptErr.message);
      return {
        ...pt,
        medical_history: mh || null,
        allergies_list: algErr ? [] : allergies || [],
      };
    }
    if (method === 'PUT' || method === 'PATCH') {
      const { data, error } = await client
        .from('patients')
        .update(bodyObj)
        .eq('clinic_id', ctx.clinicId)
        .eq('id', patId)
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return data;
    }
  }

  // ---------------- APPOINTMENTS ----------------
  if (path === '/appointments/queue' && method === 'GET') {
    const { data: smartRows, error: smartErr } = await client.rpc('get_smart_waiting_queue', { p_date: null });
    if (!smartErr && Array.isArray(smartRows)) {
      return smartRows;
    }
    const ctx = await getMyContext();
    const todayIso = localTodayIso();
    const { data, error } = await client
      .from('appointments')
      .select('*, patients(id, patient_id, full_name, phone, age, gender), doctors(full_name), rooms(name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('appointment_date', todayIso)
      .eq('is_deleted', false)
      .order('token_number', { ascending: true });
    if (error) throw new Error(error.message);
    return (data || []).map((a: any) => ({
      ...a,
      patient_code: a.patients?.patient_id || '',
      patient_name: a.patients?.full_name || 'Patient',
      patient_phone: a.patients?.phone || '',
      patient_age: a.patients?.age ?? null,
      patient_gender: a.patients?.gender || 'Other',
      doctor_name: a.doctors?.full_name || 'Clinic Doctor',
      room_name: a.rooms?.name || undefined,
    }));
  }

  if (path === '/appointments' && method === 'GET') {
    const ctx = await getMyContext();
    const aptDate = query.get('appointment_date');
    const startDate = query.get('start_date');
    const endDate = query.get('end_date');
    const docId = query.get('doctor_id');
    const patientId = query.get('patient_id');
    const status = query.get('status');
    let req = client
      .from('appointments')
      .select('*, patients(id, patient_id, full_name, phone, age, gender), doctors(full_name), rooms(name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('appointment_date', { ascending: false })
      .order('start_time', { ascending: true })
      .limit(250);
    if (aptDate) req = req.eq('appointment_date', aptDate);
    if (startDate) req = req.gte('appointment_date', startDate);
    if (endDate) req = req.lte('appointment_date', endDate);
    if (docId) req = req.eq('doctor_id', docId);
    if (patientId) req = req.eq('patient_id', patientId);
    if (status && status !== 'ALL') req = req.eq('status', status);
    const { data, error } = await req;
    if (error) throw new Error(error.message);
    return (data || []).map((a: any) => ({
      ...a,
      patient_code: a.patients?.patient_id || '',
      patient_name: a.patients?.full_name || 'Patient',
      patient_phone: a.patients?.phone || '',
      patient_age: a.patients?.age ?? null,
      patient_gender: a.patients?.gender || 'Other',
      doctor_name: a.doctors?.full_name || 'Clinic Doctor',
      room_name: a.rooms?.name || undefined,
    }));
  }

  if (path === '/appointments' && method === 'POST') {
    const { data, error } = await client.rpc('book_appointment_atomic', { p_payload: bodyObj });
    if (error) {
      if (error.message?.toLowerCase().includes('already booked')) {
        throw new Error(`COLLISION: ${error.message}`);
      }
      throw new Error(error.message);
    }
    return data;
  }

  const apptPatchMatch = path.match(/^\/appointments\/([0-9a-f-]+)$/i);
  if (apptPatchMatch && (method === 'PUT' || method === 'PATCH')) {
    const ctx = await getMyContext();
    const apptId = apptPatchMatch[1];
    const targetDate = String(bodyObj.appointment_date || '');
    const targetStart = String(bodyObj.start_time || '');
    const targetEnd = String(bodyObj.end_time || '');
    const targetDoctor = String(bodyObj.doctor_id || '');

    if (targetDate && targetStart && targetDoctor) {
      const { data: conflicts } = await client
        .from('appointments')
        .select('id, start_time, end_time')
        .eq('clinic_id', ctx.clinicId)
        .eq('doctor_id', targetDoctor)
        .eq('appointment_date', targetDate)
        .eq('is_deleted', false)
        .neq('id', apptId)
        .not('status', 'in', '("CANCELLED","NO_SHOW")');

      const clash = (conflicts || []).some((c: any) => {
        const s = String(c.start_time).slice(0, 5);
        const e = String(c.end_time).slice(0, 5);
        return targetStart.slice(0, 5) < e && (targetEnd || '23:59').slice(0, 5) > s;
      });
      if (clash) {
        throw new Error('COLLISION: Selected doctor already has an active appointment in that time slot.');
      }
    }

    const patch: Record<string, any> = {
      ...(targetDate ? { appointment_date: targetDate } : {}),
      ...(targetStart ? { start_time: targetStart } : {}),
      ...(targetEnd ? { end_time: targetEnd } : {}),
      ...(bodyObj.duration_minutes ? { duration_minutes: Number(bodyObj.duration_minutes) } : {}),
      ...(targetDoctor ? { doctor_id: targetDoctor } : {}),
      ...(bodyObj.notes !== undefined ? { notes: bodyObj.notes } : {}),
      ...(bodyObj.status ? { status: bodyObj.status } : {}),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await client
      .from('appointments')
      .update(patch)
      .eq('clinic_id', ctx.clinicId)
      .eq('id', apptId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  const apptStatusMatch = path.match(/^\/appointments\/([0-9a-f-]+)\/status$/i);
  if (apptStatusMatch && (method === 'PUT' || method === 'PATCH')) {
    const { data, error } = await client.rpc('transition_appointment_status', {
      p_appointment_id: apptStatusMatch[1],
      p_status: bodyObj.status,
      p_reason: bodyObj.cancellation_reason || bodyObj.reason || null,
    });
    if (error) throw new Error(error.message);
    if (String(bodyObj.status || '').toUpperCase() === 'COMPLETED') {
      invokeEdgeFunction('reminder-worker', { action: 'process_due' }).catch(() => null);
    }
    return data;
  }

  // ---------------- CONSULTATIONS & EMR ----------------
  if (path === '/consultations/templates' && method === 'GET') {
    return CLINICAL_TEMPLATES;
  }

  if (path === '/consultations/diagnoses-catalogue' && method === 'GET') {
    return DIAGNOSES_CATALOGUE;
  }

  if (path === '/consultations/follow-ups' && method === 'GET') {
    const { data, error } = await client.rpc('get_followup_queue');
    if (error) throw new Error(error.message);
    return data || [];
  }

  const consPatMatch = path.match(/^\/consultations\/patient\/([0-9a-f-]+)$/i);
  if (consPatMatch && method === 'GET') {
    const ctx = await getMyContext();
    const [{ data, error }, { data: soapRows, error: soapErr }] = await Promise.all([
      client
        .from('encounters')
        .select('*, doctors(full_name), examination_findings(*), diagnoses(*), body_map_annotations(*)')
        .eq('clinic_id', ctx.clinicId)
        .eq('patient_id', consPatMatch[1])
        .eq('is_deleted', false)
        .order('encounter_date', { ascending: false })
        .order('created_at', { ascending: false }),
      client
        .from('soap_notes')
        .select('*')
        .eq('clinic_id', ctx.clinicId)
        .eq('patient_id', consPatMatch[1])
        .eq('is_deleted', false)
        .order('created_at', { ascending: false }),
    ]);
    if (error) throw new Error(error.message);
    const soapByEnc = new Map<string, any>();
    if (!soapErr && Array.isArray(soapRows)) {
      for (const s of soapRows) {
        if (s.encounter_id && !soapByEnc.has(s.encounter_id)) {
          soapByEnc.set(s.encounter_id, s);
        }
      }
    }
    return (data || []).map((e: any) => ({
      ...e,
      doctor_name: e.doctors?.full_name || 'Clinic Doctor',
      soap_note: soapByEnc.get(e.id) || null,
    }));
  }

  if (path === '/consultations' && method === 'POST') {
    const ctx = await getMyContext();
    const { data: enc, error: eErr } = await client
      .from('encounters')
      .insert({
        clinic_id: ctx.clinicId,
        patient_id: bodyObj.patient_id,
        doctor_id: bodyObj.doctor_id,
        appointment_id: bodyObj.appointment_id || null,
        encounter_date: bodyObj.encounter_date || localTodayIso(),
        encounter_type: bodyObj.encounter_type || 'Consultation',
        chief_complaint: bodyObj.chief_complaint || null,
        duration: bodyObj.duration || null,
        hpi: bodyObj.hpi || null,
        symptoms: bodyObj.symptoms || {},
        past_treatments: bodyObj.past_treatments || null,
        current_medications: bodyObj.current_medications || null,
        relevant_medical_history: bodyObj.relevant_medical_history || null,
        allergies: bodyObj.allergies || null,
        assessment: bodyObj.assessment || null,
        treatment_plan: bodyObj.treatment_plan || null,
        follow_up_instructions: bodyObj.follow_up_instructions || null,
        follow_up_date: bodyObj.follow_up_date || null,
        doctor_notes: bodyObj.doctor_notes || null,
      })
      .select('*')
      .single();
    if (eErr || !enc) throw new Error(eErr?.message || 'Failed to save clinical encounter');

    const soapPayload = bodyObj.soap_note || null;
    if (
      soapPayload ||
      bodyObj.subjective !== undefined ||
      bodyObj.objective !== undefined
    ) {
      await client
        .from('soap_notes')
        .insert({
          clinic_id: ctx.clinicId,
          patient_id: bodyObj.patient_id,
          doctor_id: bodyObj.doctor_id,
          encounter_id: enc.id,
          appointment_id: bodyObj.appointment_id || null,
          note_date: bodyObj.encounter_date || localTodayIso(),
          subjective: soapPayload?.subjective ?? bodyObj.subjective ?? bodyObj.chief_complaint ?? '',
          objective: soapPayload?.objective ?? bodyObj.objective ?? '',
          assessment: soapPayload?.assessment ?? bodyObj.assessment ?? '',
          plan: soapPayload?.plan ?? bodyObj.treatment_plan ?? '',
          vitals_json: soapPayload?.vitals_json ?? bodyObj.vitals_json ?? {},
          structured_data: soapPayload?.structured_data ?? {},
          is_signed: true,
          created_by: ctx.userId,
        })
        .then(() => null, () => null);
    }

    const findingsList = Array.isArray(bodyObj.examination_findings) ? bodyObj.examination_findings : [];
    for (const f of findingsList) {
      await client.from('examination_findings').insert({
        clinic_id: ctx.clinicId,
        encounter_id: enc.id,
        primary_lesion_morphology: f.primary_lesion_morphology || null,
        secondary_lesion_morphology: f.secondary_lesion_morphology || null,
        distribution: f.distribution || null,
        body_location: f.body_location || null,
        laterality: f.laterality || null,
        color: f.color || null,
        border_characteristics: f.border_characteristics || null,
        surface_appearance: f.surface_appearance || null,
        scaling: f.scaling || null,
        erythema: f.erythema || null,
        dermoscopy_findings: f.dermoscopy_findings || null,
        clinician_observations: f.clinician_observations || null,
      });
    }

    const diagList = Array.isArray(bodyObj.diagnoses) ? bodyObj.diagnoses : [];
    for (const d of diagList) {
      if (d?.diagnosis_name) {
        await client.from('diagnoses').insert({
          clinic_id: ctx.clinicId,
          encounter_id: enc.id,
          diagnosis_name: d.diagnosis_name,
          category: d.category || 'General Dermatology',
          is_primary: Boolean(d.is_primary),
          notes: d.notes || null,
        });
      }
    }

    const pinList = Array.isArray(bodyObj.body_map_annotations) ? bodyObj.body_map_annotations : [];
    for (const p of pinList) {
      await client.from('body_map_annotations').insert({
        clinic_id: ctx.clinicId,
        encounter_id: enc.id,
        body_region: p.body_region || 'Face',
        coordinates_json: p.coordinates_json || [],
        notes: p.notes || null,
      });
    }

    if (bodyObj.follow_up_date && !bodyObj.appointment_id) {
      invokeEdgeFunction('reminder-worker', { action: 'process_due' }).catch(() => null);
    }

    return enc;
  }

  // ---------------- CLINICAL PHOTOS ----------------
  const photoPatMatch = path.match(/^\/photos\/patient\/([0-9a-f-]+)$/i);
  if (photoPatMatch && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('clinical_photos')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('patient_id', photoPatMatch[1])
      .eq('is_deleted', false)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return data || [];
  }

  if (path === '/photos/upload' && method === 'POST' && bodyObj instanceof FormData) {
    const ctx = await getMyContext();
    const file = bodyObj.get('file') as File | null;
    const patientId = String(bodyObj.get('patient_id') || '');
    if (!file || !patientId) throw new Error('Patient and clinical photo file are required');

    const { cleanBlob, thumbBlob, fileSize } = await stripExifAndCreateThumbnail(file);
    const photoUuid = generateUuid();
    const mainPath = `clinic/patients/${patientId}/images/${photoUuid}.jpg`;
    const thumbPath = `clinic/patients/${patientId}/images/${photoUuid}_thumb.jpg`;

    await uploadPrivateDocument(mainPath, cleanBlob, 'image/jpeg');
    await uploadPrivateDocument(thumbPath, thumbBlob, 'image/jpeg');

    const { data, error } = await client
      .from('clinical_photos')
      .insert({
        clinic_id: ctx.clinicId,
        patient_id: patientId,
        encounter_id: bodyObj.get('encounter_id') ? String(bodyObj.get('encounter_id')) : null,
        file_path: mainPath,
        storage_bucket: STORAGE_BUCKET,
        storage_path: mainPath,
        thumbnail_path: thumbPath,
        file_size_bytes: fileSize,
        body_area: String(bodyObj.get('body_area') || 'Face'),
        photo_type: String(bodyObj.get('photo_type') || 'BEFORE'),
        clinical_notes: bodyObj.get('clinical_notes') ? String(bodyObj.get('clinical_notes')) : null,
        has_clinical_consent: String(bodyObj.get('has_clinical_consent') || 'true') === 'true',
        has_promotional_consent: String(bodyObj.get('has_promotional_consent') || 'false') === 'true',
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  // ---------------- PRESCRIPTIONS ----------------
  if (path === '/prescriptions/quick-medicines' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('medicines')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .eq('is_active', true)
      .order('name', { ascending: true });
    if (error) throw new Error(error.message);
    return (data || []).map((m: any) => ({
      id: m.id,
      name: m.name,
      brand: m.brand_name || m.name,
      form: m.dosage_form || 'Gel',
      strength: m.strength || 'Standard',
      frequency: 'Once daily',
      duration: '14 Days',
      instructions: m.category === 'Photoprotection' ? 'Apply generously 20 mins before sun exposure' : 'Apply thinly on affected area',
    }));
  }

  const rxPatMatch = path.match(/^\/prescriptions\/patient\/([0-9a-f-]+)$/i);
  if (rxPatMatch && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('prescriptions')
      .select('*, doctors(full_name), prescription_items(*)')
      .eq('clinic_id', ctx.clinicId)
      .eq('patient_id', rxPatMatch[1])
      .eq('is_deleted', false)
      .order('prescription_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []).map((rx: any) => ({
      ...rx,
      doctor_name: rx.doctors?.full_name || 'Doctor',
      items: rx.prescription_items || [],
    }));
  }

  if (path === '/prescriptions' && method === 'GET') {
    const ctx = await getMyContext();
    const rxDate = query.get('rx_date');
    let req = client
      .from('prescriptions')
      .select('*, patients(full_name, patient_id), doctors(full_name), prescription_items(*)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('prescription_date', { ascending: false })
      .limit(100);
    if (rxDate) req = req.eq('prescription_date', rxDate);
    const { data, error } = await req;
    if (error) throw new Error(error.message);
    return (data || []).map((rx: any) => ({
      ...rx,
      patient_name: rx.patients?.full_name || 'Patient',
      doctor_name: rx.doctors?.full_name || 'Doctor',
      items: rx.prescription_items || [],
    }));
  }

  if (path === '/prescriptions' && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client.rpc('create_prescription_atomic', { p_payload: bodyObj });
    if (error) throw new Error(error.message);
    if (data?.id) {
      await ensurePrescriptionPdfStored(client, ctx.clinicId, String(data.id)).catch(() => null);
      invokeEdgeFunction('reminder-worker', { action: 'process_due' }).catch(() => null);
    }
    return data;
  }

  // ---------------- BILLING & PAYMENTS ----------------
  if (path === '/billing/summary/daily' && method === 'GET') {
    const { data, error } = await client.rpc('get_daily_billing_summary');
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/billing/invoices' && method === 'GET') {
    const ctx = await getMyContext();
    const patientId = query.get('patient_id');
    let req = client
      .from('invoices')
      .select('*, patients(full_name, patient_id, phone), invoice_items(*)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('invoice_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200);
    if (patientId) req = req.eq('patient_id', patientId);
    const { data, error } = await req;
    if (error) throw new Error(error.message);
    return (data || []).map((inv: any) => ({
      ...inv,
      patient_name: inv.patients?.full_name || 'Patient',
      patient_code: inv.patients?.patient_id || '',
      items: inv.invoice_items || [],
    }));
  }

  if (path === '/billing/invoices' && method === 'POST') {
    const { data, error } = await client.rpc('create_invoice_atomic', { p_payload: bodyObj });
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/billing/payments' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('payments')
      .select('*, invoices(invoice_number, total_amount), patients(full_name, patient_id)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(150);
    if (error) throw new Error(error.message);
    return (data || []).map((p: any) => ({
      ...p,
      invoice_number: p.invoices?.invoice_number || 'INV',
      invoice_total: p.invoices?.total_amount ?? 0,
      patient_name: p.patients?.full_name || 'Patient',
      patient_code: p.patients?.patient_id || '',
    }));
  }

  const invPayMatch = path.match(/^\/billing\/invoices\/([0-9a-f-]+)\/payments$/i);
  if (invPayMatch && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client.rpc('record_payment_atomic', {
      p_invoice_id: invPayMatch[1],
      p_amount: Number(bodyObj.amount || 0),
      p_payment_method: String(bodyObj.payment_method || 'Cash'),
      p_reference: bodyObj.transaction_reference || null,
      p_notes: bodyObj.notes || null,
    });
    if (error) throw new Error(error.message);
    if (data?.id) {
      await ensurePaymentReceiptPdfStored(client, ctx.clinicId, String(data.id)).catch(() => null);
      invokeEdgeFunction('reminder-worker', { action: 'process_due' }).catch(() => null);
    }
    return data;
  }

  const ledgerMatch = path.match(/^\/billing\/ledger\/([0-9a-f-]+)$/i);
  if (ledgerMatch && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('patient_ledger')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('patient_id', ledgerMatch[1])
      .eq('is_deleted', false)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return data || [];
  }

  // ---------------- PROCEDURES & PACKAGES ----------------
  if (path === '/procedures/catalogue' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('procedure_catalogues')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('name', { ascending: true });
    if (error) throw new Error(error.message);
    return data || [];
  }

  if (path === '/procedures/packages' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('treatment_packages')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('name', { ascending: true });
    if (error) throw new Error(error.message);
    return data || [];
  }

  const patPkgMatch = path.match(/^\/procedures\/patient-packages\/patient\/([0-9a-f-]+)$/i);
  if (patPkgMatch && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('patient_packages')
      .select('*, treatment_packages(name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('patient_id', patPkgMatch[1])
      .eq('is_deleted', false)
      .order('purchase_date', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []).map((pp: any) => ({
      ...pp,
      package_name: pp.treatment_packages?.name || 'Treatment Package',
    }));
  }

  if (path === '/procedures/patient-packages' && method === 'POST') {
    const { data, error } = await client.rpc('assign_patient_package_atomic', { p_payload: bodyObj });
    if (error) throw new Error(error.message);
    return data;
  }

  const procSessPatMatch = path.match(/^\/procedures\/sessions\/patient\/([0-9a-f-]+)$/i);
  if (procSessPatMatch && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('procedure_sessions')
      .select('*, procedure_catalogues(name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('patient_id', procSessPatMatch[1])
      .eq('is_deleted', false)
      .order('session_date', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []).map((s: any) => ({
      ...s,
      procedure_name: s.procedure_catalogues?.name || 'Cosmetic Procedure',
    }));
  }

  if (path === '/procedures/sessions' && method === 'POST') {
    const { data, error } = await client.rpc('record_procedure_session_atomic', { p_payload: bodyObj });
    if (error) throw new Error(error.message);
    return data;
  }

  // ---------------- INVENTORY & PHARMACY ----------------
  if (path === '/inventory/medicines' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('medicines')
      .select('*, inventory_batches(*)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('name', { ascending: true });
    if (error) throw new Error(error.message);
    return (data || []).map((m: any) => ({
      ...m,
      batches: (m.inventory_batches || []).filter((b: any) => !b.is_deleted),
    }));
  }

  if (path === '/inventory/batches' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('inventory_batches')
      .select('*, medicines(name, brand_name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('expiry_date', { ascending: true });
    if (error) throw new Error(error.message);
    return (data || []).map((b: any) => ({
      ...b,
      medicine_name: b.medicines?.name || 'Medicine',
    }));
  }

  if (path === '/inventory/batches' && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('inventory_batches')
      .insert({
        clinic_id: ctx.clinicId,
        medicine_id: bodyObj.medicine_id,
        batch_number: bodyObj.batch_number,
        expiry_date: bodyObj.expiry_date,
        mrp: Number(bodyObj.mrp || 0),
        purchase_rate: Number(bodyObj.purchase_rate || 0),
        current_stock: Number(bodyObj.current_stock || 0),
        unit_measure: bodyObj.unit_measure || 'Pack',
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/inventory/alerts' && method === 'GET') {
    const { data, error } = await client.rpc('get_inventory_alerts');
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/inventory/sales' && method === 'POST') {
    const { data, error } = await client.rpc('dispense_pharmacy_sale_atomic', { p_payload: bodyObj });
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/inventory/usage' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('pharmacy_sale_items')
      .select('*, pharmacy_sales(sale_number, sale_date, payment_method)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return (data || []).map((row: any) => ({
      ...row,
      sale_number: row.pharmacy_sales?.sale_number || 'RX-DISP',
      sale_date: row.pharmacy_sales?.sale_date || String(row.created_at || '').slice(0, 10),
    }));
  }

  if (path === '/reports/clinical' && method === 'GET') {
    const ctx = await getMyContext();
    const [{ data: encs, error: encErr }, { data: diags }, { data: pts }, { data: fups }] = await Promise.all([
      client.from('encounters').select('id, encounter_date, encounter_type, follow_up_date').eq('clinic_id', ctx.clinicId).eq('is_deleted', false).limit(500),
      client.from('diagnoses').select('diagnosis_name, category').eq('clinic_id', ctx.clinicId).eq('is_deleted', false).limit(500),
      client.from('patients').select('id, gender').eq('clinic_id', ctx.clinicId).eq('is_deleted', false).limit(1000),
      client.rpc('get_followup_queue'),
    ]);
    if (encErr) throw new Error(encErr.message);

    const diagCounts: Record<string, number> = {};
    (diags || []).forEach((d: any) => {
      const k = d.diagnosis_name || 'Unspecified';
      diagCounts[k] = (diagCounts[k] || 0) + 1;
    });
    const topDiagnoses = Object.entries(diagCounts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const genderCounts: Record<string, number> = {};
    (pts || []).forEach((p: any) => {
      const g = p.gender || 'Other';
      genderCounts[g] = (genderCounts[g] || 0) + 1;
    });

    return {
      total_consultations: (encs || []).length,
      total_patients: (pts || []).length,
      gender_breakdown: genderCounts,
      top_diagnoses: topDiagnoses,
      followup_items: Array.isArray(fups) ? fups : [],
    };
  }

  // ---------------- NOTIFICATIONS & WHATSAPP AI ----------------
  if (path === '/notifications/status' && method === 'GET') {
    const { data: cfg } = await client.rpc('get_whatsapp_ai_config_safe');
    return {
      whatsapp_configured: Boolean(
        cfg?.whatsapp_phone_number_id && cfg?.whatsapp_access_token_configured,
      ),
      sms_configured: false,
      phone_number_id: cfg?.whatsapp_phone_number_id || '',
      mode: 'SUPABASE_EDGE_CLOUD',
    };
  }

  if (path === '/notifications/templates' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('whatsapp_templates')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('template_name', { ascending: true });
    if (error) throw new Error(error.message);
    return data || [];
  }

  if (path === '/notifications/jobs' && method === 'GET') {
    const ctx = await getMyContext();
    const limit = Math.min(Number(query.get('limit') || 50), 200);
    const { data, error } = await client
      .from('notification_jobs')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return data || [];
  }

  if ((path === '/notifications/direct' || path === '/notifications/whatsapp/direct') && method === 'POST') {
    const ctx = await getMyContext();
    const templateName = String(bodyObj.template_name || bodyObj.preset_name || 'direct_message').trim() || 'direct_message';
    try {
      return await invokeEdgeFunction('whatsapp-send', {
        action: 'direct',
        recipient_phone: bodyObj.recipient_phone,
        message_text: bodyObj.message_text,
        message: bodyObj.message_text,
        template_name: templateName,
        patient_id: bodyObj.patient_id || null,
      });
    } catch (edgeErr: any) {
      // Surface real Edge Function / Meta API / missing-credentials errors immediately;
      // only queue locally into notification_jobs when offline or Edge Function unreachable.
      if (typeof edgeErr?.httpStatus === 'number' && edgeErr.httpStatus > 0) {
        throw edgeErr;
      }
      const { data, error } = await client
        .from('notification_jobs')
        .insert({
          clinic_id: ctx.clinicId,
          patient_id: bodyObj.patient_id || null,
          channel: 'WHATSAPP',
          event_type: 'DIRECT_MESSAGE',
          recipient_phone: bodyObj.recipient_phone,
          template_name: templateName,
          rendered_message: bodyObj.message_text,
          status: 'PENDING',
          retry_count: 0,
          max_retries: 3,
          dedup_key: `wa_${generateUuid()}`,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return { queued: true, job: data, note: 'Queued offline in notification_jobs — will retry when connectivity returns.' };
    }
  }

  if ((path === '/notifications/worker/trigger' || path === '/whatsapp-ai/notifications/process-reminders') && method === 'POST') {
    return await invokeEdgeFunction('reminder-worker', { action: 'process_due' });
  }

  if (path === '/whatsapp-ai/overview' && method === 'GET') {
    const { data, error } = await client.rpc('get_whatsapp_ai_overview');
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/whatsapp-ai/analytics' && method === 'GET') {
    const { data, error } = await client.rpc('get_whatsapp_analytics');
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/whatsapp-ai/appointments' && method === 'GET') {
    const ctx = await getMyContext();
    const [{ data: appts }, { data: convs }] = await Promise.all([
      client
        .from('appointments')
        .select('*, patients(full_name, patient_id, phone), doctors(full_name)')
        .eq('clinic_id', ctx.clinicId)
        .eq('source', 'WHATSAPP')
        .eq('is_deleted', false)
        .order('created_at', { ascending: false })
        .limit(80),
      client
        .from('whatsapp_conversations')
        .select('*, whatsapp_contacts(phone_number, whatsapp_name)')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .order('last_message_at', { ascending: false })
        .limit(60),
    ]);
    return {
      appointments: (appts || []).map((a: any) => ({
        ...a,
        patient_name: a.patients?.full_name || 'Patient',
        patient_code: a.patients?.patient_id || '',
        patient_phone: a.patients?.phone || '',
        doctor_name: a.doctors?.full_name || 'Doctor',
      })),
      requests: (convs || []).filter((c: any) => {
        const st = String(c?.conversation_state?.state || '').toUpperCase();
        return ['SELECTING_DOCTOR', 'FETCHING_AVAILABILITY', 'SELECTING_SLOT', 'AWAITING_CONFIRMATION', 'BOOKING', 'CANCELLATION', 'RESCHEDULING'].includes(st)
          || ['BOOKING', 'CANCELLATION', 'RESCHEDULING'].includes(String(c.current_intent || '').toUpperCase());
      }),
    };
  }

  if (path === '/whatsapp-ai/conversations' && method === 'GET') {
    const ctx = await getMyContext();
    const st = query.get('status');
    let req = client
      .from('whatsapp_conversations')
      .select('*, whatsapp_contacts(phone_number, whatsapp_name, patient_id, consent_status, preferred_language), assigned_user:users!whatsapp_conversations_assigned_to_fkey(full_name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('last_message_at', { ascending: false })
      .limit(100);
    if (st && st !== 'ALL') req = req.eq('status', st);
    const { data, error } = await req;
    if (error) {
      // Fallback safely if FK hint differs on older deployments
      const { data: fallback, error: fbErr } = await client
        .from('whatsapp_conversations')
        .select('*, whatsapp_contacts(phone_number, whatsapp_name, patient_id, consent_status, preferred_language)')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .order('last_message_at', { ascending: false })
        .limit(100);
      if (fbErr) throw new Error(fbErr.message);
      return (fallback || []).map((c: any) => ({
        ...c,
        contact_phone: c.whatsapp_contacts?.phone_number || '',
        contact_name: c.whatsapp_contacts?.whatsapp_name || 'Patient',
        patient_id: c.whatsapp_contacts?.patient_id || null,
        preferred_language: c.whatsapp_contacts?.preferred_language || c.conversation_state?.language || 'en',
        last_message_preview: c.last_message_preview || c.conversation_state?.last_reply_preview || '',
        assigned_staff_name: null,
      }));
    }
    return (data || []).map((c: any) => ({
      ...c,
      contact_phone: c.whatsapp_contacts?.phone_number || '',
      contact_name: c.whatsapp_contacts?.whatsapp_name || 'Patient',
      patient_id: c.whatsapp_contacts?.patient_id || null,
      preferred_language: c.whatsapp_contacts?.preferred_language || c.conversation_state?.language || 'en',
      last_message_preview: c.last_message_preview || c.conversation_state?.last_reply_preview || '',
      assigned_staff_name: c.assigned_user?.full_name || null,
    }));
  }

  const convMsgMatch = path.match(/^\/whatsapp-ai\/conversations\/([0-9a-f-]+)\/messages$/i);
  if (convMsgMatch && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('whatsapp_messages')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('conversation_id', convMsgMatch[1])
      .eq('is_deleted', false)
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    return data || [];
  }

  const convReplyMatch = path.match(/^\/whatsapp-ai\/conversations\/([0-9a-f-]+)\/reply$/i);
  if (convReplyMatch && method === 'POST') {
    return await invokeEdgeFunction('whatsapp-send', {
      action: 'reply_conversation',
      conversation_id: convReplyMatch[1],
      message_text: bodyObj.message_text,
    });
  }

  const convTakeoverMatch = path.match(/^\/whatsapp-ai\/conversations\/([0-9a-f-]+)\/takeover$/i);
  if (convTakeoverMatch && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('whatsapp_conversations')
      .update({ ai_enabled: false, status: 'HUMAN_REQUIRED', assigned_to: ctx.userId })
      .eq('clinic_id', ctx.clinicId)
      .eq('id', convTakeoverMatch[1])
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  const convResumeMatch = path.match(/^\/whatsapp-ai\/conversations\/([0-9a-f-]+)\/resume-ai$/i);
  if (convResumeMatch && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('whatsapp_conversations')
      .update({ ai_enabled: true, status: 'ACTIVE', assigned_to: null })
      .eq('clinic_id', ctx.clinicId)
      .eq('id', convResumeMatch[1])
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  const convResolveMatch = path.match(/^\/whatsapp-ai\/conversations\/([0-9a-f-]+)\/resolve$/i);
  if (convResolveMatch && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('whatsapp_conversations')
      .update({ status: 'RESOLVED', unread_count: 0 })
      .eq('clinic_id', ctx.clinicId)
      .eq('id', convResolveMatch[1])
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  const convAssignMatch = path.match(/^\/whatsapp-ai\/conversations\/([0-9a-f-]+)\/assign$/i);
  if (convAssignMatch && method === 'POST') {
    const ctx = await getMyContext();
    const targetUserId = bodyObj.user_id === null ? null : String(bodyObj.user_id || ctx.userId);
    const { data, error } = await client
      .from('whatsapp_conversations')
      .update({
        assigned_to: targetUserId,
        ...(targetUserId ? { ai_enabled: false, status: 'HUMAN_REQUIRED', handover_reason: 'STAFF_ASSIGNED' } : {}),
      })
      .eq('clinic_id', ctx.clinicId)
      .eq('id', convAssignMatch[1])
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/whatsapp-ai/simulate' && method === 'POST') {
    return await invokeEdgeFunction('ai-assistant', {
      action: 'simulate',
      ...bodyObj,
    });
  }

  if (path === '/whatsapp-ai/config' && method === 'GET') {
    const { data, error } = await client.rpc('get_whatsapp_ai_config_safe');
    if (error) throw new Error(error.message);
    return {
      ...data,
      has_gemini_key: Boolean(data?.gemini_api_key_configured),
      has_whatsapp_token: Boolean(data?.whatsapp_access_token_configured),
      has_app_secret: Boolean(data?.whatsapp_app_secret_configured),
    };
  }

  if (path === '/whatsapp-ai/config' && method === 'PUT') {
    const updatePayload: Record<string, any> = {
      ai_enabled: bodyObj.ai_enabled,
      gemini_model: bodyObj.gemini_model,
      system_instructions: bodyObj.system_instructions,
      greeting_message: bodyObj.greeting_message,
      booking_behavior: bodyObj.booking_behavior,
      supported_languages: bodyObj.supported_languages,
      temperature: bodyObj.temperature,
      max_history_turns: bodyObj.max_history_turns,
      auto_handover_on_unknown: bodyObj.auto_handover_on_unknown,
      unknown_threshold: bodyObj.unknown_threshold,
      require_otp_for_cancel_reschedule: bodyObj.require_otp_for_cancel_reschedule,
      reminder_24h_enabled: bodyObj.reminder_24h_enabled,
      reminder_2h_enabled: bodyObj.reminder_2h_enabled,
      followup_reminder_enabled: bodyObj.followup_reminder_enabled,
      advance_booking_days: bodyObj.advance_booking_days,
      cancellation_cutoff_hours: bodyObj.cancellation_cutoff_hours,
      whatsapp_enabled: bodyObj.whatsapp_enabled,
      whatsapp_phone_number_id: bodyObj.whatsapp_phone_number_id,
      whatsapp_business_account_id: bodyObj.whatsapp_business_account_id,
      whatsapp_verify_token: bodyObj.whatsapp_verify_token,
    };
    if (typeof bodyObj.whatsapp_access_token === 'string' && bodyObj.whatsapp_access_token.trim().length > 0) {
      updatePayload.whatsapp_access_token = bodyObj.whatsapp_access_token.trim();
    }
    if (typeof bodyObj.whatsapp_app_secret === 'string' && bodyObj.whatsapp_app_secret.trim().length > 0) {
      updatePayload.whatsapp_app_secret = bodyObj.whatsapp_app_secret.trim();
    }
    if (typeof bodyObj.gemini_api_key === 'string' && bodyObj.gemini_api_key.trim().length > 0) {
      updatePayload.gemini_api_key = bodyObj.gemini_api_key.trim();
    }
    Object.keys(updatePayload).forEach((k) => updatePayload[k] === undefined && delete updatePayload[k]);

    const { data, error } = await client.rpc('update_whatsapp_ai_config_secure', {
      p_payload: updatePayload,
    });
    if (error) throw new Error(error.message);
    return {
      ...data,
      has_gemini_key: Boolean(data?.gemini_api_key_configured),
      has_whatsapp_token: Boolean(data?.whatsapp_access_token_configured),
      has_app_secret: Boolean(data?.whatsapp_app_secret_configured),
    };
  }

  if (path === '/whatsapp-ai/config/test-connection' && method === 'POST') {
    const { data: started, error: startErr } = await client.rpc('start_whatsapp_connection_test');
    if (startErr) {
      return await invokeEdgeFunction('whatsapp-send', { action: 'test_connection' });
    }
    if (!started?.pending || !started?.test_run_id) {
      return started;
    }
    for (let attempt = 0; attempt < 12; attempt++) {
      await new Promise((r) => setTimeout(r, 600));
      const { data: polled, error: pollErr } = await client.rpc('poll_whatsapp_connection_test', {
        p_test_run_id: started.test_run_id,
      });
      if (pollErr) throw new Error(pollErr.message);
      if (polled && !polled.pending) {
        return polled;
      }
    }
    return {
      whatsapp: {
        status: 'ERROR',
        message: 'Timed out waiting for Meta Cloud API response.',
      },
    };
  }

  if (path === '/whatsapp-ai/faqs' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('whatsapp_faqs')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return data || [];
  }

  if (path === '/whatsapp-ai/faqs' && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('whatsapp_faqs')
      .insert({
        clinic_id: ctx.clinicId,
        question: bodyObj.question,
        answer: bodyObj.answer,
        category: bodyObj.category || 'GENERAL',
        keywords: bodyObj.keywords || [],
        language: bodyObj.language || 'en',
        is_active: bodyObj.is_active ?? true,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  const faqIdMatch = path.match(/^\/whatsapp-ai\/faqs\/([0-9a-f-]+)$/i);
  if (faqIdMatch) {
    const ctx = await getMyContext();
    if (method === 'PUT') {
      const { data, error } = await client
        .from('whatsapp_faqs')
        .update(bodyObj)
        .eq('clinic_id', ctx.clinicId)
        .eq('id', faqIdMatch[1])
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return data;
    }
    if (method === 'DELETE') {
      const { error } = await client
        .from('whatsapp_faqs')
        .update({ is_deleted: true })
        .eq('clinic_id', ctx.clinicId)
        .eq('id', faqIdMatch[1]);
      if (error) throw new Error(error.message);
      return { ok: true };
    }
  }

  if (path === '/whatsapp-ai/templates' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('whatsapp_message_templates')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('template_name', { ascending: true });
    if (error) throw new Error(error.message);
    return data || [];
  }

  const msgTmplMatch = path.match(/^\/whatsapp-ai\/templates\/([0-9a-f-]+)$/i);
  if (msgTmplMatch && method === 'PUT') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('whatsapp_message_templates')
      .update({ template_content: bodyObj.template_content })
      .eq('clinic_id', ctx.clinicId)
      .eq('id', msgTmplMatch[1])
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/whatsapp-ai/notifications/announcement' && method === 'POST') {
    return await invokeEdgeFunction('whatsapp-send', {
      action: 'announcement',
      message: bodyObj.message,
    });
  }

  const sendRxMatch = path.match(/^\/whatsapp-ai\/notifications\/send-prescription\/([0-9a-f-]+)$/i);
  if (sendRxMatch && method === 'POST') {
    const ctx = await getMyContext();
    await ensurePrescriptionPdfStored(client, ctx.clinicId, sendRxMatch[1]).catch(() => null);
    return await invokeEdgeFunction('whatsapp-send', {
      action: 'send_prescription',
      prescription_id: sendRxMatch[1],
    });
  }

  // ---------------- VENDOR ADMIN PANEL ----------------
  if (path === '/admin/clinics' && method === 'GET') {
    const [{ data: regRows }, { data: instRows, error }] = await Promise.all([
      client
        .from('saas_clinic_registry')
        .select('*')
        .eq('is_deleted', false)
        .order('created_at', { ascending: false }),
      client
        .from('clinic_installations')
        .select('*, clinics(name)')
        .eq('is_deleted', false)
        .order('last_heartbeat_at', { ascending: false }),
    ]);

    if (regRows && regRows.length > 0) {
      return regRows.map((reg: any) => ({
        id: reg.id,
        clinic_id: reg.id,
        clinic_name: reg.clinic_name,
        clinic_slug: reg.clinic_slug,
        clinic_code: reg.clinic_code,
        installation_id: reg.supabase_project_ref,
        machine_name: reg.supabase_project_url,
        supabase_project_url: reg.supabase_project_url,
        supabase_publishable_key: reg.supabase_publishable_key,
        database_schema_version: reg.database_schema_version || '0015',
        meta_business_id: reg.meta_business_id,
        whatsapp_business_account_id: reg.whatsapp_business_account_id,
        whatsapp_phone_number_id: reg.whatsapp_phone_number_id,
        ai_connection_status: reg.ai_connection_status,
        onboarding_status: reg.onboarding_status,
        clinic_status: reg.clinic_status,
        app_version: `schema-${reg.database_schema_version || '0015'}`,
        os_version: 'Supabase Cloud + Vercel Web',
        database_engine: 'PostgreSQL 17 (BYOS Tenant)',
        status:
          reg.clinic_status === 'SUSPENDED'
            ? 'SUSPENDED'
            : reg.clinic_status === 'ACTIVE' && reg.supabase_connection_status === 'CONNECTED'
            ? 'ONLINE'
            : reg.supabase_connection_status || 'NEEDS_ATTENTION',
        last_heartbeat_at: reg.last_health_check_at || reg.updated_at,
        database_status: reg.supabase_connection_status,
        backup_status: 'SUPABASE_MANAGED',
        integration_status: reg.whatsapp_connection_status,
        license_type: reg.onboarding_status || 'BYOS_SAAS',
        is_active: reg.clinic_status === 'ACTIVE',
        notes: reg.health_summary?.notes || `Schema ${reg.database_schema_version || '0015'} • WhatsApp: ${reg.whatsapp_connection_status}`,
      }));
    }

    if (error) throw new Error(error.message);
    return (instRows || []).map((inst: any) => ({
      ...inst,
      clinic_name: inst.clinics?.name || 'CLINIQ Clinic',
    }));
  }

  if (path === '/admin/clinics' && method === 'POST') {
    const pubKey = String(bodyObj.supabase_publishable_key || '').trim();
    if (pubKey && (pubKey.startsWith('sb_secret_') || pubKey.includes('service_role'))) {
      throw new Error('Security check: never register service_role or secret keys in platform metadata.');
    }
    const projUrl = String(bodyObj.supabase_project_url || '').trim().replace(/\/+$/, '');
    const projRefMatch = projUrl.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co/i);
    const { data, error } = await client
      .from('saas_clinic_registry')
      .insert({
        clinic_code: String(bodyObj.clinic_code || '').trim().toUpperCase(),
        clinic_name: String(bodyObj.clinic_name || '').trim(),
        clinic_slug: String(bodyObj.clinic_slug || '').trim().toLowerCase(),
        clinic_status: bodyObj.clinic_status || 'ONBOARDING',
        supabase_project_ref: String(bodyObj.supabase_project_ref || projRefMatch?.[1] || '').trim(),
        supabase_project_url: projUrl,
        supabase_publishable_key: pubKey,
        supabase_connection_status: bodyObj.supabase_connection_status || 'CONNECTED',
        database_schema_version: bodyObj.database_schema_version || '0015',
        whatsapp_connection_status: 'NOT_CONFIGURED',
        ai_connection_status: 'NOT_CONFIGURED',
        onboarding_status: 'IN_PROGRESS',
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    await client.from('saas_onboarding_events').insert({
      registry_id: data.id,
      step_key: 'CLINIC_REGISTERED',
      status: 'SUCCESS',
      summary: `Clinic ${data.clinic_name} (${data.clinic_slug}) registered in CLINIQ SaaS control plane.`,
    });
    return data;
  }

  const adminClinicMatch = path.match(/^\/admin\/clinics\/([0-9a-f-]+)$/i);
  if (adminClinicMatch && (method === 'PATCH' || method === 'PUT')) {
    const clinicRegId = adminClinicMatch[1];
    const patch: Record<string, any> = {
      ...(bodyObj.clinic_name !== undefined ? { clinic_name: bodyObj.clinic_name } : {}),
      ...(bodyObj.clinic_status !== undefined ? { clinic_status: bodyObj.clinic_status } : {}),
      ...(bodyObj.supabase_connection_status !== undefined ? { supabase_connection_status: bodyObj.supabase_connection_status } : {}),
      ...(bodyObj.database_schema_version !== undefined ? { database_schema_version: bodyObj.database_schema_version } : {}),
      ...(bodyObj.whatsapp_connection_status !== undefined ? { whatsapp_connection_status: bodyObj.whatsapp_connection_status } : {}),
      ...(bodyObj.ai_connection_status !== undefined ? { ai_connection_status: bodyObj.ai_connection_status } : {}),
      last_health_check_at: new Date().toISOString(),
    };
    const { data, error } = await client
      .from('saas_clinic_registry')
      .update(patch)
      .eq('id', clinicRegId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    await client.from('saas_onboarding_events').insert({
      registry_id: clinicRegId,
      step_key: 'CLINIC_STATUS_UPDATED',
      status: 'SUCCESS',
      summary: `Updated ${data.clinic_name}: status=${data.clinic_status}, supabase=${data.supabase_connection_status}`,
    });
    return data;
  }

  if (path === '/admin/integrations' && method === 'GET') {
    const [{ data: regRows, error }, { data: routes }] = await Promise.all([
      client.from('saas_clinic_registry').select('*').eq('is_deleted', false).order('updated_at', { ascending: false }),
      client.from('saas_webhook_routing').select('*').eq('is_deleted', false),
    ]);
    if (error) throw new Error(error.message);
    return {
      clinics: regRows || [],
      routes: routes || [],
    };
  }

  if (path === '/admin/audit-events' && method === 'GET') {
    const [{ data: events }, { data: sessions }] = await Promise.all([
      client
        .from('saas_onboarding_events')
        .select('*, saas_clinic_registry(clinic_name, clinic_slug)')
        .eq('is_deleted', false)
        .order('created_at', { ascending: false })
        .limit(50),
      client
        .from('remote_support_sessions')
        .select('*')
        .eq('is_deleted', false)
        .order('created_at', { ascending: false })
        .limit(30),
    ]);
    return {
      onboarding_events: (events || []).map((e: any) => ({
        ...e,
        clinic_name: e.saas_clinic_registry?.clinic_name || 'Platform Clinic',
      })),
      remote_sessions: sessions || [],
    };
  }

  if (path === '/admin/overview' && method === 'GET') {
    const [{ data: regClinics }, { data: clinics }, { data: insts }, { data: tcks }, { data: events }] = await Promise.all([
      client.from('saas_clinic_registry').select('*').eq('is_deleted', false),
      client.from('clinics').select('id').eq('is_deleted', false),
      client.from('clinic_installations').select('status, app_version, integration_status').eq('is_deleted', false),
      client.from('support_tickets').select('status, priority').eq('is_deleted', false),
      client
        .from('saas_onboarding_events')
        .select('*, saas_clinic_registry(clinic_name)')
        .eq('is_deleted', false)
        .order('created_at', { ascending: false })
        .limit(10),
    ]);
    const regList = regClinics || [];
    const instList = insts || [];
    const tckList = tcks || [];
    const versions: Record<string, number> = {};
    regList.forEach((r: any) => {
      const v = `schema-${r.database_schema_version || '0015'}`;
      versions[v] = (versions[v] || 0) + 1;
    });
    const totalClinics = regList.length > 0 ? regList.length : (clinics || []).length;
    const activeCount = regList.length > 0
      ? regList.filter((r: any) => r.clinic_status === 'ACTIVE').length
      : instList.filter((i: any) => i.status === 'ONLINE').length;
    const inactiveCount = Math.max(0, totalClinics - activeCount);
    const failedIntegrations = regList.filter(
      (r: any) =>
        r.whatsapp_connection_status === 'ERROR' ||
        r.whatsapp_connection_status === 'NEEDS_ATTENTION' ||
        r.supabase_connection_status === 'ERROR',
    ).length;

    return {
      total_clinics: totalClinics,
      active_installations: activeCount,
      offline_installations: inactiveCount,
      degraded_installations: failedIntegrations,
      version_distribution: versions,
      recent_onboarding_events: (events || []).map((e: any) => ({
        ...e,
        clinic_name: e.saas_clinic_registry?.clinic_name || 'Platform Clinic',
      })),
      integration_health: {
        whatsapp: regList.some((r: any) => r.whatsapp_connection_status === 'CONNECTED') ? 'CONNECTED' : 'NEEDS_ATTENTION',
        sms: 'NOT_CONFIGURED',
        database: 'CONNECTED',
        file_storage: 'HEALTHY',
      },
      backup_health: {
        last_backup_time: new Date().toISOString(),
        total_backups: 0,
        status: 'CLOUD_MANAGED',
        auto_backup_interval: 'Supabase Cloud Backup + Manual SQL Export',
      },
      pending_tickets_count: tckList.filter((t: any) => ['OPEN', 'IN_PROGRESS'].includes(t.status)).length,
      critical_tickets_count: tckList.filter((t: any) => t.priority === 'CRITICAL' && t.status !== 'CLOSED').length,
      recent_errors_count: failedIntegrations,
    };
  }

  if (path === '/admin/monitoring' && method === 'GET') {
    const t0 = performance.now();
    const [{ data: regList, error: regErr }, { data: events }, { data: routes }, { data: sessions }] = await Promise.all([
      client.from('saas_clinic_registry').select('id, clinic_name, supabase_connection_status, whatsapp_connection_status, last_health_check_at').eq('is_deleted', false),
      client.from('saas_onboarding_events').select('id, created_at, step_key, status, summary').eq('is_deleted', false).order('created_at', { ascending: false }).limit(20),
      client.from('saas_webhook_routing').select('id, is_active, last_routed_at').eq('is_deleted', false),
      client.from('remote_support_sessions').select('id').eq('is_active', true).eq('is_deleted', false),
    ]);
    const apiLatencyMs = Math.round(performance.now() - t0);
    const activeWa = (regList || []).some((r: any) => r.whatsapp_connection_status === 'CONNECTED');
    const needsAttn = (regList || []).some((r: any) => ['NEEDS_ATTENTION', 'ERROR'].includes(r.whatsapp_connection_status));

    return {
      system_status: regErr ? 'DEGRADED' : 'ONLINE',
      api_health: regErr ? 'POSTGREST_ERROR' : 'HEALTHY',
      api_latency_ms: apiLatencyMs,
      database_status: regErr ? 'ERROR' : 'CONNECTED',
      database_version: 'PostgreSQL 17 (Supabase Cloud)',
      free_disk_space_gb: 0,
      app_version: '1.0.0',
      active_workers: (routes || []).filter((r: any) => r.is_active).length,
      whatsapp_status: activeWa ? 'CONNECTED' : needsAttn ? 'NEEDS_ATTENTION' : 'NOT_CONFIGURED',
      sms_status: 'DISABLED',
      edge_functions: [
        'whatsapp-webhook',
        'whatsapp-send',
        'reminder-worker',
        'ai-assistant',
        'staff-admin',
      ],
      recent_error_logs: (events || []).map((ev: any) => ({
        id: ev.id,
        timestamp: ev.created_at,
        action: `${ev.step_key} (${ev.status})`,
        entity: 'PlatformRegistry',
        details: ev.summary,
        ip_address: 'Supabase Cloud',
      })),
      active_sessions_count: (sessions || []).length,
    };
  }

  if (path === '/admin/tickets' && method === 'GET') {
    const filterStatus = query.get('status');
    let req = client
      .from('support_tickets')
      .select('*, clinics(name)')
      .eq('is_deleted', false)
      .order('created_at', { ascending: false });
    if (filterStatus && filterStatus !== 'ALL') req = req.eq('status', filterStatus);
    const { data, error } = await req;
    if (error) throw new Error(error.message);
    return (data || []).map((t: any) => ({ ...t, clinic_name: t.clinics?.name || 'CLINIQ Clinic' }));
  }

  const ticketIdMatch = path.match(/^\/admin\/tickets\/([0-9a-f-]+)$/i);
  if (ticketIdMatch && method === 'PATCH') {
    const { data, error } = await client
      .from('support_tickets')
      .update({
        status: bodyObj.status,
        resolution_notes: bodyObj.resolution_notes,
        resolved_at: bodyObj.status === 'RESOLVED' ? new Date().toISOString() : undefined,
      })
      .eq('id', ticketIdMatch[1])
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/admin/users' && method === 'GET') {
    const { data, error } = await client
      .from('vendor_users')
      .select('id, username, email, full_name, phone, role, is_active, last_login_at')
      .eq('is_deleted', false);
    if (error) throw new Error(error.message);
    return (data || []).map((u: any) => ({ ...u, user_type: 'VENDOR' }));
  }

  if (path === '/admin/support/remote-session' && method === 'POST') {
    const code = `REMOTE-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const expires = new Date(Date.now() + Number(bodyObj.duration_minutes || 60) * 60000).toISOString();
    const { data, error } = await client
      .from('remote_support_sessions')
      .insert({
        session_code: code,
        clinic_id: bodyObj.clinic_id || 'c1148049-f577-4e00-84bf-5a3a688b54e3',
        reason: bodyObj.reason || 'Diagnostics',
        authorized_by_clinic_user: bodyObj.authorized_by_clinic_user || 'Clinic Administrator',
        access_type: bodyObj.access_type || 'DIAGNOSTICS_ONLY',
        is_active: true,
        expires_at: expires,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  const phase2Result = await routeSupabasePhase2Request(
    client,
    path,
    method,
    query,
    bodyObj,
    getMyContext,
    CLINICAL_TEMPLATES,
  );
  if (phase2Result.handled) return phase2Result.data;

  const phase3Result = await routeSupabasePhase3Request(
    client,
    path,
    method,
    query,
    bodyObj,
    getMyContext,
  );
  if (phase3Result.handled) return phase3Result.data;

  const phase5Result = await routeSupabasePhase5Request(
    client,
    path,
    method,
    query,
    bodyObj,
    getMyContext,
  );
  if (phase5Result.handled) return phase5Result.data;

  const phase6Result = await routeSupabasePhase6Request(
    client,
    path,
    method,
    query,
    bodyObj,
    getMyContext,
  );
  if (phase6Result.handled) return phase6Result.data;

  const phase7Result = await routeSupabasePhase7Request(
    client,
    path,
    method,
    query,
    bodyObj,
    getMyContext,
  );
  if (phase7Result.handled) return phase7Result.data;

  const extCtx = await getMyContext().catch(() => null);
  if (extCtx) {
    const extResult = await handleExtendedSupabaseRoute(path, method, bodyObj, query, {
      userId: extCtx.userId,
      clinicId: extCtx.clinicId,
      roles: extCtx.roles,
      isSuperuser: extCtx.roles.includes('ADMIN'),
    });
    if (extResult !== undefined) return extResult;
  }

  throw new Error(`Unhandled route in Supabase client router: ${method} ${path}`);
}

export async function routeOpenAuthenticatedFile(endpoint: string, fallbackFilename: string): Promise<void> {
  const client = requireSupabase();
  const [rawPath] = endpoint.split('?');
  const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;

  if (await routeOpenPhase2File(client, path, getMyContext)) {
    return;
  }

  if (await routeOpenPhase3File(client, path, getMyContext)) {
    return;
  }

  // 1. Prescription PDF -> generate or download from private `cliniq-documents`
  const rxPdfMatch = path.match(/^\/prescriptions\/([0-9a-f-]+)\/pdf$/i);
  if (rxPdfMatch) {
    const ctx = await getMyContext();
    const [{ data: rx, error: rxErr }, { data: clinic }] = await Promise.all([
      client
        .from('prescriptions')
        .select('*, patients(id, patient_id, full_name, age, gender), doctors(full_name, qualification, registration_number, signature_image_url), prescription_items(*), encounters(follow_up_date)')
        .eq('clinic_id', ctx.clinicId)
        .eq('id', rxPdfMatch[1])
        .single(),
      client
        .from('clinics')
        .select('name, address, phone, email, logo_url, clinic_settings(prescription_footer, default_prescription_language, print_format)')
        .eq('id', ctx.clinicId)
        .single(),
    ]);
    if (rxErr || !rx) throw new Error(rxErr?.message || 'Prescription not found');
    const settingsObj = Array.isArray((clinic as any)?.clinic_settings)
      ? (clinic as any).clinic_settings[0]
      : (clinic as any)?.clinic_settings;
    const footer = rx.custom_footer || settingsObj?.prescription_footer;
    const followUpDate = Array.isArray((rx as any).encounters)
      ? (rx as any).encounters[0]?.follow_up_date
      : (rx as any).encounters?.follow_up_date;
    const [clinicLogoDataUrl, docSigDataUrl] = await Promise.all([
      imageUrlToDataUrl((clinic as any)?.logo_url),
      imageUrlToDataUrl((rx as any).doctors?.signature_image_url),
    ]);

    await generateAndOpenPrescriptionPdf({
      id: rx.id,
      prescription_number: rx.prescription_number,
      prescription_date: rx.prescription_date,
      patient_id: rx.patient_id,
      patient_name: rx.patients?.full_name || 'Patient',
      patient_code: rx.patients?.patient_id,
      patient_age: rx.patients?.age,
      patient_gender: rx.patients?.gender,
      doctor_name: rx.doctors?.full_name || 'Consulting Dermatologist',
      doctor_qualification: rx.doctors?.qualification,
      doctor_registration: rx.doctors?.registration_number,
      diagnosis_summary: rx.diagnosis_summary,
      general_advice: rx.general_advice,
      investigations_advised: rx.investigations_advised,
      follow_up_days: rx.follow_up_days,
      follow_up_date: followUpDate || undefined,
      language: rx.language || settingsObj?.default_prescription_language || 'en',
      paper_format: rx.paper_format || settingsObj?.print_format || 'A4',
      custom_header: rx.custom_header || undefined,
      custom_footer: rx.custom_footer || undefined,
      is_signed: rx.is_signed !== false,
      items: rx.prescription_items || [],
      clinic_name: clinic?.name,
      clinic_address: clinic?.address,
      clinic_phone: clinic?.phone,
      clinic_email: clinic?.email,
      clinic_logo_data_url: clinicLogoDataUrl,
      doctor_signature_data_url: docSigDataUrl,
      footer,
    });
    return;
  }

  // 2. Payment Receipt PDF -> generate or open from private `cliniq-documents`
  const payPdfMatch = path.match(/^\/billing\/payments\/([0-9a-f-]+)\/pdf$/i);
  if (payPdfMatch) {
    const ctx = await getMyContext();
    const [{ data: pay, error: payErr }, { data: clinic }] = await Promise.all([
      client
        .from('payments')
        .select('*, patients(id, patient_id, full_name, phone), invoices(invoice_number, total_amount, amount_paid, balance_amount)')
        .eq('clinic_id', ctx.clinicId)
        .eq('id', payPdfMatch[1])
        .single(),
      client
        .from('clinics')
        .select('name, address, phone, tax_id, clinic_settings(invoice_footer)')
        .eq('id', ctx.clinicId)
        .single(),
    ]);
    if (payErr || !pay) throw new Error(payErr?.message || 'Payment receipt not found');
    const footer = Array.isArray((clinic as any)?.clinic_settings)
      ? (clinic as any).clinic_settings[0]?.invoice_footer
      : (clinic as any)?.clinic_settings?.invoice_footer;

    await generateAndOpenPaymentReceiptPdf({
      id: pay.id,
      payment_number: pay.payment_number,
      payment_date: pay.payment_date,
      invoice_number: (pay as any).invoices?.invoice_number || 'INV',
      invoice_total: Number((pay as any).invoices?.total_amount ?? pay.amount ?? 0),
      amount_paid_now: Number(pay.amount || 0),
      total_paid_to_date: Number((pay as any).invoices?.amount_paid ?? pay.amount ?? 0),
      balance_due: Number((pay as any).invoices?.balance_amount ?? 0),
      payment_method: pay.payment_method || 'Cash',
      transaction_reference: pay.transaction_reference || undefined,
      notes: pay.notes || undefined,
      is_refund: Boolean(pay.is_refund),
      patient_id: pay.patient_id,
      patient_name: (pay as any).patients?.full_name || 'Patient',
      patient_code: (pay as any).patients?.patient_id,
      patient_phone: (pay as any).patients?.phone,
      clinic_name: clinic?.name,
      clinic_address: clinic?.address,
      clinic_phone: clinic?.phone,
      clinic_tax_id: clinic?.tax_id,
      footer,
    });
    return;
  }

  // 2. Invoice PDF
  const invPdfMatch = path.match(/^\/billing\/invoices\/([0-9a-f-]+)\/pdf$/i);
  if (invPdfMatch) {
    const ctx = await getMyContext();
    const [{ data: inv, error: invErr }, { data: clinic }] = await Promise.all([
      client
        .from('invoices')
        .select('*, patients(id, patient_id, full_name, phone), invoice_items(*)')
        .eq('clinic_id', ctx.clinicId)
        .eq('id', invPdfMatch[1])
        .single(),
      client
        .from('clinics')
        .select('name, address, state, phone, tax_id, clinic_settings(invoice_footer)')
        .eq('id', ctx.clinicId)
        .single(),
    ]);
    if (invErr || !inv) throw new Error(invErr?.message || 'Invoice not found');
    const footer = Array.isArray((clinic as any)?.clinic_settings)
      ? (clinic as any).clinic_settings[0]?.invoice_footer
      : (clinic as any)?.clinic_settings?.invoice_footer;

    await generateAndOpenInvoicePdf({
      id: inv.id,
      invoice_number: inv.invoice_number,
      invoice_date: inv.invoice_date,
      patient_id: inv.patient_id,
      patient_name: inv.patients?.full_name || 'Patient',
      patient_code: inv.patients?.patient_id,
      patient_phone: inv.patients?.phone,
      patient_gstin: inv.patient_gstin || undefined,
      place_of_supply: inv.place_of_supply || undefined,
      supply_type: inv.supply_type || 'INTRA_STATE',
      subtotal: Number(inv.subtotal || 0),
      discount_amount: Number(inv.discount_amount || 0),
      tax_rate: Number(inv.tax_rate || 0),
      tax_amount: Number(inv.tax_amount || 0),
      cgst_amount: Number(inv.cgst_amount || 0),
      sgst_amount: Number(inv.sgst_amount || 0),
      igst_amount: Number(inv.igst_amount || 0),
      refund_amount: Number(inv.refund_amount || 0),
      total_amount: Number(inv.total_amount || 0),
      amount_paid: Number(inv.amount_paid || 0),
      balance_amount: Number(inv.balance_amount || 0),
      status: inv.status,
      items: inv.invoice_items || [],
      clinic_name: clinic?.name,
      clinic_address: clinic?.address,
      clinic_state: clinic?.state,
      clinic_phone: clinic?.phone,
      clinic_tax_id: clinic?.tax_id,
      footer,
    });
    return;
  }

  // 4. Patient Attachment Download via 60-sec Signed URL
  const attMatch = path.match(/^\/patients\/attachments\/([0-9a-f-]+)\/(?:file|download)$/i);
  if (attMatch) {
    const ctx = await getMyContext();
    const { data: att, error } = await client
      .from('patient_attachments')
      .select('storage_path, file_path, file_name')
      .eq('clinic_id', ctx.clinicId)
      .eq('id', attMatch[1])
      .single();
    if (error || !att) throw new Error(error?.message || 'Attachment record not found');
    const storageKey = att.storage_path || att.file_path;
    const signedUrl = await getSignedDocumentUrl(storageKey, 60);
    await openSignedUrlInBrowser(signedUrl, att.file_name || fallbackFilename);
    return;
  }

  throw new Error(`Unsupported document route: ${path}`);
}

export async function getClinicalPhotoSignedUrl(photoId: string, thumbnail = false): Promise<string | null> {
  try {
    const client = requireSupabase();
    const { data, error } = await client
      .from('clinical_photos')
      .select('storage_path, file_path, thumbnail_path')
      .eq('id', photoId)
      .eq('is_deleted', false)
      .maybeSingle();
    if (error || !data) return null;
    const key = (thumbnail && data.thumbnail_path) ? data.thumbnail_path : (data.storage_path || data.file_path);
    if (!key) return null;
    return await getSignedDocumentUrl(key, 120);
  } catch {
    return null;
  }
}
