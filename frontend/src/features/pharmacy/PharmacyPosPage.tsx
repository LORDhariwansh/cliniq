import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  FileText,
  IndianRupee,
  PackageCheck,
  Pill,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { apiRequest, getLocalTodayIso, openAuthenticatedFile } from '../../lib/api';
import { computeInvoiceGstTotals, GstSupplyType } from '../../lib/gstCalculator';
import { FormField, INPUT_CONTROL_CLASS } from '../../components/forms/FormField';
import { FilterPanel } from '../../components/shared/FilterPanel';
import { PageHeader } from '../../components/shared/PageHeader';
import { SearchBar } from '../../components/shared/SearchBar';
import { StatCard } from '../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../components/tables/DataTable';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Tabs } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/ToastNotification';

interface PosCartItem {
  key: string;
  batch_id: string;
  medicine_id: string;
  medicine_name: string;
  batch_number: string;
  expiry_date: string;
  hsn_code: string;
  gst_rate: number;
  max_stock: number;
  quantity: number;
  unit_price: number;
}

export const PharmacyPosPage: React.FC = () => {
  const { notify } = useToast();

  const [tab, setTab] = useState<'POS' | 'SALES' | 'RETURNS'>('POS');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [medicines, setMedicines] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [pendingRx, setPendingRx] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [returns, setReturns] = useState<any[]>([]);
  const [patientQuery, setPatientQuery] = useState('');
  const [patientMatches, setPatientMatches] = useState<any[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<any | null>(null);
  const [walkinMode, setWalkinMode] = useState(false);
  const [walkinName, setWalkinName] = useState('');
  const [walkinPhone, setWalkinPhone] = useState('');
  const [linkedRxId, setLinkedRxId] = useState<string | null>(null);
  const [linkedRxNumber, setLinkedRxNumber] = useState<string | null>(null);

  const [cart, setCart] = useState<PosCartItem[]>([]);
  const [supplyType, setSupplyType] = useState<GstSupplyType>('INTRA_STATE');
  const [taxInclusive, setTaxInclusive] = useState(true);
  const [discountAmount, setDiscountAmount] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'UPI' | 'Credit Card'>('UPI');
  const [saleNotes, setSaleNotes] = useState('');
  const [isDispensing, setIsDispensing] = useState(false);

  // Return modal
  const [returnTargetSale, setReturnTargetSale] = useState<any | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState('Patient returned unopened pack');
  const [returnMethod, setReturnMethod] = useState<'Cash' | 'UPI'>('Cash');
  const [isReturning, setIsReturning] = useState(false);

  const todayIso = getLocalTodayIso();

  const loadPosData = async () => {
    setLoading(true);
    try {
      const [medList, batchList, rxList, saleList, retList] = await Promise.all([
        apiRequest<any[]>('/inventory/medicines').catch(() => []),
        apiRequest<any[]>('/inventory/batches').catch(() => []),
        apiRequest<any[]>('/pharmacy/pending-prescriptions').catch(() => []),
        apiRequest<any[]>('/pharmacy/sales').catch(() => []),
        apiRequest<any[]>('/pharmacy/returns').catch(() => []),
      ]);
      setMedicines(Array.isArray(medList) ? medList : []);
      setBatches(Array.isArray(batchList) ? batchList : []);
      setPendingRx(Array.isArray(rxList) ? rxList : []);
      setSales(Array.isArray(saleList) ? saleList : []);
      setReturns(Array.isArray(retList) ? retList : []);
    } catch (err: any) {
      notify(err?.message || 'Failed to load pharmacy POS data', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPosData();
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

  const medById = useMemo(() => {
    const map: Record<string, any> = {};
    medicines.forEach((m) => {
      map[m.id] = m;
    });
    return map;
  }, [medicines]);

  const enrichedBatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return batches
      .filter((b) => Number(b.current_stock || 0) > 0)
      .map((b) => {
        const med = medById[b.medicine_id] || {};
        const isExpired = Boolean(b.expiry_date && b.expiry_date < todayIso);
        const daysToExp = b.expiry_date
          ? Math.ceil((new Date(b.expiry_date).getTime() - new Date(todayIso).getTime()) / 86400000)
          : 999;
        return {
          ...b,
          medicine_name: b.medicine_name || med.name || 'Medicine',
          generic_name: med.generic_name || '',
          hsn_code: med.hsn_code || '3004',
          gst_rate: Number(med.gst_rate ?? 12),
          selling_price: Number(b.mrp || med.selling_price || 0),
          isExpired,
          isExpiringSoon: !isExpired && daysToExp <= 30,
        };
      })
      .filter((b) => {
        if (!q) return true;
        return (
          String(b.medicine_name).toLowerCase().includes(q) ||
          String(b.generic_name).toLowerCase().includes(q) ||
          String(b.batch_number).toLowerCase().includes(q) ||
          String(b.hsn_code).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => String(a.expiry_date).localeCompare(String(b.expiry_date)));
  }, [batches, medById, search, todayIso]);

  const addBatchToCart = (batch: any, requestedQty = 1) => {
    if (batch.isExpired) {
      notify(`Blocked: Batch ${batch.batch_number} expired on ${batch.expiry_date}.`, 'error');
      return;
    }
    setCart((prev) => {
      const existing = prev.find((c) => c.batch_id === batch.id);
      if (existing) {
        const nextQty = Math.min(batch.current_stock, existing.quantity + requestedQty);
        return prev.map((c) => (c.batch_id === batch.id ? { ...c, quantity: nextQty } : c));
      }
      return [
        ...prev,
        {
          key: batch.id,
          batch_id: batch.id,
          medicine_id: batch.medicine_id,
          medicine_name: batch.medicine_name,
          batch_number: batch.batch_number,
          expiry_date: batch.expiry_date,
          hsn_code: batch.hsn_code || '3004',
          gst_rate: Number(batch.gst_rate ?? 12),
          max_stock: Number(batch.current_stock || 0),
          quantity: Math.min(Number(batch.current_stock || 1), Math.max(1, requestedQty)),
          unit_price: Number(batch.selling_price || batch.mrp || 0),
        },
      ];
    });
  };

  const handleLoadPrescription = (rx: any) => {
    setLinkedRxId(rx.id);
    setLinkedRxNumber(rx.prescription_number);
    setWalkinMode(false);
    if (rx.patient_id) {
      setSelectedPatient({
        id: rx.patient_id,
        full_name: rx.patient_name,
        patient_id: rx.patient_code,
        phone: rx.patient_phone,
      });
    }

    let matchedCount = 0;
    const missingNames: string[] = [];
    (rx.items || []).forEach((rxItem: any) => {
      const targetName = String(rxItem.medicine_name || '').toLowerCase().trim();
      const nonExpiredMatch = enrichedBatches.find(
        (b) =>
          !b.isExpired &&
          b.current_stock > 0 &&
          (b.medicine_id === rxItem.medicine_id ||
            b.medicine_name.toLowerCase().includes(targetName) ||
            targetName.includes(b.medicine_name.toLowerCase())),
      );
      if (nonExpiredMatch) {
        addBatchToCart(nonExpiredMatch, Number(rxItem.quantity || 1));
        matchedCount += 1;
      } else {
        missingNames.push(rxItem.medicine_name);
      }
    });

    if (matchedCount > 0) {
      notify(
        `Loaded ${matchedCount} item(s) from ${rx.prescription_number}${
          missingNames.length > 0 ? `. Out of stock / unmatched: ${missingNames.join(', ')}` : ''
        }`,
        missingNames.length > 0 ? 'warning' : 'success',
      );
    } else {
      notify(
        `No matching non-expired stock found for ${rx.prescription_number}. Add available alternatives manually.`,
        'warning',
      );
    }
  };

  const gstTotals = useMemo(
    () =>
      computeInvoiceGstTotals(
        cart.map((c) => ({
          item_name: c.medicine_name,
          item_type: 'MEDICINE',
          hsn_code: c.hsn_code,
          quantity: c.quantity,
          unit_price: c.unit_price,
          gst_rate: c.gst_rate,
          tax_inclusive: taxInclusive,
        })),
        {
          supplyType,
          headerDiscount: Number(discountAmount || 0),
        },
      ),
    [cart, supplyType, discountAmount, taxInclusive],
  );

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0) {
      notify('Add at least one medicine batch to dispense.', 'warning');
      return;
    }
    if (!walkinMode && !selectedPatient) {
      notify('Select a patient or switch to Walk-in Customer.', 'warning');
      return;
    }
    setIsDispensing(true);
    try {
      const sale = await apiRequest<any>('/pharmacy/sales', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: walkinMode ? null : selectedPatient?.id || null,
          prescription_id: linkedRxId,
          patient_name_walkin: walkinMode ? walkinName.trim() || 'Walk-in Patient' : null,
          patient_phone_walkin: walkinMode ? walkinPhone.trim() || null : null,
          payment_method: paymentMethod,
          supply_type: supplyType,
          tax_inclusive: taxInclusive,
          discount_amount: Number(discountAmount || 0),
          notes: saleNotes.trim() || null,
          items: cart.map((c) => ({
            batch_id: c.batch_id,
            medicine_id: c.medicine_id,
            quantity: c.quantity,
            unit_price: c.unit_price,
          })),
        }),
      });
      notify(`Dispensed ${sale?.sale_number || 'pharmacy sale'} & deducted batch stock.`, 'success');
      setCart([]);
      setLinkedRxId(null);
      setLinkedRxNumber(null);
      setDiscountAmount('0');
      setSaleNotes('');
      if (sale?.id) {
        void openAuthenticatedFile(`/pharmacy/sales/${sale.id}/pdf`, `pharmacy-${sale.sale_number}.pdf`);
      }
      await loadPosData();
    } catch (err: any) {
      notify(err?.message || 'Failed to complete pharmacy sale', 'error');
    } finally {
      setIsDispensing(false);
    }
  };

  const handleOpenReturnModal = (sale: any) => {
    const initial: Record<string, number> = {};
    (sale.items || []).forEach((it: any) => {
      const remaining = Math.max(0, Number(it.quantity || 0) - Number(it.returned_quantity || 0));
      initial[it.id] = remaining > 0 ? 0 : 0;
    });
    setReturnQtys(initial);
    setReturnReason('Patient returned unused medicine');
    setReturnTargetSale(sale);
  };

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTargetSale) return;
    const returnItems = Object.entries(returnQtys)
      .filter(([, q]) => Number(q) > 0)
      .map(([sale_item_id, return_quantity]) => ({ sale_item_id, return_quantity: Number(return_quantity) }));
    if (returnItems.length === 0) {
      notify('Enter return quantity (>= 1) for at least one item.', 'warning');
      return;
    }
    setIsReturning(true);
    try {
      const res = await apiRequest<any>('/pharmacy/returns', {
        method: 'POST',
        body: JSON.stringify({
          sale_id: returnTargetSale.id,
          reason: returnReason.trim() || 'Pharmacy return',
          refund_method: returnMethod,
          items: returnItems,
        }),
      });
      notify(`Processed return ${res?.return_number || ''} — stock restored to batch.`, 'success');
      setReturnTargetSale(null);
      await loadPosData();
    } catch (err: any) {
      notify(err?.message || 'Failed to process return', 'error');
    } finally {
      setIsReturning(false);
    }
  };

  const todaySalesTotal = useMemo(
    () =>
      sales
        .filter((s) => s.sale_date === todayIso)
        .reduce((acc, s) => acc + Math.max(0, Number(s.total_amount || 0) - Number(s.returned_amount || 0)), 0),
    [sales, todayIso],
  );

  const expiredStockCount = useMemo(
    () => batches.filter((b) => Number(b.current_stock || 0) > 0 && b.expiry_date && b.expiry_date < todayIso).length,
    [batches, todayIso],
  );

  const salesColumns: DataColumn<any>[] = [
    {
      key: 'sale',
      header: 'Bill # & Date',
      render: (s) => (
        <div>
          <p className="font-mono font-bold text-slate-900">{s.sale_number}</p>
          <p className="text-[11px] font-mono text-slate-500">{s.sale_date}</p>
        </div>
      ),
    },
    {
      key: 'patient',
      header: 'Customer / Rx',
      render: (s) => (
        <div>
          <p className="font-bold text-slate-900">{s.patient_name}</p>
          <p className="text-[11px] text-slate-500">
            {s.patient_code} {s.prescription_number ? `• Rx ${s.prescription_number}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'gst',
      header: 'GST',
      align: 'right',
      render: (s) => <span className="font-mono text-xs text-slate-600">₹{Number(s.tax_amount || 0).toFixed(2)}</span>,
    },
    {
      key: 'total',
      header: 'Total Paid',
      align: 'right',
      render: (s) => (
        <div>
          <span className="font-bold text-slate-900">₹{Number(s.total_amount || 0).toFixed(2)}</span>
          {Number(s.returned_amount || 0) > 0 && (
            <p className="text-[10px] font-semibold text-amber-700">Returned ₹{Number(s.returned_amount).toFixed(2)}</p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => <StatusBadge status={s.status || 'COMPLETED'} domain="general" dot />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (s) => (
        <div className="inline-flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Printer className="w-3.5 h-3.5" />}
            onClick={() => openAuthenticatedFile(`/pharmacy/sales/${s.id}/pdf`, `pharmacy-${s.sale_number}.pdf`)}
          >
            Tax Bill
          </Button>
          {s.status !== 'RETURNED' && (
            <Button
              size="sm"
              variant="outline"
              leftIcon={<RotateCcw className="w-3.5 h-3.5 text-amber-600" />}
              onClick={() => handleOpenReturnModal(s)}
            >
              Return
            </Button>
          )}
        </div>
      ),
    },
  ];

  const returnColumns: DataColumn<any>[] = [
    { key: 'ret', header: 'Return #', render: (r) => <span className="font-mono font-bold">{r.return_number}</span> },
    { key: 'date', header: 'Date', render: (r) => <span className="font-mono text-xs">{r.return_date}</span> },
    { key: 'sale', header: 'Original Bill', render: (r) => <span className="font-mono text-xs">{r.sale_number}</span> },
    { key: 'pt', header: 'Patient', render: (r) => <span className="font-semibold text-slate-900">{r.patient_name}</span> },
    { key: 'reason', header: 'Reason', render: (r) => <span className="text-xs text-slate-600">{r.reason}</span> },
    {
      key: 'amt',
      header: 'Refunded',
      align: 'right',
      render: (r) => <span className="font-bold text-amber-700">₹{Number(r.total_refund || 0).toFixed(2)}</span>,
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Pharmacy', to: '/pharmacist/pos' }, { label: 'POS & Dispensing' }]}
        title="Pharmacy POS & Prescription Dispensing"
        description="Dispense medicines with FEFO batch tracking, automatic stock deduction, HSN/GST billing, expired-medicine blocking, and returns."
        secondaryActions={
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadPosData}>
            Refresh Stock
          </Button>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Today's Net POS Sales" value={`₹${todaySalesTotal.toLocaleString('en-IN')}`} tone="green" icon={<IndianRupee className="w-5 h-5" />} />
        <StatCard label="Active Stock Batches" value={enrichedBatches.filter((b) => !b.isExpired).length} tone="teal" icon={<PackageCheck className="w-5 h-5" />} />
        <StatCard label="Recent Prescriptions" value={pendingRx.length} tone="blue" icon={<ClipboardList className="w-5 h-5" />} />
        <StatCard label="Expired Batches Blocked" value={expiredStockCount} tone={expiredStockCount > 0 ? 'red' : 'slate'} icon={<AlertTriangle className="w-5 h-5" />} />
      </div>

      <FilterPanel
        rightSlot={
          tab === 'POS' ? (
            <SearchBar value={search} onChange={setSearch} placeholder="Search medicine, batch # or HSN..." className="w-72" />
          ) : null
        }
      >
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'POS', label: 'POS Dispense Counter', count: cart.length },
            { id: 'SALES', label: 'Sales & Bills', count: sales.length },
            { id: 'RETURNS', label: 'Returns & Refunds', count: returns.length },
          ]}
        />
      </FilterPanel>

      {tab === 'POS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Prescriptions & Available Batches */}
          <div className="lg:col-span-7 space-y-5">
            {pendingRx.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-blue-600" />
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                      Link &amp; Dispense Recent Doctor Prescriptions
                    </h2>
                  </div>
                  {linkedRxNumber && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                      Linked: {linkedRxNumber}
                    </span>
                  )}
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {pendingRx.slice(0, 8).map((rx) => (
                    <button
                      key={rx.id}
                      type="button"
                      onClick={() => handleLoadPrescription(rx)}
                      className={`flex-shrink-0 text-left p-2.5 rounded-xl border text-xs transition ${
                        linkedRxId === rx.id
                          ? 'bg-blue-50 border-blue-400'
                          : 'bg-slate-50 border-slate-200 hover:border-blue-300'
                      }`}
                    >
                      <p className="font-mono font-bold text-slate-900">{rx.prescription_number}</p>
                      <p className="font-semibold text-slate-700 truncate max-w-[160px]">{rx.patient_name}</p>
                      <p className="text-[11px] text-slate-500">{(rx.items || []).length} medicine(s)</p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                  <Pill className="w-4 h-4 text-teal-600" />
                  <span>Medicine Stock Batches (FEFO Earliest Expiry First)</span>
                </h2>
                <span className="text-[11px] text-slate-500">{enrichedBatches.length} batch(es)</span>
              </div>
              <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
                {loading ? (
                  <p className="p-6 text-xs text-slate-500 text-center">Loading pharmacy stock...</p>
                ) : enrichedBatches.length === 0 ? (
                  <p className="p-6 text-xs text-slate-500 text-center">
                    No active medicine batches match your search. Add stock batches in Medicine Inventory.
                  </p>
                ) : (
                  enrichedBatches.map((b) => (
                    <div
                      key={b.id}
                      className={`p-3.5 flex items-center justify-between gap-3 ${
                        b.isExpired ? 'bg-red-50/60 opacity-75' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-slate-900">{b.medicine_name}</span>
                          <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                            Batch {b.batch_number}
                          </span>
                          {b.isExpired && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-red-600 text-white">
                              EXPIRED — BLOCKED
                            </span>
                          )}
                          {b.isExpiringSoon && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                              Expiring Soon
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Exp: <span className="font-mono font-semibold">{b.expiry_date}</span> • HSN {b.hsn_code} • GST {b.gst_rate}% • Stock:{' '}
                          <span className="font-bold text-slate-800">{b.current_stock}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-3 flex-shrink-0">
                        <span className="font-mono font-bold text-sm text-slate-900">₹{Number(b.selling_price || 0).toFixed(2)}</span>
                        <Button
                          size="sm"
                          disabled={b.isExpired || b.current_stock <= 0}
                          leftIcon={<Plus className="w-3.5 h-3.5" />}
                          onClick={() => addBatchToCart(b, 1)}
                        >
                          Add
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Right: POS Cart & Billing */}
          <form onSubmit={handleCheckout} className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4 h-fit sticky top-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-teal-600" />
                <h2 className="text-sm font-extrabold text-slate-900">Dispensing Cart ({cart.length})</h2>
              </div>
              <button
                type="button"
                onClick={() => setWalkinMode((w) => !w)}
                className="text-xs font-semibold text-blue-600 hover:underline"
              >
                {walkinMode ? 'Switch to Registered Patient' : 'Switch to Walk-in'}
              </button>
            </div>

            {walkinMode ? (
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Walk-in Name">
                  <input
                    type="text"
                    value={walkinName}
                    onChange={(e) => setWalkinName(e.target.value)}
                    placeholder="Walk-in Customer"
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Phone">
                  <input
                    type="tel"
                    value={walkinPhone}
                    onChange={(e) => setWalkinPhone(e.target.value)}
                    placeholder="Mobile number"
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
              </div>
            ) : selectedPatient ? (
              <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-teal-700" />
                  <div>
                    <p className="font-bold text-slate-900">{selectedPatient.full_name}</p>
                    <p className="font-mono text-slate-600">{selectedPatient.patient_id} • {selectedPatient.phone}</p>
                  </div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setSelectedPatient(null)}>
                  Change
                </Button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={patientQuery}
                    onChange={(e) => searchPatients(e.target.value)}
                    placeholder="Search patient name or phone..."
                    className={`${INPUT_CONTROL_CLASS} pl-8`}
                  />
                </div>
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

            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-60 overflow-y-auto">
              {cart.length === 0 ? (
                <p className="p-4 text-xs text-slate-500 text-center">Select medicine batches from the left panel to bill.</p>
              ) : (
                cart.map((c) => (
                  <div key={c.key} className="p-3 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">{c.medicine_name}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          Batch {c.batch_number} • Exp {c.expiry_date} • GST {c.gst_rate}%
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCart((p) => p.filter((x) => x.key !== c.key))}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-500">Qty:</span>
                        <input
                          type="number"
                          min={1}
                          max={c.max_stock}
                          value={c.quantity}
                          onChange={(e) => {
                            const val = Math.max(1, Math.min(c.max_stock, Number(e.target.value || 1)));
                            setCart((p) => p.map((x) => (x.key === c.key ? { ...x, quantity: val } : x)));
                          }}
                          className="w-16 px-2 py-1 rounded-lg border border-slate-200 font-mono text-xs"
                        />
                        <span className="text-[10px] text-slate-400">/{c.max_stock}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-500">₹</span>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          value={c.unit_price}
                          onChange={(e) => {
                            const price = Math.max(0, Number(e.target.value || 0));
                            setCart((p) => p.map((x) => (x.key === c.key ? { ...x, unit_price: price } : x)));
                          }}
                          className="w-20 px-2 py-1 rounded-lg border border-slate-200 font-mono text-xs text-right"
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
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
              <FormField label="Discount (₹)">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>

            <div className="flex items-center justify-between text-xs">
              <label className="flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={taxInclusive}
                  onChange={(e) => setTaxInclusive(e.target.checked)}
                />
                <span>MRP is GST-inclusive</span>
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as any)}
                className="px-2.5 py-1 rounded-xl border border-slate-200 bg-slate-50 font-semibold"
              >
                <option value="UPI">UPI</option>
                <option value="Cash">Cash</option>
                <option value="Credit Card">Card</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Taxable Value</span>
                <span className="font-mono">₹{gstTotals.taxable_total.toFixed(2)}</span>
              </div>
              {supplyType === 'INTER_STATE' ? (
                <div className="flex justify-between text-slate-600">
                  <span>IGST</span>
                  <span className="font-mono">₹{gstTotals.igst_amount.toFixed(2)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between text-slate-600">
                    <span>CGST</span>
                    <span className="font-mono">₹{gstTotals.cgst_amount.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>SGST</span>
                    <span className="font-mono">₹{gstTotals.sgst_amount.toFixed(2)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between font-extrabold text-sm text-slate-900 pt-1.5 border-t border-slate-200">
                <span>Net Payable</span>
                <span className="font-mono text-teal-700">₹{gstTotals.total_amount.toFixed(2)}</span>
              </div>
            </div>

            <Button
              type="submit"
              className="w-full"
              loading={isDispensing}
              leftIcon={<CheckCircle2 className="w-4 h-4" />}
            >
              Complete Sale &amp; Deduct Stock
            </Button>
          </form>
        </div>
      )}

      {tab === 'SALES' && (
        <DataTable
          columns={salesColumns}
          rows={sales}
          rowKey={(r) => r.id}
          loading={loading}
          emptyTitle="No pharmacy POS sales recorded yet"
        />
      )}

      {tab === 'RETURNS' && (
        <DataTable
          columns={returnColumns}
          rows={returns}
          rowKey={(r) => r.id}
          loading={loading}
          emptyTitle="No pharmacy returns recorded yet"
        />
      )}

      <Modal
        isOpen={Boolean(returnTargetSale)}
        onClose={() => setReturnTargetSale(null)}
        title={`Process Return — ${returnTargetSale?.sale_number || ''}`}
        subtitle={`Customer: ${returnTargetSale?.patient_name || ''}`}
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setReturnTargetSale(null)}>Cancel</Button>
            <Button type="submit" form="pharm-return-form" loading={isReturning}>
              Confirm Return &amp; Restock
            </Button>
          </>
        }
      >
        <form id="pharm-return-form" onSubmit={handleSubmitReturn} className="space-y-4">
          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
            {(returnTargetSale?.items || []).map((it: any) => {
              const remaining = Math.max(0, Number(it.quantity || 0) - Number(it.returned_quantity || 0));
              return (
                <div key={it.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold text-slate-900">{it.medicine_name}</p>
                    <p className="font-mono text-slate-500">
                      Batch {it.batch_number} • Returnable: {remaining} / {it.quantity}
                    </p>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={remaining}
                    disabled={remaining <= 0}
                    value={returnQtys[it.id] ?? 0}
                    onChange={(e) =>
                      setReturnQtys((prev) => ({
                        ...prev,
                        [it.id]: Math.max(0, Math.min(remaining, Number(e.target.value || 0))),
                      }))
                    }
                    className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-right"
                  />
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Refund Mode">
              <select
                value={returnMethod}
                onChange={(e) => setReturnMethod(e.target.value as any)}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
              </select>
            </FormField>
            <FormField label="Reason" required>
              <input
                type="text"
                required
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
        </form>
      </Modal>
    </div>
  );
};
