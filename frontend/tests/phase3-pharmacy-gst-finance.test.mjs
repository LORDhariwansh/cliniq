import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildCsvContent,
  computeInvoiceGstTotals,
  computeLineGst,
  computeSupplierBalance,
  escapeCsvCell,
  splitGstAmount,
  validateGstin,
} from '../src/lib/gstCalculator.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..');

test('Phase 3 GST calculator handles Intra-State CGST+SGST, Inter-State IGST, inclusive MRP, and header discounts', () => {
  const splitIntra = splitGstAmount(10.01, 'INTRA_STATE');
  assert.equal(splitIntra.cgst + splitIntra.sgst, 10.01);
  assert.equal(splitIntra.igst, 0);

  const splitInter = splitGstAmount(180, 'INTER_STATE');
  assert.equal(splitInter.cgst, 0);
  assert.equal(splitInter.sgst, 0);
  assert.equal(splitInter.igst, 180);

  // Tax-inclusive ₹112 item at 12% GST -> taxable 100, tax 12
  const incLine = computeLineGst(
    { item_name: 'Azelaic Gel', hsn_code: '3004', quantity: 1, unit_price: 112, gst_rate: 12, tax_inclusive: true },
    'INTRA_STATE',
  );
  assert.equal(incLine.taxable_value, 100);
  assert.equal(incLine.tax_amount, 12);
  assert.equal(incLine.cgst_amount, 6);
  assert.equal(incLine.sgst_amount, 6);
  assert.equal(incLine.total_price, 112);

  // Multi-HSN invoice with header discount
  const inv = computeInvoiceGstTotals(
    [
      { item_name: 'Dermatology Consult', hsn_code: '999312', quantity: 1, unit_price: 1000, gst_rate: 0 },
      { item_name: 'Laser Toning Session', hsn_code: '999312', quantity: 1, unit_price: 2000, gst_rate: 18 },
      { item_name: 'Cleanser 100ml', hsn_code: '3004', quantity: 2, unit_price: 500, gst_rate: 12 },
    ],
    { supplyType: 'INTRA_STATE', headerDiscount: 400 },
  );
  assert.equal(inv.subtotal, 4000);
  assert.equal(inv.taxable_total, 3600);
  // Raw tax = 360 + 120 = 480; 3600/4000 = 0.9 -> 432
  assert.equal(inv.tax_amount, 432);
  assert.equal(inv.cgst_amount + inv.sgst_amount, inv.tax_amount);
  assert.equal(inv.total_amount, 4032);
  assert.equal(inv.slabs.length, 3);

  assert.equal(validateGstin('27ABCDE1234F1Z5'), true);
  assert.equal(validateGstin(''), true);
  assert.equal(validateGstin('INVALID123'), false);
});

test('Phase 3 supplier ledger balance and CSV exporter handle purchases, payments, credit notes, and escaping', () => {
  const summary = computeSupplierBalance(1500, [
    { transaction_type: 'PURCHASE', amount: 12500.5 },
    { transaction_type: 'PAYMENT', amount: 8000 },
    { transaction_type: 'CREDIT_NOTE', amount: 500.25 },
  ]);
  assert.equal(summary.totalPurchases, 14000.5);
  assert.equal(summary.totalPayments, 8000);
  assert.equal(summary.totalCredits, 500.25);
  assert.equal(summary.payableBalance, 5500.25);

  assert.equal(escapeCsvCell('Alpha, "Med"'), '"Alpha, ""Med"""');
  const csv = buildCsvContent(['Vendor', 'Amount'], [['Cipla, Ltd', '₹12,500']]);
  assert.ok(csv.startsWith('\uFEFFVendor,Amount\r\n"Cipla, Ltd","₹12,500"'));
});

test('Migration 0024 defines Phase 3 tables, RLS policies, atomic RPCs, expired-stock blocking, and least-privilege grants', () => {
  const migPath = path.join(
    REPO_ROOT,
    'supabase',
    'migrations',
    '202612180024_cliniq_phase3_pharmacy_gst_suppliers_finance.sql',
  );
  assert.ok(fs.existsSync(migPath), 'Migration 0024 must exist');
  const sql = fs.readFileSync(migPath, 'utf8');

  for (const tbl of ['supplier_transactions', 'credit_notes', 'pharmacy_returns', 'expenses']) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`), `Missing table ${tbl}`);
    assert.ok(sql.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY`), `Missing RLS on ${tbl}`);
  }

  for (const rpc of [
    'upsert_medicine_atomic(p_payload JSONB)',
    'upsert_supplier_atomic(p_payload JSONB)',
    'record_supplier_transaction_atomic(p_payload JSONB)',
    'create_invoice_atomic(p_payload JSONB)',
    'issue_credit_note_atomic(p_payload JSONB)',
    'dispense_pharmacy_sale_atomic(p_payload JSONB)',
    'return_pharmacy_sale_atomic(p_payload JSONB)',
    'get_advanced_financial_report(',
  ]) {
    assert.ok(sql.includes(rpc), `Missing RPC ${rpc}`);
  }

  assert.ok(sql.includes('Expired medicines cannot be dispensed'), 'Must block expired stock consumption');
  assert.ok(sql.includes('PHARMACY_RETURN'), 'Must record inventory return ledger transaction');
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.get_advanced_financial_report(DATE, DATE) FROM PUBLIC, anon'));
});

test('Phase 3 routes, Pharmacist Portal guards, Supplier Ledger, POS Returns, and Financial Reports are wired', () => {
  const appSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('/pharmacist/login'));
  assert.ok(appSrc.includes('PharmacistGuard'));
  assert.ok(appSrc.includes('path="pharmacy-pos"'));

  const doctorShellSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'src/components/layout/DoctorShell.tsx'), 'utf8');
  assert.ok(doctorShellSrc.includes('/doctor/pharmacy-pos'));

  const routesSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'src/lib/supabasePhase3Routes.ts'), 'utf8');
  for (const ep of [
    '/inventory/suppliers',
    '/inventory/medicines',
    '/pharmacy/sales',
    '/pharmacy/returns',
    '/billing/credit-notes',
    '/finance/expenses',
    '/reports/financial',
  ]) {
    assert.ok(routesSrc.includes(ep), `Missing Phase 3 endpoint ${ep}`);
  }

  const posSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'src/features/pharmacy/PharmacyPosPage.tsx'), 'utf8');
  assert.ok(posSrc.includes('EXPIRED — BLOCKED'));
  assert.ok(posSrc.includes('/pharmacy/returns'));

  const invModalsSrc = fs.readFileSync(
    path.join(FRONTEND_DIR, 'src/features/doctor/inventory/SuppliersAndCatalogueModals.tsx'),
    'utf8',
  );
  assert.ok(invModalsSrc.includes('MedicineCatalogueModal'));
  assert.ok(invModalsSrc.includes('SuppliersPanel'));

  const finSrc = fs.readFileSync(
    path.join(FRONTEND_DIR, 'src/features/doctor/reports/FinancialReportsPanel.tsx'),
    'utf8',
  );
  assert.ok(finSrc.includes('triggerCsvDownload'));
  assert.ok(finSrc.includes('downloadFinancialReportPdf'));
});
