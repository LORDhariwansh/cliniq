import type { SupabaseClient } from '@supabase/supabase-js';
import { STORAGE_BUCKET } from './supabase';
import { sanitizeFilename, uploadPrivateDocument, getSignedDocumentUrl } from './storageHelper';
import {
  generateAndOpenLabReportPdf,
  generateAndOpenLabRequisitionPdf,
  imageUrlToDataUrl,
} from './pdfGenerator';

export interface Phase2RouteCtx {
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
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function')
  );
}

function wrapPhase2Error(error: any): Error {
  if (isMissingSchemaObject(error)) {
    return new Error(
      'Phase 2 schema migration (202612180023_cliniq_phase2_clinical_rx_labs.sql) must be applied to your Supabase database before saving this record.'
    );
  }
  return new Error(error?.message || 'Phase 2 database operation failed');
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

export async function routeSupabasePhase2Request(
  client: SupabaseClient,
  path: string,
  method: string,
  query: URLSearchParams,
  bodyObj: any,
  getMyContext: () => Promise<Phase2RouteCtx>,
  fallbackClinicalTemplates: any[],
): Promise<{ handled: boolean; data?: any }> {
  // ---------------- MEDICAL HISTORY & NORMALIZED ALLERGIES ----------------
  const medHistMatch = path.match(/^\/patients\/([0-9a-f-]+)\/medical-history$/i);
  if (medHistMatch) {
    const patientId = medHistMatch[1];
    const ctx = await getMyContext();
    if (method === 'GET') {
      const { data, error } = await client
        .from('patient_medical_histories')
        .select('*')
        .eq('clinic_id', ctx.clinicId)
        .eq('patient_id', patientId)
        .eq('is_deleted', false)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return { handled: true, data: data || null };
    }
    if (method === 'PUT' || method === 'POST') {
      const { data, error } = await client.rpc('upsert_patient_medical_history_atomic', {
        p_payload: { ...bodyObj, patient_id: patientId },
      });
      if (error) {
        if (isMissingSchemaObject(error)) {
          // Graceful backward-compatible upsert on existing base columns if 0023 isn't applied yet
          const { data: existing } = await client
            .from('patient_medical_histories')
            .select('id')
            .eq('clinic_id', ctx.clinicId)
            .eq('patient_id', patientId)
            .eq('is_deleted', false)
            .maybeSingle();
          const baseFields: Record<string, any> = {
            fitzpatrick_type: bodyObj.fitzpatrick_type || 'Type III',
            skin_type: bodyObj.skin_type || 'Combination',
            chief_complaint: bodyObj.chief_complaint ?? null,
            complaint_duration: bodyObj.complaint_duration ?? null,
            past_dermatology_treatments: bodyObj.past_dermatology_treatments ?? null,
            current_medications: bodyObj.current_medications ?? null,
            known_allergies: bodyObj.known_allergies ?? null,
            personal_family_history: bodyObj.personal_family_history ?? null,
            known_triggers: bodyObj.known_triggers ?? null,
            updated_at: new Date().toISOString(),
          };
          if (existing?.id) {
            const { data: updated, error: updErr } = await client
              .from('patient_medical_histories')
              .update(baseFields)
              .eq('id', existing.id)
              .eq('clinic_id', ctx.clinicId)
              .select('*')
              .single();
            if (updErr) throw new Error(updErr.message);
            return { handled: true, data: updated };
          }
          const { data: inserted, error: insErr } = await client
            .from('patient_medical_histories')
            .insert({ clinic_id: ctx.clinicId, patient_id: patientId, ...baseFields })
            .select('*')
            .single();
          if (insErr) throw new Error(insErr.message);
          return { handled: true, data: inserted };
        }
        throw new Error(error.message);
      }
      return { handled: true, data };
    }
  }

  const allergiesListMatch = path.match(/^\/patients\/([0-9a-f-]+)\/allergies$/i);
  if (allergiesListMatch) {
    const patientId = allergiesListMatch[1];
    const ctx = await getMyContext();
    if (method === 'GET') {
      const { data, error } = await client
        .from('patient_allergies')
        .select('*')
        .eq('clinic_id', ctx.clinicId)
        .eq('patient_id', patientId)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false });
      if (error) {
        if (isMissingSchemaObject(error)) return { handled: true, data: [] };
        throw new Error(error.message);
      }
      return { handled: true, data: data || [] };
    }
    if (method === 'POST') {
      const { data, error } = await client.rpc('manage_patient_allergy_atomic', {
        p_payload: {
          action: 'ADD',
          patient_id: patientId,
          allergen: bodyObj.allergen,
          allergy_type: bodyObj.allergy_type || 'DRUG',
          severity: bodyObj.severity || 'MODERATE',
          reaction: bodyObj.reaction || null,
          status: bodyObj.status || 'ACTIVE',
          notes: bodyObj.notes || null,
        },
      });
      if (error) throw wrapPhase2Error(error);
      return { handled: true, data };
    }
  }

  const singleAllergyMatch = path.match(/^\/patients\/([0-9a-f-]+)\/allergies\/([0-9a-f-]+)$/i);
  if (singleAllergyMatch) {
    const allergyId = singleAllergyMatch[2];
    if (method === 'PUT' || method === 'PATCH') {
      const { data, error } = await client.rpc('manage_patient_allergy_atomic', {
        p_payload: {
          action: 'UPDATE',
          allergy_id: allergyId,
          ...bodyObj,
        },
      });
      if (error) throw wrapPhase2Error(error);
      return { handled: true, data };
    }
    if (method === 'DELETE') {
      const { data, error } = await client.rpc('manage_patient_allergy_atomic', {
        p_payload: {
          action: 'DELETE',
          allergy_id: allergyId,
        },
      });
      if (error) throw wrapPhase2Error(error);
      return { handled: true, data };
    }
  }

  // ---------------- STRUCTURED SOAP NOTES ----------------
  const soapPatMatch = path.match(/^\/consultations\/soap-notes\/patient\/([0-9a-f-]+)$/i);
  if (soapPatMatch && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('soap_notes')
      .select('*, doctors(full_name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('patient_id', soapPatMatch[1])
      .eq('is_deleted', false)
      .order('note_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return {
      handled: true,
      data: (data || []).map((row: any) => ({
        ...row,
        doctor_name: row.doctors?.full_name || 'Consulting Doctor',
      })),
    };
  }

  if (path === '/consultations/soap-notes' && method === 'POST') {
    const { data, error } = await client.rpc('save_soap_note_atomic', { p_payload: bodyObj });
    if (error) throw wrapPhase2Error(error);
    return { handled: true, data };
  }

  const soapSingleMatch = path.match(/^\/consultations\/soap-notes\/([0-9a-f-]+)$/i);
  if (soapSingleMatch && (method === 'PUT' || method === 'PATCH')) {
    const { data, error } = await client.rpc('save_soap_note_atomic', {
      p_payload: { ...bodyObj, id: soapSingleMatch[1] },
    });
    if (error) throw wrapPhase2Error(error);
    return { handled: true, data };
  }

  // ---------------- CUSTOM PRESCRIPTION TEMPLATES ----------------
  if (path === '/prescriptions/templates' && method === 'GET') {
    const ctx = await getMyContext();
    const specialtyFilter = query.get('specialty');
    let req = client
      .from('prescription_templates')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .eq('is_active', true)
      .order('name', { ascending: true });
    if (specialtyFilter && specialtyFilter !== 'ALL') {
      req = req.eq('specialty', specialtyFilter);
    }
    const { data, error } = await req;
    if (error) {
      if (isMissingSchemaObject(error)) {
        return {
          handled: true,
          data: fallbackClinicalTemplates.map((t, idx) => ({
            id: `builtin-${idx + 1}`,
            name: t.name,
            specialty: 'Dermatology',
            diagnosis: t.diagnosis,
            chief_complaint: t.complaint,
            exam_findings: t.exam,
            advice: t.advice,
            investigations_advised: '',
            default_language: 'en',
            paper_format: 'A4',
            follow_up_days: 14,
            items: (t.meds || []).map((m: any) => ({
              medicine_name: m.name,
              dosage_form: m.form,
              strength: m.dosage,
              frequency: m.frequency,
              duration: m.duration,
              quantity: m.quantity,
              instructions: m.instructions,
            })),
            is_builtin_fallback: true,
          })),
        };
      }
      throw new Error(error.message);
    }
    return { handled: true, data: data || [] };
  }

  if (path === '/prescriptions/templates' && method === 'POST') {
    const ctx = await getMyContext();
    if (!String(bodyObj.name || '').trim()) {
      throw new Error('Template name is required');
    }
    const { data, error } = await client
      .from('prescription_templates')
      .insert({
        clinic_id: ctx.clinicId,
        doctor_id: bodyObj.doctor_id || null,
        name: String(bodyObj.name).trim(),
        specialty: String(bodyObj.specialty || 'Dermatology').trim(),
        diagnosis: bodyObj.diagnosis || null,
        chief_complaint: bodyObj.chief_complaint || null,
        exam_findings: bodyObj.exam_findings || null,
        advice: bodyObj.advice || null,
        investigations_advised: bodyObj.investigations_advised || null,
        default_language: bodyObj.default_language || 'en',
        paper_format: String(bodyObj.paper_format || 'A4').toUpperCase(),
        custom_header: bodyObj.custom_header || null,
        custom_footer: bodyObj.custom_footer || null,
        follow_up_days: Number(bodyObj.follow_up_days ?? 14),
        items: Array.isArray(bodyObj.items) ? bodyObj.items : [],
        is_shared: bodyObj.is_shared ?? true,
        is_active: true,
        created_by: ctx.userId,
      })
      .select('*')
      .single();
    if (error) throw wrapPhase2Error(error);
    return { handled: true, data };
  }

  const rxTplMatch = path.match(/^\/prescriptions\/templates\/([0-9a-f-]+)$/i);
  if (rxTplMatch) {
    const ctx = await getMyContext();
    const tplId = rxTplMatch[1];
    if (method === 'PUT' || method === 'PATCH') {
      const patch: Record<string, any> = {
        ...(bodyObj.name !== undefined ? { name: String(bodyObj.name).trim() } : {}),
        ...(bodyObj.specialty !== undefined ? { specialty: bodyObj.specialty } : {}),
        ...(bodyObj.diagnosis !== undefined ? { diagnosis: bodyObj.diagnosis } : {}),
        ...(bodyObj.chief_complaint !== undefined ? { chief_complaint: bodyObj.chief_complaint } : {}),
        ...(bodyObj.exam_findings !== undefined ? { exam_findings: bodyObj.exam_findings } : {}),
        ...(bodyObj.advice !== undefined ? { advice: bodyObj.advice } : {}),
        ...(bodyObj.investigations_advised !== undefined ? { investigations_advised: bodyObj.investigations_advised } : {}),
        ...(bodyObj.default_language !== undefined ? { default_language: bodyObj.default_language } : {}),
        ...(bodyObj.paper_format !== undefined ? { paper_format: String(bodyObj.paper_format).toUpperCase() } : {}),
        ...(bodyObj.custom_header !== undefined ? { custom_header: bodyObj.custom_header } : {}),
        ...(bodyObj.custom_footer !== undefined ? { custom_footer: bodyObj.custom_footer } : {}),
        ...(bodyObj.follow_up_days !== undefined ? { follow_up_days: Number(bodyObj.follow_up_days) } : {}),
        ...(bodyObj.items !== undefined ? { items: bodyObj.items } : {}),
        ...(bodyObj.is_shared !== undefined ? { is_shared: Boolean(bodyObj.is_shared) } : {}),
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await client
        .from('prescription_templates')
        .update(patch)
        .eq('clinic_id', ctx.clinicId)
        .eq('id', tplId)
        .select('*')
        .single();
      if (error) throw wrapPhase2Error(error);
      return { handled: true, data };
    }
    if (method === 'DELETE') {
      const { error } = await client
        .from('prescription_templates')
        .update({ is_deleted: true, is_active: false, updated_at: new Date().toISOString() })
        .eq('clinic_id', ctx.clinicId)
        .eq('id', tplId);
      if (error) throw wrapPhase2Error(error);
      return { handled: true, data: { ok: true } };
    }
  }

  // ---------------- LAB REPORT MANAGEMENT ----------------
  if (path === '/labs/tests' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('lab_tests')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('name', { ascending: true });
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return { handled: true, data: data || [] };
  }

  if (path === '/labs/tests' && method === 'POST') {
    const ctx = await getMyContext();
    const code = String(bodyObj.code || `LAB-${Date.now().toString().slice(-4)}`).trim().toUpperCase();
    const { data, error } = await client
      .from('lab_tests')
      .insert({
        clinic_id: ctx.clinicId,
        code,
        name: String(bodyObj.name || '').trim(),
        category: bodyObj.category || 'Pathology',
        sample_type: bodyObj.sample_type || 'Blood',
        turnaround_hours: Number(bodyObj.turnaround_hours || 24),
        price: Number(bodyObj.price || 0),
        parameters: Array.isArray(bodyObj.parameters) ? bodyObj.parameters : [],
        preparation_instructions: bodyObj.preparation_instructions || null,
        is_active: true,
      })
      .select('*')
      .single();
    if (error) throw wrapPhase2Error(error);
    return { handled: true, data };
  }

  const labTestMatch = path.match(/^\/labs\/tests\/([0-9a-f-]+)$/i);
  if (labTestMatch) {
    const ctx = await getMyContext();
    if (method === 'DELETE') {
      const { error } = await client
        .from('lab_tests')
        .update({ is_deleted: true, is_active: false, updated_at: new Date().toISOString() })
        .eq('clinic_id', ctx.clinicId)
        .eq('id', labTestMatch[1]);
      if (error) throw wrapPhase2Error(error);
      return { handled: true, data: { ok: true } };
    }
    if (method === 'PUT' || method === 'PATCH') {
      const { data, error } = await client
        .from('lab_tests')
        .update({ ...bodyObj, updated_at: new Date().toISOString() })
        .eq('clinic_id', ctx.clinicId)
        .eq('id', labTestMatch[1])
        .select('*')
        .single();
      if (error) throw wrapPhase2Error(error);
      return { handled: true, data };
    }
  }

  if (path === '/labs/orders' && method === 'GET') {
    const ctx = await getMyContext();
    const patientId = query.get('patient_id');
    const status = query.get('status');
    let req = client
      .from('lab_orders')
      .select('*, patients(id, patient_id, full_name, age, gender, phone), doctors!lab_orders_doctor_id_fkey(full_name), lab_results(*)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('order_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(150);
    if (patientId) req = req.eq('patient_id', patientId);
    if (status && status !== 'ALL') req = req.eq('status', status);
    const { data, error } = await req;
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return {
      handled: true,
      data: (data || []).map((o: any) => ({
        ...o,
        patient_name: o.patients?.full_name || 'Patient',
        patient_code: o.patients?.patient_id || '',
        patient_phone: o.patients?.phone || '',
        patient_age: o.patients?.age ?? null,
        patient_gender: o.patients?.gender || '',
        doctor_name: o.doctors?.full_name || 'Consulting Doctor',
        results: (o.lab_results || []).filter((r: any) => !r.is_deleted),
      })),
    };
  }

  if (path === '/labs/orders' && method === 'POST') {
    const { data, error } = await client.rpc('create_lab_order_atomic', { p_payload: bodyObj });
    if (error) throw wrapPhase2Error(error);
    return { handled: true, data };
  }

  const labOrderStatusMatch = path.match(/^\/labs\/orders\/([0-9a-f-]+)\/status$/i);
  if (labOrderStatusMatch && (method === 'PUT' || method === 'PATCH')) {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('lab_orders')
      .update({
        status: String(bodyObj.status || 'ORDERED').toUpperCase(),
        updated_at: new Date().toISOString(),
      })
      .eq('clinic_id', ctx.clinicId)
      .eq('id', labOrderStatusMatch[1])
      .select('*')
      .single();
    if (error) throw wrapPhase2Error(error);
    return { handled: true, data };
  }

  const labOrderReviewMatch = path.match(/^\/labs\/orders\/([0-9a-f-]+)\/review$/i);
  if (labOrderReviewMatch && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client.rpc('review_lab_order_atomic', {
      p_payload: {
        lab_order_id: labOrderReviewMatch[1],
        doctor_id: bodyObj.doctor_id || null,
        review_notes: bodyObj.review_notes || null,
      },
    });
    if (error) throw wrapPhase2Error(error);

    if (bodyObj.send_whatsapp !== false) {
      try {
        const { data: ord } = await client
          .from('lab_orders')
          .select('id, patient_id, patients(full_name, phone)')
          .eq('clinic_id', ctx.clinicId)
          .eq('id', labOrderReviewMatch[1])
          .maybeSingle();
        const phone = (ord as any)?.patients?.phone;
        if (ord && phone) {
          await client.from('automation_jobs').insert({
            clinic_id: ctx.clinicId,
            rule_key: 'lab.report.ready_whatsapp',
            event_type: 'LAB_REPORT_APPROVED',
            action_type: 'LAB_REPORT_READY',
            channel: 'WHATSAPP',
            entity_type: 'LabOrder',
            entity_id: ord.id,
            patient_id: ord.patient_id,
            recipient_phone: phone,
            payload: { patient_name: (ord as any).patients?.full_name || 'Patient' },
            idempotency_key: `lab_ready:${ord.id}`,
            scheduled_for: new Date().toISOString(),
            next_attempt_at: new Date().toISOString(),
          });
        }
      } catch {
        // Non-blocking notification queueing
      }
    }

    return { handled: true, data };
  }

  const labResultSaveMatch = path.match(/^\/labs\/results\/([0-9a-f-]+)$/i);
  if (labResultSaveMatch && (method === 'POST' || method === 'PUT')) {
    const resultId = labResultSaveMatch[1];
    const ctx = await getMyContext();
    let attachmentPath: string | null = null;
    let payloadObj: Record<string, any> = {};

    if (bodyObj instanceof FormData) {
      const file = bodyObj.get('file') as File | null;
      const patientId = String(bodyObj.get('patient_id') || '');
      const rawValues = String(bodyObj.get('result_values') || '[]');
      let parsedValues: any[] = [];
      try {
        parsedValues = JSON.parse(rawValues);
      } catch {
        parsedValues = [];
      }
      if (file && patientId) {
        const safeName = sanitizeFilename(file.name);
        attachmentPath = `clinic/patients/${patientId}/reports/${generateUuid()}_${safeName}`;
        await uploadPrivateDocument(attachmentPath, file, file.type || 'application/pdf');
        await client.from('patient_attachments').insert({
          clinic_id: ctx.clinicId,
          patient_id: patientId,
          file_name: file.name,
          file_path: attachmentPath,
          storage_bucket: STORAGE_BUCKET,
          storage_path: attachmentPath,
          file_size_bytes: file.size,
          mime_type: file.type || 'application/pdf',
          category: 'Lab_Report',
          notes: `Lab result upload (${resultId})`,
          is_consent_signed: true,
        });
      }
      payloadObj = {
        result_id: resultId,
        result_values: parsedValues,
        summary_interpretation: bodyObj.get('summary_interpretation') ? String(bodyObj.get('summary_interpretation')) : null,
        abnormal_flag: String(bodyObj.get('abnormal_flag') || 'NORMAL'),
        attachment_path: attachmentPath,
      };
    } else {
      payloadObj = { ...bodyObj, result_id: resultId };
    }

    const { data, error } = await client.rpc('save_lab_result_atomic', { p_payload: payloadObj });
    if (error) throw wrapPhase2Error(error);
    return { handled: true, data };
  }

  const labResultUrlMatch = path.match(/^\/labs\/results\/([0-9a-f-]+)\/attachment-url$/i);
  if (labResultUrlMatch && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('lab_results')
      .select('attachment_path')
      .eq('clinic_id', ctx.clinicId)
      .eq('id', labResultUrlMatch[1])
      .single();
    if (error || !data?.attachment_path) {
      throw new Error('No uploaded lab report file found for this test.');
    }
    const signedUrl = await getSignedDocumentUrl(data.attachment_path, 60);
    return { handled: true, data: { url: signedUrl } };
  }

  return { handled: false };
}

export async function routeOpenPhase2File(
  client: SupabaseClient,
  path: string,
  getMyContext: () => Promise<Phase2RouteCtx>,
): Promise<boolean> {
  const labPdfMatch = path.match(/^\/labs\/orders\/([0-9a-f-]+)\/(pdf|requisition-pdf)$/i);
  if (!labPdfMatch) return false;

  const orderId = labPdfMatch[1];
  const mode = labPdfMatch[2].toLowerCase();
  const ctx = await getMyContext();

  const [{ data: order, error: ordErr }, { data: clinic }] = await Promise.all([
    client
      .from('lab_orders')
      .select('*, patients(id, patient_id, full_name, age, gender), doctors!lab_orders_doctor_id_fkey(full_name, signature_image_url), lab_results(*)')
      .eq('clinic_id', ctx.clinicId)
      .eq('id', orderId)
      .single(),
    client
      .from('clinics')
      .select('name, address, phone, logo_url')
      .eq('id', ctx.clinicId)
      .single(),
  ]);
  if (ordErr || !order) throw new Error(ordErr?.message || 'Lab order not found');

  const [logoUrl, sigUrl] = await Promise.all([
    imageUrlToDataUrl((clinic as any)?.logo_url),
    imageUrlToDataUrl((order as any)?.doctors?.signature_image_url),
  ]);

  const input = {
    order_id: order.id,
    order_number: order.order_number,
    order_date: order.order_date,
    priority: order.priority,
    status: order.status,
    patient_id: order.patient_id,
    patient_name: (order as any).patients?.full_name || 'Patient',
    patient_code: (order as any).patients?.patient_id,
    patient_age: (order as any).patients?.age,
    patient_gender: (order as any).patients?.gender,
    doctor_name: (order as any).doctors?.full_name || 'Consulting Doctor',
    clinic_name: clinic?.name,
    clinic_address: clinic?.address,
    clinic_phone: clinic?.phone,
    clinic_logo_data_url: logoUrl,
    doctor_signature_data_url: sigUrl,
    clinical_notes: order.clinical_notes,
    requisition_notes: order.requisition_notes,
    review_notes: order.review_notes,
    reviewed_at: order.reviewed_at,
    results: ((order as any).lab_results || []).filter((r: any) => !r.is_deleted),
  };

  if (mode === 'requisition-pdf') {
    await generateAndOpenLabRequisitionPdf(input);
  } else {
    await generateAndOpenLabReportPdf(input);
  }
  return true;
}
