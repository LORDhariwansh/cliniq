import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Receipt,
  Plus,
  Search,
  Filter,
  IndianRupee,
  CreditCard,
  Smartphone,
  Banknote,
  CheckCircle2,
  AlertCircle,
  FileText,
  Printer,
  ChevronRight,
  User,
  Calendar,
  X,
  XCircle,
  BookOpen,
  Sparkles,
  ArrowUpRight,
} from 'lucide-react';
import { apiRequest, getLocalTodayIso, openAuthenticatedFile } from '../lib/api';

interface PatientOption {
  id: string;
  patient_id: string;
  first_name: string;
  last_name: string;
  phone: string;
}

interface InvoiceItemDraft {
  item_type: string;
  item_name: string;
  unit_price: number;
  quantity: number;
  discount_amount: number;
  tax_amount: number;
  total_price: number;
}

interface InvoiceRecord {
  id: string;
  invoice_number: string;
  invoice_date: string;
  subtotal: number;
  discount_amount: number;
  tax_rate: number;
  tax_amount: number;
  total_amount: number;
  amount_paid: number;
  balance_amount: number;
  status: 'PAID' | 'PARTIAL' | 'UNPAID' | 'CANCELLED';
  patient_name: string;
  patient_number: string;
  doctor_name?: string;
  items: any[];
  payments: any[];
}

export const BillingPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const urlPatientId = searchParams.get('patientId') || searchParams.get('patient_id');

  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Daily Summary Stats
  const [dailySummary, setDailySummary] = useState<any>({
    total_billed: 0,
    total_collected: 0,
    balance_pending: 0,
    by_payment_method: { cash: 0, upi: 0, card: 0, other: 0 },
  });

  // Modal States
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [selectedInvoiceForPayment, setSelectedInvoiceForPayment] = useState<InvoiceRecord | null>(null);

  // Patient Ledger Slideover
  const [ledgerPatientId, setLedgerPatientId] = useState<string | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<any[]>([]);
  const [isLedgerOpen, setIsLedgerOpen] = useState(false);

  // New Invoice Form
  const [selectedPatientId, setSelectedPatientId] = useState<string>(urlPatientId || '');
  const [invoiceDate, setInvoiceDate] = useState<string>(getLocalTodayIso());
  const [taxRate, setTaxRate] = useState<number>(0);
  const [invoiceItems, setInvoiceItems] = useState<InvoiceItemDraft[]>([
    {
      item_type: 'CONSULTATION',
      item_name: 'Dermatology Consultation Fee',
      unit_price: 500,
      quantity: 1,
      discount_amount: 0,
      tax_amount: 0,
      total_price: 500,
    },
  ]);

  // Payment Form State
  const [paymentAmount, setPaymentAmount] = useState<number>(500);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'UPI' | 'CARD'>('UPI');
  const [paymentRefNumber, setPaymentRefNumber] = useState('');

  // Status & Feedback
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    fetchInvoices();
    fetchDailySummary();
    fetchPatients();
    const handleSync = (e: Event) => {
      const tbl = (e as CustomEvent)?.detail?.table;
      if (!tbl || tbl === '*' || tbl === 'invoices' || tbl === 'payments') {
        fetchInvoices();
        fetchDailySummary();
      }
    };
    window.addEventListener('cliniq:realtime-sync', handleSync);
    return () => window.removeEventListener('cliniq:realtime-sync', handleSync);
  }, []);

  const fetchPatients = async () => {
    try {
      const data = await apiRequest<any[]>('/patients');
      setPatients(
        data.map((p) => ({
          id: p.id,
          patient_id: p.patient_id,
          first_name: p.first_name,
          last_name: p.last_name,
          phone: p.phone,
        }))
      );
      if (!selectedPatientId && data.length > 0) {
        setSelectedPatientId(data[0].id);
      }
    } catch {
      // Ignore
    }
  };

  const fetchInvoices = async () => {
    setIsLoading(true);
    try {
      const data = await apiRequest<InvoiceRecord[]>('/billing/invoices');
      setInvoices(data);
    } catch (err) {
      console.error('Failed to fetch invoices:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchDailySummary = async () => {
    try {
      const data = await apiRequest<any>('/billing/summary/daily');
      setDailySummary(data);
    } catch {
      // Ignore
    }
  };

  const handleAddItem = (presetType: 'CONSULTATION' | 'PROCEDURE' | 'PHARMACY') => {
    let name = 'Dermatology Consultation';
    let price = 500;
    if (presetType === 'PROCEDURE') {
      name = 'Chemical Peel (Salicylic / Glycolic)';
      price = 2000;
    } else if (presetType === 'PHARMACY') {
      name = 'Prescription Topicals & Sunscreen';
      price = 850;
    }

    setInvoiceItems((prev) => [
      ...prev,
      {
        item_type: presetType,
        item_name: name,
        unit_price: price,
        quantity: 1,
        discount_amount: 0,
        tax_amount: 0,
        total_price: price,
      },
    ]);
  };

  const handleUpdateItem = (index: number, field: keyof InvoiceItemDraft, value: any) => {
    setInvoiceItems((prev) => {
      const copy = [...prev];
      const item = { ...copy[index], [field]: value };
      const sub = Number(item.unit_price || 0) * Number(item.quantity || 1);
      const disc = Number(item.discount_amount || 0);
      item.total_price = Math.max(0, sub - disc);
      copy[index] = item;
      return copy;
    });
  };

  const handleRemoveItem = (index: number) => {
    setInvoiceItems((prev) => prev.filter((_, i) => i !== index));
  };

  const calculateSubtotal = () => invoiceItems.reduce((acc, it) => acc + it.total_price, 0);

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatientId) {
      setErrorMessage('Please select a patient for this invoice');
      return;
    }
    if (invoiceItems.length === 0) {
      setErrorMessage('Invoice must contain at least one line item');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const sub = calculateSubtotal();
    const taxAmt = (sub * taxRate) / 100;
    const grand = sub + taxAmt;

    const payload = {
      patient_id: selectedPatientId,
      invoice_date: invoiceDate,
      subtotal: sub,
      discount_amount: 0,
      tax_rate: taxRate,
      tax_amount: taxAmt,
      total_amount: grand,
      items: invoiceItems,
    };

    try {
      const created = await apiRequest<any>('/billing/invoices', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setSuccessMessage(`Invoice ${created.invoice_number} created successfully!`);
      setIsCreateModalOpen(false);
      fetchInvoices();
      fetchDailySummary();
    } catch (err: any) {
      setErrorMessage(err.message || 'Error creating invoice');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenPaymentModal = (inv: InvoiceRecord) => {
    setSelectedInvoiceForPayment(inv);
    setPaymentAmount(inv.balance_amount);
    setPaymentMethod('UPI');
    setPaymentRefNumber('');
    setIsPaymentModalOpen(true);
  };

  const handleCollectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoiceForPayment) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const payload = {
      payment_date: getLocalTodayIso(),
      amount: Number(paymentAmount),
      payment_method: paymentMethod,
      transaction_reference: paymentRefNumber || null,
      notes: 'Front-desk counter collection',
    };

    try {
      await apiRequest(`/billing/invoices/${selectedInvoiceForPayment.id}/payments`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setSuccessMessage(`Payment of ₹${paymentAmount} collected successfully!`);
      setIsPaymentModalOpen(false);
      fetchInvoices();
      fetchDailySummary();
    } catch (err: any) {
      setErrorMessage(err.message || 'Payment recording failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenLedger = async (patientId: string) => {
    setLedgerPatientId(patientId);
    setIsLedgerOpen(true);
    try {
      const data = await apiRequest<any[]>(`/billing/ledger/${patientId}`);
      setLedgerEntries(data);
    } catch {
      setLedgerEntries([]);
    }
  };

  const handlePrintPdf = (invoiceId: string) => {
    openAuthenticatedFile(`/billing/invoices/${invoiceId}/pdf`, `invoice-${invoiceId}.pdf`).catch((err: any) =>
      setErrorMessage(err?.message || 'Unable to generate invoice PDF')
    );
  };

  const filteredInvoices = invoices.filter((inv) => {
    if (statusFilter !== 'ALL' && inv.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchInv = inv.invoice_number.toLowerCase().includes(q);
      const matchPatient = inv.patient_name?.toLowerCase().includes(q);
      const matchPT = inv.patient_number?.toLowerCase().includes(q);
      if (!matchInv && !matchPatient && !matchPT) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Notifications */}
      {successMessage && (
        <div className="p-4 bg-green-50 border border-green-200 text-green-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-green-600" />
          <span>{successMessage}</span>
        </div>
      )}
      {errorMessage && (
        <div className="p-4 bg-coral-50 border border-coral-200 text-coral-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <AlertCircle className="w-4 h-4 text-coral-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Header Card */}
      <div className="bg-white p-6 rounded-2xl border border-[#E8ECF4] shadow-card flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-green-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Revenue Cycle Management</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Billing, Invoices & Counter Collections
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Itemized consultation and procedure charges, GST receipts, split payment methods, and ledger logs.
          </p>
        </div>

        <button
          onClick={() => setIsCreateModalOpen(true)}
          className="flex items-center gap-2 px-5 py-3 bg-green-600 hover:bg-green-700 active:bg-green-800 text-white rounded-xl text-sm font-bold shadow-md shadow-green-500/25 transition-all"
        >
          <Plus className="w-4 h-4" />
          <span>+ Create New Invoice</span>
        </button>
      </div>

      {/* Daily Revenue KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Today's Invoiced</span>
          <div className="text-3xl font-extrabold text-[#20243A] font-mono mt-1">
            ₹{dailySummary.total_billed?.toLocaleString('en-IN') || 0}
          </div>
          <p className="text-xs text-slate-400 mt-1">Total invoiced today</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-green-600 uppercase tracking-wider">Today's Collections</span>
          <div className="text-3xl font-extrabold text-green-600 font-mono mt-1">
            ₹{dailySummary.total_collected?.toLocaleString('en-IN') || 0}
          </div>
          <p className="text-xs text-green-700 mt-1">Cleared revenue</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-coral-600 uppercase tracking-wider">Pending Outstanding</span>
          <div className="text-3xl font-extrabold text-coral-600 font-mono mt-1">
            ₹{dailySummary.balance_pending?.toLocaleString('en-IN') || 0}
          </div>
          <p className="text-xs text-coral-700 mt-1">Due balance</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-blue-600 uppercase tracking-wider">Payment Breakdown</span>
          <div className="space-y-1 mt-2 text-xs font-mono">
            <div className="flex justify-between">
              <span className="text-slate-500">UPI / QR:</span>
              <span className="font-bold text-[#20243A]">₹{dailySummary.by_payment_method?.upi || 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Cash:</span>
              <span className="font-bold text-[#20243A]">₹{dailySummary.by_payment_method?.cash || 0}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Control Bar: Filters & Search */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-card">
        <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar">
          {['ALL', 'UNPAID', 'PARTIAL', 'PAID'].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                statusFilter === st
                  ? 'bg-green-600 text-white shadow-xs'
                  : 'bg-[#F7F8FC] text-slate-600 hover:bg-slate-100'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search invoice number, patient, PT ID..."
            className="w-full bg-[#F7F8FC] pl-9 pr-3 py-2 rounded-xl text-xs border border-[#E8ECF4] focus:outline-none focus:border-green-500 focus:bg-white"
          />
        </div>
      </div>

      {/* Invoices List Table */}
      <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card overflow-hidden">
        <div className="overflow-x-auto">
          {isLoading ? (
            <div className="p-12 text-center text-slate-400">
              <div className="w-8 h-8 border-2 border-green-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
              <p className="text-xs font-mono">Loading invoices...</p>
            </div>
          ) : filteredInvoices.length > 0 ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F8FC] border-b border-[#E8ECF4] text-slate-500 uppercase tracking-wider font-bold">
                  <th className="py-3 px-5">Invoice No</th>
                  <th className="py-3 px-5">Date</th>
                  <th className="py-3 px-5">Patient Name</th>
                  <th className="py-3 px-5">Total Amount</th>
                  <th className="py-3 px-5">Paid</th>
                  <th className="py-3 px-5">Balance</th>
                  <th className="py-3 px-5">Status</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8ECF4]">
                {filteredInvoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3.5 px-5 font-mono font-bold text-green-700">
                      {inv.invoice_number}
                    </td>
                    <td className="py-3.5 px-5 font-mono text-slate-600">{inv.invoice_date}</td>
                    <td className="py-3.5 px-5">
                      <p className="font-bold text-[#20243A]">{inv.patient_name}</p>
                      <p className="text-[10px] text-slate-400 font-mono">{inv.patient_number}</p>
                    </td>
                    <td className="py-3.5 px-5 font-mono font-bold text-[#20243A]">
                      ₹{inv.total_amount?.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3.5 px-5 font-mono text-green-600 font-semibold">
                      ₹{inv.amount_paid?.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3.5 px-5 font-mono text-coral-600 font-bold">
                      ₹{inv.balance_amount?.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3.5 px-5">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                          inv.status === 'PAID'
                            ? 'bg-green-100 text-green-800'
                            : inv.status === 'PARTIAL'
                            ? 'bg-orange-100 text-orange-800'
                            : 'bg-coral-100 text-coral-800'
                        }`}
                      >
                        {inv.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 text-right space-x-1.5">
                      {inv.balance_amount > 0 && (
                        <button
                          onClick={() => handleOpenPaymentModal(inv)}
                          className="px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-xl font-bold shadow-xs transition-colors"
                        >
                          Collect
                        </button>
                      )}
                      <button
                        onClick={() => handlePrintPdf(inv.id)}
                        className="p-1.5 bg-[#F7F8FC] hover:bg-slate-200 text-slate-600 rounded-lg transition-colors"
                        title="Print PDF Receipt"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-12 text-center text-slate-400 text-xs">
              No invoices found for this query.
            </div>
          )}
        </div>
      </div>

      {/* Create Invoice Modal */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white w-full max-w-2xl rounded-2xl shadow-modal border border-[#E8ECF4] p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <h3 className="text-base font-bold text-[#20243A]">Generate Clinical Invoice</h3>
              <button onClick={() => setIsCreateModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateInvoice} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Select Patient *</label>
                  <select
                    value={selectedPatientId}
                    onChange={(e) => setSelectedPatientId(e.target.value)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                    required
                  >
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.first_name} {p.last_name} ({p.patient_id})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Invoice Date</label>
                  <input
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-mono"
                  />
                </div>
              </div>

              {/* Line Items Builder */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="font-bold text-slate-700">Line Items & Charges</label>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleAddItem('CONSULTATION')}
                      className="px-2.5 py-1 bg-[#F7F8FC] hover:bg-slate-100 text-slate-700 rounded-lg font-bold text-[11px]"
                    >
                      + Consultation
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddItem('PROCEDURE')}
                      className="px-2.5 py-1 bg-[#F7F8FC] hover:bg-slate-100 text-slate-700 rounded-lg font-bold text-[11px]"
                    >
                      + Procedure
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddItem('PHARMACY')}
                      className="px-2.5 py-1 bg-[#F7F8FC] hover:bg-slate-100 text-slate-700 rounded-lg font-bold text-[11px]"
                    >
                      + Pharmacy
                    </button>
                  </div>
                </div>

                <div className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar">
                  {invoiceItems.map((item, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] flex items-center gap-3"
                    >
                      <input
                        type="text"
                        value={item.item_name}
                        onChange={(e) => handleUpdateItem(idx, 'item_name', e.target.value)}
                        className="flex-1 bg-white border border-[#E8ECF4] rounded-lg p-1.5 font-bold text-[#20243A]"
                      />
                      <input
                        type="number"
                        min={0}
                        value={item.unit_price}
                        onChange={(e) => handleUpdateItem(idx, 'unit_price', parseFloat(e.target.value) || 0)}
                        className="w-24 bg-white border border-[#E8ECF4] rounded-lg p-1.5 font-mono text-right"
                      />
                      <span className="font-mono font-bold text-[#20243A]">₹{item.total_price}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(idx)}
                        className="text-slate-400 hover:text-coral-600 p-1"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Total Calculation */}
              <div className="p-4 bg-green-50/60 border border-green-200/80 rounded-xl flex items-center justify-between text-sm">
                <span className="font-bold text-green-900">Total Invoice Amount:</span>
                <span className="font-extrabold text-green-800 text-xl font-mono">
                  ₹{calculateSubtotal().toLocaleString('en-IN')}
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-green-600 hover:bg-green-700 text-white font-bold rounded-xl shadow-xs"
                >
                  {isSubmitting ? 'Creating...' : 'Generate Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Collect Payment Modal */}
      {isPaymentModalOpen && selectedInvoiceForPayment && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-modal border border-[#E8ECF4] p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <div>
                <h3 className="text-base font-bold text-[#20243A]">Collect Payment</h3>
                <p className="text-slate-500 font-mono mt-0.5">
                  Invoice #{selectedInvoiceForPayment.invoice_number}
                </p>
              </div>
              <button onClick={() => setIsPaymentModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCollectPayment} className="space-y-4">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Amount to Collect (₹) *</label>
                <input
                  type="number"
                  min={1}
                  max={selectedInvoiceForPayment.balance_amount}
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-lg font-bold text-[#20243A] font-mono"
                  required
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Payment Method</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['UPI', 'CASH', 'CARD'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPaymentMethod(m)}
                      className={`p-2.5 rounded-xl font-bold border transition-all ${
                        paymentMethod === m
                          ? 'bg-green-600 text-white border-green-600 shadow-xs'
                          : 'bg-[#F7F8FC] text-slate-700 border-[#E8ECF4]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Transaction Ref / UTR / Note</label>
                <input
                  type="text"
                  placeholder="e.g. UPI Ref: 31209848123"
                  value={paymentRefNumber}
                  onChange={(e) => setPaymentRefNumber(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsPaymentModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-green-600 hover:bg-green-700 text-white font-bold rounded-xl shadow-xs"
                >
                  {isSubmitting ? 'Recording...' : 'Record Payment & Issue Receipt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
