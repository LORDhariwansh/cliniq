import React, { useEffect, useState } from 'react';
import {
  Building2,
  Edit3,
  FileSpreadsheet,
  IndianRupee,
  Phone,
  Plus,
  Receipt,
  Truck,
} from 'lucide-react';
import { apiRequest, getLocalTodayIso } from '../../../lib/api';
import { validateGstin } from '../../../lib/gstCalculator';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { useToast } from '../../../components/ui/ToastNotification';

export interface MedicineFormState {
  id?: string;
  name: string;
  generic_name: string;
  brand_name: string;
  category: string;
  dosage_form: string;
  strength: string;
  manufacturer: string;
  unit_pack_size: string;
  schedule_category: string;
  hsn_code: string;
  gst_rate: string;
  purchase_price: string;
  selling_price: string;
  reorder_level: string;
}

export const EMPTY_MEDICINE_FORM: MedicineFormState = {
  name: '',
  generic_name: '',
  brand_name: '',
  category: 'Dermatology',
  dosage_form: 'Tablet',
  strength: '',
  manufacturer: '',
  unit_pack_size: '1x10',
  schedule_category: 'OTC',
  hsn_code: '3004',
  gst_rate: '12',
  purchase_price: '0',
  selling_price: '0',
  reorder_level: '10',
};

interface MedicineModalProps {
  isOpen: boolean;
  onClose: () => void;
  initial?: any | null;
  onSaved: () => Promise<void> | void;
}

export const MedicineCatalogueModal: React.FC<MedicineModalProps> = ({
  isOpen,
  onClose,
  initial,
  onSaved,
}) => {
  const { notify } = useToast();
  const [form, setForm] = useState<MedicineFormState>(EMPTY_MEDICINE_FORM);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (initial?.id) {
      setForm({
        id: initial.id,
        name: initial.name || '',
        generic_name: initial.generic_name || '',
        brand_name: initial.brand_name || '',
        category: initial.category || 'Dermatology',
        dosage_form: initial.dosage_form || 'Tablet',
        strength: initial.strength || '',
        manufacturer: initial.manufacturer || '',
        unit_pack_size: initial.unit_pack_size || '1x10',
        schedule_category: initial.schedule_category || 'OTC',
        hsn_code: initial.hsn_code || '3004',
        gst_rate: String(initial.gst_rate ?? 12),
        purchase_price: String(initial.purchase_price ?? 0),
        selling_price: String(initial.selling_price ?? 0),
        reorder_level: String(initial.reorder_level ?? 10),
      });
    } else {
      setForm(EMPTY_MEDICINE_FORM);
    }
  }, [isOpen, initial]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.hsn_code.trim()) {
      notify('Medicine name and HSN code are required.', 'warning');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        name: form.name.trim(),
        generic_name: form.generic_name.trim() || form.name.trim(),
        gst_rate: Number(form.gst_rate || 0),
        purchase_price: Number(form.purchase_price || 0),
        selling_price: Number(form.selling_price || 0),
        reorder_level: Number(form.reorder_level || 10),
      };
      if (form.id) {
        await apiRequest(`/inventory/medicines/${form.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify(`Updated ${payload.name} in medicine catalogue`, 'success');
      } else {
        await apiRequest('/inventory/medicines', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify(`Added ${payload.name} to medicine catalogue`, 'success');
      }
      onClose();
      await onSaved();
    } catch (err: any) {
      notify(err?.message || 'Unable to save medicine catalogue entry', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={form.id ? `Edit Medicine — ${form.name}` : 'Add Medicine to Catalogue'}
      subtitle="Configure HSN code, GST slab, manufacturer pricing, and stock reorder alert threshold."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="med-catalogue-form" loading={saving}>
            {form.id ? 'Save Changes' : 'Create Medicine'}
          </Button>
        </>
      }
    >
      <form id="med-catalogue-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Medicine / Product Name" required>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Isotretinoin 20mg Softgel"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Generic Salt / Composition" required>
            <input
              type="text"
              required
              value={form.generic_name}
              onChange={(e) => setForm((p) => ({ ...p, generic_name: e.target.value }))}
              placeholder="e.g. Isotretinoin"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <FormField label="Brand Name">
            <input
              type="text"
              value={form.brand_name}
              onChange={(e) => setForm((p) => ({ ...p, brand_name: e.target.value }))}
              placeholder="e.g. Isotroin"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Manufacturer">
            <input
              type="text"
              value={form.manufacturer}
              onChange={(e) => setForm((p) => ({ ...p, manufacturer: e.target.value }))}
              placeholder="e.g. Cipla Ltd"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Category">
            <input
              type="text"
              value={form.category}
              onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
              placeholder="Dermatology / Oral / Topical"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <FormField label="Dosage Form">
            <select
              value={form.dosage_form}
              onChange={(e) => setForm((p) => ({ ...p, dosage_form: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              {['Tablet', 'Capsule', 'Cream', 'Gel', 'Ointment', 'Lotion', 'Serum', 'Syrup', 'Shampoo', 'Injection', 'Drops'].map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Strength">
            <input
              type="text"
              value={form.strength}
              onChange={(e) => setForm((p) => ({ ...p, strength: e.target.value }))}
              placeholder="e.g. 20mg / 1%"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Pack Size">
            <input
              type="text"
              value={form.unit_pack_size}
              onChange={(e) => setForm((p) => ({ ...p, unit_pack_size: e.target.value }))}
              placeholder="1x10 / 30g Tube"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Schedule">
            <select
              value={form.schedule_category}
              onChange={(e) => setForm((p) => ({ ...p, schedule_category: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="OTC">OTC / General</option>
              <option value="SCHEDULE_H">Schedule H (Rx)</option>
              <option value="SCHEDULE_H1">Schedule H1 (Strict Rx)</option>
            </select>
          </FormField>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          <FormField label="HSN Code" required>
            <input
              type="text"
              required
              value={form.hsn_code}
              onChange={(e) => setForm((p) => ({ ...p, hsn_code: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="GST Rate (%)">
            <select
              value={form.gst_rate}
              onChange={(e) => setForm((p) => ({ ...p, gst_rate: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              {['0', '5', '12', '18', '28'].map((r) => (
                <option key={r} value={r}>{r}%</option>
              ))}
            </select>
          </FormField>
          <FormField label="Purchase Price (₹)">
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.purchase_price}
              onChange={(e) => setForm((p) => ({ ...p, purchase_price: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Selling MRP (₹)">
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.selling_price}
              onChange={(e) => setForm((p) => ({ ...p, selling_price: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Reorder Alert">
            <input
              type="number"
              min={0}
              value={form.reorder_level}
              onChange={(e) => setForm((p) => ({ ...p, reorder_level: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </div>
      </form>
    </Modal>
  );
};

interface SuppliersPanelProps {
  suppliers: any[];
  loading: boolean;
  onRefresh: () => Promise<void> | void;
}

export const SuppliersPanel: React.FC<SuppliersPanelProps> = ({
  suppliers,
  loading,
  onRefresh,
}) => {
  const { notify } = useToast();
  const [editSup, setEditSup] = useState<any | null>(null);
  const [isSupModalOpen, setIsSupModalOpen] = useState(false);
  const [savingSup, setSavingSup] = useState(false);
  const [supForm, setSupForm] = useState({
    name: '',
    contact_person: '',
    phone: '',
    email: '',
    gstin: '',
    address: '',
    city: '',
    state: '',
    payment_terms: 'Net 30',
    opening_balance: '0',
    notes: '',
  });

  // Ledger Modal
  const [ledgerSup, setLedgerSup] = useState<any | null>(null);
  const [ledgerData, setLedgerData] = useState<any | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [txForm, setTxForm] = useState({
    transaction_type: 'PAYMENT' as 'PURCHASE' | 'PAYMENT' | 'CREDIT_NOTE',
    transaction_date: getLocalTodayIso(),
    amount: '',
    gst_amount: '0',
    invoice_number: '',
    reference_number: '',
    payment_method: 'UPI',
    log_expense: true,
    notes: '',
  });
  const [savingTx, setSavingTx] = useState(false);

  const openSupForm = (sup?: any) => {
    if (sup) {
      setEditSup(sup);
      setSupForm({
        name: sup.name || '',
        contact_person: sup.contact_person || '',
        phone: sup.phone || '',
        email: sup.email || '',
        gstin: sup.gstin || '',
        address: sup.address || '',
        city: sup.city || '',
        state: sup.state || '',
        payment_terms: sup.payment_terms || 'Net 30',
        opening_balance: String(sup.opening_balance ?? 0),
        notes: sup.notes || '',
      });
    } else {
      setEditSup(null);
      setSupForm({
        name: '',
        contact_person: '',
        phone: '',
        email: '',
        gstin: '',
        address: '',
        city: '',
        state: '',
        payment_terms: 'Net 30',
        opening_balance: '0',
        notes: '',
      });
    }
    setIsSupModalOpen(true);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supForm.name.trim() || !supForm.phone.trim()) {
      notify('Supplier name and contact phone are required.', 'warning');
      return;
    }
    if (!validateGstin(supForm.gstin)) {
      notify('Invalid Indian GSTIN format (expected 15 alphanumeric characters like 27ABCDE1234F1Z5).', 'warning');
      return;
    }
    setSavingSup(true);
    try {
      const payload = {
        ...supForm,
        name: supForm.name.trim(),
        phone: supForm.phone.trim(),
        gstin: supForm.gstin.trim().toUpperCase(),
        opening_balance: Number(supForm.opening_balance || 0),
      };
      if (editSup?.id) {
        await apiRequest(`/inventory/suppliers/${editSup.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify(`Updated supplier ${payload.name}`, 'success');
      } else {
        await apiRequest('/inventory/suppliers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify(`Registered supplier ${payload.name}`, 'success');
      }
      setIsSupModalOpen(false);
      await onRefresh();
    } catch (err: any) {
      notify(err?.message || 'Failed to save supplier profile', 'error');
    } finally {
      setSavingSup(false);
    }
  };

  const openLedger = async (sup: any) => {
    setLedgerSup(sup);
    setLedgerLoading(true);
    try {
      const res = await apiRequest<any>(`/inventory/suppliers/${sup.id}/ledger`);
      setLedgerData(res);
    } catch (err: any) {
      notify(err?.message || 'Unable to load supplier ledger', 'error');
    } finally {
      setLedgerLoading(false);
    }
  };

  const handleRecordTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ledgerSup || Number(txForm.amount) <= 0) {
      notify('Enter a positive transaction amount.', 'warning');
      return;
    }
    setSavingTx(true);
    try {
      await apiRequest(`/inventory/suppliers/${ledgerSup.id}/transactions`, {
        method: 'POST',
        body: JSON.stringify({
          ...txForm,
          amount: Number(txForm.amount),
          gst_amount: Number(txForm.gst_amount || 0),
        }),
      });
      notify(`Recorded supplier ${txForm.transaction_type.toLowerCase()}`, 'success');
      setTxForm((p) => ({ ...p, amount: '', gst_amount: '0', invoice_number: '', reference_number: '', notes: '' }));
      await openLedger(ledgerSup);
      await onRefresh();
    } catch (err: any) {
      notify(err?.message || 'Failed to record supplier transaction', 'error');
    } finally {
      setSavingTx(false);
    }
  };

  const totalPayables = suppliers.reduce((s, x) => s + Math.max(0, Number(x.outstanding_payable || 0)), 0);

  const columns: DataColumn<any>[] = [
    {
      key: 'name',
      header: 'Supplier & GSTIN',
      render: (s) => (
        <div>
          <p className="font-bold text-slate-900">{s.name}</p>
          <p className="text-[11px] font-mono text-slate-500">
            {s.gstin ? `GSTIN: ${s.gstin}` : 'GSTIN Unregistered'} • {s.payment_terms || 'Net 30'}
          </p>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contact & City',
      render: (s) => (
        <div className="text-xs">
          <p className="font-semibold text-slate-800">{s.contact_person || 'Primary Desk'}</p>
          <p className="text-slate-500 flex items-center gap-1">
            <Phone className="w-3 h-3" /> {s.phone} {s.city ? `• ${s.city}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'purchases',
      header: 'Purchases',
      align: 'right',
      render: (s) => <span className="font-mono text-xs">₹{Number(s.total_purchases || 0).toLocaleString('en-IN')}</span>,
    },
    {
      key: 'paid',
      header: 'Paid',
      align: 'right',
      render: (s) => <span className="font-mono text-xs text-emerald-700">₹{Number(s.total_payments || 0).toLocaleString('en-IN')}</span>,
    },
    {
      key: 'payable',
      header: 'Outstanding Payable',
      align: 'right',
      render: (s) => {
        const due = Number(s.outstanding_payable || 0);
        return (
          <span className={`font-mono font-bold ${due > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            ₹{due.toLocaleString('en-IN')}
          </span>
        );
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (s) => (
        <div className="inline-flex items-center gap-2">
          <Button size="sm" variant="outline" leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" />} onClick={() => openLedger(s)}>
            Ledger
          </Button>
          <Button size="sm" variant="ghost" leftIcon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openSupForm(s)}>
            Edit
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 text-xs">
          <div className="flex items-center gap-2 font-bold text-slate-900">
            <Truck className="w-4 h-4 text-blue-600" />
            <span>{suppliers.length} Registered Supplier(s)</span>
          </div>
          <div className="flex items-center gap-1.5 font-bold text-amber-700">
            <IndianRupee className="w-3.5 h-3.5" />
            <span>Total Outstanding Payables: ₹{totalPayables.toLocaleString('en-IN')}</span>
          </div>
        </div>
        <Button size="sm" leftIcon={<Plus className="w-4 h-4" />} onClick={() => openSupForm()}>
          Register Supplier
        </Button>
      </div>

      <DataTable
        columns={columns}
        rows={suppliers}
        rowKey={(r) => r.id}
        loading={loading}
        emptyTitle="No suppliers registered yet"
        emptyAction={<Button onClick={() => openSupForm()}>Register First Supplier</Button>}
      />

      {/* Supplier Create / Edit Modal */}
      <Modal
        isOpen={isSupModalOpen}
        onClose={() => setIsSupModalOpen(false)}
        title={editSup ? `Edit Supplier — ${editSup.name}` : 'Register Medicine / Supply Vendor'}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setIsSupModalOpen(false)}>Cancel</Button>
            <Button type="submit" form="sup-form" loading={savingSup}>
              {editSup ? 'Update Supplier' : 'Save Supplier'}
            </Button>
          </>
        }
      >
        <form id="sup-form" onSubmit={handleSaveSupplier} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Distributor / Agency Name" required>
              <input
                type="text"
                required
                value={supForm.name}
                onChange={(e) => setSupForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="e.g. MedPlus Distributors Pvt Ltd"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="GSTIN (15-char India)">
              <input
                type="text"
                value={supForm.gstin}
                onChange={(e) => setSupForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))}
                placeholder="27ABCDE1234F1Z5"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Contact Person">
              <input
                type="text"
                value={supForm.contact_person}
                onChange={(e) => setSupForm((p) => ({ ...p, contact_person: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Phone" required>
              <input
                type="tel"
                required
                value={supForm.phone}
                onChange={(e) => setSupForm((p) => ({ ...p, phone: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Email">
              <input
                type="email"
                value={supForm.email}
                onChange={(e) => setSupForm((p) => ({ ...p, email: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Payment Terms">
              <select
                value={supForm.payment_terms}
                onChange={(e) => setSupForm((p) => ({ ...p, payment_terms: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                {['Immediate', 'Net 7', 'Net 15', 'Net 30', 'Net 45', 'Net 60'].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </FormField>
            <FormField label="City">
              <input
                type="text"
                value={supForm.city}
                onChange={(e) => setSupForm((p) => ({ ...p, city: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="State">
              <input
                type="text"
                value={supForm.state}
                onChange={(e) => setSupForm((p) => ({ ...p, state: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <FormField label="Full Address">
                <input
                  type="text"
                  value={supForm.address}
                  onChange={(e) => setSupForm((p) => ({ ...p, address: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>
            <FormField label="Opening Balance Payable (₹)">
              <input
                type="number"
                min={0}
                step="0.01"
                value={supForm.opening_balance}
                onChange={(e) => setSupForm((p) => ({ ...p, opening_balance: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
        </form>
      </Modal>

      {/* Supplier Ledger & Transaction Modal */}
      <Modal
        isOpen={Boolean(ledgerSup)}
        onClose={() => { setLedgerSup(null); setLedgerData(null); }}
        title={`Supplier Ledger — ${ledgerSup?.name || ''}`}
        subtitle={`GSTIN: ${ledgerSup?.gstin || 'Unregistered'} • Phone: ${ledgerSup?.phone || '-'}`}
        size="xl"
      >
        <div className="space-y-5">
          {ledgerLoading ? (
            <p className="text-xs text-slate-500 py-6 text-center">Loading supplier ledger...</p>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500">Total Purchases</span>
                  <p className="text-lg font-extrabold text-slate-900">
                    ₹{Number(ledgerData?.summary?.totalPurchases ?? ledgerSup?.total_purchases ?? 0).toLocaleString('en-IN')}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <span className="text-emerald-700">Paid to Supplier</span>
                  <p className="text-lg font-extrabold text-emerald-900">
                    ₹{Number(ledgerData?.summary?.totalPayments ?? ledgerSup?.total_payments ?? 0).toLocaleString('en-IN')}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
                  <span className="text-blue-700">Credit Notes</span>
                  <p className="text-lg font-extrabold text-blue-900">
                    ₹{Number(ledgerData?.summary?.totalCredits ?? ledgerSup?.total_credits ?? 0).toLocaleString('en-IN')}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                  <span className="text-amber-700">Payable Balance</span>
                  <p className="text-lg font-extrabold text-amber-900">
                    ₹{Number(ledgerData?.summary?.payableBalance ?? ledgerSup?.outstanding_payable ?? 0).toLocaleString('en-IN')}
                  </p>
                </div>
              </div>

              <form onSubmit={handleRecordTx} className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Receipt className="w-3.5 h-3.5 text-blue-600" />
                  <span>Record Purchase Bill / Supplier Payment</span>
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <FormField label="Entry Type">
                    <select
                      value={txForm.transaction_type}
                      onChange={(e) => setTxForm((p) => ({ ...p, transaction_type: e.target.value as any }))}
                      className={INPUT_CONTROL_CLASS}
                    >
                      <option value="PAYMENT">Payment Out (- Payable)</option>
                      <option value="PURCHASE">Purchase Invoice (+ Payable)</option>
                      <option value="CREDIT_NOTE">Credit Note (- Payable)</option>
                    </select>
                  </FormField>
                  <FormField label="Date">
                    <input
                      type="date"
                      value={txForm.transaction_date}
                      onChange={(e) => setTxForm((p) => ({ ...p, transaction_date: e.target.value }))}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="Amount (₹)" required>
                    <input
                      type="number"
                      required
                      min={1}
                      step="0.01"
                      value={txForm.amount}
                      onChange={(e) => setTxForm((p) => ({ ...p, amount: e.target.value }))}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="Supplier Invoice / Ref #">
                    <input
                      type="text"
                      value={txForm.invoice_number}
                      onChange={(e) => setTxForm((p) => ({ ...p, invoice_number: e.target.value }))}
                      placeholder="BILL-8812"
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-4 text-xs">
                    {txForm.transaction_type === 'PAYMENT' && (
                      <>
                        <select
                          value={txForm.payment_method}
                          onChange={(e) => setTxForm((p) => ({ ...p, payment_method: e.target.value }))}
                          className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white font-semibold"
                        >
                          <option value="UPI">UPI / NEFT</option>
                          <option value="Bank Transfer">RTGS / Bank Transfer</option>
                          <option value="Cheque">Cheque</option>
                          <option value="Cash">Cash</option>
                        </select>
                        <label className="flex items-center gap-1.5 font-semibold text-slate-700">
                          <input
                            type="checkbox"
                            checked={txForm.log_expense}
                            onChange={(e) => setTxForm((p) => ({ ...p, log_expense: e.target.checked }))}
                          />
                          <span>Also log in Clinic Expenses</span>
                        </label>
                      </>
                    )}
                  </div>
                  <Button type="submit" size="sm" loading={savingTx}>Record Ledger Entry</Button>
                </div>
              </form>

              <div className="space-y-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Transaction Ledger ({(ledgerData?.transactions || []).length})</span>
                </h4>
                {(ledgerData?.transactions || []).length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-xl">
                    No supplier purchases or payments recorded yet.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-60 overflow-y-auto text-xs">
                    {(ledgerData?.transactions || []).map((tx: any) => (
                      <div key={tx.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <StatusBadge status={tx.transaction_type} domain="general" />
                            <span className="font-mono font-semibold text-slate-800">{tx.transaction_date}</span>
                            {tx.invoice_number && <span className="font-mono text-slate-500">Ref: {tx.invoice_number}</span>}
                          </div>
                          {tx.notes && <p className="text-slate-500 mt-0.5">{tx.notes}</p>}
                        </div>
                        <span className={`font-mono font-bold ${tx.transaction_type === 'PURCHASE' ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {tx.transaction_type === 'PURCHASE' ? '+' : '-'}₹{Number(tx.amount || 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
};
