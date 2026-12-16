import React, { useState, useEffect } from 'react';
import {
  Pill,
  Plus,
  Search,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  AlertCircle,
  TrendingDown,
  Layers,
  ShoppingCart,
  IndianRupee,
  User,
  X,
  XCircle,
  Sparkles,
  RefreshCw,
  Clock,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

interface MedicineRecord {
  id: string;
  name: string;
  brand_name?: string;
  generic_name: string;
  category: string;
  dosage_form: string;
  strength?: string;
  reorder_level: number;
  total_stock: number;
  batches: any[];
}

interface BatchRecord {
  id: string;
  medicine_id: string;
  medicine_name?: string;
  brand_name?: string;
  batch_number: string;
  expiry_date: string;
  mrp: number;
  purchase_rate: number;
  current_stock: number;
  unit_measure: string;
}

export const InventoryPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'MEDICINES' | 'BATCHES' | 'ALERTS'>('MEDICINES');

  const [medicines, setMedicines] = useState<MedicineRecord[]>([]);
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [alerts, setAlerts] = useState<{ low_stock: any[]; near_expiry: any[]; total_alerts: number }>({
    low_stock: [],
    near_expiry: [],
    total_alerts: 0,
  });

  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Modals
  const [isDispenseModalOpen, setIsDispenseModalOpen] = useState(false);
  const [isAddBatchModalOpen, setIsAddBatchModalOpen] = useState(false);

  // Dispense Form
  const [dispenseBatchId, setDispenseBatchId] = useState('');
  const [dispenseQty, setDispenseQty] = useState(1);
  const [dispensePaymentMode, setDispensePaymentMode] = useState('Cash');

  // Add Batch Form
  const [addBatchMedId, setAddBatchMedId] = useState('');
  const [addBatchNo, setAddBatchNo] = useState('');
  const [addBatchExpiry, setAddBatchExpiry] = useState('');
  const [addBatchMrp, setAddBatchMrp] = useState(350);
  const [addBatchPurchaseRate, setAddBatchPurchaseRate] = useState(240);
  const [addBatchStock, setAddBatchStock] = useState(20);

  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    fetchInventory();
  }, []);

  const fetchInventory = async () => {
    setIsLoading(true);
    try {
      const [mData, bData, aData] = await Promise.all([
        apiRequest<MedicineRecord[]>('/inventory/medicines'),
        apiRequest<BatchRecord[]>('/inventory/batches'),
        apiRequest<any>('/inventory/alerts'),
      ]);

      setMedicines(mData);
      if (mData.length > 0 && !addBatchMedId) setAddBatchMedId(mData[0].id);

      setBatches(bData);
      if (bData.length > 0 && !dispenseBatchId) setDispenseBatchId(bData[0].id);

      setAlerts(aData);
    } catch (err) {
      console.error('Failed to load inventory data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDispense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispenseBatchId) {
      setErrorMessage('Please select a batch to dispense from');
      return;
    }

    const chosenBatch = batches.find((b) => b.id === dispenseBatchId);
    if (!chosenBatch) return;

    if (dispenseQty > chosenBatch.current_stock) {
      setErrorMessage(`Insufficient stock. Only ${chosenBatch.current_stock} available.`);
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const payload = {
      items: [
        {
          batch_id: dispenseBatchId,
          quantity: dispenseQty,
          unit_price: chosenBatch.mrp,
          total_price: chosenBatch.mrp * dispenseQty,
        },
      ],
      payment_method: dispensePaymentMode,
    };

    try {
      const saleData = await apiRequest<any>('/inventory/sales', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setSuccessMessage(`Dispensed ${dispenseQty} units! Receipt #${saleData.sale_number}`);
      setIsDispenseModalOpen(false);
      fetchInventory();
    } catch (err: any) {
      setErrorMessage(err.message || 'Dispensing error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addBatchMedId || !addBatchNo || !addBatchExpiry) {
      setErrorMessage('Please fill all required batch fields');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const payload = {
      medicine_id: addBatchMedId,
      batch_number: addBatchNo,
      expiry_date: addBatchExpiry,
      mrp: Number(addBatchMrp),
      purchase_rate: Number(addBatchPurchaseRate),
      current_stock: Number(addBatchStock),
      unit_measure: 'Pack',
    };

    try {
      await apiRequest('/inventory/batches', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setSuccessMessage('New inventory batch successfully added to pharmacy stock!');
      setIsAddBatchModalOpen(false);
      setAddBatchNo('');
      setAddBatchExpiry('');
      fetchInventory();
    } catch (err: any) {
      setErrorMessage(err.message || 'Error creating batch');
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredMedicines = medicines.filter(
    (m) =>
      m.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (m.brand_name && m.brand_name.toLowerCase().includes(searchQuery.toLowerCase())) ||
      m.generic_name.toLowerCase().includes(searchQuery.toLowerCase())
  );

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
            <span>Pharmacy & Formulary Inventory</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Pharmacy Stock & POS Dispensing
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Batch tracking, expiry warnings, automated deduction upon dispensing, and inventory reorder alerts.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsDispenseModalOpen(true)}
            className="flex items-center gap-2 px-5 py-3 bg-green-600 hover:bg-green-700 active:bg-green-800 text-white rounded-xl text-sm font-bold shadow-md shadow-green-500/25 transition-all"
          >
            <ShoppingCart className="w-4 h-4" />
            <span>+ Dispense Medicine</span>
          </button>
          <button
            onClick={() => setIsAddBatchModalOpen(true)}
            className="flex items-center gap-2 px-4 py-3 bg-[#F7F8FC] hover:bg-slate-100 text-slate-700 border border-[#E8ECF4] rounded-xl text-sm font-bold transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>+ Receive New Batch</span>
          </button>
        </div>
      </div>

      {/* 4-KPI Metric Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Formularies</span>
          <p className="text-2xl font-extrabold text-[#20243A] mt-1">{medicines.length}</p>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Active Batches</span>
          <p className="text-2xl font-extrabold text-blue-600 mt-1">{batches.length}</p>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-orange-600 uppercase tracking-wider">Low Stock Warnings</span>
          <p className="text-2xl font-extrabold text-orange-500 mt-1">{alerts.low_stock.length}</p>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-coral-600 uppercase tracking-wider">Near Expiry (90 Days)</span>
          <p className="text-2xl font-extrabold text-coral-500 mt-1">{alerts.near_expiry.length}</p>
        </div>
      </div>

      {/* Tabs & Search Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-card">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveTab('MEDICINES')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === 'MEDICINES'
                ? 'bg-green-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Medicines Directory ({medicines.length})
          </button>
          <button
            onClick={() => setActiveTab('BATCHES')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === 'BATCHES'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Batches & Lots ({batches.length})
          </button>
          <button
            onClick={() => setActiveTab('ALERTS')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === 'ALERTS'
                ? 'bg-orange-500 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Stock Alerts ({alerts.total_alerts})
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search medicine or brand..."
            className="w-full bg-[#F7F8FC] pl-9 pr-3 py-2 rounded-xl text-xs border border-[#E8ECF4] focus:outline-none focus:border-green-500 focus:bg-white"
          />
        </div>
      </div>

      {/* TAB 1: MEDICINES TABLE */}
      {activeTab === 'MEDICINES' && (
        <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F8FC] border-b border-[#E8ECF4] text-slate-500 uppercase tracking-wider font-bold">
                  <th className="py-3 px-5">Medicine Name</th>
                  <th className="py-3 px-5">Category & Form</th>
                  <th className="py-3 px-5">Strength</th>
                  <th className="py-3 px-5">Current Stock</th>
                  <th className="py-3 px-5">Reorder Level</th>
                  <th className="py-3 px-5 text-right">Stock Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8ECF4]">
                {filteredMedicines.map((m) => {
                  const isLow = m.total_stock <= m.reorder_level;
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-5">
                        <span className="font-bold text-sm text-[#20243A]">
                          {m.brand_name || m.name}
                        </span>
                        <p className="text-[11px] text-slate-400 font-mono mt-0.5">{m.generic_name}</p>
                      </td>
                      <td className="py-3.5 px-5">
                        <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-[#F7F8FC] text-slate-700 border border-[#E8ECF4]">
                          {m.category} &bull; {m.dosage_form}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 font-mono text-slate-600">{m.strength || 'N/A'}</td>
                      <td className="py-3.5 px-5 font-mono font-bold text-[#20243A] text-sm">
                        {m.total_stock} units
                      </td>
                      <td className="py-3.5 px-5 font-mono text-slate-400">{m.reorder_level} units</td>
                      <td className="py-3.5 px-5 text-right">
                        {isLow ? (
                          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-orange-100 text-orange-800">
                            Low Stock
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-green-100 text-green-800">
                            Optimal
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: BATCHES TABLE */}
      {activeTab === 'BATCHES' && (
        <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F8FC] border-b border-[#E8ECF4] text-slate-500 uppercase tracking-wider font-bold">
                  <th className="py-3 px-5">Batch No</th>
                  <th className="py-3 px-5">Medicine Item</th>
                  <th className="py-3 px-5">Expiry Date</th>
                  <th className="py-3 px-5">Current Stock</th>
                  <th className="py-3 px-5">MRP</th>
                  <th className="py-3 px-5">Purchase Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8ECF4]">
                {batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3.5 px-5 font-mono font-bold text-blue-600">{b.batch_number}</td>
                    <td className="py-3.5 px-5 font-bold text-[#20243A]">
                      {b.brand_name || b.medicine_name || 'Medicine'}
                    </td>
                    <td className="py-3.5 px-5 font-mono text-slate-600">{b.expiry_date}</td>
                    <td className="py-3.5 px-5 font-mono font-bold text-[#20243A]">{b.current_stock} units</td>
                    <td className="py-3.5 px-5 font-mono text-[#20243A] font-bold">₹{b.mrp}</td>
                    <td className="py-3.5 px-5 font-mono text-slate-400">₹{b.purchase_rate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: ALERTS */}
      {activeTab === 'ALERTS' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-orange-200 p-5 shadow-card space-y-3">
            <h3 className="font-bold text-orange-900 text-sm flex items-center gap-2 pb-2 border-b border-orange-100">
              <AlertTriangle className="w-4 h-4 text-orange-600" />
              Low Stock Warnings ({alerts.low_stock.length})
            </h3>
            {alerts.low_stock.length > 0 ? (
              alerts.low_stock.map((item, idx) => (
                <div key={idx} className="p-3 rounded-xl bg-orange-50/70 border border-orange-200 text-xs">
                  <p className="font-bold text-[#20243A]">{item.medicine_name || item.name}</p>
                  <p className="text-[11px] text-orange-800 font-mono mt-0.5">
                    Remaining: {item.current_stock || item.total_stock} units (Threshold: {item.reorder_level})
                  </p>
                </div>
              ))
            ) : (
              <p className="text-xs text-slate-400 py-4 text-center">All stock levels within safe limits.</p>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-coral-200 p-5 shadow-card space-y-3">
            <h3 className="font-bold text-coral-900 text-sm flex items-center gap-2 pb-2 border-b border-coral-100">
              <Clock className="w-4 h-4 text-coral-600" />
              Near Expiry Batches ({alerts.near_expiry.length})
            </h3>
            {alerts.near_expiry.length > 0 ? (
              alerts.near_expiry.map((item, idx) => (
                <div key={idx} className="p-3 rounded-xl bg-coral-50/70 border border-coral-200 text-xs">
                  <p className="font-bold text-[#20243A]">{item.medicine_name || item.name}</p>
                  <p className="text-[11px] text-coral-800 font-mono mt-0.5">
                    Batch: {item.batch_number} &bull; Expires: {item.expiry_date}
                  </p>
                </div>
              ))
            ) : (
              <p className="text-xs text-slate-400 py-4 text-center">No batches expiring within 90 days.</p>
            )}
          </div>
        </div>
      )}

      {/* POS Dispense Modal */}
      {isDispenseModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-modal border border-[#E8ECF4] p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <h3 className="text-base font-bold text-[#20243A]">POS Medicine Dispensing</h3>
              <button onClick={() => setIsDispenseModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleDispense} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Select Batch *</label>
                <select
                  value={dispenseBatchId}
                  onChange={(e) => setDispenseBatchId(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                  required
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.brand_name || b.medicine_name} - Batch #{b.batch_number} ({b.current_stock} left) - ₹{b.mrp}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Quantity</label>
                  <input
                    type="number"
                    min={1}
                    value={dispenseQty}
                    onChange={(e) => setDispenseQty(parseInt(e.target.value) || 1)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Payment Method</label>
                  <select
                    value={dispensePaymentMode}
                    onChange={(e) => setDispensePaymentMode(e.target.value)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-bold"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI / QR</option>
                    <option value="Card">Debit / Credit Card</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsDispenseModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-green-600 hover:bg-green-700 text-white font-bold rounded-xl shadow-xs"
                >
                  {isSubmitting ? 'Dispensing...' : 'Confirm & Dispense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receive Batch Modal */}
      {isAddBatchModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-modal border border-[#E8ECF4] p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <h3 className="text-base font-bold text-[#20243A]">Receive New Stock Batch</h3>
              <button onClick={() => setIsAddBatchModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddBatch} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Medicine *</label>
                <select
                  value={addBatchMedId}
                  onChange={(e) => setAddBatchMedId(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                  required
                >
                  {medicines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.brand_name || m.name} ({m.generic_name})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Batch Number *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. B-2026-X8"
                    value={addBatchNo}
                    onChange={(e) => setAddBatchNo(e.target.value)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Expiry Date *</label>
                  <input
                    type="date"
                    required
                    value={addBatchExpiry}
                    onChange={(e) => setAddBatchExpiry(e.target.value)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Quantity *</label>
                  <input
                    type="number"
                    min={1}
                    value={addBatchStock}
                    onChange={(e) => setAddBatchStock(parseInt(e.target.value) || 1)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">MRP (₹)</label>
                  <input
                    type="number"
                    value={addBatchMrp}
                    onChange={(e) => setAddBatchMrp(parseFloat(e.target.value) || 0)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Purchase Rate (₹)</label>
                  <input
                    type="number"
                    value={addBatchPurchaseRate}
                    onChange={(e) => setAddBatchPurchaseRate(parseFloat(e.target.value) || 0)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsAddBatchModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-green-600 hover:bg-green-700 text-white font-bold rounded-xl shadow-xs"
                >
                  {isSubmitting ? 'Receiving...' : 'Add Batch to Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
