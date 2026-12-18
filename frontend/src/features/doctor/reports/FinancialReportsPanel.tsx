import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  IndianRupee,
  Plus,
  RefreshCw,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { apiRequest, getLocalTodayIso } from '../../../lib/api';
import { triggerCsvDownload } from '../../../lib/gstCalculator';
import { downloadFinancialReportPdf } from '../../../lib/pdfGenerator';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { useToast } from '../../../components/ui/ToastNotification';

interface FinancialReportsPanelProps {
  mode: 'ANALYTICS' | 'EXPENSES';
  clinicName?: string;
}

export const FinancialReportsPanel: React.FC<FinancialReportsPanelProps> = ({
  mode,
  clinicName = 'CLINIQ Clinic',
}) => {
  const { notify } = useToast();
  const todayIso = getLocalTodayIso();
  const monthStartIso = `${todayIso.slice(0, 8)}01`;

  const [startDate, setStartDate] = useState(monthStartIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState<any | null>(null);
  const [expenses, setExpenses] = useState<any[]>([]);

  // Expense Modal
  const [isExpModalOpen, setIsExpModalOpen] = useState(false);
  const [savingExp, setSavingExp] = useState(false);
  const [expForm, setExpForm] = useState({
    expense_date: todayIso,
    category: 'PHARMACY_PURCHASE',
    vendor_name: '',
    description: '',
    amount: '',
    gst_amount: '0',
    payment_method: 'UPI',
    reference_number: '',
  });

  const loadData = async (s = startDate, e = endDate) => {
    setLoading(true);
    try {
      const qs = `?start_date=${encodeURIComponent(s)}&end_date=${encodeURIComponent(e)}`;
      const [repData, expData] = await Promise.all([
        apiRequest<any>(`/reports/financial${qs}`),
        apiRequest<any[]>(`/finance/expenses${qs}`).catch(() => []),
      ]);
      setReport(repData);
      setExpenses(Array.isArray(expData) ? expData : []);
    } catch (err: any) {
      notify(err?.message || 'Unable to load financial data', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(startDate, endDate);
  }, []);

  const applyRange = (preset: 'TODAY' | 'WEEK' | 'MONTH') => {
    const now = new Date();
    let s = todayIso;
    if (preset === 'WEEK') {
      const d = new Date(now);
      d.setDate(now.getDate() - 6);
      s = d.toLocaleDateString('en-CA');
    } else if (preset === 'MONTH') {
      s = monthStartIso;
    }
    setStartDate(s);
    setEndDate(todayIso);
    void loadData(s, todayIso);
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expForm.vendor_name.trim() || Number(expForm.amount) <= 0) {
      notify('Vendor name and positive expense amount are required.', 'warning');
      return;
    }
    setSavingExp(true);
    try {
      await apiRequest('/finance/expenses', {
        method: 'POST',
        body: JSON.stringify({
          ...expForm,
          vendor_name: expForm.vendor_name.trim(),
          amount: Number(expForm.amount),
          gst_amount: Number(expForm.gst_amount || 0),
        }),
      });
      notify('Expense recorded in ledger', 'success');
      setIsExpModalOpen(false);
      setExpForm((p) => ({ ...p, vendor_name: '', description: '', amount: '', gst_amount: '0', reference_number: '' }));
      await loadData(startDate, endDate);
    } catch (err: any) {
      notify(err?.message || 'Failed to record expense', 'error');
    } finally {
      setSavingExp(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    try {
      await apiRequest(`/finance/expenses/${id}`, { method: 'DELETE' });
      notify('Expense entry deleted', 'info');
      await loadData(startDate, endDate);
    } catch (err: any) {
      notify(err?.message || 'Unable to remove expense entry', 'error');
    }
  };

  const handleExportCsv = () => {
    if (!report) return;
    if (mode === 'EXPENSES') {
      triggerCsvDownload(
        `CLINIQ_Expenses_${startDate}_to_${endDate}.csv`,
        ['Expense #', 'Date', 'Category', 'Vendor', 'Description', 'Amount (INR)', 'GST (INR)', 'Payment Mode', 'Reference'],
        expenses.map((e) => [
          e.expense_number,
          e.expense_date,
          e.category,
          e.vendor_name,
          e.description || '',
          Number(e.amount || 0).toFixed(2),
          Number(e.gst_amount || 0).toFixed(2),
          e.payment_method,
          e.reference_number || '',
        ]),
      );
      notify('Exported expense ledger CSV (Excel compatible)', 'success');
      return;
    }

    const s = report.summary || {};
    const rows: Array<Array<unknown>> = [
      ['SECTION', 'Metric / HSN / Doctor', 'Count / Rate', 'Taxable / Billed (INR)', 'GST / Collected (INR)', 'Total / Pending (INR)'],
      ['P&L', 'Gross Billed Invoices', '', Number(s.invoices_billed || 0).toFixed(2), '', ''],
      ['P&L', 'Net Pharmacy POS Sales', '', Number(s.pharmacy_net_sales || 0).toFixed(2), '', ''],
      ['P&L', 'Credit Notes & Refunds', '', '', '', Number(s.refunds_total || 0).toFixed(2)],
      ['P&L', 'Operating Expenses', '', '', '', Number(s.expenses_total || 0).toFixed(2)],
      ['P&L', 'Net Cash Profit', '', '', '', Number(s.net_profit_cash || 0).toFixed(2)],
      ['P&L', 'Total GST Collected (CGST+SGST+IGST)', '', '', Number(s.total_gst_collected || 0).toFixed(2), ''],
      ...(report.gst_breakdown || []).map((g: any) => [
        'GST HSN',
        g.hsn_code,
        `${g.gst_rate}%`,
        Number(g.taxable_value || 0).toFixed(2),
        Number(g.total_tax || 0).toFixed(2),
        `CGST ${Number(g.cgst_amount || 0).toFixed(2)} | SGST ${Number(g.sgst_amount || 0).toFixed(2)} | IGST ${Number(g.igst_amount || 0).toFixed(2)}`,
      ]),
      ...(report.doctor_revenue || []).map((d: any) => [
        'DOCTOR REVENUE',
        d.doctor_name,
        d.invoice_count,
        Number(d.billed_total || 0).toFixed(2),
        Number(d.collected_total || 0).toFixed(2),
        Number(d.pending_total || 0).toFixed(2),
      ]),
    ];
    triggerCsvDownload(
      `CLINIQ_Financial_GST_${startDate}_to_${endDate}.csv`,
      rows[0] as string[],
      rows.slice(1),
    );
    notify('Downloaded Financial & GST CSV workbook', 'success');
  };

  const expenseColumns: DataColumn<any>[] = [
    { key: 'no', header: 'Expense #', render: (e) => <span className="font-mono font-bold text-slate-900">{e.expense_number}</span> },
    { key: 'date', header: 'Date', render: (e) => <span className="font-mono text-xs">{e.expense_date}</span> },
    { key: 'cat', header: 'Category', render: (e) => <StatusBadge status={e.category} domain="general" /> },
    {
      key: 'vendor',
      header: 'Vendor & Note',
      render: (e) => (
        <div>
          <p className="font-bold text-slate-900">{e.vendor_name}</p>
          {e.description && <p className="text-[11px] text-slate-500">{e.description}</p>}
        </div>
      ),
    },
    { key: 'mode', header: 'Mode', render: (e) => <span className="text-xs font-semibold text-slate-700">{e.payment_method}</span> },
    {
      key: 'amt',
      header: 'Amount',
      align: 'right',
      render: (e) => (
        <div>
          <span className="font-mono font-bold text-slate-900">₹{Number(e.amount || 0).toLocaleString('en-IN')}</span>
          {Number(e.gst_amount || 0) > 0 && (
            <span className="block text-[10px] font-mono text-slate-500">GST ₹{Number(e.gst_amount).toFixed(2)}</span>
          )}
        </div>
      ),
    },
    {
      key: 'del',
      header: '',
      align: 'right',
      render: (e) => (
        <Button size="sm" variant="ghost" onClick={() => handleDeleteExpense(e.id)} aria-label="Delete expense">
          <Trash2 className="w-3.5 h-3.5 text-slate-400 hover:text-red-600" />
        </Button>
      ),
    },
  ];

  const sum = report?.summary || {};
  const aging = report?.aging_receivables || {};

  return (
    <div className="space-y-6">
      {/* Date Range & Export Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex gap-1.5">
            <Button size="sm" variant="outline" onClick={() => applyRange('TODAY')}>Today</Button>
            <Button size="sm" variant="outline" onClick={() => applyRange('WEEK')}>7 Days</Button>
            <Button size="sm" variant="outline" onClick={() => applyRange('MONTH')}>This Month</Button>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 font-mono"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 font-mono"
            />
            <Button size="sm" variant="outline" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => loadData(startDate, endDate)}>
              Apply
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" leftIcon={<FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />} onClick={handleExportCsv}>
            Export Excel / CSV
          </Button>
          {mode === 'ANALYTICS' ? (
            <Button
              size="sm"
              leftIcon={<Download className="w-3.5 h-3.5" />}
              disabled={!report}
              onClick={() =>
                report &&
                downloadFinancialReportPdf({
                  clinic_name: clinicName,
                  start_date: startDate,
                  end_date: endDate,
                  summary: report.summary || {},
                  gst_breakdown: report.gst_breakdown || [],
                  doctor_revenue: report.doctor_revenue || [],
                  payment_modes: report.payment_modes || [],
                })
              }
            >
              Export Financial PDF
            </Button>
          ) : (
            <Button size="sm" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={() => setIsExpModalOpen(true)}>
              Record Expense
            </Button>
          )}
        </div>
      </div>

      {mode === 'EXPENSES' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="p-4 rounded-2xl bg-white border border-slate-200">
              <span className="text-slate-500 font-semibold">Period Total Expenses</span>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">
                ₹{expenses.reduce((s, x) => s + Number(x.amount || 0), 0).toLocaleString('en-IN')}
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-white border border-slate-200">
              <span className="text-slate-500 font-semibold">Input GST Claimable (Recorded)</span>
              <p className="text-2xl font-extrabold text-blue-700 mt-1">
                ₹{expenses.reduce((s, x) => s + Number(x.gst_amount || 0), 0).toLocaleString('en-IN')}
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-white border border-slate-200">
              <span className="text-slate-500 font-semibold">Ledger Entries</span>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">{expenses.length}</p>
            </div>
          </div>
          <DataTable
            columns={expenseColumns}
            rows={expenses}
            rowKey={(r) => r.id}
            loading={loading}
            emptyTitle="No clinic expenses logged in this date range"
            emptyAction={<Button onClick={() => setIsExpModalOpen(true)}>Record First Expense</Button>}
          />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Top P&L KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-white border border-slate-200/80">
              <span className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-blue-600" /> Gross Revenue (Net Credits)
              </span>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">
                ₹{Number(sum.total_gross_revenue || 0).toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Inv ₹{Number(sum.invoices_billed || 0).toLocaleString('en-IN')} + POS ₹{Number(sum.pharmacy_net_sales || 0).toLocaleString('en-IN')}
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200">
              <span className="text-xs font-semibold text-emerald-700">Cash Inflow &amp; Net Profit</span>
              <p className="text-2xl font-extrabold text-emerald-950 mt-1">
                ₹{Number(sum.net_profit_cash || 0).toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-emerald-700 mt-0.5">
                Inflow ₹{Number(sum.total_cash_inflow || 0).toLocaleString('en-IN')} - Exp ₹{Number(sum.expenses_total || 0).toLocaleString('en-IN')}
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200">
              <span className="text-xs font-semibold text-blue-700">GST Collected (Tax Liability)</span>
              <p className="text-2xl font-extrabold text-blue-950 mt-1">
                ₹{Number(sum.total_gst_collected || 0).toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-blue-700 mt-0.5">
                CGST ₹{Number(sum.cgst_total || 0).toFixed(0)} • SGST ₹{Number(sum.sgst_total || 0).toFixed(0)} • IGST ₹{Number(sum.igst_total || 0).toFixed(0)}
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200">
              <span className="text-xs font-semibold text-amber-700">Outstanding &amp; Refunds</span>
              <p className="text-2xl font-extrabold text-amber-950 mt-1">
                ₹{Number(sum.outstanding_receivables || 0).toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-amber-700 mt-0.5">
                {aging.open_invoices_count || 0} open • Refunds/CN ₹{Number(sum.refunds_total || 0).toLocaleString('en-IN')}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Payment Modes & Aging */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <IndianRupee className="w-4 h-4 text-emerald-600" />
                <span>Payment Mode Analysis &amp; Receivables Aging</span>
              </h3>
              <div className="space-y-2.5">
                {(report?.payment_modes || []).length === 0 ? (
                  <p className="text-xs text-slate-500">No collected payments in selected window.</p>
                ) : (
                  (report?.payment_modes || []).map((pm: any) => (
                    <div key={pm.payment_method} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 text-xs">
                      <span className="font-bold text-slate-800">{pm.payment_method} ({pm.count} tx)</span>
                      <span className="font-mono font-extrabold text-slate-900">₹{Number(pm.total || 0).toLocaleString('en-IN')}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="pt-3 border-t border-slate-100 grid grid-cols-3 gap-2 text-center text-xs">
                <div className="p-2.5 rounded-xl bg-slate-50">
                  <span className="text-slate-500 block">0–30 Days</span>
                  <span className="font-mono font-bold text-slate-900">₹{Number(aging.current_0_30 || 0).toLocaleString('en-IN')}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-50">
                  <span className="text-amber-700 block">31–60 Days</span>
                  <span className="font-mono font-bold text-amber-900">₹{Number(aging.days_31_60 || 0).toLocaleString('en-IN')}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-red-50">
                  <span className="text-red-700 block">60+ Days</span>
                  <span className="font-mono font-bold text-red-900">₹{Number(aging.days_60_plus || 0).toLocaleString('en-IN')}</span>
                </div>
              </div>
            </div>

            {/* Doctor-wise Revenue */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-blue-600" />
                <span>Doctor-Wise Revenue Breakdown</span>
              </h3>
              {(report?.doctor_revenue || []).length === 0 ? (
                <p className="text-xs text-slate-500">No doctor-attributed invoices in selected period.</p>
              ) : (
                <div className="space-y-2.5">
                  {(report?.doctor_revenue || []).map((d: any) => (
                    <div key={d.doctor_id} className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-bold text-slate-900">{d.doctor_name}</p>
                        <p className="text-[11px] text-slate-500">{d.invoice_count} invoice(s) • Pending ₹{Number(d.pending_total || 0).toLocaleString('en-IN')}</p>
                      </div>
                      <div className="text-right font-mono">
                        <p className="font-extrabold text-slate-900">₹{Number(d.billed_total || 0).toLocaleString('en-IN')}</p>
                        <p className="text-[11px] text-emerald-700">Collected ₹{Number(d.collected_total || 0).toLocaleString('en-IN')}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* HSN / GST Tax Filing Table */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">HSN / SAC GST Summary (GSTR Reconciliation)</h3>
            {(report?.gst_breakdown || []).length === 0 ? (
              <p className="text-xs text-slate-500">No HSN-tagged GST items recorded in this window.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 uppercase text-[11px]">
                    <tr>
                      <th className="py-2 px-3">HSN / SAC</th>
                      <th className="py-2 px-3">GST %</th>
                      <th className="py-2 px-3 text-right">Taxable Value</th>
                      <th className="py-2 px-3 text-right">CGST</th>
                      <th className="py-2 px-3 text-right">SGST</th>
                      <th className="py-2 px-3 text-right">IGST</th>
                      <th className="py-2 px-3 text-right">Total Tax</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {(report?.gst_breakdown || []).map((g: any, idx: number) => (
                      <tr key={`${g.hsn_code}-${idx}`}>
                        <td className="py-2 px-3 font-bold text-slate-900">{g.hsn_code}</td>
                        <td className="py-2 px-3">{g.gst_rate}%</td>
                        <td className="py-2 px-3 text-right">₹{Number(g.taxable_value || 0).toFixed(2)}</td>
                        <td className="py-2 px-3 text-right">₹{Number(g.cgst_amount || 0).toFixed(2)}</td>
                        <td className="py-2 px-3 text-right">₹{Number(g.sgst_amount || 0).toFixed(2)}</td>
                        <td className="py-2 px-3 text-right">₹{Number(g.igst_amount || 0).toFixed(2)}</td>
                        <td className="py-2 px-3 text-right font-bold text-blue-700">₹{Number(g.total_tax || 0).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Record Expense Modal */}
      <Modal
        isOpen={isExpModalOpen}
        onClose={() => setIsExpModalOpen(false)}
        title="Record Clinic Operating Expense"
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setIsExpModalOpen(false)}>Cancel</Button>
            <Button type="submit" form="exp-form" loading={savingExp}>Save Expense</Button>
          </>
        }
      >
        <form id="exp-form" onSubmit={handleSaveExpense} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Date" required>
              <input
                type="date"
                required
                value={expForm.expense_date}
                onChange={(e) => setExpForm((p) => ({ ...p, expense_date: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Category" required>
              <select
                value={expForm.category}
                onChange={(e) => setExpForm((p) => ({ ...p, category: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="PHARMACY_PURCHASE">Pharmacy Purchase</option>
                <option value="RENT">Clinic Rent</option>
                <option value="SALARY">Staff Payroll</option>
                <option value="EQUIPMENT">Lasers &amp; Equipment</option>
                <option value="LAB_OUTSOURCE">Lab Partner Fee</option>
                <option value="UTILITIES">Utilities / Internet</option>
                <option value="MARKETING">Marketing / Ads</option>
                <option value="OTHER">Other Expense</option>
              </select>
            </FormField>
          </div>
          <FormField label="Vendor / Payee" required>
            <input
              type="text"
              required
              value={expForm.vendor_name}
              onChange={(e) => setExpForm((p) => ({ ...p, vendor_name: e.target.value }))}
              placeholder="e.g. MedPlus / BESCOM / Staff"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <div className="grid grid-cols-3 gap-3">
            <FormField label="Amount (₹)" required>
              <input
                type="number"
                required
                min={1}
                step="0.01"
                value={expForm.amount}
                onChange={(e) => setExpForm((p) => ({ ...p, amount: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="GST Component (₹)">
              <input
                type="number"
                min={0}
                step="0.01"
                value={expForm.gst_amount}
                onChange={(e) => setExpForm((p) => ({ ...p, gst_amount: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Payment Mode">
              <select
                value={expForm.payment_method}
                onChange={(e) => setExpForm((p) => ({ ...p, payment_method: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cash">Cash</option>
                <option value="Card">Card</option>
              </select>
            </FormField>
          </div>
          <FormField label="Description / Reference">
            <input
              type="text"
              value={expForm.description}
              onChange={(e) => setExpForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Bill # or purpose"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </form>
      </Modal>
    </div>
  );
};
