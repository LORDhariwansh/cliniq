import type { SupabaseClient } from '@supabase/supabase-js';
import { getFunctionUrl, SUPABASE_ANON_KEY } from './supabase';

async function callStaffAdminEdge(
  client: SupabaseClient,
  method: 'GET' | 'POST' | 'PATCH',
  payload?: Record<string, unknown>,
) {
  const { data: sess } = await client.auth.getSession();
  const accessToken = sess?.session?.access_token;
  if (!accessToken) throw new Error('Authentication session expired. Please sign in again.');

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  if (SUPABASE_ANON_KEY) {
    headers.apikey = SUPABASE_ANON_KEY;
  }
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
  }

  const resp = await fetch(getFunctionUrl('staff-admin'), {
    method,
    headers,
    ...(method !== 'GET' ? { body: JSON.stringify(payload || {}) } : {}),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || data?.message || `staff-admin Edge Function returned ${resp.status}`);
  }
  return data;
}

export interface Phase5RouteCtx {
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

function wrapPhase5Error(error: any): Error {
  if (isMissingSchemaObject(error)) {
    return new Error(
      'Phase 5 schema migration (202612180026_cliniq_phase5_branches_loyalty_staff_audit_analytics.sql) must be applied to your Supabase database before saving.'
    );
  }
  return new Error(error?.message || 'Phase 5 operation failed');
}

export async function routeSupabasePhase5Request(
  client: SupabaseClient,
  path: string,
  method: string,
  query: URLSearchParams,
  bodyObj: any,
  getMyContext: () => Promise<Phase5RouteCtx>,
): Promise<{ handled: boolean; data?: any }> {
  // ---------------- MULTI-BRANCH MANAGEMENT (#16) ----------------
  if (path === '/branches' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('branches')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('is_headquarters', { ascending: false })
      .order('name', { ascending: true });
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return { handled: true, data: data || [] };
  }

  if (path === '/branches' && method === 'POST') {
    const { data, error } = await client.rpc('upsert_branch_atomic', { p_payload: bodyObj });
    if (error) throw wrapPhase5Error(error);
    return { handled: true, data };
  }

  const branchMatch = path.match(/^\/branches\/([0-9a-f-]+)$/i);
  if (branchMatch && (method === 'PUT' || method === 'PATCH')) {
    const { data, error } = await client.rpc('upsert_branch_atomic', {
      p_payload: { ...bodyObj, id: branchMatch[1] },
    });
    if (error) throw wrapPhase5Error(error);
    return { handled: true, data };
  }

  if (path === '/branches/staff' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('branch_staff')
      .select('*, branches(name, code), users(full_name, email)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false);
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return {
      handled: true,
      data: (data || []).map((r: any) => ({
        ...r,
        branch_name: r.branches?.name || 'Branch',
        branch_code: r.branches?.code || '',
        staff_name: r.users?.full_name || 'Staff',
        staff_email: r.users?.email || '',
      })),
    };
  }

  if (path === '/branches/assign' && method === 'POST') {
    const { data, error } = await client.rpc('assign_branch_staff_atomic', { p_payload: bodyObj });
    if (error) throw wrapPhase5Error(error);
    return { handled: true, data };
  }

  if (path === '/branches/consolidated-report' && method === 'GET') {
    const startDate = query.get('start_date') || null;
    const endDate = query.get('end_date') || null;
    const { data, error } = await client.rpc('get_consolidated_branch_report', {
      p_start_date: startDate,
      p_end_date: endDate,
    });
    if (error) {
      if (isMissingSchemaObject(error)) {
        return { handled: true, data: { start_date: startDate, end_date: endDate, branches: [] } };
      }
      throw new Error(error.message);
    }
    return { handled: true, data };
  }

  // ---------------- PATIENT LOYALTY & MEMBERSHIPS (#17) ----------------
  if (path === '/loyalty/plans' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('membership_plans')
      .select('*')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('price', { ascending: true });
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return { handled: true, data: data || [] };
  }

  if (path === '/loyalty/plans' && method === 'POST') {
    const { data, error } = await client.rpc('upsert_membership_plan_atomic', { p_payload: bodyObj });
    if (error) throw wrapPhase5Error(error);
    return { handled: true, data };
  }

  const planMatch = path.match(/^\/loyalty\/plans\/([0-9a-f-]+)$/i);
  if (planMatch && (method === 'PUT' || method === 'PATCH')) {
    const { data, error } = await client.rpc('upsert_membership_plan_atomic', {
      p_payload: { ...bodyObj, id: planMatch[1] },
    });
    if (error) throw wrapPhase5Error(error);
    return { handled: true, data };
  }

  if (path === '/loyalty/memberships' && method === 'GET') {
    const ctx = await getMyContext();
    const patientId = query.get('patient_id');
    let req = client
      .from('patient_memberships')
      .select('*, patients(full_name, patient_id, phone), membership_plans(name, code, tier, consultation_discount_pct, procedure_discount_pct, pharmacy_discount_pct)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(150);
    if (patientId) req = req.eq('patient_id', patientId);
    const { data, error } = await req;
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return {
      handled: true,
      data: (data || []).map((m: any) => ({
        ...m,
        patient_name: m.patients?.full_name || 'Patient',
        patient_code: m.patients?.patient_id || '',
        patient_phone: m.patients?.phone || '',
        plan_name: m.membership_plans?.name || 'Membership',
        plan_tier: m.membership_plans?.tier || 'SILVER',
        consultation_discount_pct: m.membership_plans?.consultation_discount_pct ?? 0,
        procedure_discount_pct: m.membership_plans?.procedure_discount_pct ?? 0,
        pharmacy_discount_pct: m.membership_plans?.pharmacy_discount_pct ?? 0,
      })),
    };
  }

  if (path === '/loyalty/enroll' && method === 'POST') {
    const { data, error } = await client.rpc('enroll_patient_membership_atomic', { p_payload: bodyObj });
    if (error) throw wrapPhase5Error(error);
    return { handled: true, data };
  }

  if (path === '/loyalty/points' && method === 'POST') {
    const { data, error } = await client.rpc('record_loyalty_points_atomic', { p_payload: bodyObj });
    if (error) throw wrapPhase5Error(error);
    return { handled: true, data };
  }

  if (path === '/loyalty/transactions' && method === 'GET') {
    const ctx = await getMyContext();
    const patientId = query.get('patient_id');
    let req = client
      .from('loyalty_transactions')
      .select('*, patients(full_name, patient_id), patient_memberships(membership_number)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(200);
    if (patientId) req = req.eq('patient_id', patientId);
    const { data, error } = await req;
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return {
      handled: true,
      data: (data || []).map((t: any) => ({
        ...t,
        patient_name: t.patients?.full_name || 'Patient',
        patient_code: t.patients?.patient_id || '',
        membership_number: t.patient_memberships?.membership_number || '-',
      })),
    };
  }

  // ---------------- DOCTOR PERFORMANCE ANALYTICS (#14) ----------------
  if (path === '/reports/doctor-performance' && method === 'GET') {
    const startDate = query.get('start_date') || null;
    const endDate = query.get('end_date') || null;
    const branchId = query.get('branch_id') || null;
    const { data, error } = await client.rpc('get_doctor_performance_analytics', {
      p_start_date: startDate,
      p_end_date: endDate,
      p_branch_id: branchId,
    });
    if (!error && data) {
      return { handled: true, data };
    }
    if (error && !isMissingSchemaObject(error)) {
      throw new Error(error.message);
    }

    // Graceful pre-0026 fallback
    const ctx = await getMyContext();
    const today = new Date().toLocaleDateString('en-CA');
    const effStart = startDate || `${today.slice(0, 8)}01`;
    const effEnd = endDate || today;
    const [{ data: docs }, { data: appts }, { data: invs }, { data: fb }] = await Promise.all([
      client.from('doctors').select('id, full_name, specialization, department, appointment_duration').eq('clinic_id', ctx.clinicId).eq('is_deleted', false),
      client.from('appointments').select('doctor_id, patient_id, status, appointment_type, appointment_date').eq('clinic_id', ctx.clinicId).eq('is_deleted', false).gte('appointment_date', effStart).lte('appointment_date', effEnd),
      client.from('invoices').select('doctor_id, total_amount, amount_paid, invoice_date').eq('clinic_id', ctx.clinicId).eq('is_deleted', false).gte('invoice_date', effStart).lte('invoice_date', effEnd),
      client.from('patient_feedback').select('doctor_id, rating').eq('clinic_id', ctx.clinicId).eq('is_deleted', false),
    ]);

    const rows = (docs || []).map((d: any) => {
      const dAppts = (appts || []).filter((a: any) => a.doctor_id === d.id);
      const dInvs = (invs || []).filter((i: any) => i.doctor_id === d.id);
      const dFb = (fb || []).filter((f: any) => f.doctor_id === d.id && f.rating != null);
      return {
        doctor_id: d.id,
        full_name: d.full_name,
        specialization: d.specialization,
        department: d.department,
        total_appointments: dAppts.length,
        completed_appointments: dAppts.filter((a: any) => a.status === 'COMPLETED').length,
        no_show_appointments: dAppts.filter((a: any) => a.status === 'NO_SHOW').length,
        consultations_count: dAppts.filter((a: any) => a.status === 'COMPLETED').length,
        billed_revenue: dInvs.reduce((s: number, i: any) => s + Number(i.total_amount || 0), 0),
        collected_revenue: dInvs.reduce((s: number, i: any) => s + Number(i.amount_paid || 0), 0),
        prev_billed_revenue: 0,
        unique_patients: new Set(dAppts.map((a: any) => a.patient_id)).size,
        repeat_patients: 0,
        avg_consult_minutes: d.appointment_duration || 15,
        followups_advised: 0,
        followups_completed: dAppts.filter((a: any) => a.appointment_type === 'FOLLOW_UP' && a.status === 'COMPLETED').length,
        avg_rating: dFb.length > 0 ? Number((dFb.reduce((s: number, f: any) => s + Number(f.rating || 0), 0) / dFb.length).toFixed(2)) : null,
        feedback_count: dFb.length,
      };
    });
    return {
      handled: true,
      data: { start_date: effStart, end_date: effEnd, doctors: rows, fallback_mode: true },
    };
  }

  // ---------------- STAFF, ROLES & AUDIT LOG VIEWER (#23, #24) ----------------
  if (path === '/governance/staff' && method === 'GET') {
    const res = await callStaffAdminEdge(client, 'GET');
    const staff = (res?.staff || []).map((u: any) => ({
      ...u,
      roles: Array.isArray(u.user_roles)
        ? u.user_roles.map((ur: any) => ur?.roles?.name).filter(Boolean)
        : [],
    }));
    return { handled: true, data: staff };
  }

  if (path === '/governance/staff' && method === 'POST') {
    return { handled: true, data: await callStaffAdminEdge(client, 'POST', bodyObj || {}) };
  }

  if (path === '/governance/staff' && (method === 'PATCH' || method === 'PUT')) {
    return { handled: true, data: await callStaffAdminEdge(client, 'PATCH', bodyObj || {}) };
  }

  if (path === '/governance/roles' && method === 'GET') {
    const { data, error } = await client.rpc('get_clinic_roles_and_permissions');
    if (!error && data) return { handled: true, data };
    if (error && !isMissingSchemaObject(error)) throw new Error(error.message);

    const ctx = await getMyContext();
    const [{ data: roles }, { data: perms }] = await Promise.all([
      client.from('roles').select('id, name, description').eq('clinic_id', ctx.clinicId).eq('is_deleted', false),
      client.from('permissions').select('id, code, name, category, description').eq('is_deleted', false),
    ]);
    return {
      handled: true,
      data: {
        roles: (roles || []).map((r: any) => ({ ...r, permission_codes: [], user_count: 0 })),
        permissions: perms || [],
      },
    };
  }

  if (path === '/governance/roles' && (method === 'POST' || method === 'PUT')) {
    const { data, error } = await client.rpc('upsert_custom_role_permissions_atomic', { p_payload: bodyObj });
    if (error) throw wrapPhase5Error(error);
    return { handled: true, data };
  }

  if (path === '/governance/login-history' && method === 'GET') {
    const ctx = await getMyContext();
    const [{ data: sessRows }, { data: loginAudits }] = await Promise.all([
      client
        .from('login_sessions')
        .select('*, users!inner(id, full_name, email, clinic_id)')
        .eq('users.clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false })
        .limit(80),
      client
        .from('audit_logs')
        .select('id, user_id, action, details, ip_address, created_at, users(full_name, email)')
        .eq('clinic_id', ctx.clinicId)
        .in('action', ['LOGIN', 'LOGOUT'])
        .order('created_at', { ascending: false })
        .limit(100),
    ]);
    return {
      handled: true,
      data: {
        sessions: (sessRows || []).map((s: any) => ({
          ...s,
          full_name: s.users?.full_name || 'Staff',
          email: s.users?.email || '',
        })),
        auth_events: (loginAudits || []).map((a: any) => ({
          ...a,
          full_name: a.users?.full_name || 'Staff',
          email: a.users?.email || '',
        })),
      },
    };
  }

  if (path === '/governance/audit-logs' && method === 'GET') {
    const filters = {
      action: query.get('action') || undefined,
      entity_type: query.get('entity_type') || undefined,
      user_id: query.get('user_id') || undefined,
      start_date: query.get('start_date') || undefined,
      end_date: query.get('end_date') || undefined,
      q: query.get('q') || undefined,
      limit: query.get('limit') ? Number(query.get('limit')) : 200,
    };
    const { data, error } = await client.rpc('get_clinic_audit_logs', { p_filters: filters });
    if (!error && data) return { handled: true, data };
    if (error && !isMissingSchemaObject(error)) throw new Error(error.message);

    // Pre-0026 fallback
    const ctx = await getMyContext();
    const { data: logs, error: lErr } = await client
      .from('audit_logs')
      .select('*, users(full_name, email)')
      .eq('clinic_id', ctx.clinicId)
      .order('created_at', { ascending: false })
      .limit(150);
    if (lErr) throw new Error(lErr.message);
    return {
      handled: true,
      data: (logs || []).map((l: any) => ({
        ...l,
        actor_name: l.users?.full_name || 'Staff',
        actor_email: l.users?.email || '',
      })),
    };
  }

  if (path === '/governance/audit-access' && method === 'POST') {
    const { error } = await client.rpc('log_patient_access_event', {
      p_patient_id: bodyObj.patient_id,
      p_access_type: bodyObj.access_type || 'VIEW_CHART',
      p_details: bodyObj.details || null,
    });
    if (error && !isMissingSchemaObject(error)) {
      // Fallback insert if RPC absent
      const ctx = await getMyContext();
      await client.from('audit_logs').insert({
        clinic_id: ctx.clinicId,
        user_id: ctx.userId,
        action: String(bodyObj.access_type || 'VIEW_CHART').toUpperCase(),
        entity_type: 'PatientRecord',
        entity_id: String(bodyObj.patient_id || ''),
        details: bodyObj.details || 'Staff accessed patient record',
      });
    }
    return { handled: true, data: { logged: true } };
  }

  return { handled: false };
}
