import type { SupabaseClient } from '@supabase/supabase-js';
import { computeSupplierBalance } from './gstCalculator';
import {
  generateAndOpenCreditNotePdf,
  generateAndOpenPharmacyBillPdf,
} from './pdfGenerator';

export interface Phase3RouteCtx {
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
    msg.includes('could not find the function') ||
    msg.includes('could not find the column')
  );
}

function wrapPhase3Error(error: any): Error {
  if (isMissingSchemaObject(error)) {
    return new Error(
      'Phase 3 schema migration (202612180024_cliniq_phase3_pharmacy_gst_suppliers_finance.sql) must be applied to your Supabase database before saving this record.'
    );
  }
  return new Error(error?.message || 'Phase 3 operation failed');
}

export async function routeOpenPhase3File(
  client: SupabaseClient,
  path: string,
  getMyContext: () => Promise<Phase3RouteCtx>,
): Promise<boolean> {
  // 1. Pharmacy Tax Bill PDF
  const salePdfMatch = path.match(/^\/pharmacy\/sales\/([0-9a-f-]+)\/pdf$/i);
  if (salePdfMatch) {
    const ctx = await getMyContext();
    const [{ data: sale, error: sErr }, { data: clinic }] = await Promise.all([
      client
        .from('pharmacy_sales')
        .select('*, patients(patient_id, full_name, phone), pharmacy_sale_items(*)')
        .eq('clinic_id', ctx.clinicId)
        .eq('id', salePdfMatch[1])
        .single(),
      client
        .from('clinics')
        .select('name, address, phone, tax_id, state')
        .eq('id', ctx.clinicId)
        .single(),
    ]);
    if (sErr || !sale) throw new Error(sErr?.message || 'Pharmacy sale not found');
    await generateAndOpenPharmacyBillPdf({
      id: sale.id,
      sale_number: sale.sale_number,
      sale_date: sale.sale_date,
      patient_id: sale.patient_id,
      patient_name: sale.patients?.full_name || sale.patient_name_walkin || 'Walk-in Patient',
      patient_code: sale.patients?.patient_id || 'WALK-IN',
      patient_phone: sale.patients?.phone || sale.patient_phone_walkin || '-',
      payment_method: sale.payment_method || 'Cash',
      supply_type: sale.supply_type || 'INTRA_STATE',
      subtotal: Number(sale.subtotal || 0),
      discount_amount: Number(sale.discount_amount || 0),
      tax_amount: Number(sale.tax_amount || 0),
      cgst_amount: Number(sale.cgst_amount || 0),
      sgst_amount: Number(sale.sgst_amount || 0),
      igst_amount: Number(sale.igst_amount || 0),
      total_amount: Number(sale.total_amount || 0),
      status: sale.status,
      items: sale.pharmacy_sale_items || [],
      clinic_name: clinic?.name,
      clinic_address: [clinic?.address, clinic?.state].filter(Boolean).join(', '),
      clinic_phone: clinic?.phone,
      clinic_tax_id: clinic?.tax_id,
    });
    return true;
  }

  // 2. GST Credit Note PDF
  const cnPdfMatch = path.match(/^\/billing\/credit-notes\/([0-9a-f-]+)\/pdf$/i);
  if (cnPdfMatch) {
    const ctx = await getMyContext();
    const [{ data: cn, error: cnErr }, { data: clinic }] = await Promise.all([
      client
        .from('credit_notes')
        .select('*, patients(patient_id, full_name), invoices(invoice_number)')
        .eq('clinic_id', ctx.clinicId)
        .eq('id', cnPdfMatch[1])
        .single(),
      client
        .from('clinics')
        .select('name, address, phone, tax_id')
        .eq('id', ctx.clinicId)
        .single(),
    ]);
    if (cnErr || !cn) throw new Error(cnErr?.message || 'Credit note not found');
    await generateAndOpenCreditNotePdf({
      credit_note_number: cn.credit_note_number,
      credit_date: cn.credit_date,
      invoice_number: cn.invoices?.invoice_number || '-',
      patient_name: cn.patients?.full_name || 'Patient',
      patient_code: cn.patients?.patient_id || '',
      reason: cn.reason,
      subtotal: Number(cn.subtotal || 0),
      cgst_amount: Number(cn.cgst_amount || 0),
      sgst_amount: Number(cn.sgst_amount || 0),
      igst_amount: Number(cn.igst_amount || 0),
      tax_amount: Number(cn.tax_amount || 0),
      total_amount: Number(cn.total_amount || 0),
      refund_mode: cn.refund_mode || 'UPI',
      status: cn.status || 'REFUNDED',
      clinic_name: clinic?.name,
      clinic_address: clinic?.address,
      clinic_phone: clinic?.phone,
      clinic_tax_id: clinic?.tax_id,
    });
    return true;
  }

  return false;
}

export async function routeSupabasePhase3Request(
  client: SupabaseClient,
  path: string,
  method: string,
  query: URLSearchParams,
  bodyObj: any,
  getMyContext: () => Promise<Phase3RouteCtx>,
): Promise<{ handled: boolean; data?: any }> {
  // ---------------- MEDICINE CATALOGUE CRUD (#6) ----------------
  if (path === '/inventory/medicines' && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client.rpc('upsert_medicine_atomic', { p_payload: bodyObj });
    if (error) {
      if (isMissingSchemaObject(error)) {
        // Fallback insert on existing base medicines columns pre-0024
        const { data: ins, error: iErr } = await client
          .from('medicines')
          .insert({
            clinic_id: ctx.clinicId,
            name: bodyObj.name,
            brand_name: bodyObj.brand_name || null,
            generic_name: bodyObj.generic_name || bodyObj.name,
            category: bodyObj.category || 'Dermatology',
            dosage_form: bodyObj.dosage_form || 'Tablet',
            strength: bodyObj.strength || null,
            hsn_code: bodyObj.hsn_code || '3004',
            gst_rate: Number(bodyObj.gst_rate ?? 12),
            reorder_level: Number(bodyObj.reorder_level ?? 10),
            is_active: bodyObj.is_active !== false,
          })
          .select('*')
          .single();
        if (iErr) throw new Error(iErr.message);
        return { handled: true, data: ins };
      }
      throw new Error(error.message);
    }
    return { handled: true, data };
  }

  const medMatch = path.match(/^\/inventory\/medicines\/([0-9a-f-]+)$/i);
  if (medMatch) {
    const ctx = await getMyContext();
    if (method === 'PUT' || method === 'PATCH') {
      const { data, error } = await client.rpc('upsert_medicine_atomic', {
        p_payload: { ...bodyObj, id: medMatch[1] },
      });
      if (error) {
        if (isMissingSchemaObject(error)) {
          const { data: upd, error: uErr } = await client
            .from('medicines')
            .update({
              name: bodyObj.name,
              brand_name: bodyObj.brand_name,
              generic_name: bodyObj.generic_name,
              category: bodyObj.category,
              dosage_form: bodyObj.dosage_form,
              strength: bodyObj.strength,
              hsn_code: bodyObj.hsn_code,
              gst_rate: bodyObj.gst_rate !== undefined ? Number(bodyObj.gst_rate) : undefined,
              reorder_level: bodyObj.reorder_level !== undefined ? Number(bodyObj.reorder_level) : undefined,
              updated_at: new Date().toISOString(),
            })
            .eq('id', medMatch[1])
            .eq('clinic_id', ctx.clinicId)
            .select('*')
            .single();
          if (uErr) throw new Error(uErr.message);
          return { handled: true, data: upd };
        }
        throw new Error(error.message);
      }
      return { handled: true, data };
    }
    if (method === 'DELETE') {
      const { error } = await client
        .from('medicines')
        .update({ is_deleted: true, is_active: false, updated_at: new Date().toISOString() })
        .eq('id', medMatch[1])
        .eq('clinic_id', ctx.clinicId);
      if (error) throw new Error(error.message);
      return { handled: true, data: { deleted: true } };
    }
  }

  // ---------------- SUPPLIER MANAGEMENT & LEDGER (#1) ----------------
  if (path === '/inventory/suppliers' && method === 'GET') {
    const ctx = await getMyContext();
    const [{ data: sups, error: sErr }, { data: txRows, error: txErr }, { data: pos }] = await Promise.all([
      client
        .from('suppliers')
        .select('*')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .order('name', { ascending: true }),
      client
        .from('supplier_transactions')
        .select('supplier_id, transaction_type, amount')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false),
      client
        .from('purchase_orders')
        .select('id, supplier_id, total_estimated_cost, status')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false),
    ]);
    if (sErr) throw new Error(sErr.message);
    const txBySup: Record<string, Array<{ transaction_type: string; amount: number }>> = {};
    if (!txErr && Array.isArray(txRows)) {
      txRows.forEach((t: any) => {
        if (!txBySup[t.supplier_id]) txBySup[t.supplier_id] = [];
        txBySup[t.supplier_id].push(t);
      });
    }
    const poBySup: Record<string, number> = {};
    (pos || []).forEach((p: any) => {
      if (p.supplier_id) poBySup[p.supplier_id] = (poBySup[p.supplier_id] || 0) + 1;
    });

    const enriched = (sups || []).map((s: any) => {
      const bal = computeSupplierBalance(Number(s.opening_balance || 0), txBySup[s.id] || []);
      return {
        ...s,
        po_count: poBySup[s.id] || 0,
        total_purchases: bal.totalPurchases,
        total_payments: bal.totalPayments,
        total_credits: bal.totalCredits,
        outstanding_payable: bal.payableBalance,
      };
    });
    return { handled: true, data: enriched };
  }

  if (path === '/inventory/suppliers' && method === 'POST') {
    const ctx = await getMyContext();
    const { data, error } = await client.rpc('upsert_supplier_atomic', { p_payload: bodyObj });
    if (error) {
      if (isMissingSchemaObject(error)) {
        const { data: ins, error: iErr } = await client
          .from('suppliers')
          .insert({
            clinic_id: ctx.clinicId,
            name: bodyObj.name,
            contact_person: bodyObj.contact_person || null,
            phone: bodyObj.phone,
            email: bodyObj.email || null,
            gstin: bodyObj.gstin ? String(bodyObj.gstin).toUpperCase() : null,
            address: bodyObj.address || null,
            city: bodyObj.city || null,
            state: bodyObj.state || null,
            is_active: true,
          })
          .select('*')
          .single();
        if (iErr) throw new Error(iErr.message);
        return { handled: true, data: ins };
      }
      throw new Error(error.message);
    }
    return { handled: true, data };
  }

  const supMatch = path.match(/^\/inventory\/suppliers\/([0-9a-f-]+)$/i);
  if (supMatch) {
    const ctx = await getMyContext();
    if (method === 'PUT' || method === 'PATCH') {
      const { data, error } = await client.rpc('upsert_supplier_atomic', {
        p_payload: { ...bodyObj, id: supMatch[1] },
      });
      if (error) throw wrapPhase3Error(error);
      return { handled: true, data };
    }
    if (method === 'DELETE') {
      const { error } = await client
        .from('suppliers')
        .update({ is_deleted: true, is_active: false, updated_at: new Date().toISOString() })
        .eq('id', supMatch[1])
        .eq('clinic_id', ctx.clinicId);
      if (error) throw new Error(error.message);
      return { handled: true, data: { deleted: true } };
    }
  }

  const supLedgerMatch = path.match(/^\/inventory\/suppliers\/([0-9a-f-]+)\/ledger$/i);
  if (supLedgerMatch && method === 'GET') {
    const ctx = await getMyContext();
    const [{ data: sup, error: sErr }, { data: txs, error: txErr }, { data: pos }] = await Promise.all([
      client
        .from('suppliers')
        .select('*')
        .eq('clinic_id', ctx.clinicId)
        .eq('id', supLedgerMatch[1])
        .single(),
      client
        .from('supplier_transactions')
        .select('*, purchase_orders(po_number)')
        .eq('clinic_id', ctx.clinicId)
        .eq('supplier_id', supLedgerMatch[1])
        .eq('is_deleted', false)
        .order('transaction_date', { ascending: false })
        .order('created_at', { ascending: false }),
      client
        .from('purchase_orders')
        .select('*, purchase_order_items(*)')
        .eq('clinic_id', ctx.clinicId)
        .eq('supplier_id', supLedgerMatch[1])
        .eq('is_deleted', false)
        .order('created_at', { ascending: false }),
    ]);
    if (sErr || !sup) throw new Error(sErr?.message || 'Supplier not found');
    const txList = txErr && isMissingSchemaObject(txErr) ? [] : txs || [];
    const summary = computeSupplierBalance(Number(sup.opening_balance || 0), txList);
    return {
      handled: true,
      data: {
        supplier: sup,
        summary,
        transactions: txList.map((t: any) => ({
          ...t,
          po_number: t.purchase_orders?.po_number || null,
        })),
        purchase_orders: pos || [],
      },
    };
  }

  const supTxMatch = path.match(/^\/inventory\/suppliers\/([0-9a-f-]+)\/transactions$/i);
  if (supTxMatch && method === 'POST') {
    const { data, error } = await client.rpc('record_supplier_transaction_atomic', {
      p_payload: { ...bodyObj, supplier_id: supTxMatch[1] },
    });
    if (error) throw wrapPhase3Error(error);
    return { handled: true, data };
  }

  // ---------------- PHARMACY POS DISPENSING & RETURNS (#5) ----------------
  if (path === '/pharmacy/pending-prescriptions' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('prescriptions')
      .select('*, patients(id, full_name, patient_id, phone), doctors(full_name), prescription_items(*)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(60);
    if (error) throw new Error(error.message);
    return {
      handled: true,
      data: (data || []).map((r: any) => ({
        ...r,
        patient_name: r.patients?.full_name || 'Patient',
        patient_code: r.patients?.patient_id || '',
        patient_phone: r.patients?.phone || '',
        doctor_name: r.doctors?.full_name || 'Clinic Doctor',
        items: r.prescription_items || [],
      })),
    };
  }

  if (path === '/pharmacy/sales' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('pharmacy_sales')
      .select('*, patients(patient_id, full_name, phone), prescriptions(prescription_number), pharmacy_sale_items(*)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return {
      handled: true,
      data: (data || []).map((s: any) => ({
        ...s,
        patient_name: s.patients?.full_name || s.patient_name_walkin || 'Walk-in Patient',
        patient_code: s.patients?.patient_id || 'WALK-IN',
        patient_phone: s.patients?.phone || s.patient_phone_walkin || '',
        prescription_number: s.prescriptions?.prescription_number || null,
        items: s.pharmacy_sale_items || [],
      })),
    };
  }

  if (path === '/pharmacy/sales' && method === 'POST') {
    const { data, error } = await client.rpc('dispense_pharmacy_sale_atomic', {
      p_payload: bodyObj,
    });
    if (error) throw wrapPhase3Error(error);
    return { handled: true, data };
  }

  if (path === '/pharmacy/returns' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('pharmacy_returns')
      .select('*, pharmacy_sales(sale_number), patients(full_name, patient_id)')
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
      data: (data || []).map((r: any) => ({
        ...r,
        sale_number: r.pharmacy_sales?.sale_number || '-',
        patient_name: r.patients?.full_name || 'Walk-in Patient',
        patient_code: r.patients?.patient_id || 'WALK-IN',
      })),
    };
  }

  if (path === '/pharmacy/returns' && method === 'POST') {
    const { data, error } = await client.rpc('return_pharmacy_sale_atomic', {
      p_payload: bodyObj,
    });
    if (error) throw wrapPhase3Error(error);
    return { handled: true, data };
  }

  // ---------------- GST CREDIT NOTES & REFUNDS (#7) ----------------
  if (path === '/billing/credit-notes' && method === 'GET') {
    const ctx = await getMyContext();
    const { data, error } = await client
      .from('credit_notes')
      .select('*, invoices(invoice_number), patients(full_name, patient_id)')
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
      data: (data || []).map((c: any) => ({
        ...c,
        invoice_number: c.invoices?.invoice_number || '-',
        patient_name: c.patients?.full_name || 'Patient',
        patient_code: c.patients?.patient_id || '',
      })),
    };
  }

  if (path === '/billing/credit-notes' && method === 'POST') {
    const { data, error } = await client.rpc('issue_credit_note_atomic', { p_payload: bodyObj });
    if (error) throw wrapPhase3Error(error);
    return { handled: true, data };
  }

  // ---------------- EXPENSES LEDGER & ADVANCED FINANCIAL REPORT (#15) ----------------
  if (path === '/finance/expenses' && method === 'GET') {
    const ctx = await getMyContext();
    const startDate = query.get('start_date');
    const endDate = query.get('end_date');
    let req = client
      .from('expenses')
      .select('*, suppliers(name)')
      .eq('clinic_id', ctx.clinicId)
      .eq('is_deleted', false)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200);
    if (startDate) req = req.gte('expense_date', startDate);
    if (endDate) req = req.lte('expense_date', endDate);
    const { data, error } = await req;
    if (error) {
      if (isMissingSchemaObject(error)) return { handled: true, data: [] };
      throw new Error(error.message);
    }
    return {
      handled: true,
      data: (data || []).map((e: any) => ({
        ...e,
        supplier_name: e.suppliers?.name || null,
      })),
    };
  }

  if (path === '/finance/expenses' && method === 'POST') {
    const ctx = await getMyContext();
    const expNo = `EXP-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
    const { data, error } = await client
      .from('expenses')
      .insert({
        clinic_id: ctx.clinicId,
        expense_number: expNo,
        expense_date: bodyObj.expense_date || new Date().toLocaleDateString('en-CA'),
        category: String(bodyObj.category || 'OTHER').toUpperCase(),
        vendor_name: String(bodyObj.vendor_name || 'Vendor').trim(),
        supplier_id: bodyObj.supplier_id || null,
        description: bodyObj.description || null,
        amount: Math.max(0, Number(bodyObj.amount || 0)),
        gst_amount: Math.max(0, Number(bodyObj.gst_amount || 0)),
        payment_method: bodyObj.payment_method || 'UPI',
        reference_number: bodyObj.reference_number || null,
        recorded_by: ctx.userId,
      })
      .select('*')
      .single();
    if (error) throw wrapPhase3Error(error);
    return { handled: true, data };
  }

  const expDelMatch = path.match(/^\/finance\/expenses\/([0-9a-f-]+)$/i);
  if (expDelMatch && method === 'DELETE') {
    const ctx = await getMyContext();
    const { error } = await client
      .from('expenses')
      .update({ is_deleted: true, updated_at: new Date().toISOString() })
      .eq('id', expDelMatch[1])
      .eq('clinic_id', ctx.clinicId);
    if (error) throw new Error(error.message);
    return { handled: true, data: { deleted: true } };
  }

  if (path === '/reports/financial' && method === 'GET') {
    const startDate = query.get('start_date') || null;
    const endDate = query.get('end_date') || null;
    const { data, error } = await client.rpc('get_advanced_financial_report', {
      p_start_date: startDate,
      p_end_date: endDate,
    });
    if (!error && data) {
      return { handled: true, data };
    }
    if (error && !isMissingSchemaObject(error)) {
      throw new Error(error.message);
    }

    // Graceful pre-0024 fallback from existing invoices, payments & doctors tables
    const ctx = await getMyContext();
    const today = new Date().toLocaleDateString('en-CA');
    const effStart = startDate || `${today.slice(0, 8)}01`;
    const effEnd = endDate || today;
    const [{ data: invs }, { data: pays }, { data: docs }, { data: psales }] = await Promise.all([
      client
        .from('invoices')
        .select('id, doctor_id, invoice_date, total_amount, tax_amount, discount_amount, amount_paid, balance_amount')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false),
      client
        .from('payments')
        .select('amount, payment_method, payment_date')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .gte('payment_date', effStart)
        .lte('payment_date', effEnd),
      client.from('doctors').select('id, full_name').eq('clinic_id', ctx.clinicId).eq('is_deleted', false),
      client
        .from('pharmacy_sales')
        .select('total_amount, tax_amount, payment_method, sale_date')
        .eq('clinic_id', ctx.clinicId)
        .eq('is_deleted', false)
        .gte('sale_date', effStart)
        .lte('sale_date', effEnd),
    ]);

    const periodInvs = (invs || []).filter((i: any) => i.invoice_date >= effStart && i.invoice_date <= effEnd);
    const invBilled = periodInvs.reduce((s: number, i: any) => s + Number(i.total_amount || 0), 0);
    const invTax = periodInvs.reduce((s: number, i: any) => s + Number(i.tax_amount || 0), 0);
    const invDisc = periodInvs.reduce((s: number, i: any) => s + Number(i.discount_amount || 0), 0);
    const pharmNet = (psales || []).reduce((s: number, p: any) => s + Number(p.total_amount || 0), 0);
    const pharmTax = (psales || []).reduce((s: number, p: any) => s + Number(p.tax_amount || 0), 0);
    const collected = (pays || []).reduce((s: number, p: any) => s + Number(p.amount || 0), 0);
    const outstanding = (invs || []).reduce((s: number, i: any) => s + Math.max(0, Number(i.balance_amount || 0)), 0);

    const modeMap: Record<string, { total: number; count: number }> = {};
    (pays || []).forEach((p: any) => {
      const m = p.payment_method || 'Cash';
      if (!modeMap[m]) modeMap[m] = { total: 0, count: 0 };
      modeMap[m].total += Number(p.amount || 0);
      modeMap[m].count += 1;
    });
    (psales || []).forEach((p: any) => {
      const m = p.payment_method || 'Cash';
      if (!modeMap[m]) modeMap[m] = { total: 0, count: 0 };
      modeMap[m].total += Number(p.total_amount || 0);
      modeMap[m].count += 1;
    });

    const docNames: Record<string, string> = {};
    (docs || []).forEach((d: any) => { docNames[d.id] = d.full_name; });
    const docRevMap: Record<string, { doctor_id: string; doctor_name: string; invoice_count: number; billed_total: number; collected_total: number; pending_total: number }> = {};
    periodInvs.forEach((i: any) => {
      const did = i.doctor_id || 'general';
      if (!docRevMap[did]) {
        docRevMap[did] = {
          doctor_id: did,
          doctor_name: docNames[did] || 'Clinic / General',
          invoice_count: 0,
          billed_total: 0,
          collected_total: 0,
          pending_total: 0,
        };
      }
      docRevMap[did].invoice_count += 1;
      docRevMap[did].billed_total += Number(i.total_amount || 0);
      docRevMap[did].collected_total += Number(i.amount_paid || 0);
      docRevMap[did].pending_total += Number(i.balance_amount || 0);
    });

    return {
      handled: true,
      data: {
        start_date: effStart,
        end_date: effEnd,
        fallback_mode: true,
        summary: {
          invoices_billed: invBilled,
          pharmacy_net_sales: pharmNet,
          total_gross_revenue: invBilled + pharmNet,
          payments_collected: collected,
          total_cash_inflow: collected + pharmNet,
          total_gst_collected: invTax + pharmTax,
          cgst_total: (invTax + pharmTax) / 2,
          sgst_total: (invTax + pharmTax) / 2,
          igst_total: 0,
          discounts_total: invDisc,
          credit_notes_total: 0,
          refunds_total: 0,
          expenses_total: 0,
          net_profit_accrual: invBilled + pharmNet,
          net_profit_cash: collected + pharmNet,
          outstanding_receivables: outstanding,
        },
        payment_modes: Object.entries(modeMap).map(([payment_method, v]) => ({ payment_method, ...v })),
        gst_breakdown: [],
        expenses_by_category: [],
        doctor_revenue: Object.values(docRevMap),
        aging_receivables: {
          current_0_30: outstanding,
          days_31_60: 0,
          days_60_plus: 0,
          open_invoices_count: (invs || []).filter((i: any) => Number(i.balance_amount || 0) > 0).length,
        },
        daily_series: [],
      },
    };
  }

  return { handled: false };
}
