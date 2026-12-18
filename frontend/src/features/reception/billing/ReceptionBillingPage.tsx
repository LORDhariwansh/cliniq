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
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react';
import { apiRequest, getLocalTodayIso, openAuthenticatedFile } from '../../../lib/api';
import { computeInvoiceGstTotals, GstSupplyType, validateGstin } from '../../../lib/gstCalculator';
import { calculateLoyaltyEarnPoints, calculatePointsRedemptionDiscount } from '../../../lib/phase5Helpers';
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
  hsn_code: string;
  gst_rate: number;
  unit_price: number;
  quantity: number;
  total: number;
}

export const ReceptionBillingPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { notify } = useToast();

  const [tab, setTab] = useState<'invoices' | 'payments' | 'credit_notes'>('invoices');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'PARTIAL' | 'PAID'>('ALL');
  const [search, setSearch] = useState('');

  const [dailySummary, setDailySummary] = useState<any>({ total_collected: 0, balance_pending: 0 });
  const [invoices, setInvoices] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [creditNotes, setCreditNotes] = useState<any[]>([]);
  const [doctors, setDoctors] = useState<any[]>([]);
  const [procedures, setProcedures] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create Invoice Modal (GST-aware)
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [patientQuery, setPatientQuery] = useState('');
  const [patientMatches, setPatientMatches] = useState<any[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<any | null>(null);
  const [invoiceDoctorId, setInvoiceDoctorId] = useState('');
  const [collectNow, setCollectNow] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<'UPI' | 'Cash' | 'Credit Card'>('UPI');
  const [supplyType, setSupplyType] = useState<GstSupplyType>('INTRA_STATE');
  const [patientGstin, setPatientGstin] = useState('');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [invoiceDiscount, setInvoiceDiscount] = useState('0');
  const [defaultSac, setDefaultSac] = useState('999312');
  const [defaultTaxRate, setDefaultTaxRate] = useState(0);
  const [items, setItems] = useState<InvoiceLine[]>([
    {
      id: '1',
      item_type: 'CONSULTATION',
      description: 'Dermatology Consultation',
      hsn_code: '999312',
      gst_rate: 0,
      unit_price: 600,
      quantity: 1,
      total: 600,
    },
  ]);
  const [customDesc, setCustomDesc] = useState('');
  const [customPrice, setCustomPrice] = useState('500');
  const [customHsn, setCustomHsn] = useState('999312');
  const [customGst, setCustomGst] = useState('0');
  const [isSaving, setIsSaving] = useState(false);
  const [patientMembership, setPatientMembership] = useState<any | null>(null);
  const [redeemPoints, setRedeemPoints] = useState('0');

  // Credit Note Modal
  const [cnTargetInv, setCnTargetInv] = useState<any | null>(null);
  const [cnAmount, setCnAmount] = useState('');
  const [cnReason, setCnReason] = useState('Service cancellation / fee adjustment');
  const [cnRefundMode, setCnRefundMode] = useState<'UPI' | 'Cash' | 'Credit Card'>('UPI');
  const [cnProcessRefund, setCnProcessRefund] = useState(true);
  const [isIssuingCn, setIsIssuingCn] = useState(false);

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
      const [summary, invList, payList, cnList, docList, procList, cfg] = await Promise.all([
        apiRequest<any>('/billing/summary/daily').catch(() => ({ total_collected: 0, balance_pending: 0 })),
        apiRequest<any[]>('/billing/invoices'),
        apiRequest<any[]>('/billing/payments').catch(() => []),
        apiRequest<any[]>('/billing/credit-notes').catch(() => []),
        apiRequest<any[]>('/clinic/doctors').catch(() => []),
        apiRequest<any[]>('/procedures/catalogue').catch(() => []),
        apiRequest<any>('/clinic/settings').catch(() => null),
      ]);
      setDailySummary(summary || { total_collected: 0, balance_pending: 0 });
      setInvoices(Array.isArray(invList) ? invList : []);
      setPayments(Array.isArray(payList) ? payList : []);
      setCreditNotes(Array.isArray(cnList) ? cnList : []);
      setDoctors(Array.isArray(docList) ? docList : []);
      setProcedures(Array.isArray(procList) ? procList : []);
      if (cfg) {
        if (cfg.gst_mode === 'INTER_STATE') setSupplyType('INTER_STATE');
        if (cfg.default_sac_code) {
          setDefaultSac(cfg.default_sac_code);
          setCustomHsn(cfg.default_sac_code);
        }
        const rate = Number(cfg.default_tax_rate ?? 0);
        setDefaultTaxRate(rate);
        setCustomGst(String(rate));
      }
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

  useEffect(() => {
    if (!selectedPatient?.id) {
      setPatientMembership(null);
      setRedeemPoints('0');
      return;
    }
    apiRequest<any[]>(`/loyalty/memberships?patient_id=${selectedPatient.id}`)
      .then((rows) => {
        const active = (Array.isArray(rows) ? rows : []).find((m) => m.status === 'ACTIVE');
        setPatientMembership(active || null);
      })
      .catch(() => setPatientMembership(null));
  }, [selectedPatient?.id]);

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

  const addLineItem = (
    desc: string,
    price: number,
    itemType = 'PROCEDURE',
    hsnCode = defaultSac,
    gstRate = defaultTaxRate,
  ) => {
    setItems((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        item_type: itemType,
        description: desc,
        hsn_code: hsnCode || defaultSac,
        gst_rate: Number(gstRate ?? defaultTaxRate),
        unit_price: price,
        quantity: 1,
        total: price,
      },
    ]);
  };

  const gstTotals = useMemo(
    () =>
      computeInvoiceGstTotals(
        items.map((i) => ({
          item_name: i.description,
          item_type: i.item_type,
          hsn_code: i.hsn_code,
          quantity: i.quantity,
          unit_price: i.unit_price,
          gst_rate: i.gst_rate,
        })),
        { supplyType, headerDiscount: Number(invoiceDiscount || 0) },
      ),
    [items, supplyType, invoiceDiscount],
  );

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient || items.length === 0) {
      notify('Select a patient and at least one billable item.', 'warning');
      return;
    }
    if (!validateGstin(patientGstin)) {
      notify('Invalid patient GSTIN format (15 alphanumeric characters).', 'warning');
      return;
    }
    setIsSaving(true);
    try {
      const grandTotal = gstTotals.total_amount;
      const inv = await apiRequest<any>('/billing/invoices', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: selectedPatient.id,
          doctor_id: invoiceDoctorId || null,
          invoice_date: getLocalTodayIso(),
          due_date: dueDate || null,
          discount_amount: Number(invoiceDiscount || 0),
          tax_rate: gstTotals.effective_tax_rate,
          supply_type: supplyType,
          patient_gstin: patientGstin.trim().toUpperCase() || null,
          place_of_supply: placeOfSupply.trim() || null,
          notes: `Front-desk GST invoice (${paymentMethod})`,
          items: items.map((i) => ({
            item_type: i.item_type,
            item_name: i.description,
            hsn_code: i.hsn_code || defaultSac,
            gst_rate: Number(i.gst_rate ?? 0),
            unit_price: i.unit_price,
            quantity: i.quantity,
            discount_amount: 0,
          })),
        }),
      });
      if (collectNow && inv?.id && grandTotal > 0) {
        await apiRequest(`/billing/invoices/${inv.id}/payments`, {
          method: 'POST',
          body: JSON.stringify({
            invoice_id: inv.id,
            amount: grandTotal,
            payment_method: paymentMethod,
            notes: 'Collected at reception billing',
          }),
        });
      }
      if (patientMembership?.id) {
        const ptsRedeemed = Math.floor(Number(redeemPoints || 0));
        if (ptsRedeemed > 0) {
          await apiRequest('/loyalty/points', {
            method: 'POST',
            body: JSON.stringify({
              membership_id: patientMembership.id,
              transaction_type: 'REDEEM',
              points: ptsRedeemed,
              rupee_value: ptsRedeemed,
              reference_type: 'Invoice',
              description: `Redeemed on ${inv.invoice_number}`,
            }),
          }).catch(() => {});
        }
        const earned = calculateLoyaltyEarnPoints(grandTotal, patientMembership.points_multiplier || 1);
        if (collectNow && earned > 0) {
          await apiRequest('/loyalty/points', {
            method: 'POST',
            body: JSON.stringify({
              membership_id: patientMembership.id,
              transaction_type: 'EARN',
              points: earned,
              rupee_value: earned,
              reference_type: 'Invoice',
              description: `Earned from invoice ${inv.invoice_number}`,
            }),
          }).catch(() => {});
        }
      }
      notify(`Created GST invoice ${inv.invoice_number} (₹${grandTotal.toLocaleString('en-IN')})`, 'success');
      setIsCreateOpen(false);
      setSelectedPatient(null);
      setPatientMembership(null);
      setRedeemPoints('0');
      setPatientQuery('');
      setInvoiceDiscount('0');
      setPatientGstin('');
      await loadBilling();
    } catch (err: any) {
      notify(err?.message || 'Unable to create invoice', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleIssueCreditNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cnTargetInv || Number(cnAmount) <= 0) {
      notify('Enter a positive credit note amount.', 'warning');
      return;
    }
    setIsIssuingCn(true);
    try {
      const res = await apiRequest<any>('/billing/credit-notes', {
        method: 'POST',
        body: JSON.stringify({
          invoice_id: cnTargetInv.id,
          total_amount: Number(cnAmount),
          reason: cnReason.trim() || 'Invoice adjustment / refund',
          refund_mode: cnRefundMode,
          process_refund: cnProcessRefund,
        }),
      });
      notify(`Issued credit note ${res?.credit_note?.credit_note_number || ''}`, 'success');
      setCnTargetInv(null);
      await loadBilling();
    } catch (err: any) {
      notify(err?.message || 'Failed to issue credit note', 'error');
    } finally {
      setIsIssuingCn(false);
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
      header: 'Total (Incl. GST)',
      align: 'right',
      render: (inv) => (
        <div>
          <span className="font-bold text-slate-900">₹{Number(inv.total_amount ?? 0).toLocaleString('en-IN')}</span>
          {Number(inv.tax_amount || 0) > 0 && (
            <p className="text-[10px] font-mono text-slate-500">
              GST ₹{Number(inv.tax_amount).toFixed(2)} ({inv.supply_type === 'INTER_STATE' ? 'IGST' : 'CGST+SGST'})
            </p>
          )}
        </div>
      ),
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
          <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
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
              onClick={() => openAuthenticatedFile(`/billing/invoices/${inv.id}/pdf`, `invoice-${inv.invoice_number}.pdf`)}
            >
              Tax Invoice
            </Button>
            {inv.status !== 'REFUNDED' && (
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5 text-amber-600" />}
                onClick={() => {
                  setCnTargetInv(inv);
                  setCnAmount(String(Math.min(Number(inv.total_amount || 0), Number(inv.total_amount || 0) - Number(inv.refund_amount || 0))));
                }}
              >
                Credit Note
              </Button>
            )}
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

  const creditNoteColumns: DataColumn<any>[] = [
    { key: 'cn', header: 'Credit Note #', render: (c) => <span className="font-mono font-bold text-slate-900">{c.credit_note_number}</span> },
    { key: 'date', header: 'Date', render: (c) => <span className="font-mono text-xs">{c.credit_date}</span> },
    {
      key: 'inv',
      header: 'Invoice & Patient',
      render: (c) => (
        <div>
          <p className="font-bold text-slate-900">{c.patient_name}</p>
          <p className="text-[11px] font-mono text-slate-500">Inv: {c.invoice_number}</p>
        </div>
      ),
    },
    { key: 'reason', header: 'Reason', render: (c) => <span className="text-xs text-slate-600">{c.reason}</span> },
    {
      key: 'amount',
      header: 'Credit / Refund',
      align: 'right',
      render: (c) => <span className="font-mono font-bold text-amber-700">₹{Number(c.total_amount || 0).toLocaleString('en-IN')}</span>,
    },
    {
      key: 'pdf',
      header: 'PDF',
      align: 'right',
      render: (c) => (
        <Button
          size="sm"
          variant="outline"
          leftIcon={<Printer className="w-3.5 h-3.5" />}
          onClick={() => openAuthenticatedFile(`/billing/credit-notes/${c.id}/pdf`, `credit-note-${c.credit_note_number}.pdf`)}
        >
          Credit Note PDF
        </Button>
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
            { id: 'credit_notes', label: 'Credit Notes & Refunds', count: creditNotes.length },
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

      {tab === 'invoices' && (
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
      )}
      {tab === 'payments' && (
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
      {tab === 'credit_notes' && (
        <DataTable
          columns={creditNoteColumns}
          rows={creditNotes}
          rowKey={(c) => c.id}
          loading={loading}
          error={error}
          onRetry={loadBilling}
          emptyTitle="No GST credit notes or refunds issued yet"
        />
      )}

      {/* Create Invoice Modal */}
      <Modal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        title="Create GST Tax Invoice"
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setIsCreateOpen(false)}>Cancel</Button>
            <Button type="submit" form="create-inv-form" loading={isSaving}>
              {collectNow ? `Save & Collect ₹${gstTotals.total_amount.toLocaleString('en-IN')}` : 'Save GST Invoice'}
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

          {patientMembership && (
            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-bold text-indigo-950">
                  Active Member: {patientMembership.plan_name} ({patientMembership.membership_number})
                </p>
                <p className="text-indigo-700">
                  Balance: <strong>{patientMembership.points_balance} pts</strong> • Plan Discounts: Consult{' '}
                  {patientMembership.consultation_discount_pct}% / Proc {patientMembership.procedure_discount_pct}%
                </p>
              </div>
              <div className="flex items-center gap-2">
                {Number(patientMembership.points_balance || 0) > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const rawSub = items.reduce((s, x) => s + Number(x.unit_price || 0) * Number(x.quantity || 1), 0);
                      const red = calculatePointsRedemptionDiscount(
                        patientMembership.points_balance,
                        patientMembership.points_balance,
                        rawSub,
                      );
                      if (red.pointsToRedeem > 0) {
                        setRedeemPoints(String(red.pointsToRedeem));
                        setInvoiceDiscount(String(Math.round(Number(invoiceDiscount || 0)) + red.rupeeDiscount));
                        notify(`Applied ${red.pointsToRedeem} loyalty points (-₹${red.rupeeDiscount}).`, 'success');
                      }
                    }}
                  >
                    Redeem Max Points
                  </Button>
                )}
              </div>
            </div>
          )}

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
                  if (p) {
                    addLineItem(
                      p.name,
                      Number(p.base_price || p.price || 1500),
                      'PROCEDURE',
                      p.hsn_code || defaultSac,
                      Number(p.gst_rate ?? defaultTaxRate),
                    );
                  }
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

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <FormField label="GST Supply Type">
              <select
                value={supplyType}
                onChange={(e) => setSupplyType(e.target.value as GstSupplyType)}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="INTRA_STATE">Intra-State (CGST + SGST)</option>
                <option value="INTER_STATE">Inter-State (IGST)</option>
              </select>
            </FormField>
            <FormField label="Patient GSTIN (Optional)">
              <input
                type="text"
                value={patientGstin}
                onChange={(e) => setPatientGstin(e.target.value.toUpperCase())}
                placeholder="B2B GSTIN"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Place of Supply">
              <input
                type="text"
                value={placeOfSupply}
                onChange={(e) => setPlaceOfSupply(e.target.value)}
                placeholder="e.g. Maharashtra"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Header Discount (₹)">
              <input
                type="number"
                min={0}
                step="0.01"
                value={invoiceDiscount}
                onChange={(e) => setInvoiceDiscount(e.target.value)}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>

          <div className="flex flex-wrap items-end gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="flex-1 min-w-[140px]">
              <FormField label="Custom Service Item">
                <input
                  type="text"
                  value={customDesc}
                  onChange={(e) => setCustomDesc(e.target.value)}
                  placeholder="e.g. Chemical Peel"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>
            <div className="w-24">
              <FormField label="HSN/SAC">
                <input
                  type="text"
                  value={customHsn}
                  onChange={(e) => setCustomHsn(e.target.value)}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>
            <div className="w-24">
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
            <div className="w-24">
              <FormField label="GST %">
                <select
                  value={customGst}
                  onChange={(e) => setCustomGst(e.target.value)}
                  className={INPUT_CONTROL_CLASS}
                >
                  {['0', '5', '12', '18', '28'].map((r) => (
                    <option key={r} value={r}>{r}%</option>
                  ))}
                </select>
              </FormField>
            </div>
            <Button
              variant="outline"
              size="md"
              onClick={() => {
                if (!customDesc.trim()) return;
                addLineItem(customDesc.trim(), Number(customPrice) || 0, 'CUSTOM', customHsn, Number(customGst || 0));
                setCustomDesc('');
              }}
            >
              Add Item
            </Button>
          </div>

          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
            {items.map((item) => (
              <div key={item.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{item.description}</span>
                  <span className="block text-[10px] font-mono text-slate-500">SAC/HSN: {item.hsn_code}</span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={String(item.gst_rate)}
                    onChange={(e) => {
                      const rate = Number(e.target.value);
                      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, gst_rate: rate } : x)));
                    }}
                    className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-mono bg-slate-50"
                  >
                    {['0', '5', '12', '18', '28'].map((r) => (
                      <option key={r} value={r}>{r}% GST</option>
                    ))}
                  </select>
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
            <div className="px-3.5 py-2.5 bg-slate-50 space-y-1 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Taxable Subtotal {Number(invoiceDiscount) > 0 ? `(After ₹${invoiceDiscount} Discount)` : ''}</span>
                <span className="font-mono">₹{gstTotals.taxable_total.toLocaleString('en-IN')}</span>
              </div>
              {supplyType === 'INTER_STATE' ? (
                <div className="flex justify-between text-slate-600">
                  <span>IGST</span>
                  <span className="font-mono">₹{gstTotals.igst_amount.toFixed(2)}</span>
                </div>
              ) : (
                <div className="flex justify-between text-slate-600">
                  <span>CGST (₹{gstTotals.cgst_amount.toFixed(2)}) + SGST (₹{gstTotals.sgst_amount.toFixed(2)})</span>
                  <span className="font-mono">₹{gstTotals.tax_amount.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-extrabold text-slate-900 pt-1 border-t border-slate-200">
                <span>Invoice Grand Total</span>
                <span>₹{gstTotals.total_amount.toLocaleString('en-IN')}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <input type="checkbox" checked={collectNow} onChange={(e) => setCollectNow(e.target.checked)} />
              <span>Collect full payment immediately</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                title="Optional Due Date"
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs"
              />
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

      {/* Credit Note & Refund Modal */}
      <Modal
        isOpen={Boolean(cnTargetInv)}
        onClose={() => setCnTargetInv(null)}
        title={`Issue GST Credit Note — ${cnTargetInv?.invoice_number || ''}`}
        subtitle={`Patient: ${cnTargetInv?.patient_name || ''} • Invoice Total: ₹${Number(cnTargetInv?.total_amount || 0).toLocaleString('en-IN')}`}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setCnTargetInv(null)}>Cancel</Button>
            <Button type="submit" form="issue-cn-form" loading={isIssuingCn}>Issue Credit Note</Button>
          </>
        }
      >
        <form id="issue-cn-form" onSubmit={handleIssueCreditNote} className="space-y-4">
          <FormField label="Credit / Refund Amount (₹)" required>
            <input
              type="number"
              required
              min={1}
              step="0.01"
              value={cnAmount}
              onChange={(e) => setCnAmount(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Refund Mode">
            <select
              value={cnRefundMode}
              onChange={(e) => setCnRefundMode(e.target.value as any)}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="UPI">UPI Refund</option>
              <option value="Cash">Cash Refund</option>
              <option value="Credit Card">Card Reversal</option>
            </select>
          </FormField>
          <FormField label="Reason for Credit / Refund" required>
            <input
              type="text"
              required
              value={cnReason}
              onChange={(e) => setCnReason(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={cnProcessRefund}
              onChange={(e) => setCnProcessRefund(e.target.checked)}
            />
            <span>Record immediate cash/UPI refund payout in payment ledger</span>
          </label>
        </form>
      </Modal>
    </div>
  );
};
