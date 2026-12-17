import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  CreditCard,
  IndianRupee,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import { apiRequest, getLocalTodayIso, openAuthenticatedFile } from '../../../lib/api';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { FilterPanel } from '../../../components/shared/FilterPanel';
import { PageHeader } from '../../../components/shared/PageHeader';
import { SearchBar } from '../../../components/shared/SearchBar';
import { StatCard } from '../../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Tabs } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/ToastNotification';

interface InvoiceLine {
  id: string;
  item_type: string;
  description: string;
  unit_price: number;
  quantity: number;
  total: number;
}

export const ReceptionBillingPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { notify } = useToast();

  const [tab, setTab] = useState<'invoices' | 'payments'>('invoices');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'PARTIAL' | 'PAID'>('ALL');
  const [search, setSearch] = useState('');

  const [dailySummary, setDailySummary] = useState<any>({ total_collected: 0, balance_pending: 0 });
  const [invoices, setInvoices] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [doctors, setDoctors] = useState<any[]>([]);
  const [procedures, setProcedures] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create Invoice Modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [patientQuery, setPatientQuery] = useState('');
  const [patientMatches, setPatientMatches] = useState<any[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<any | null>(null);
  const [invoiceDoctorId, setInvoiceDoctorId] = useState('');
  const [collectNow, setCollectNow] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<'UPI' | 'Cash' | 'Credit Card'>('UPI');
  const [items, setItems] = useState<InvoiceLine[]>([
    { id: '1', item_type: 'CONSULTATION', description: 'Dermatology Consultation', unit_price: 600, quantity: 1, total: 600 },
  ]);
  const [customDesc, setCustomDesc] = useState('');
  const [customPrice, setCustomPrice] = useState('500');
  const [isSaving, setIsSaving] = useState(false);

  // Collect Balance Modal
  const [payModalInv, setPayModalInv] = useState<any | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'UPI' | 'Cash' | 'Credit Card'>('UPI');
  const [isRecordingPay, setIsRecordingPay] = useState(false);
  const [busyReceiptId, setBusyReceiptId] = useState<string | null>(null);

  const loadBilling = async () => {
    setLoading(true);
    setError(null);
    try {
      const [summary, invList, payList, docList, procList] = await Promise.all([
        apiRequest<any>('/billing/summary/daily').catch(() => ({ total_collected: 0, balance_pending: 0 })),
        apiRequest<any[]>('/billing/invoices'),
        apiRequest<any[]>('/billing/payments').catch(() => []),
        apiRequest<any[]>('/clinic/doctors').catch(() => []),
        apiRequest<any[]>('/procedures/catalogue').catch(() => []),
      ]);
      setDailySummary(summary || { total_collected: 0, balance_pending: 0 });
      setInvoices(Array.isArray(invList) ? invList : []);
      setPayments(Array.isArray(payList) ? payList : []);
      setDoctors(Array.isArray(docList) ? docList : []);
      setProcedures(Array.isArray(procList) ? procList : []);
      if (Array.isArray(docList) && docList[0] && !invoiceDoctorId) {
        setInvoiceDoctorId(docList[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load billing records');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBilling();
    const pid = searchParams.get('patient') || searchParams.get('patient_id');
    if (pid) {
      apiRequest(`/patients/${pid}`)
        .then((p) => {
          setSelectedPatient(p);
          setIsCreateOpen(true);
        })
        .catch(() => {});
    }
  }, []);

  const searchPatients = async (q: string) => {
    setPatientQuery(q);
    if (q.trim().length < 2) {
      setPatientMatches([]);
      return;
    }
    try {
      const list = await apiRequest<any[]>(`/patients?q=${encodeURIComponent(q.trim())}`);
      setPatientMatches((Array.isArray(list) ? list : []).slice(0, 6));
    } catch {
      setPatientMatches([]);
    }
  };

  const addLineItem = (desc: string, price: number, itemType = 'PROCEDURE') => {
    setItems((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        item_type: itemType,
        description: desc,
        unit_price: price,
        quantity: 1,
        total: price,
      },
    ]);
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient || items.length === 0) {
      notify('Select a patient and at least one billable item.', 'warning');
      return;
    }
    setIsSaving(true);
    try {
      const total = items.reduce((sum, i) => sum + i.total, 0);
      const inv = await apiRequest<any>('/billing/invoices', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: selectedPatient.id,
          doctor_id: invoiceDoctorId || null,
          invoice_date: getLocalTodayIso(),
          tax_rate: 0.0,
          notes: `Front-desk invoice (${paymentMethod})`,
          items: items.map((i) => ({
            item_type: i.item_type,
            item_name: i.description,
            unit_price: i.unit_price,
            quantity: i.quantity,
            discount_amount: 0,
            tax_amount: 0,
            total_price: i.total,
          })),
        }),
      });
      if (collectNow && inv?.id && total > 0) {
        await apiRequest(`/billing/invoices/${inv.id}/payments`, {
          method: 'POST',
          body: JSON.stringify({
            invoice_id: inv.id,
            amount: total,
            payment_method: paymentMethod,
            notes: 'Collected at reception billing',
          }),
        });
      }
      notify(`Created invoice ${inv.invoice_number}`, 'success');
      setIsCreateOpen(false);
      setSelectedPatient(null);
      setPatientQuery('');
      await loadBilling();
    } catch (err: any) {
      notify(err?.message || 'Unable to create invoice', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalInv) return;
    const amt = Number(payAmount);
    if (Number.isNaN(amt) || amt <= 0) {
      notify('Enter a valid payment amount greater than zero.', 'warning');
      return;
    }
    setIsRecordingPay(true);
    try {
      await apiRequest(`/billing/invoices/${payModalInv.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          invoice_id: payModalInv.id,
          amount: amt,
          payment_method: payMethod,
          notes: 'Balance collected at front desk',
        }),
      });
      notify(`Recorded ₹${amt.toLocaleString('en-IN')} payment & stored receipt PDF`, 'success');
      setPayModalInv(null);
      await loadBilling();
    } catch (err: any) {
      notify(err?.message || 'Failed to record payment', 'error');
    } finally {
      setIsRecordingPay(false);
    }
  };

  const handleSendWhatsappReceipt = async (paymentId: string) => {
    setBusyReceiptId(paymentId);
    try {
      await apiRequest(`/billing/payments/${paymentId}/whatsapp-receipt`, { method: 'POST' });
      notify('Payment receipt PDF sent on WhatsApp', 'success');
      await loadBilling();
    } catch (err: any) {
      notify(err?.message || 'Unable to deliver payment receipt on WhatsApp', 'error');
    } finally {
      setBusyReceiptId(null);
    }
  };

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      const st = String(inv.status || 'UNPAID').toUpperCase();
      if (statusFilter === 'PENDING' && st !== 'UNPAID' && st !== 'PENDING') return false;
      if (statusFilter === 'PARTIAL' && st !== 'PARTIAL' && st !== 'PARTIALLY_PAID') return false;
      if (statusFilter === 'PAID' && st !== 'PAID') return false;
      if (!q) return true;
      return (
        String(inv.invoice_number || '').toLowerCase().includes(q) ||
        String(inv.patient_name || '').toLowerCase().includes(q) ||
        String(inv.patient_code || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, statusFilter, search]);

  const invoiceColumns: DataColumn<any>[] = [
    {
      key: 'invoice',
      header: 'Invoice #',
      render: (inv) => (
        <div>
          <p className="font-mono font-bold text-slate-900">{inv.invoice_number}</p>
          <p className="text-[11px] text-slate-500 font-mono">{inv.invoice_date}</p>
        </div>
      ),
    },
    {
      key: 'patient',
      header: 'Patient',
      render: (inv) => (
        <div>
          <p className="font-bold text-slate-900">{inv.patient_name}</p>
          <p className="text-[11px] text-slate-500 font-mono">{inv.patient_code}</p>
        </div>
      ),
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      render: (inv) => <span className="font-bold text-slate-900">₹{Number(inv.total_amount ?? 0).toLocaleString('en-IN')}</span>,
    },
    {
      key: 'balance',
      header: 'Outstanding',
      align: 'right',
      render: (inv) => {
        const due = Number(inv.balance_amount ?? 0);
        return (
          <span className={`font-bold ${due > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            ₹{due.toLocaleString('en-IN')}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (inv) => <StatusBadge status={inv.status} domain="payment" dot />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (inv) => {
        const due = Number(inv.balance_amount ?? 0);
        return (
          <div className="inline-flex items-center gap-2">
            {due > 0 && inv.status !== 'PAID' && (
              <Button
                size="sm"
                onClick={() => {
                  setPayModalInv(inv);
                  setPayAmount(String(due));
                }}
              >
                Collect Balance
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Printer className="w-3.5 h-3.5" />}
              onClick={() => openAuthenticatedFile(`/billing/invoices/${inv.id}/pdf`, `receipt-${inv.invoice_number}.pdf`)}
            >
              Receipt
            </Button>
          </div>
        );
      },
    },
  ];

  const paymentColumns: DataColumn<any>[] = [
    {
      key: 'receipt',
      header: 'Receipt / Date',
      render: (p) => (
        <div>
          <p className="font-mono font-bold text-slate-900">{p.receipt_number || p.invoice_number}</p>
          <p className="text-[11px] text-slate-500 font-mono">{p.payment_date || String(p.created_at || '').slice(0, 10)}</p>
        </div>
      ),
    },
    {
      key: 'patient',
      header: 'Patient & Invoice',
      render: (p) => (
        <div>
          <p className="font-bold text-slate-900">{p.patient_name}</p>
          <p className="text-[11px] text-slate-500 font-mono">{p.invoice_number}</p>
        </div>
      ),
    },
    {
      key: 'method',
      header: 'Mode',
      render: (p) => <StatusBadge status={p.payment_method || 'Cash'} domain="general" />,
    },
    {
      key: 'amount',
      header: 'Amount Paid',
      align: 'right',
      render: (p) => <span className="font-bold text-emerald-700">₹{Number(p.amount ?? 0).toLocaleString('en-IN')}</span>,
    },
    {
      key: 'whatsapp',
      header: 'WhatsApp Receipt',
      render: (p) =>
        p.whatsapp_delivery_status ? (
          <StatusBadge status={p.whatsapp_delivery_status} domain="whatsapp" dot />
        ) : (
          <span className="text-xs text-slate-400">Not sent</span>
        ),
    },
    {
      key: 'actions',
      header: 'Receipt Actions',
      align: 'right',
      render: (p) => (
        <div className="inline-flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Printer className="w-3.5 h-3.5" />}
            onClick={() => openAuthenticatedFile(`/billing/payments/${p.id}/pdf`, `receipt-${p.payment_number || p.id}.pdf`)}
          >
            Receipt PDF
          </Button>
          <Button
            variant="outline"
            size="sm"
            loading={busyReceiptId === p.id}
            leftIcon={<Send className="w-3.5 h-3.5 text-emerald-600" />}
            onClick={() => handleSendWhatsappReceipt(p.id)}
          >
            {p.whatsapp_delivery_status === 'FAILED' ? 'Retry WA' : 'Send WA'}
          </Button>
        </div>
      ),
    },
  ];

  const todayIso = getLocalTodayIso();
  const outstandingCount = invoices.filter((i) => Number(i.balance_amount ?? 0) > 0 && i.status !== 'PAID').length;
  const overdueInvoices = invoices.filter(
    (i) =>
      Number(i.balance_amount ?? 0) > 0 &&
      i.status !== 'PAID' &&
      String(i.due_date || i.invoice_date || todayIso) < todayIso,
  );
  const subtotal = items.reduce((s, i) => s + i.total, 0);

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Reception', to: '/reception/dashboard' }, { label: 'Billing' }]}
        title="Front-Desk Billing & Collections"
        description="Create patient invoices, collect Cash/UPI/Card payments, settle outstanding balances, and print receipts."
        secondaryActions={
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadBilling}>
            Refresh
          </Button>
        }
        primaryAction={
          <Button leftIcon={<Plus className="w-4 h-4" />} onClick={() => setIsCreateOpen(true)}>
            Create Invoice
          </Button>
        }
      />

      {overdueInvoices.length > 0 && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
          <div>
            <span className="font-extrabold">Pending Overdue Payment Alert:</span>{' '}
            {overdueInvoices.length} invoice(s) total ₹
            {overdueInvoices.reduce((s, x) => s + Number(x.balance_amount || 0), 0).toLocaleString('en-IN')} past due date. Collecting full payment stops overdue WhatsApp reminders automatically.
          </div>
          <Button size="sm" variant="outline" onClick={() => { setTab('invoices'); setStatusFilter('PENDING'); }}>
            Review Overdue Invoices
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Today's Collections"
          value={`₹${Number(dailySummary?.total_collected ?? 0).toLocaleString('en-IN')}`}
          tone="green"
          icon={<IndianRupee className="w-5 h-5" />}
        />
        <StatCard
          label="Outstanding Balances"
          value={`₹${Number(dailySummary?.balance_pending ?? 0).toLocaleString('en-IN')}`}
          subtitle={`${outstandingCount} open invoice(s)`}
          tone="amber"
          icon={<Receipt className="w-5 h-5" />}
        />
        <StatCard label="Total Invoices" value={invoices.length} tone="blue" icon={<CreditCard className="w-5 h-5" />} />
        <StatCard label="Payments Logged" value={payments.length} tone="teal" icon={<CheckCircle2 className="w-5 h-5" />} />
      </div>

      <FilterPanel
        rightSlot={
          <SearchBar value={search} onChange={setSearch} placeholder="Search invoice # or patient..." className="w-64" />
        }
      >
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'invoices', label: 'Invoices & Balances', count: invoices.length },
            { id: 'payments', label: 'Payment History', count: payments.length },
          ]}
        />
        {tab === 'invoices' && (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800"
          >
            <option value="ALL">All Statuses</option>
            <option value="PENDING">Pending</option>
            <option value="PARTIAL">Partially Paid</option>
            <option value="PAID">Paid</option>
          </select>
        )}
      </FilterPanel>

      {tab === 'invoices' ? (
        <DataTable
          columns={invoiceColumns}
          rows={filteredInvoices}
          rowKey={(r) => r.id}
          loading={loading}
          error={error}
          onRetry={loadBilling}
          emptyTitle="No invoices match your filter"
          emptyAction={<Button onClick={() => setIsCreateOpen(true)}>Create First Invoice</Button>}
        />
      ) : (
        <DataTable
          columns={paymentColumns}
          rows={payments}
          rowKey={(p) => p.id}
          loading={loading}
          error={error}
          onRetry={loadBilling}
          emptyTitle="No payments recorded yet"
        />
      )}

      {/* Create Invoice Modal */}
      <Modal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        title="Create Patient Invoice"
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setIsCreateOpen(false)}>Cancel</Button>
            <Button type="submit" form="create-inv-form" loading={isSaving}>
              {collectNow ? `Save & Collect ₹${subtotal.toLocaleString('en-IN')}` : 'Save Invoice'}
            </Button>
          </>
        }
      >
        <form id="create-inv-form" onSubmit={handleCreateInvoice} className="space-y-4">
          <FormField label="Select Patient" required>
            {selectedPatient ? (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-slate-900">{selectedPatient.full_name}</p>
                  <p className="font-mono text-slate-600">{selectedPatient.patient_id} • {selectedPatient.phone}</p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setSelectedPatient(null)}>Change</Button>
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  type="text"
                  value={patientQuery}
                  onChange={(e) => searchPatients(e.target.value)}
                  placeholder="Type patient name or mobile number..."
                  className={INPUT_CONTROL_CLASS}
                />
                {patientMatches.length > 0 && (
                  <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-36 overflow-y-auto">
                    {patientMatches.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedPatient(m);
                          setPatientMatches([]);
                        }}
                        className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50 flex justify-between"
                      >
                        <span className="font-bold text-slate-900">{m.full_name}</span>
                        <span className="font-mono text-slate-500">{m.phone}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Doctor">
              <select
                value={invoiceDoctorId}
                onChange={(e) => setInvoiceDoctorId(e.target.value)}
                className={INPUT_CONTROL_CLASS}
              >
                {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
              </select>
            </FormField>
            <FormField label="Add Procedure">
              <select
                defaultValue=""
                onChange={(e) => {
                  const p = procedures.find((item) => item.id === e.target.value);
                  if (p) addLineItem(p.name, Number(p.base_price || p.price || 1500), 'PROCEDURE');
                  e.target.value = '';
                }}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="">Select catalogue procedure...</option>
                {procedures.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (₹{p.base_price || p.price})
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <div className="flex flex-wrap items-end gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="flex-1 min-w-[160px]">
              <FormField label="Custom Service Item">
                <input
                  type="text"
                  value={customDesc}
                  onChange={(e) => setCustomDesc(e.target.value)}
                  placeholder="e.g. Dressing / Peel"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>
            <div className="w-28">
              <FormField label="Fee (₹)">
                <input
                  type="number"
                  min={0}
                  value={customPrice}
                  onChange={(e) => setCustomPrice(e.target.value)}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>
            <Button
              variant="outline"
              size="md"
              onClick={() => {
                if (!customDesc.trim()) return;
                addLineItem(customDesc.trim(), Number(customPrice) || 0, 'CUSTOM');
                setCustomDesc('');
              }}
            >
              Add Item
            </Button>
          </div>

          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
            {items.map((item) => (
              <div key={item.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900">{item.description}</span>
                <div className="flex items-center gap-3">
                  <span className="font-mono font-bold">₹{item.total.toLocaleString('en-IN')}</span>
                  <button
                    type="button"
                    onClick={() => setItems((p) => p.filter((x) => x.id !== item.id))}
                    className="text-slate-400 hover:text-red-600"
                    aria-label="Remove line item"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            <div className="px-3.5 py-2.5 bg-slate-50 flex justify-between text-sm font-bold text-slate-900">
              <span>Invoice Total</span>
              <span>₹{subtotal.toLocaleString('en-IN')}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <input type="checkbox" checked={collectNow} onChange={(e) => setCollectNow(e.target.checked)} />
              <span>Collect payment immediately</span>
            </label>
            {collectNow && (
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as any)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold"
              >
                <option value="UPI">UPI</option>
                <option value="Cash">Cash</option>
                <option value="Credit Card">Card</option>
              </select>
            )}
          </div>
        </form>
      </Modal>

      {/* Collect Payment Modal */}
      <Modal
        isOpen={Boolean(payModalInv)}
        onClose={() => setPayModalInv(null)}
        title="Collect Payment"
        subtitle={payModalInv ? `${payModalInv.invoice_number} • ${payModalInv.patient_name}` : ''}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setPayModalInv(null)}>Cancel</Button>
            <Button type="submit" form="collect-pay-form" loading={isRecordingPay}>Record Payment</Button>
          </>
        }
      >
        <form id="collect-pay-form" onSubmit={handleRecordPayment} className="space-y-4">
          <FormField label="Amount (₹)" required>
            <input
              type="number"
              required
              min={1}
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Payment Mode">
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as any)}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="UPI">UPI</option>
              <option value="Cash">Cash</option>
              <option value="Credit Card">Card</option>
            </select>
          </FormField>
        </form>
      </Modal>
    </div>
  );
};
