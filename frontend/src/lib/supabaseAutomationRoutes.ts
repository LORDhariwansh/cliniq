import type { SupabaseClient } from '@supabase/supabase-js';
import { getFunctionUrl, requireSupabase } from './supabase';
import { resolvePublicAppOrigin } from './shareUtils';
import {
  buildPaymentReceiptPdfBlob,
  buildPrescriptionPdfBlob,
  imageUrlToDataUrl,
  persistPaymentReceiptPdfToStorage,
  persistPrescriptionPdfToStorage,
} from './pdfGenerator';

export interface RouteCtx {
  userId: string;
  clinicId: string;
  roles: string[];
  isSuperuser: boolean;
}

async function callEdgeFunction(
  client: SupabaseClient,
  fnName: string,
  payload: Record<string, unknown>,
) {
  const { data: sess } = await client.auth.getSession();
  const accessToken = sess?.session?.access_token;
  if (!accessToken) throw new Error('Authentication session expired. Please sign in again.');

  const resp = await fetch(getFunctionUrl(fnName), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || data?.message || `Edge Function ${fnName} returned ${resp.status}`);
  }
  return data;
}

export async function ensurePrescriptionPdfStored(
  client: SupabaseClient,
  clinicId: string,
  prescriptionId: string,
): Promise<{ storagePath: string } | null> {
  const [{ data: rx }, { data: clinic }] = await Promise.all([
    client
      .from('prescriptions')
      .select(
        '*, patients(id, patient_id, full_name, age, gender), doctors(full_name, qualification, registration_number, signature_image_url), prescription_items(*), encounters(follow_up_date)',
      )
      .eq('clinic_id', clinicId)
      .eq('id', prescriptionId)
      .maybeSingle(),
    client
      .from('clinics')
      .select('name, address, phone, email, logo_url, clinic_settings(prescription_footer, default_prescription_language, print_format)')
      .eq('id', clinicId)
      .maybeSingle(),
  ]);
  if (!rx) return null;

  const settingsObj = Array.isArray((clinic as any)?.clinic_settings)
    ? (clinic as any).clinic_settings[0]
    : (clinic as any)?.clinic_settings;
  const footer = rx.custom_footer || settingsObj?.prescription_footer;
  const followUpDate = Array.isArray((rx as any).encounters)
    ? (rx as any).encounters[0]?.follow_up_date
    : (rx as any).encounters?.follow_up_date;

  const [logoDataUrl, sigDataUrl] = await Promise.all([
    imageUrlToDataUrl((clinic as any)?.logo_url),
    imageUrlToDataUrl((rx as any)?.doctors?.signature_image_url),
  ]);

  const input = {
    id: rx.id,
    prescription_number: rx.prescription_number,
    prescription_date: rx.prescription_date,
    patient_id: rx.patient_id,
    patient_name: (rx as any).patients?.full_name || 'Patient',
    patient_code: (rx as any).patients?.patient_id,
    patient_age: (rx as any).patients?.age,
    patient_gender: (rx as any).patients?.gender,
    doctor_name: (rx as any).doctors?.full_name || 'Consulting Dermatologist',
    doctor_qualification: (rx as any).doctors?.qualification,
    doctor_registration: (rx as any).doctors?.registration_number,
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
    items: (rx as any).prescription_items || [],
    clinic_name: clinic?.name,
    clinic_address: clinic?.address,
    clinic_phone: clinic?.phone,
    clinic_email: clinic?.email,
    clinic_logo_data_url: logoDataUrl,
    doctor_signature_data_url: sigDataUrl,
    footer,
  };

  // Validate PDF builds cleanly before uploading
  void buildPrescriptionPdfBlob(input);
  const stored = await persistPrescriptionPdfToStorage(input);
  await client
    .from('prescriptions')
    .update({ storage_bucket: 'cliniq-documents', storage_path: stored.storagePath })
    .eq('id', rx.id)
    .eq('clinic_id', clinicId);
  return { storagePath: stored.storagePath };
}

export async function ensurePaymentReceiptPdfStored(
  client: SupabaseClient,
  clinicId: string,
  paymentId: string,
): Promise<{ storagePath: string } | null> {
  const [{ data: pay }, { data: clinic }] = await Promise.all([
    client
      .from('payments')
      .select('*, patients(id, patient_id, full_name, phone), invoices(invoice_number, total_amount, amount_paid, balance_amount)')
      .eq('clinic_id', clinicId)
      .eq('id', paymentId)
      .maybeSingle(),
    client
      .from('clinics')
      .select('name, address, phone, tax_id, clinic_settings(invoice_footer)')
      .eq('id', clinicId)
      .maybeSingle(),
  ]);
  if (!pay) return null;

  const footer = Array.isArray((clinic as any)?.clinic_settings)
    ? (clinic as any).clinic_settings[0]?.invoice_footer
    : (clinic as any)?.clinic_settings?.invoice_footer;

  const input = {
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
  };

  void buildPaymentReceiptPdfBlob(input);
  const stored = await persistPaymentReceiptPdfToStorage(input);
  await client
    .from('payments')
    .update({ storage_bucket: 'cliniq-documents', storage_path: stored.storagePath })
    .eq('id', pay.id)
    .eq('clinic_id', clinicId);
  return { storagePath: stored.storagePath };
}

export async function handleExtendedSupabaseRoute(
  path: string,
  method: string,
  bodyObj: Record<string, any>,
  query: URLSearchParams,
  ctx: RouteCtx,
): Promise<any | undefined> {
  const client = requireSupabase();

  // ---------------- CENTRAL AUTOMATION ENGINE & CONFIGURATION ----------------
  if (path === '/automation/overview' && method === 'GET') {
    const [{ data: rules }, { data: jobs }, { data: events }, { data: settings }] = await Promise.all([
      client.from('automation_rules').select('*').eq('clinic_id', ctx.clinicId).eq('is_deleted', false),
      client
        .from('automation_jobs')
        .select('id, status, category:rule_key, action_type, channel, created_at')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false })
        .limit(500),
      client
        .from('automation_events')
        .select('id, event_type, status, created_at')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false })
        .limit(200),
      client
        .from('clinic_settings')
        .select('timezone, auto_share_prescription_whatsapp, auto_share_receipt_whatsapp, auto_send_checkin_link, feedback_delay_minutes, daily_report_time, owner_report_phone, payment_overdue_days')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .maybeSingle(),
    ]);
    const ruleList = rules || [];
    const jobList = jobs || [];
    return {
      rules_total: ruleList.length,
      rules_enabled: ruleList.filter((r: any) => r.is_enabled).length,
      events_recent: (events || []).length,
      jobs_pending: jobList.filter((j: any) => j.status === 'PENDING' || j.status === 'PROCESSING').length,
      jobs_completed: jobList.filter((j: any) => ['COMPLETED', 'SENT', 'DELIVERED', 'READ'].includes(j.status)).length,
      jobs_failed: jobList.filter((j: any) => j.status === 'FAILED' || j.status === 'DEAD_LETTER').length,
      jobs_skipped: jobList.filter((j: any) => j.status === 'SKIPPED' || j.status === 'CANCELLED').length,
      settings: settings || {},
    };
  }

  if (path === '/automation/rules' && method === 'GET') {
    const { data, error } = await client
      .from('automation_rules')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('category', { ascending: true })
      .order('title', { ascending: true });
    if (error) throw new Error(error.message);
    return data || [];
  }

  const ruleMatch = path.match(/^\/automation\/rules\/([0-9a-f-]+)$/i);
  if (ruleMatch && (method === 'PUT' || method === 'PATCH')) {
    const allowed: Record<string, unknown> = {
      is_enabled: bodyObj.is_enabled,
      delay_minutes: bodyObj.delay_minutes !== undefined ? Number(bodyObj.delay_minutes) : undefined,
      offset_hours: bodyObj.offset_hours !== undefined ? (bodyObj.offset_hours === null ? null : Number(bodyObj.offset_hours)) : undefined,
      schedule_time: bodyObj.schedule_time,
      template_name: bodyObj.template_name,
      requires_consent: bodyObj.requires_consent,
      requires_whatsapp: bodyObj.requires_whatsapp,
      conditions_json: bodyObj.conditions_json,
      max_retries: bodyObj.max_retries !== undefined ? Number(bodyObj.max_retries) : undefined,
    };
    Object.keys(allowed).forEach((k) => allowed[k] === undefined && delete allowed[k]);
    const { data, error } = await client
      .from('automation_rules')
      .update(allowed)
      .eq('clinic_id', ctx.clinicId)
      .eq('id', ruleMatch[1])
      .select('*')
      .single();
    if (error) throw new Error(error.message);

    // Sync WhatsApp config quick flags when 24h / 2h / follow-up rule toggles change
    if (data?.rule_key === 'appointment.reminder.24h' && bodyObj.is_enabled !== undefined) {
      await client.from('whatsapp_ai_configs').update({ reminder_24h_enabled: Boolean(bodyObj.is_enabled) }).eq('clinic_id', ctx.clinicId);
    } else if (data?.rule_key === 'appointment.reminder.2h' && bodyObj.is_enabled !== undefined) {
      await client.from('whatsapp_ai_configs').update({ reminder_2h_enabled: Boolean(bodyObj.is_enabled) }).eq('clinic_id', ctx.clinicId);
    } else if (data?.rule_key === 'followup.due.whatsapp_reminder' && bodyObj.is_enabled !== undefined) {
      await client.from('whatsapp_ai_configs').update({ followup_reminder_enabled: Boolean(bodyObj.is_enabled) }).eq('clinic_id', ctx.clinicId);
    }
    return data;
  }

  if (path === '/automation/jobs' && method === 'GET') {
    const limit = Math.min(Number(query.get('limit') || 100), 300);
    const st = query.get('status');
    let req = client
      .from('automation_jobs')
      .select('*, patients(full_name, patient_id, phone)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (st && st !== 'ALL') req = req.eq('status', st);
    const { data, error } = await req;
    if (error) throw new Error(error.message);
    return (data || []).map((j: any) => ({
      ...j,
      patient_name: j.patients?.full_name || j.payload?.patient_name || null,
      patient_code: j.patients?.patient_id || null,
    }));
  }

  if (path === '/automation/events' && method === 'GET') {
    const limit = Math.min(Number(query.get('limit') || 100), 250);
    const { data, error } = await client
      .from('automation_events')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return data || [];
  }

  if (path === '/automation/alerts' && method === 'GET') {
    const { data, error } = await client
      .from('automation_jobs')
      .select('id, rule_key, event_type, entity_type, entity_id, patient_id, execution_result, payload, created_at, completed_at')
      .eq('clinic_id', ctx.clinicId)
      .eq('action_type', 'STAFF_ALERT')
      .eq('status', 'COMPLETED')
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(40);
    if (error) throw new Error(error.message);
    return data || [];
  }

  const jobRetryMatch = path.match(/^\/automation\/jobs\/([0-9a-f-]+)\/retry$/i);
  if (jobRetryMatch && method === 'POST') {
    const { data, error } = await client.rpc('retry_automation_job', { p_job_id: jobRetryMatch[1] });
    if (error) throw new Error(error.message);
    await callEdgeFunction(client, 'reminder-worker', {
      action: 'process_due',
      app_base_url: typeof window !== 'undefined' ? resolvePublicAppOrigin(window.location.origin) : undefined,
    }).catch(() => null);
    return data;
  }

  if (path === '/automation/worker/run' && method === 'POST') {
    return await callEdgeFunction(client, 'reminder-worker', {
      action: 'process_due',
      app_base_url: typeof window !== 'undefined' ? resolvePublicAppOrigin(window.location.origin) : undefined,
    });
  }

  // ---------------- DIGITAL CHECK-IN TOKEN ----------------
  const checkinTokMatch = path.match(/^\/appointments\/([0-9a-f-]+)\/checkin-token$/i);
  if (checkinTokMatch && (method === 'POST' || method === 'GET')) {
    const { data, error } = await client.rpc('create_appointment_checkin_token', {
      p_appointment_id: checkinTokMatch[1],
    });
    if (error) throw new Error(error.message);
    const origin = typeof window !== 'undefined' ? resolvePublicAppOrigin(window.location.origin) : '';
    return {
      ...data,
      checkin_url: data?.public_token ? `${origin}/checkin/${data.public_token}` : '',
    };
  }

  // ---------------- PAYMENT RECEIPT WHATSAPP ----------------
  const sendReceiptMatch = path.match(/^\/billing\/payments\/([0-9a-f-]+)\/whatsapp-receipt$/i);
  if (sendReceiptMatch && method === 'POST') {
    await ensurePaymentReceiptPdfStored(client, ctx.clinicId, sendReceiptMatch[1]);
    return await callEdgeFunction(client, 'whatsapp-send', {
      action: 'send_receipt',
      payment_id: sendReceiptMatch[1],
    });
  }

  // ---------------- PATIENT FEEDBACK ----------------
  if (path === '/feedback' && method === 'GET') {
    const { data, error } = await client
      .from('patient_feedback')
      .select('*, patients(full_name, patient_id, phone), doctors(full_name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(150);
    if (error) throw new Error(error.message);
    return (data || []).map((f: any) => ({
      ...f,
      patient_name: f.patients?.full_name || 'Patient',
      patient_code: f.patients?.patient_id || '',
      patient_phone: f.patients?.phone || '',
      doctor_name: f.doctors?.full_name || 'Clinic Doctor',
    }));
  }

  const fbAckMatch = path.match(/^\/feedback\/([0-9a-f-]+)\/acknowledge$/i);
  if (fbAckMatch && method === 'POST') {
    const { data, error } = await client
      .from('patient_feedback')
      .update({
        status: 'ACKNOWLEDGED',
        is_negative_alert: false,
        acknowledged_by: ctx.userId,
        acknowledged_at: new Date().toISOString(),
        staff_resolution_notes: bodyObj.notes || null,
        ...(bodyObj.published_approved !== undefined ? { published_approved: Boolean(bodyObj.published_approved) } : {}),
      })
      .eq('clinic_id', ctx.clinicId)
      .eq('id', fbAckMatch[1])
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  // ---------------- INVENTORY LEDGER & PURCHASE ORDERS ----------------
  if (path === '/inventory/transactions' && method === 'GET') {
    const { data, error } = await client
      .from('inventory_transactions')
      .select('*, medicines(name), inventory_batches(batch_number)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(150);
    if (error) throw new Error(error.message);
    return (data || []).map((t: any) => ({
      ...t,
      medicine_name: t.medicines?.name || 'Medicine',
      batch_number: t.inventory_batches?.batch_number || '-',
    }));
  }

  if (path === '/inventory/adjust' && method === 'POST') {
    const { data, error } = await client.rpc('adjust_inventory_batch_atomic', { p_payload: bodyObj });
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/inventory/purchase-orders' && method === 'GET') {
    const { data, error } = await client
      .from('purchase_orders')
      .select('*, suppliers(name), purchase_order_items(*)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(80);
    if (error) throw new Error(error.message);
    return (data || []).map((po: any) => ({
      ...po,
      supplier_name: po.suppliers?.name || 'Default Supplier',
      items: po.purchase_order_items || [],
    }));
  }

  if (path === '/inventory/purchase-orders' && method === 'POST') {
    const { data, error } = await client.rpc('create_purchase_order_atomic', { p_payload: bodyObj });
    if (error) throw new Error(error.message);
    return data;
  }

  const poMatch = path.match(/^\/inventory\/purchase-orders\/([0-9a-f-]+)$/i);
  if (poMatch && (method === 'PUT' || method === 'PATCH')) {
    const nextStatus = String(bodyObj.status || 'APPROVED').toUpperCase();
    const { data, error } = await client
      .from('purchase_orders')
      .update({
        status: nextStatus,
        ...(nextStatus === 'APPROVED' ? { approved_by: ctx.userId, approved_at: new Date().toISOString() } : {}),
        ...(bodyObj.notes !== undefined ? { notes: bodyObj.notes } : {}),
      })
      .eq('clinic_id', ctx.clinicId)
      .eq('id', poMatch[1])
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  // ---------------- DAILY OWNER REPORTS & CLINIC STAFF ----------------
  if (path === '/reports/owner-daily' && method === 'GET') {
    const targetDate = query.get('date') || null;
    const { data, error } = await client.rpc('get_or_generate_daily_owner_report', { p_date: targetDate });
    if (error) throw new Error(error.message);
    return data;
  }

  if (path === '/reports/owner-daily/history' && method === 'GET') {
    const { data, error } = await client
      .from('daily_owner_reports')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('report_date', { ascending: false })
      .limit(30);
    if (error) throw new Error(error.message);
    return data || [];
  }

  if (path === '/clinic/staff' && method === 'GET') {
    const { data, error } = await client.rpc('list_clinic_staff_profiles');
    if (error) {
      const { data: users } = await client
        .from('users')
        .select('id, full_name, email')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_active', true)
        .eq('is_deleted', false);
      return users || [];
    }
    return data || [];
  }

  return undefined;
}
