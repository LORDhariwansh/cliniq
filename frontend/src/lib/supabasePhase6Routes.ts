import type { SupabaseClient } from '@supabase/supabase-js';
import { getFunctionUrl, SUPABASE_ANON_KEY } from './supabase';
import { computeLocalNoShowRisk, redactPhiForClinicalAi } from './phase6Helpers';
import { resolvePublicAppOrigin } from './shareUtils';

export interface Phase6RouteCtx {
  userId: string;
  clinicId: string;
  clinicName: string;
  roles: string[];
}

function isMissingSchemaObject(error: any): boolean {
  const msg = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '');
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function')
  );
}

function wrapPhase6Error(error: any): Error {
  if (isMissingSchemaObject(error)) {
    return new Error(
      'Phase 6 schema migration (202612180027_cliniq_phase6_ai_noshow_telemedicine_whatsapp.sql) must be applied to your Supabase database before saving.',
    );
  }
  return new Error(error?.message || 'Phase 6 operation failed');
}

async function callPhase6Edge(
  client: SupabaseClient,
  fnName: string,
  payload: Record<string, unknown>,
) {
  const { data: sess } = await client.auth.getSession();
  const accessToken = sess?.session?.access_token;
  if (!accessToken) throw new Error('Authentication session expired. Please sign in again.');

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  if (SUPABASE_ANON_KEY) headers.apikey = SUPABASE_ANON_KEY;

  const resp = await fetch(getFunctionUrl(fnName), {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || data?.message || `${fnName} returned HTTP ${resp.status}`);
  }
  return data;
}

export async function routeSupabasePhase6Request(
  client: SupabaseClient,
  path: string,
  method: string,
  _query: URLSearchParams,
  bodyObj: any,
  getMyContext: () => Promise<Phase6RouteCtx>,
): Promise<{ handled: boolean; data?: any }> {
  // ---------------- #19 AI MEDICAL DOCUMENTATION ASSISTANT ----------------
  if (path === '/ai/documentation/generate' && method === 'POST') {
    if (bodyObj?.patient_consent_captured !== true) {
      throw new Error('Explicit patient consent must be confirmed before running AI documentation.');
    }
    const rawTranscript = String(bodyObj?.transcript_text || '').trim();
    if (!rawTranscript) {
      throw new Error('Provide voice dictation or clinical observation notes first.');
    }
    const sanitized = redactPhiForClinicalAi(rawTranscript, bodyObj?.patient_name);

    let aiResult: any;
    try {
      aiResult = await callPhase6Edge(client, 'ai-clinical-scribe', {
        patient_consent_captured: true,
        transcript_text: sanitized,
        vitals_summary: bodyObj?.vitals_summary || '',
        specialty: bodyObj?.specialty || 'Dermatology & Trichology',
        recording_mode: bodyObj?.recording_mode || 'DICTATION',
      });
    } catch {
      // Safe deterministic non-diagnostic fallback if Edge Function is not deployed yet
      aiResult = {
        draft_subjective: sanitized,
        draft_objective: String(bodyObj?.vitals_summary || '').trim(),
        draft_assessment: 'Awaiting clinician confirmation & diagnosis entry',
        draft_plan: 'To be finalized directly by attending clinician',
        clinical_summary: sanitized.slice(0, 240),
        medical_terms: [],
        ai_model_used: 'local-structured-fallback',
        fallback_used: true,
        ai_disclaimer:
          'Local structured draft fallback used. Doctor verification is required before saving to EMR.',
      };
    }

    const { data: savedDraft, error: saveErr } = await client.rpc('save_ai_doc_draft_atomic', {
      p_payload: {
        patient_id: bodyObj.patient_id,
        appointment_id: bodyObj.appointment_id || null,
        encounter_id: bodyObj.encounter_id || null,
        doctor_id: bodyObj.doctor_id || null,
        patient_consent_captured: true,
        recording_mode: bodyObj.recording_mode || 'DICTATION',
        transcript_text: sanitized,
        medical_terms: aiResult.medical_terms || [],
        draft_subjective: aiResult.draft_subjective || '',
        draft_objective: aiResult.draft_objective || '',
        draft_assessment: aiResult.draft_assessment || '',
        draft_plan: aiResult.draft_plan || '',
        clinical_summary: aiResult.clinical_summary || '',
        ai_model_used: aiResult.ai_model_used || 'gemini-2.5-flash',
        phi_redacted: true,
        status: 'DRAFT',
      },
    });

    if (saveErr && !isMissingSchemaObject(saveErr)) {
      throw wrapPhase6Error(saveErr);
    }

    return {
      handled: true,
      data: {
        ...(savedDraft || {
          id: `draft-${Date.now()}`,
          patient_id: bodyObj.patient_id,
          transcript_text: sanitized,
          phi_redacted: true,
          status: 'DRAFT',
          ...aiResult,
        }),
        ai_disclaimer: aiResult.ai_disclaimer,
        fallback_used: Boolean(aiResult.fallback_used),
        schema_persisted: !saveErr,
      },
    };
  }

  const aiPatientMatch = path.match(/^\/ai\/documentation\/patient\/([0-9a-f-]+)$/i);
  if (aiPatientMatch && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('ai_documentation_drafts')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('patient_id', aiPatientMatch[1])
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(15);
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return { handled: true, data: data || [] };
  }

  const aiApproveMatch = path.match(/^\/ai\/documentation\/([0-9a-f-]+)\/approve$/i);
  if (aiApproveMatch && method === 'POST') {
    const { data, error } = await client.rpc('approve_ai_doc_draft_atomic', {
      p_draft_id: aiApproveMatch[1],
      p_edits: bodyObj || {},
    });
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: { approved_local: true } };
      throw wrapPhase6Error(error);
    }
    return { handled: true, data };
  }

  // ---------------- #20 AI NO-SHOW PREDICTION ----------------
  if (path === '/no-show/predictions' && method === 'GET') {
    const { data, error } = await client.rpc('get_noshow_prediction_summary');
    if (!error && data) return { handled: true, data };
    if (error && !isMissingSchemaObject(error)) throw new Error(error.message);

    // Pre-0027 behavioral fallback using live appointments table
    const ctx = await getMyContext();
    const today = new Date().toLocaleDateString('en-CA');
    const { data: appts } = await client
      .from('appointments')
      .select('id, patient_id, doctor_id, appointment_date, start_time, status, is_walk_in, checkin_method, reminder_24h_sent, created_at, patients(full_name, phone), doctors(full_name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .gte('appointment_date', today)
      .order('appointment_date', { ascending: true })
      .limit(120);

    const rows = (appts || []).map((a: any) => {
      const leadDays = Math.max(
        0,
        Math.round((Date.parse(`${a.appointment_date}T00:00:00Z`) - Date.parse(String(a.created_at || today))) / 86400000),
      );
      const risk = computeLocalNoShowRisk({
        priorTotalVisits: 0,
        priorNoShows: 0,
        priorCancellations: 0,
        leadDays: Number.isFinite(leadDays) ? leadDays : 0,
        status: a.status,
        reminder24hSent: Boolean(a.reminder_24h_sent),
        isWalkIn: Boolean(a.is_walk_in),
        checkinMethod: a.checkin_method,
      });
      return {
        id: a.id,
        appointment_id: a.id,
        patient_id: a.patient_id,
        doctor_id: a.doctor_id,
        patient_name: a.patients?.full_name || 'Patient',
        patient_phone: a.patients?.phone || '',
        doctor_name: a.doctors?.full_name || '',
        appointment_date: a.appointment_date,
        start_time: a.start_time,
        appointment_status: a.status,
        extra_reminder_scheduled: false,
        actual_outcome: 'PENDING',
        ...risk,
      };
    });
    return {
      handled: true,
      data: {
        predictions: rows,
        accuracy_metrics: {
          evaluated_count: 0,
          correct_count: 0,
          accuracy_pct: null,
          pending_high_risk: rows.filter((r: any) => r.risk_level === 'HIGH').length,
        },
        fallback_mode: true,
      },
    };
  }

  if (path === '/no-show/recalculate' && method === 'POST') {
    const { data, error } = await client.rpc('compute_appointment_noshow_risk_atomic', {
      p_appointment_id: bodyObj?.appointment_id || null,
    });
    if (error) throw wrapPhase6Error(error);
    return { handled: true, data };
  }

  const noshowRemMatch = path.match(/^\/no-show\/([0-9a-f-]+)\/reminder$/i);
  if (noshowRemMatch && method === 'POST') {
    const { data, error } = await client.rpc('schedule_noshow_preventive_reminder_atomic', {
      p_appointment_id: noshowRemMatch[1],
    });
    if (error) throw wrapPhase6Error(error);
    return { handled: true, data };
  }

  // ---------------- #21 TELEMEDICINE INTEGRATION ----------------
  if (path === '/telemedicine/sessions' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('telemedicine_sessions')
      .select('*, patients(full_name, patient_id, phone), doctors(full_name, specialization), appointments(appointment_number, appointment_date, start_time, status)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return {
      handled: true,
      data: (data || []).map((s: any) => ({
        ...s,
        patient_name: s.patients?.full_name || 'Patient',
        patient_code: s.patients?.patient_id || '',
        patient_phone: s.patients?.phone || '',
        doctor_name: s.doctors?.full_name || 'Consulting Doctor',
        doctor_specialization: s.doctors?.specialization || '',
        appointment_number: s.appointments?.appointment_number || '',
        appointment_date: s.appointments?.appointment_date || '',
        start_time: s.appointments?.start_time || '',
        appointment_status: s.appointments?.status || '',
      })),
    };
  }

  if (path === '/telemedicine/sessions' && method === 'POST') {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const appBaseUrl = resolvePublicAppOrigin(bodyObj?.app_base_url || origin);
    const { data, error } = await client.rpc('create_telemedicine_session_atomic', {
      p_payload: {
        ...bodyObj,
        app_base_url: appBaseUrl,
      },
    });
    if (error) throw wrapPhase6Error(error);

    let whatsappDelivery: { status: string; reason: string | null } = {
      status: 'MANUAL_ONLY',
      reason: null,
    };

    if (bodyObj?.send_whatsapp) {
      if (data?.has_patient_phone === false) {
        whatsappDelivery = {
          status: 'NO_PHONE',
          reason: 'No valid patient phone number on file.',
        };
      } else if (data?.automation_job_id) {
        try {
          await callPhase6Edge(client, 'reminder-worker', {
            action: 'process_automation_job',
            automation_job_id: data.automation_job_id,
            app_base_url: appBaseUrl,
          });
          const { data: jobRow } = await client
            .from('automation_jobs')
            .select('status, last_error')
            .eq('id', data.automation_job_id)
            .maybeSingle();
          const st = String(jobRow?.status || 'QUEUED').toUpperCase();
          whatsappDelivery = {
            status: st,
            reason: jobRow?.last_error || null,
          };
        } catch (workerErr: any) {
          whatsappDelivery = {
            status: 'QUEUED',
            reason: workerErr?.message || 'Queued for background retry.',
          };
        }
      } else {
        whatsappDelivery = {
          status: 'QUEUED',
          reason: null,
        };
      }
    }

    return {
      handled: true,
      data: {
        ...(data || {}),
        whatsapp_delivery: whatsappDelivery,
      },
    };
  }

  const teleStatusMatch = path.match(/^\/telemedicine\/sessions\/([0-9a-f-]+)\/status$/i);
  if (teleStatusMatch && (method === 'PATCH' || method === 'PUT' || method === 'POST')) {
    const { data, error } = await client.rpc('update_telemedicine_session_status_atomic', {
      p_payload: {
        ...bodyObj,
        session_id: teleStatusMatch[1],
      },
    });
    if (error) throw wrapPhase6Error(error);
    return { handled: true, data };
  }

  // ---------------- #22 WHATSAPP AUTOMATION ENHANCEMENTS ----------------
  if (path === '/automation/dispatch-membership-expiry' && method === 'POST') {
    const ctx = await getMyContext();
    const horizonDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    const { data: expiring, error } = await client
      .from('patient_memberships')
      .select('id, patient_id, expiry_date, points_balance, patients(full_name, phone), membership_plans(name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('status', 'ACTIVE')
      .eq('is_deleted', false)
      .gte('expiry_date', today)
      .lte('expiry_date', horizonDate)
      .limit(50);

    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: { queued: 0 } };
      throw new Error(error.message);
    }

    let queued = 0;
    for (const mem of expiring || []) {
      const phone = (mem as any).patients?.phone;
      if (!phone) continue;
      const { error: insErr } = await client.from('automation_jobs').insert({
        clinic_id: ctx.clinicId,
        rule_key: 'loyalty.membership.expiry_reminder',
        event_type: 'MEMBERSHIP_EXPIRING_SOON',
        action_type: 'MEMBERSHIP_EXPIRY_REMINDER',
        channel: 'WHATSAPP',
        entity_type: 'PatientMembership',
        entity_id: mem.id,
        patient_id: mem.patient_id,
        recipient_phone: phone,
        payload: {
          patient_name: (mem as any).patients?.full_name || 'Patient',
          plan_name: (mem as any).membership_plans?.name || 'CLINIQ Care Plan',
          expiry_date: mem.expiry_date,
          points_balance: mem.points_balance ?? 0,
        },
        idempotency_key: `mem_exp:${mem.id}:${mem.expiry_date}`,
        scheduled_for: new Date().toISOString(),
        next_attempt_at: new Date().toISOString(),
      });
      if (!insErr) queued++;
    }
    return { handled: true, data: { queued, scanned: (expiring || []).length } };
  }

  return { handled: false };
}
