import React, { useState, useEffect } from 'react';
import {
  BarChart3,
  Calendar,
  Download,
  Printer,
  TrendingUp,
  IndianRupee,
  Users,
  Activity,
  Pill,
  CreditCard,
  Smartphone,
  Banknote,
  Sparkles,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

export const ReportsPage: React.FC = () => {
  const [dailyData, setDailyData] = useState<any>({
    total_billed: 0,
    total_collected: 0,
    balance_pending: 0,
    by_payment_method: { cash: 0, upi: 0, card: 0, other: 0 },
  });

  const [invoices, setInvoices] = useState<any[]>([]);
  const [medicines, setMedicines] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    fetchReportData();
  }, []);

  const fetchReportData = async () => {
    setIsLoading(true);
    try {
      const [dData, iData, mData] = await Promise.all([
        apiRequest<any>('/billing/summary/daily'),
        apiRequest<any[]>('/billing/invoices'),
        apiRequest<any[]>('/inventory/medicines'),
      ]);

      setDailyData(dData);
      setInvoices(iData);
      setMedicines(mData);
    } catch (err) {
      console.error('Failed to load reports:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const totalRevenueAllTime = invoices.reduce((acc, inv) => acc + (inv.amount_paid || 0), 0);
  const totalBilledAllTime = invoices.reduce((acc, inv) => acc + (inv.total_amount || 0), 0);
  const totalOutstandingAllTime = invoices.reduce((acc, inv) => acc + (inv.balance_amount || 0), 0);

  const pharmacyStockValuation = medicines.reduce((acc, m) => {
    const medStock = (m.batches || []).reduce((bAcc: number, b: any) => bAcc + b.current_stock * b.mrp, 0);
    return acc + medStock;
  }, 0);

  const handleExportCSV = () => {
    if (invoices.length === 0) return;
    const headers = ['Invoice Number', 'Date', 'Patient Name', 'Total Amount', 'Amount Paid', 'Balance', 'Status'];
    const rows = invoices.map((inv) => [
      inv.invoice_number,
      inv.invoice_date,
      `"${inv.patient_name}"`,
      inv.total_amount,
      inv.amount_paid,
      inv.balance_amount,
      inv.status,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Ponytail_Clinic_Financial_Report_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Header Card */}
      <div className="bg-white p-6 rounded-2xl border border-[#E8ECF4] shadow-card flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-purple-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Clinical & Financial Analytics</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Revenue Analytics & Reporting
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Clinic collections, daily payment mode distribution, pharmacy stock valuation, and tax exports.
          </p>
        </div>

        <button
          onClick={handleExportCSV}
          className="flex items-center gap-2 px-5 py-3 bg-purple-600 hover:bg-purple-700 active:bg-purple-800 text-white rounded-xl text-sm font-bold shadow-md shadow-purple-500/25 transition-all"
        >
          <Download className="w-4 h-4" />
          <span>Export Financial CSV</span>
        </button>
      </div>

      {/* 4-KPI Metric Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">All-Time Revenue</span>
          <div className="text-3xl font-extrabold text-[#20243A] font-mono mt-1">
            ₹{totalRevenueAllTime.toLocaleString('en-IN')}
          </div>
          <p className="text-xs text-green-600 font-semibold mt-1">Total Cleared Collections</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Invoiced</span>
          <div className="text-3xl font-extrabold text-blue-600 font-mono mt-1">
            ₹{totalBilledAllTime.toLocaleString('en-IN')}
          </div>
          <p className="text-xs text-slate-400 mt-1">Gross Bill Value</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-coral-600 uppercase tracking-wider">Total Outstanding</span>
          <div className="text-3xl font-extrabold text-coral-600 font-mono mt-1">
            ₹{totalOutstandingAllTime.toLocaleString('en-IN')}
          </div>
          <p className="text-xs text-coral-700 mt-1">Unpaid Patient Ledger</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card">
          <span className="text-xs font-bold text-teal-600 uppercase tracking-wider">Pharmacy Stock Valuation</span>
          <div className="text-3xl font-extrabold text-teal-700 font-mono mt-1">
            ₹{pharmacyStockValuation.toLocaleString('en-IN')}
          </div>
          <p className="text-xs text-teal-600 font-semibold mt-1">Medicines Inventory MRP</p>
        </div>
      </div>

      {/* Payment Modes & Collections Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4">
          <h3 className="font-bold text-[#20243A] text-sm flex items-center gap-2 pb-2 border-b border-[#E8ECF4]">
            <Smartphone className="w-4 h-4 text-blue-600" />
            UPI & Digital Payments
          </h3>
          <div className="text-2xl font-extrabold text-[#20243A] font-mono">
            ₹{dailyData.by_payment_method?.upi?.toLocaleString('en-IN') || 0}
          </div>
          <p className="text-xs text-slate-500">Collected today via Google Pay, PhonePe, and QR code</p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4">
          <h3 className="font-bold text-[#20243A] text-sm flex items-center gap-2 pb-2 border-b border-[#E8ECF4]">
            <Banknote className="w-4 h-4 text-green-600" />
            Cash Counter Collections
          </h3>
          <div className="text-2xl font-extrabold text-green-700 font-mono">
            ₹{dailyData.by_payment_method?.cash?.toLocaleString('en-IN') || 0}
          </div>
          <p className="text-xs text-slate-500">Physical currency collected at reception desk</p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4">
          <h3 className="font-bold text-[#20243A] text-sm flex items-center gap-2 pb-2 border-b border-[#E8ECF4]">
            <CreditCard className="w-4 h-4 text-purple-600" />
            Card POS Machine
          </h3>
          <div className="text-2xl font-extrabold text-purple-700 font-mono">
            ₹{dailyData.by_payment_method?.card?.toLocaleString('en-IN') || 0}
          </div>
          <p className="text-xs text-slate-500">Debit and Credit card swipe payments</p>
        </div>
      </div>
    </div>
  );
};
