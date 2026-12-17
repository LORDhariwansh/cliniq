import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Boxes, Clock, Package, Plus, RefreshCw } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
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

export const DoctorInventoryPage: React.FC = () => {
  const { notify } = useToast();
  const [tab, setTab] = useState<'MEDICINES' | 'BATCHES' | 'ALERTS' | 'USAGE'>('MEDICINES');
  const [search, setSearch] = useState('');
  const [medicines, setMedicines] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [usageRows, setUsageRows] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<{ low_stock: any[]; near_expiry: any[]; total_alerts: number }>({
    low_stock: [],
    near_expiry: [],
    total_alerts: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [isSavingBatch, setIsSavingBatch] = useState(false);
  const [batchForm, setBatchForm] = useState({
    medicine_id: '',
    batch_number: '',
    expiry_date: '',
    mrp: '',
    purchase_rate: '',
    current_stock: '',
  });

  const loadInventory = async () => {
    setLoading(true);
    setError(null);
    try {
      const [mData, bData, aData, uData] = await Promise.all([
        apiRequest<any[]>('/inventory/medicines'),
        apiRequest<any[]>('/inventory/batches'),
        apiRequest<any>('/inventory/alerts'),
        apiRequest<any[]>('/inventory/usage').catch(() => []),
      ]);
      setMedicines(Array.isArray(mData) ? mData : []);
      setBatches(Array.isArray(bData) ? bData : []);
      setAlerts(aData || { low_stock: [], near_expiry: [], total_alerts: 0 });
      setUsageRows(Array.isArray(uData) ? uData : []);
      if (Array.isArray(mData) && mData[0] && !batchForm.medicine_id) {
        setBatchForm((p) => ({ ...p, medicine_id: mData[0].id }));
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load inventory data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadInventory();
  }, []);

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batchForm.medicine_id || !batchForm.batch_number.trim() || !batchForm.expiry_date) {
      notify('Select medicine, batch number, and expiry date.', 'warning');
      return;
    }
    setIsSavingBatch(true);
    try {
      await apiRequest('/inventory/batches', {
        method: 'POST',
        body: JSON.stringify({
          medicine_id: batchForm.medicine_id,
          batch_number: batchForm.batch_number.trim(),
          expiry_date: batchForm.expiry_date,
          mrp: Number(batchForm.mrp || 0),
          purchase_rate: Number(batchForm.purchase_rate || 0),
          current_stock: Number(batchForm.current_stock || 0),
        }),
      });
      notify('Stock batch added to clinic inventory', 'success');
      setIsBatchModalOpen(false);
      setBatchForm((p) => ({ ...p, batch_number: '', expiry_date: '', mrp: '', purchase_rate: '', current_stock: '' }));
      await loadInventory();
    } catch (err: any) {
      notify(err?.message || 'Failed to add inventory batch', 'error');
    } finally {
      setIsSavingBatch(false);
    }
  };

  const filteredMeds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return medicines;
    return medicines.filter(
      (m) =>
        String(m.name || '').toLowerCase().includes(q) ||
        String(m.generic_name || '').toLowerCase().includes(q) ||
        String(m.brand_name || '').toLowerCase().includes(q),
    );
  }, [medicines, search]);

  const medColumns: DataColumn<any>[] = [
    {
      key: 'name',
      header: 'Medicine / Product',
      render: (m) => (
        <div>
          <p className="font-bold text-slate-900">{m.name}</p>
          <p className="text-[11px] text-slate-500">
            {m.generic_name} • {m.brand_name || 'Standard'} ({m.dosage_form})
          </p>
        </div>
      ),
    },
    {
      key: 'stock',
      header: 'Available Stock',
      render: (m) => {
        const totalStock = (m.batches || []).reduce((s: number, b: any) => s + Number(b.current_stock || 0), 0);
        const low = totalStock <= Number(m.reorder_level || 10);
        return (
          <div className="flex items-center gap-2">
            <span className={`font-bold ${low ? 'text-amber-700' : 'text-emerald-700'}`}>{totalStock} units</span>
            {low && <StatusBadge status="NEEDS_ATTENTION" labelOverride="Low Stock" />}
          </div>
        );
      },
    },
    {
      key: 'reorder',
      header: 'Reorder Level',
      render: (m) => <span className="font-mono text-xs text-slate-600">{m.reorder_level ?? 10}</span>,
    },
  ];

  const batchColumns: DataColumn<any>[] = [
    {
      key: 'med',
      header: 'Product & Batch #',
      render: (b) => (
        <div>
          <p className="font-bold text-slate-900">{b.medicine_name}</p>
          <p className="text-[11px] font-mono text-slate-500">Batch {b.batch_number}</p>
        </div>
      ),
    },
    {
      key: 'expiry',
      header: 'Expiry Date',
      render: (b) => <span className="font-mono text-xs text-slate-700">{b.expiry_date}</span>,
    },
    {
      key: 'mrp',
      header: 'MRP',
      align: 'right',
      render: (b) => <span className="font-mono">₹{Number(b.mrp || 0).toFixed(2)}</span>,
    },
    {
      key: 'stock',
      header: 'Units Remaining',
      align: 'right',
      render: (b) => <span className="font-bold text-slate-900">{b.current_stock}</span>,
    },
  ];

  const usageColumns: DataColumn<any>[] = [
    {
      key: 'date',
      header: 'Dispense Date',
      render: (u) => (
        <div>
          <p className="font-mono font-bold text-slate-900">{u.sale_date}</p>
          <p className="text-[11px] font-mono text-slate-500">{u.sale_number}</p>
        </div>
      ),
    },
    {
      key: 'item',
      header: 'Product / Batch',
      render: (u) => (
        <div>
          <p className="font-bold text-slate-900">{u.medicine_name}</p>
          <p className="text-[11px] font-mono text-slate-500">Batch {u.batch_number}</p>
        </div>
      ),
    },
    {
      key: 'qty',
      header: 'Qty Used',
      align: 'right',
      render: (u) => <span className="font-bold text-blue-700">-{u.quantity}</span>,
    },
    {
      key: 'total',
      header: 'Value',
      align: 'right',
      render: (u) => <span className="font-mono">₹{Number(u.total_price || 0).toFixed(2)}</span>,
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Doctor', to: '/doctor/dashboard' }, { label: 'Inventory' }]}
        title="Medicine & Product Inventory"
        description="Monitor clinic stock levels, batch expiries, low-stock reorder alerts, and dispensing usage history."
        secondaryActions={
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadInventory}>
            Refresh
          </Button>
        }
        primaryAction={
          <Button leftIcon={<Plus className="w-4 h-4" />} onClick={() => setIsBatchModalOpen(true)}>
            Add Stock Batch
          </Button>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Catalogue Products" value={medicines.length} tone="blue" icon={<Package className="w-5 h-5" />} />
        <StatCard label="Active Batches" value={batches.length} tone="teal" icon={<Boxes className="w-5 h-5" />} />
        <StatCard label="Low-Stock Alerts" value={alerts.low_stock.length} tone="amber" icon={<AlertTriangle className="w-5 h-5" />} active={tab === 'ALERTS'} onClick={() => setTab('ALERTS')} />
        <StatCard label="Near Expiry" value={alerts.near_expiry.length} tone="red" icon={<Clock className="w-5 h-5" />} active={tab === 'ALERTS'} onClick={() => setTab('ALERTS')} />
      </div>

      <FilterPanel
        rightSlot={
          <SearchBar value={search} onChange={setSearch} placeholder="Search medicine or brand..." className="w-64" />
        }
      >
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'MEDICINES', label: 'Products & Stock', count: medicines.length },
            { id: 'BATCHES', label: 'Batches & Expiry', count: batches.length },
            { id: 'ALERTS', label: 'Low-Stock Alerts', count: alerts.total_alerts },
            { id: 'USAGE', label: 'Usage Tracking', count: usageRows.length },
          ]}
        />
      </FilterPanel>

      {tab === 'MEDICINES' && (
        <DataTable columns={medColumns} rows={filteredMeds} rowKey={(r) => r.id} loading={loading} error={error} onRetry={loadInventory} emptyTitle="No medicines registered yet" />
      )}
      {tab === 'BATCHES' && (
        <DataTable columns={batchColumns} rows={batches} rowKey={(r) => r.id} loading={loading} error={error} onRetry={loadInventory} emptyTitle="No active stock batches" />
      )}
      {tab === 'USAGE' && (
        <DataTable columns={usageColumns} rows={usageRows} rowKey={(r) => r.id} loading={loading} error={error} onRetry={loadInventory} emptyTitle="No pharmacy dispensing usage logged yet" />
      )}
      {tab === 'ALERTS' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Low-Stock Products ({alerts.low_stock.length})</h2>
            {alerts.low_stock.length === 0 ? (
              <p className="text-xs text-slate-500">All products are safely above reorder levels.</p>
            ) : (
              alerts.low_stock.map((item, idx) => (
                <div key={idx} className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between text-xs">
                  <span className="font-bold text-amber-950">{item.name}</span>
                  <span className="font-mono font-bold text-amber-800">{item.current_stock ?? 0} left</span>
                </div>
              ))
            )}
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Expiring Within 90 Days ({alerts.near_expiry.length})</h2>
            {alerts.near_expiry.length === 0 ? (
              <p className="text-xs text-slate-500">No stock batches expiring within 90 days.</p>
            ) : (
              alerts.near_expiry.map((item, idx) => (
                <div key={idx} className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-red-950">{item.medicine_name}</p>
                    <p className="font-mono text-red-700">Batch {item.batch_number}</p>
                  </div>
                  <span className="font-mono font-bold text-red-800">Exp: {item.expiry_date}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      <Modal
        isOpen={isBatchModalOpen}
        onClose={() => setIsBatchModalOpen(false)}
        title="Add Stock Batch"
        footer={
          <>
            <Button variant="outline" onClick={() => setIsBatchModalOpen(false)}>Cancel</Button>
            <Button type="submit" form="add-batch-form" loading={isSavingBatch}>Save Batch</Button>
          </>
        }
      >
        <form id="add-batch-form" onSubmit={handleAddBatch} className="space-y-4">
          <FormField label="Medicine / Product" required>
            <select
              value={batchForm.medicine_id}
              onChange={(e) => setBatchForm((p) => ({ ...p, medicine_id: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              {medicines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Batch Number" required>
              <input
                type="text"
                required
                value={batchForm.batch_number}
                onChange={(e) => setBatchForm((p) => ({ ...p, batch_number: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Expiry Date" required>
              <input
                type="date"
                required
                value={batchForm.expiry_date}
                onChange={(e) => setBatchForm((p) => ({ ...p, expiry_date: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <div className="grid grid-cols-3 gap-4">
            <FormField label="MRP (₹)" required>
              <input
                type="number"
                required
                step="0.01"
                value={batchForm.mrp}
                onChange={(e) => setBatchForm((p) => ({ ...p, mrp: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Purchase Rate">
              <input
                type="number"
                step="0.01"
                value={batchForm.purchase_rate}
                onChange={(e) => setBatchForm((p) => ({ ...p, purchase_rate: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Quantity" required>
              <input
                type="number"
                required
                min={1}
                value={batchForm.current_stock}
                onChange={(e) => setBatchForm((p) => ({ ...p, current_stock: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
        </form>
      </Modal>
    </div>
  );
};
