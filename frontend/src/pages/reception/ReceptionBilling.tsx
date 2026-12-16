import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Receipt,
  Trash2,
  Printer,
  CheckCircle2,
  Search,
  AlertCircle
} from 'lucide-react';
import { apiRequest, getLocalTodayIso, openAuthenticatedFile } from '../../lib/api';

interface BillingItem {
  id: string;
  item_type: 'CONSULTATION' | 'PROCEDURE' | 'PHARMACY' | 'PACKAGE';
  description: string;
  quantity: number;
  unit_price: number;
  total: number;
}

interface PatientSummary {
  id: string;
  name: string;
  phone: string;
  mrn: string;
}

export const ReceptionBilling: React.FC = () => {
  const [searchParams] = useSearchParams();
  const patientParam = searchParams.get('patient') || searchParams.get('patient_id');

  const [patientSearch, setPatientSearch] = useState('');
  const [searchResults, setSearchResults] = useState<PatientSummary[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<PatientSummary | null>(null);
  const [defaultDoctorId, setDefaultDoctorId] = useState<string>('');
  const [procedures, setProcedures] = useState<any[]>([]);
  const [recentInvoices, setRecentInvoices] = useState<any[]>([]);

  const [paymentMode, setPaymentMode] = useState<'UPI' | 'CASH' | 'CARD'>('UPI');
  const [items, setItems] = useState<BillingItem[]>([
    { id: '1', item_type: 'CONSULTATION', description: 'Dermatology Consultation Fee', quantity: 1, unit_price: 600, total: 600 },
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [isGenerated, setIsGenerated] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [createdInvoiceId, setCreatedInvoiceId] = useState<string | null>(null);
  const [settledInfo, setSettledInfo] = useState<{ amount: number; name: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadPatientById = async (pid: string) => {
    try {
      const p = await apiRequest<any>(`/patients/${pid}`);
      setSelectedPatient({
        id: p.id,
        name: p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim(),
        phone: p.phone,
        mrn: p.patient_id,
      });
    } catch {
      // Ignore invalid query UUID
    }
  };

  const loadRecentInvoices = async (pid?: string) => {
    try {
      const url = pid ? `/billing/invoices?patient_id=${pid}&limit=10` : '/billing/invoices?limit=10';
      const data = await apiRequest<any[]>(url);
      setRecentInvoices(Array.isArray(data) ? data : []);
    } catch {
      setRecentInvoices([]);
    }
  };

  useEffect(() => {
    apiRequest<any[]>('/clinic/doctors')
      .then((docs) => {
        const active = (docs || []).find((d) => d.is_active) || docs?.[0];
        if (active?.id) setDefaultDoctorId(active.id);
      })
      .catch(() => {});

    apiRequest<any[]>('/procedures/catalogue')
      .then((list) => setProcedures(Array.isArray(list) ? list.slice(0, 4) : []))
      .catch(() => {});

    if (patientParam) {
      loadPatientById(patientParam);
      loadRecentInvoices(patientParam);
    } else {
      loadRecentInvoices();
    }

    const handleSync = (e: Event) => {
      const tbl = (e as CustomEvent)?.detail?.table;
      if (!tbl || tbl === '*' || tbl === 'invoices' || tbl === 'payments') {
        loadRecentInvoices(patientParam || undefined);
      }
    };
    window.addEventListener('cliniq:realtime-sync', handleSync);
    return () => window.removeEventListener('cliniq:realtime-sync', handleSync);
  }, [patientParam]);

  useEffect(() => {
    if (patientSearch.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const list = await apiRequest<any[]>(`/patients?q=${encodeURIComponent(patientSearch.trim())}&limit=8`);
        setSearchResults(
          (list || []).map((p) => ({
            id: p.id,
            name: p.full_name,
            phone: p.phone,
            mrn: p.patient_id,
          }))
        );
      } catch {
        setSearchResults([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [patientSearch]);

  const addItem = (desc: string, price: number, itemType: BillingItem['item_type'] = 'CONSULTATION') => {
    setItems((prev) => [
      ...prev,
      {
        id: `${Date.now()}_${Math.random()}`,
        item_type: itemType,
        description: desc,
        quantity: 1,
        unit_price: price,
        total: price,
      },
    ]);
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  const subtotal = items.reduce((sum, item) => sum + item.total, 0);
  const total = subtotal;

  const handleGenerateInvoice = async () => {
    if (!selectedPatient || items.length === 0) {
      setErrorMsg('Please select a patient and at least one billable item.');
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);
    setIsGenerated(false);

    try {
      const inv = await apiRequest<any>('/billing/invoices', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: selectedPatient.id,
          doctor_id: defaultDoctorId || null,
          invoice_date: getLocalTodayIso(),
          tax_rate: 0.0,
          notes: `Front-desk billing via ${paymentMode}`,
          items: items.map((i) => ({
            item_type: i.item_type,
            item_name: i.description,
            unit_price: i.unit_price,
            quantity: i.quantity,
            discount_amount: 0.0,
            tax_amount: 0.0,
            total_price: i.total,
          })),
        }),
      });

      const backendMethod =
        paymentMode === 'CASH' ? 'Cash' : paymentMode === 'CARD' ? 'Credit Card' : 'UPI';

      if (inv?.id && total > 0) {
        await apiRequest(`/billing/invoices/${inv.id}/payments`, {
          method: 'POST',
          body: JSON.stringify({
            invoice_id: inv.id,
            amount: total,
            payment_method: backendMethod,
            notes: 'Collected at front desk station',
          }),
        });
      }

      setInvoiceNumber(inv.invoice_number);
      setCreatedInvoiceId(inv.id);
      setSettledInfo({ amount: total, name: selectedPatient.name });
      setIsGenerated(true);
      await loadRecentInvoices(selectedPatient.id);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to save invoice & collect payment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCollectExistingInvoice = async (inv: any) => {
    const dueAmount = Number(inv.balance_amount ?? inv.total_amount ?? 0);
    if (!inv?.id || dueAmount <= 0) return;

    setSettlingId(inv.id);
    setErrorMsg(null);
    const backendMethod =
      paymentMode === 'CASH' ? 'Cash' : paymentMode === 'CARD' ? 'Credit Card' : 'UPI';
    try {
      await apiRequest(`/billing/invoices/${inv.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          invoice_id: inv.id,
          amount: dueAmount,
          payment_method: backendMethod,
          notes: 'Settled unpaid balance at front desk station',
        }),
      });
      setInvoiceNumber(inv.invoice_number);
      setCreatedInvoiceId(inv.id);
      setSettledInfo({ amount: dueAmount, name: inv.patient_name || 'Patient' });
      setIsGenerated(true);
      await loadRecentInvoices(selectedPatient?.id);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to settle invoice payment.');
    } finally {
      setSettlingId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-[#20243A]">Front-Desk Invoicing &amp; Receipts</h1>
          <p className="text-sm text-slate-500 font-medium">
            Collect consultation &amp; procedure fees, issue GST receipts, and update patient ledger.
          </p>
        </div>
        <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-green-50 border border-green-200 text-green-700 text-xs font-bold">
          <Receipt className="w-4 h-4 text-green-600" />
          <span>GST Exempt Healthcare Billing</span>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-5">
          {/* Patient Selection */}
          <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-4">
            <h2 className="text-sm font-bold text-[#20243A] uppercase tracking-wider">1. Patient Details</h2>
            {selectedPatient ? (
              <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200/80 flex items-center justify-between">
                <div>
                  <p className="font-extrabold text-base text-blue-950">{selectedPatient.name}</p>
                  <p className="text-xs text-blue-800 font-semibold mt-0.5">
                    MRN: {selectedPatient.mrn} • Phone: {selectedPatient.phone}
                  </p>
                </div>
                <button
                  onClick={() => {
                    setSelectedPatient(null);
                    setIsGenerated(false);
                  }}
                  className="text-xs font-bold text-blue-700 hover:underline"
                >
                  Change Patient
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={patientSearch}
                    onChange={(e) => setPatientSearch(e.target.value)}
                    placeholder="Type patient name, MRN, or mobile number..."
                    className="w-full pl-10 pr-4 py-3 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-semibold focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
                {searchResults.length > 0 && (
                  <div className="border border-[#E8ECF4] rounded-2xl divide-y divide-[#E8ECF4] bg-white overflow-hidden">
                    {searchResults.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedPatient(p);
                          setPatientSearch('');
                          setSearchResults([]);
                          loadRecentInvoices(p.id);
                        }}
                        className="w-full px-4 py-3 text-left hover:bg-blue-50/60 flex items-center justify-between text-xs"
                      >
                        <span className="font-bold text-[#20243A]">{p.name}</span>
                        <span className="text-slate-500">{p.mrn} • {p.phone}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Quick Service Presets */}
          <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-3">
            <h2 className="text-sm font-bold text-[#20243A] uppercase tracking-wider">2. Add Service / Procedure</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => addItem('Dermatology Consultation', 600, 'CONSULTATION')}
                className="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs transition-colors"
              >
                + Consultation (₹600)
              </button>
              <button
                type="button"
                onClick={() => addItem('Follow-Up Consultation', 400, 'CONSULTATION')}
                className="px-3.5 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-700 font-bold text-xs transition-colors"
              >
                + Follow-Up (₹400)
              </button>
              {procedures.map((proc) => (
                <button
                  key={proc.id}
                  type="button"
                  onClick={() => addItem(proc.name, Number(proc.default_price || 1500), 'PROCEDURE')}
                  className="px-3.5 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-700 font-bold text-xs transition-colors"
                >
                  + {proc.name} (₹{proc.default_price})
                </button>
              ))}
            </div>
          </div>

          {/* Items Table */}
          <div className="bg-white rounded-3xl border border-[#E8ECF4] shadow-xs overflow-hidden">
            <div className="p-4 border-b border-[#E8ECF4] bg-[#F7F8FC]">
              <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider">3. Invoice Line Items</h2>
            </div>
            <div className="p-4 space-y-3">
              {items.map((item) => (
                <div key={item.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200/60">
                  <div className="flex-1">
                    <p className="font-bold text-sm text-[#20243A]">{item.description}</p>
                    <p className="text-xs text-slate-500 font-semibold mt-0.5">
                      {item.item_type} • Qty: {item.quantity} × ₹{item.unit_price}
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="font-extrabold text-base text-[#20243A]">₹{item.total}</span>
                    <button
                      onClick={() => removeItem(item.id)}
                      className="text-slate-400 hover:text-red-600 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Payment Mode & Receipt Summary */}
        <div className="space-y-5">
          <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-5">
            <h2 className="text-sm font-bold text-[#20243A] uppercase tracking-wider">Payment Method</h2>

            <div className="grid grid-cols-3 gap-2">
              {(['UPI', 'CASH', 'CARD'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPaymentMode(mode)}
                  className={`py-3 px-2 rounded-xl text-xs font-extrabold border transition-all ${
                    paymentMode === mode
                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <div className="flex justify-between text-sm text-slate-600 font-medium">
                <span>Subtotal</span>
                <span>₹{subtotal}</span>
              </div>
              <div className="flex justify-between text-sm text-slate-600 font-medium">
                <span>Healthcare Tax (Exempt)</span>
                <span>₹0.00</span>
              </div>
              <div className="flex justify-between text-lg font-extrabold text-[#20243A] pt-2 border-t border-slate-200">
                <span>Total Due</span>
                <span className="text-blue-600">₹{total}</span>
              </div>
            </div>

            <button
              onClick={handleGenerateInvoice}
              disabled={!selectedPatient || items.length === 0 || isSubmitting}
              className="w-full py-4 rounded-2xl bg-gradient-to-r from-blue-600 to-teal-600 hover:opacity-95 text-white font-extrabold text-base shadow-lg shadow-blue-500/25 flex items-center justify-center gap-2 transition-all disabled:opacity-50"
            >
              <Printer className="w-5 h-5" />
              <span>{isSubmitting ? 'Saving Receipt...' : `Collect ₹${total} & Issue Receipt`}</span>
            </button>
          </div>

          {isGenerated && (
            <div className="p-5 rounded-3xl bg-green-50 border border-green-200 space-y-3 animate-fadeIn">
              <div className="flex items-center gap-2 text-green-800 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5 text-green-600" />
                <span>Receipt Recorded in Ledger</span>
              </div>
              <p className="text-xs text-green-700 font-medium">
                Invoice <strong>{invoiceNumber}</strong> for {settledInfo?.name || selectedPatient?.name || 'Patient'} (₹{settledInfo?.amount ?? total} settled via {paymentMode}).
              </p>
              <div className="flex gap-2 pt-1">
                {createdInvoiceId && (
                  <button
                    onClick={() => openAuthenticatedFile(`/billing/invoices/${createdInvoiceId}/pdf`, `${invoiceNumber}.pdf`).catch((e) => setErrorMsg(e.message))}
                    className="flex-1 py-2 rounded-xl bg-green-600 text-white text-xs font-bold hover:bg-green-700 transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Printer className="w-4 h-4" />
                    Print Receipt PDF
                  </button>
                )}
                <button
                  onClick={() => setIsGenerated(false)}
                  className="px-3 py-2 rounded-xl bg-white text-green-800 text-xs font-bold border border-green-300"
                >
                  Done
                </button>
              </div>
            </div>
          )}

          {/* Recent Patient / Clinic Receipts */}
          {recentInvoices.length > 0 && (
            <div className="bg-white p-5 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-3">
              <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Recent Invoices</h3>
              <div className="space-y-2">
                {recentInvoices.slice(0, 5).map((inv) => {
                  const dueAmount = Number(inv.balance_amount ?? 0);
                  const isUnpaid = inv.status !== 'PAID' && dueAmount > 0;
                  return (
                    <div key={inv.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-[#20243A] truncate">{inv.invoice_number}</p>
                        <p className="text-slate-500 truncate">
                          {inv.patient_name} •{' '}
                          <span className={isUnpaid ? 'text-amber-700 font-bold' : 'text-emerald-700 font-bold'}>
                            {inv.status}
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        {isUnpaid && (
                          <button
                            onClick={() => handleCollectExistingInvoice(inv)}
                            disabled={settlingId === inv.id}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold transition-colors disabled:opacity-50"
                          >
                            {settlingId === inv.id ? '...' : `Pay ₹${dueAmount}`}
                          </button>
                        )}
                        <button
                          onClick={() => openAuthenticatedFile(`/billing/invoices/${inv.id}/pdf`, `${inv.invoice_number}.pdf`).catch(() => {})}
                          className="px-2.5 py-1 bg-white border border-slate-200 rounded-lg font-bold text-blue-600 hover:bg-blue-50"
                        >
                          PDF ₹{inv.total_amount}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
