import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, Boxes, Clock, Edit3, Package, Pill, Plus, RefreshCw } from 'lucide-react';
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
import {
  MedicineCatalogueModal,
  SuppliersPanel,
} from './SuppliersAndCatalogueModals';

export const DoctorInventoryPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useToast();
  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<'MEDICINES' | 'BATCHES' | 'SUPPLIERS' | 'ALERTS' | 'USAGE' | 'LEDGER' | 'PURCHASE_ORDERS'>(
    initialTab === 'SUPPLIERS' || initialTab === 'BATCHES' || initialTab === 'ALERTS' || initialTab === 'PURCHASE_ORDERS'
      ? initialTab
      : 'MEDICINES',
  );
  const [search, setSearch] = useState('');
  const [medicines, setMedicines] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [usageRows, setUsageRows] = useState<any[]>([]);
  const [txRows, setTxRows] = useState<any[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]);
  const [isMedModalOpen, setIsMedModalOpen] = useState(false);
  const [editingMed, setEditingMed] = useState<any | null>(null);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [alerts, setAlerts] = useState<{
    low_stock: any[];
    near_expiry: any[];
    expired?: any[];
    expiring_7d?: any[];
    expiring_30d?: any[];
    suggested_purchase_items?: any[];
    total_alerts: number;
  }>({
    low_stock: [],
    near_expiry: [],
    expired: [],
    expiring_7d: [],
    expiring_30d: [],
    suggested_purchase_items: [],
    total_alerts: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [isSavingBatch, setIsSavingBatch] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<any | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [isCreatingPo, setIsCreatingPo] = useState(false);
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
      const [mData, bData, sData, aData, uData, txData, poData] = await Promise.all([
        apiRequest<any[]>('/inventory/medicines'),
        apiRequest<any[]>('/inventory/batches'),
        apiRequest<any[]>('/inventory/suppliers').catch(() => []),
        apiRequest<any>('/inventory/alerts'),
        apiRequest<any[]>('/inventory/usage').catch(() => []),
        apiRequest<any[]>('/inventory/transactions').catch(() => []),
        apiRequest<any[]>('/inventory/purchase-orders').catch(() => []),
      ]);
      setMedicines(Array.isArray(mData) ? mData : []);
      setBatches(Array.isArray(bData) ? bData : []);
      setSuppliers(Array.isArray(sData) ? sData : []);
      setAlerts(aData || { low_stock: [], near_expiry: [], total_alerts: 0 });
      setUsageRows(Array.isArray(uData) ? uData : []);
      setTxRows(Array.isArray(txData) ? txData : []);
      setPurchaseOrders(Array.isArray(poData) ? poData : []);
      if (Array.isArray(mData) && mData[0] && !batchForm.medicine_id) {
        setBatchForm((p) => ({ ...p, medicine_id: mData[0].id }));
      }
      if (Array.isArray(sData) && sData[0] && !poSupplierId) {
        setPoSupplierId(sData[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load inventory data');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateDraftPo = async () => {
    const low = alerts.suggested_purchase_items || alerts.low_stock || [];
    if (low.length === 0) {
      notify('No low-stock products currently need reordering.', 'info');
      return;
    }
    setIsCreatingPo(true);
    try {
      await apiRequest('/inventory/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplier_id: poSupplierId || null,
          status: 'SUGGESTED_DRAFT',
          notes: 'Generated from Low-Stock Reorder Suggestions (requires explicit approval before ordering)',
          items: low.map((m: any) => ({
            medicine_id: m.id,
            medicine_name: m.name,
            current_stock: m.current_stock ?? 0,
            reorder_level: m.reorder_level ?? 10,
            quantity: m.suggested_reorder_qty ?? 20,
            unit_cost: Number(m.purchase_price || 0),
          })),
        }),
      });
      notify('Purchase order draft created for staff review (not auto-ordered).', 'success');
      setTab('PURCHASE_ORDERS');
      await loadInventory();
    } catch (err: any) {
      notify(err?.message || 'Unable to create purchase order draft', 'error');
    } finally {
      setIsCreatingPo(false);
    }
  };

  const handleApprovePo = async (poId: string) => {
    try {
      await apiRequest(`/inventory/purchase-orders/${poId}`, {
        method: 'PUT',
        body: JSON.stringify({ status: 'APPROVED' }),
      });
      notify('Purchase order approved for supplier dispatch.', 'success');
      await loadInventory();
    } catch (err: any) {
      notify(err?.message || 'Unable to approve purchase order', 'error');
    }
  };

  const handleSubmitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget || !adjustDelta) return;
    try {
      await apiRequest('/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({
          batch_id: adjustTarget.id,
          quantity_delta: Number(adjustDelta),
          transaction_type: Number(adjustDelta) < 0 ? 'EXPIRY_WRITEOFF' : 'MANUAL_ADJUSTMENT',
          reason: adjustReason || 'Manual clinic stock adjustment',
        }),
      });
      notify('Stock level adjusted & recorded in inventory ledger.', 'success');
      setAdjustTarget(null);
      setAdjustDelta('');
      setAdjustReason('');
      await loadInventory();
    } catch (err: any) {
      notify(err?.message || 'Failed to adjust stock batch', 'error');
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
            {m.generic_name} • {m.brand_name || 'Standard'} ({m.dosage_form}){m.manufacturer ? ` • ${m.manufacturer}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'tax',
      header: 'HSN / GST',
      render: (m) => (
        <div className="font-mono text-xs text-slate-700">
          <span>HSN {m.hsn_code || '3004'}</span>
          <span className="block text-[11px] text-slate-500">GST {Number(m.gst_rate ?? 12)}%</span>
        </div>
      ),
    },
    {
      key: 'pricing',
      header: 'Buy / MRP',
      align: 'right',
      render: (m) => (
        <div className="font-mono text-xs">
          <span className="font-bold text-slate-900">MRP ₹{Number(m.selling_price || 0).toFixed(2)}</span>
          <span className="block text-[11px] text-slate-500">Cost ₹{Number(m.purchase_price || 0).toFixed(2)}</span>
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
      header: 'Reorder',
      render: (m) => <span className="font-mono text-xs text-slate-600">{m.reorder_level ?? 10}</span>,
    },
    {
      key: 'actions',
      header: 'Edit',
      align: 'right',
      render: (m) => (
        <Button
          size="sm"
          variant="outline"
          leftIcon={<Edit3 className="w-3.5 h-3.5" />}
          onClick={() => {
            setEditingMed(m);
            setIsMedModalOpen(true);
          }}
        >
          Edit
        </Button>
      ),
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
      render: (b) => {
        const isExp = b.expiry_date && b.expiry_date < new Date().toLocaleDateString('en-CA');
        return (
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-slate-700">{b.expiry_date}</span>
            {isExp && <StatusBadge status="EXPIRED" domain="general" />}
          </div>
        );
      },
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
    {
      key: 'adjust',
      header: 'Adjust',
      align: 'right',
      render: (b) => (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setAdjustTarget(b);
            setAdjustDelta('');
            setAdjustReason('');
          }}
        >
          Adjust
        </Button>
      ),
    },
  ];

  const ledgerColumns: DataColumn<any>[] = [
    { key: 'date', header: 'Timestamp', render: (t) => <span className="font-mono text-xs">{String(t.created_at || '').slice(0, 16).replace('T', ' ')}</span> },
    {
      key: 'med',
      header: 'Medicine & Batch',
      render: (t) => (
        <div>
          <p className="font-bold text-slate-900">{t.medicine_name}</p>
          <p className="text-[11px] font-mono text-slate-500">Batch {t.batch_number}</p>
        </div>
      ),
    },
    { key: 'type', header: 'Type', render: (t) => <StatusBadge status={t.transaction_type} domain="general" /> },
    {
      key: 'delta',
      header: 'Delta',
      align: 'right',
      render: (t) => (
        <span className={`font-mono font-bold ${Number(t.quantity_delta) < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
          {Number(t.quantity_delta) > 0 ? `+${t.quantity_delta}` : t.quantity_delta}
        </span>
      ),
    },
    { key: 'after', header: 'After', align: 'right', render: (t) => <span className="font-mono font-bold">{t.stock_after}</span> },
    { key: 'reason', header: 'Reason', render: (t) => <span className="text-xs text-slate-600">{t.reason}</span> },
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
        description="Monitor clinic stock levels, batch expiries (30d/7d/expired blocks), ledger movements, and suggested purchase orders."
        secondaryActions={
          <>
            <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadInventory}>
              Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Pill className="w-3.5 h-3.5" />}
              onClick={() => {
                setEditingMed(null);
                setIsMedModalOpen(true);
              }}
            >
              Add Medicine
            </Button>
            {(alerts.low_stock || []).length > 0 && (
              <Button variant="outline" size="sm" loading={isCreatingPo} onClick={handleCreateDraftPo}>
                Generate Reorder Draft PO
              </Button>
            )}
          </>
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
        <StatCard label="Expiry Alerts (≤30d / Expired)" value={(alerts.near_expiry || []).length} tone="red" icon={<Clock className="w-5 h-5" />} active={tab === 'ALERTS'} onClick={() => setTab('ALERTS')} />
      </div>

      <FilterPanel
        rightSlot={
          <SearchBar value={search} onChange={setSearch} placeholder="Search medicine or brand..." className="w-64" />
        }
      >
        <Tabs
          activeId={tab}
          onChange={(next) => {
            setTab(next);
            setSearchParams(next === 'MEDICINES' ? {} : { tab: next });
          }}
          items={[
            { id: 'MEDICINES', label: 'Catalogue & Stock', count: medicines.length },
            { id: 'BATCHES', label: 'Batches & Expiry', count: batches.length },
            { id: 'SUPPLIERS', label: 'Suppliers & Ledger', count: suppliers.length },
            { id: 'ALERTS', label: 'Stock & Expiry Alerts', count: alerts.total_alerts },
            { id: 'PURCHASE_ORDERS', label: 'Purchase Orders', count: purchaseOrders.length },
            { id: 'LEDGER', label: 'Stock Ledger', count: txRows.length },
            { id: 'USAGE', label: 'Dispense Sales', count: usageRows.length },
          ]}
        />
      </FilterPanel>

      {tab === 'MEDICINES' && (
        <DataTable columns={medColumns} rows={filteredMeds} rowKey={(r) => r.id} loading={loading} error={error} onRetry={loadInventory} emptyTitle="No medicines registered yet" />
      )}
      {tab === 'SUPPLIERS' && (
        <SuppliersPanel suppliers={suppliers} loading={loading} onRefresh={loadInventory} />
      )}
      {tab === 'BATCHES' && (
        <DataTable columns={batchColumns} rows={batches} rowKey={(r) => r.id} loading={loading} error={error} onRetry={loadInventory} emptyTitle="No active stock batches" />
      )}
      {tab === 'LEDGER' && (
        <DataTable columns={ledgerColumns} rows={txRows} rowKey={(r) => r.id} loading={loading} error={error} onRetry={loadInventory} emptyTitle="No inventory movements recorded yet" />
      )}
      {tab === 'USAGE' && (
        <DataTable columns={usageColumns} rows={usageRows} rowKey={(r) => r.id} loading={loading} error={error} onRetry={loadInventory} emptyTitle="No pharmacy dispensing usage logged yet" />
      )}
      {tab === 'PURCHASE_ORDERS' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-900">
            <span>Suggested Purchase Orders require explicit staff approval before supplier ordering (never auto-ordered).</span>
            <div className="flex flex-wrap items-center gap-2">
              {suppliers.length > 0 && (
                <select
                  value={poSupplierId}
                  onChange={(e) => setPoSupplierId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl border border-blue-200 bg-white text-xs font-semibold text-slate-800"
                >
                  <option value="">Default Supplier</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              )}
              <Button size="sm" loading={isCreatingPo} onClick={handleCreateDraftPo}>
                Create Suggested PO from Low Stock
              </Button>
            </div>
          </div>
          {purchaseOrders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center text-xs text-slate-500">
              No purchase orders drafted yet. Click above to generate suggestions from low-stock items.
            </div>
          ) : (
            <div className="space-y-3">
              {purchaseOrders.map((po) => (
                <div key={po.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{po.po_number}</span>
                      <StatusBadge status={po.status} domain="general" dot />
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {(po.items || []).length} product line(s) • {po.notes || 'Low-stock replenishment'}
                    </p>
                  </div>
                  {po.status === 'SUGGESTED_DRAFT' && (
                    <Button size="sm" variant="success" onClick={() => handleApprovePo(po.id)}>
                      Approve PO
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {tab === 'ALERTS' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Low-Stock Products ({alerts.low_stock.length})</h2>
              {alerts.low_stock.length > 0 && (
                <Button size="sm" variant="outline" loading={isCreatingPo} onClick={handleCreateDraftPo}>
                  Create Reorder PO
                </Button>
              )}
            </div>
            {alerts.low_stock.length === 0 ? (
              <p className="text-xs text-slate-500">All products are safely above reorder levels.</p>
            ) : (
              alerts.low_stock.map((item, idx) => (
                <div key={idx} className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-bold text-amber-950">{item.name}</span>
                    {item.suggested_reorder_qty && (
                      <span className="block text-[11px] text-amber-800">Suggested order: {item.suggested_reorder_qty} units</span>
                    )}
                  </div>
                  <span className="font-mono font-bold text-amber-800">{item.current_stock ?? 0} left</span>
                </div>
              ))
            )}
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Expired, 7-Day &amp; 30-Day Expiry ({alerts.near_expiry.length})</h2>
            {alerts.near_expiry.length === 0 ? (
              <p className="text-xs text-slate-500">No stock batches expired or expiring within 30 days.</p>
            ) : (
              alerts.near_expiry.map((item, idx) => (
                <div key={idx} className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-center justify-between text-xs">
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-red-950">{item.medicine_name}</p>
                      {item.severity && <StatusBadge status={item.severity === 'EXPIRED' ? 'EXPIRED' : 'HIGH'} labelOverride={item.severity} />}
                    </div>
                    <p className="font-mono text-red-700">Batch {item.batch_number} • {item.current_stock} units (expired consumption blocked)</p>
                  </div>
                  <span className="font-mono font-bold text-red-800">Exp: {item.expiry_date}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title={`Adjust Stock — ${adjustTarget?.medicine_name || ''}`}
        subtitle={`Batch ${adjustTarget?.batch_number || ''} • Current: ${adjustTarget?.current_stock ?? 0} units`}
        footer={
          <>
            <Button variant="outline" onClick={() => setAdjustTarget(null)}>Cancel</Button>
            <Button type="submit" form="adjust-stock-form">Apply Adjustment</Button>
          </>
        }
      >
        <form id="adjust-stock-form" onSubmit={handleSubmitAdjustment} className="space-y-4">
          <FormField label="Quantity Change (+ add / - deduct or write off)" required>
            <input
              type="number"
              required
              value={adjustDelta}
              onChange={(e) => setAdjustDelta(e.target.value)}
              placeholder="-5 or +10"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Reason" required>
            <input
              type="text"
              required
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              placeholder="e.g. Expired write-off or physical stock count correction"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </form>
      </Modal>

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
      <MedicineCatalogueModal
        isOpen={isMedModalOpen}
        onClose={() => setIsMedModalOpen(false)}
        initial={editingMed}
        onSaved={loadInventory}
      />
    </div>
  );
};
