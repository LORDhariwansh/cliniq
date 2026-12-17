import React, { useEffect, useState } from 'react';
import { BarChart3, BellRing, Download, IndianRupee, RefreshCw, Stethoscope, Users } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { apiRequest } from '../../../lib/api';
import { PageHeader } from '../../../components/shared/PageHeader';
import { StatCard } from '../../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Tabs } from '../../../components/ui/Tabs';

export const DoctorReportsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canViewRevenue = hasPermission('billing:read') || hasPermission('reports:read') || hasPermission('admin:all');

  const [tab, setTab] = useState<'consultations' | 'patients' | 'followups' | 'revenue'>('consultations');
  const [clinical, setClinical] = useState<any>(null);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [daily, setDaily] = useState<any>({ total_collected: 0, balance_pending: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReports = async () => {
    setLoading(true);
    setError(null);
    try {
      const [clinData, dailyData, invData] = await Promise.all([
        apiRequest<any>('/reports/clinical'),
        canViewRevenue ? apiRequest<any>('/billing/summary/daily').catch(() => null) : Promise.resolve(null),
        canViewRevenue ? apiRequest<any[]>('/billing/invoices').catch(() => []) : Promise.resolve([]),
      ]);
      setClinical(clinData);
      if (dailyData) setDaily(dailyData);
      setInvoices(Array.isArray(invData) ? invData : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load reports');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadReports();
  }, []);

  const exportCsv = () => {
    const rows = (clinical?.followup_items || []).map((f: any) => [
      `"${f.patient_name}"`,
      f.original_visit_date,
      f.due_date,
      `"${f.diagnosis}"`,
      f.status,
    ]);
    const csv = ['Patient,Original Visit,Due Date,Diagnosis,Status', ...rows.map((r: any[]) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CLINIQ_Clinical_Report_${new Date().toLocaleDateString('en-CA')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (loading && !clinical) {
    return (
      <div className="max-w-7xl mx-auto">
        <LoadingSkeleton variant="page" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-7xl mx-auto">
        <ErrorState message={error} onRetry={loadReports} />
      </div>
    );
  }

  const totalCollectedAllTime = invoices.reduce((s, inv) => s + Number(inv.amount_paid || 0), 0);
  const followupItems = clinical?.followup_items || [];
  const genderEntries = Object.entries(clinical?.gender_breakdown || {});

  const followupColumns: DataColumn<any>[] = [
    { key: 'patient', header: 'Patient', render: (f) => <span className="font-bold text-slate-900">{f.patient_name}</span> },
    { key: 'diag', header: 'Diagnosis', render: (f) => <span className="text-slate-700">{f.diagnosis}</span> },
    { key: 'due', header: 'Due Date', render: (f) => <span className="font-mono">{f.due_date}</span> },
    { key: 'status', header: 'Status', render: (f) => <StatusBadge status={f.status} domain="general" /> },
  ];

  const invoiceColumns: DataColumn<any>[] = [
    { key: 'inv', header: 'Invoice #', render: (i) => <span className="font-mono font-bold">{i.invoice_number}</span> },
    { key: 'patient', header: 'Patient', render: (i) => <span className="font-semibold">{i.patient_name}</span> },
    { key: 'paid', header: 'Paid', align: 'right', render: (i) => <span className="font-bold text-emerald-700">₹{Number(i.amount_paid || 0).toLocaleString('en-IN')}</span> },
    { key: 'status', header: 'Status', render: (i) => <StatusBadge status={i.status} domain="payment" /> },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Doctor', to: '/doctor/dashboard' }, { label: 'Reports' }]}
        title="Clinical Reports & Analytics"
        description="Review consultation volumes, patient demographics, follow-up compliance, and authorized revenue summaries."
        secondaryActions={
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadReports}>
            Refresh
          </Button>
        }
        primaryAction={
          <Button leftIcon={<Download className="w-4 h-4" />} onClick={exportCsv}>
            Export CSV
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total Consultations" value={clinical?.total_consultations ?? 0} tone="blue" icon={<Stethoscope className="w-5 h-5" />} />
        <StatCard label="Total Patients" value={clinical?.total_patients ?? 0} tone="teal" icon={<Users className="w-5 h-5" />} />
        <StatCard label="Follow-ups Tracked" value={followupItems.length} tone="amber" icon={<BellRing className="w-5 h-5" />} />
        <StatCard
          label="Revenue Collected"
          value={canViewRevenue ? `₹${totalCollectedAllTime.toLocaleString('en-IN')}` : 'Restricted'}
          subtitle={canViewRevenue ? `Today: ₹${Number(daily?.total_collected ?? 0).toLocaleString('en-IN')}` : 'Requires billing permission'}
          tone="green"
          icon={<IndianRupee className="w-5 h-5" />}
        />
      </div>

      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'consultations', label: 'Consultation Reports' },
            { id: 'patients', label: 'Patient Statistics' },
            { id: 'followups', label: 'Follow-up Reports', count: followupItems.length },
            ...(canViewRevenue ? [{ id: 'revenue' as const, label: 'Revenue Summary', count: invoices.length }] : []),
          ]}
        />
      </div>

      {tab === 'consultations' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-6 space-y-4">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-blue-600" />
            <h2 className="text-sm font-bold text-slate-900">Top Recorded Dermatology Diagnoses</h2>
          </div>
          {(clinical?.top_diagnoses || []).length === 0 ? (
            <p className="text-xs text-slate-500">No consultation diagnoses recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {clinical.top_diagnoses.map((d: any) => {
                const max = Math.max(...clinical.top_diagnoses.map((x: any) => x.count), 1);
                return (
                  <div key={d.name} className="space-y-1">
                    <div className="flex justify-between text-xs font-semibold">
                      <span className="text-slate-800">{d.name}</span>
                      <span className="font-mono text-blue-700">{d.count} encounter(s)</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full bg-blue-600 rounded-full" style={{ width: `${(d.count / max) * 100}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'patients' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
          {genderEntries.length === 0 ? (
            <p className="text-xs text-slate-500">No patient demographic breakdowns yet.</p>
          ) : (
            genderEntries.map(([gender, count]) => (
              <div key={gender} className="p-4 rounded-xl bg-slate-50 border border-slate-200/80">
                <p className="text-xs font-semibold text-slate-500 uppercase">{gender}</p>
                <p className="text-2xl font-extrabold text-slate-900 mt-1">{String(count)}</p>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'followups' && (
        <DataTable columns={followupColumns} rows={followupItems} rowKey={(r) => r.id} emptyTitle="No follow-up reports available" />
      )}

      {tab === 'revenue' && canViewRevenue && (
        <DataTable columns={invoiceColumns} rows={invoices} rowKey={(r) => r.id} emptyTitle="No invoices recorded yet" />
      )}
    </div>
  );
};
