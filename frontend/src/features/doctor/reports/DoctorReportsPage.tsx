import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BarChart3, BellRing, CheckCircle2, Download, IndianRupee, MessageSquareHeart, RefreshCw, Stethoscope, Users } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { apiRequest } from '../../../lib/api';
import { downloadOwnerReportPdf } from '../../../lib/pdfGenerator';
import { PageHeader } from '../../../components/shared/PageHeader';
import { StatCard } from '../../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Tabs } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/ToastNotification';
import { FinancialReportsPanel } from './FinancialReportsPanel';
import { DoctorPerformancePanel } from './DoctorPerformancePanel';

export const DoctorReportsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, hasPermission } = useAuth();
  const { notify } = useToast();
  const canViewRevenue = hasPermission('billing:read') || hasPermission('reports:read') || hasPermission('admin:all');

  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<'consultations' | 'doctor_performance' | 'patients' | 'followups' | 'revenue' | 'owner_daily' | 'feedback' | 'financial' | 'expenses'>(
    initialTab === 'doctor_performance'
      ? 'doctor_performance'
      : canViewRevenue && (initialTab === 'financial' || initialTab === 'expenses')
        ? initialTab
        : 'consultations',
  );
  const [clinical, setClinical] = useState<any>(null);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [daily, setDaily] = useState<any>({ total_collected: 0, balance_pending: 0 });
  const [ownerReport, setOwnerReport] = useState<any>(null);
  const [feedbackRows, setFeedbackRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReports = async () => {
    setLoading(true);
    setError(null);
    try {
      const [clinData, dailyData, invData, ownerData, fbData] = await Promise.all([
        apiRequest<any>('/reports/clinical'),
        canViewRevenue ? apiRequest<any>('/billing/summary/daily').catch(() => null) : Promise.resolve(null),
        canViewRevenue ? apiRequest<any[]>('/billing/invoices').catch(() => []) : Promise.resolve([]),
        canViewRevenue ? apiRequest<any>('/reports/owner-daily').catch(() => null) : Promise.resolve(null),
        apiRequest<any[]>('/feedback').catch(() => []),
      ]);
      setClinical(clinData);
      if (dailyData) setDaily(dailyData);
      setInvoices(Array.isArray(invData) ? invData : []);
      setOwnerReport(ownerData);
      setFeedbackRows(Array.isArray(fbData) ? fbData : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load reports');
    } finally {
      setLoading(false);
    }
  };

  const handleAckFeedback = async (fbId: string) => {
    try {
      await apiRequest(`/feedback/${fbId}/acknowledge`, { method: 'POST', body: JSON.stringify({}) });
      notify('Feedback alert acknowledged by clinic team.', 'success');
      await loadReports();
    } catch (err: any) {
      notify(err?.message || 'Unable to acknowledge feedback', 'error');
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
          onChange={(next) => {
            setTab(next);
            setSearchParams(next === 'consultations' ? {} : { tab: next });
          }}
          items={[
            { id: 'consultations', label: 'Consultation Reports' },
            { id: 'doctor_performance', label: 'Doctor Performance' },
            { id: 'patients', label: 'Patient Statistics' },
            { id: 'followups', label: 'Follow-up Reports', count: followupItems.length },
            { id: 'feedback', label: 'Patient Feedback', count: feedbackRows.filter((f) => f.status !== 'PENDING').length },
            ...(canViewRevenue ? [{ id: 'financial' as const, label: 'Financial & GST Analytics' }] : []),
            ...(canViewRevenue ? [{ id: 'expenses' as const, label: 'Expense Ledger' }] : []),
            ...(canViewRevenue ? [{ id: 'owner_daily' as const, label: 'Daily Owner Summary' }] : []),
            ...(canViewRevenue ? [{ id: 'revenue' as const, label: 'Revenue Summary', count: invoices.length }] : []),
          ]}
        />
      </div>

      {tab === 'doctor_performance' && <DoctorPerformancePanel />}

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

      {tab === 'feedback' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageSquareHeart className="w-5 h-5 text-rose-500" />
              <h2 className="text-sm font-bold text-slate-900">Patient Feedback &amp; Quality Escalations (Private by Default)</h2>
            </div>
            <span className="text-xs font-semibold text-slate-500">Never auto-published</span>
          </div>
          {feedbackRows.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">No patient feedback requests logged yet.</p>
          ) : (
            <div className="space-y-3">
              {feedbackRows.map((fb) => (
                <div
                  key={fb.id}
                  className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
                    fb.is_negative_alert ? 'bg-red-50 border-red-200' : 'bg-slate-50 border-slate-200/80'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-slate-900">{fb.patient_name}</span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-white border border-slate-200">
                        {fb.rating ? `${fb.rating}/5 ★` : 'Invite Sent (Pending)'}
                      </span>
                      <StatusBadge status={fb.status} domain="general" />
                      {fb.is_negative_alert && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-red-600 text-white">
                          Complaint Alert (&le;3★)
                        </span>
                      )}
                      {!fb.published_approved && (
                        <span className="text-[10px] font-semibold text-slate-500">Private</span>
                      )}
                    </div>
                    {fb.comment && <p className="text-xs text-slate-700">&ldquo;{fb.comment}&rdquo;</p>}
                  </div>
                  {fb.status === 'SUBMITTED' && (
                    <Button size="sm" variant="outline" leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />} onClick={() => handleAckFeedback(fb.id)}>
                      Acknowledge
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'owner_daily' && canViewRevenue && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Daily Clinic Owner Executive Summary</h2>
              <p className="text-xs text-slate-500">
                Real database metrics for {ownerReport?.report_date || 'today'} ({ownerReport?.timezone || 'Asia/Kolkata'}) • Non-PHI safe digest
              </p>
            </div>
            {ownerReport && (
              <Button
                size="sm"
                leftIcon={<Download className="w-4 h-4" />}
                onClick={() => downloadOwnerReportPdf({ ...ownerReport, clinic_name: 'CLINIQ Clinic' })}
              >
                Download Daily Owner PDF
              </Button>
            )}
          </div>
          {ownerReport ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl bg-blue-50 border border-blue-200">
                <p className="text-xs font-semibold text-blue-700">Appointments</p>
                <p className="text-2xl font-extrabold text-blue-950 mt-1">{ownerReport.appointments_completed} / {ownerReport.appointments_total}</p>
                <p className="text-[11px] text-blue-700 mt-0.5">{ownerReport.appointments_cancelled} cancelled • {ownerReport.appointments_no_show} no-show</p>
              </div>
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200">
                <p className="text-xs font-semibold text-emerald-700">Collected Today</p>
                <p className="text-2xl font-extrabold text-emerald-950 mt-1">₹{Number(ownerReport.total_collected || 0).toLocaleString('en-IN')}</p>
                <p className="text-[11px] text-emerald-700 mt-0.5">Cash ₹{Number(ownerReport.cash_collected || 0)} • UPI ₹{Number(ownerReport.upi_collected || 0)}</p>
              </div>
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200">
                <p className="text-xs font-semibold text-amber-700">Pending &amp; Overdue</p>
                <p className="text-2xl font-extrabold text-amber-950 mt-1">₹{Number(ownerReport.pending_payments_total || 0).toLocaleString('en-IN')}</p>
                <p className="text-[11px] text-amber-700 mt-0.5">{ownerReport.overdue_invoices_count || 0} overdue invoices</p>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-xs font-semibold text-slate-600">Inventory &amp; WhatsApp</p>
                <p className="text-2xl font-extrabold text-slate-900 mt-1">{ownerReport.low_stock_count || 0} Low / {ownerReport.expiring_batches_count || 0} Exp</p>
                <p className="text-[11px] text-slate-500 mt-0.5">{ownerReport.whatsapp_conversations_count || 0} chats • {ownerReport.human_handoffs_count || 0} handoffs</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Generating today&apos;s daily owner report...</p>
          )}
        </div>
      )}

      {tab === 'financial' && canViewRevenue && (
        <FinancialReportsPanel mode="ANALYTICS" clinicName={(user as any)?.clinic_name || 'CLINIQ Clinic'} />
      )}

      {tab === 'expenses' && canViewRevenue && (
        <FinancialReportsPanel mode="EXPENSES" clinicName={(user as any)?.clinic_name || 'CLINIQ Clinic'} />
      )}

      {tab === 'revenue' && canViewRevenue && (
        <DataTable columns={invoiceColumns} rows={invoices} rowKey={(r) => r.id} emptyTitle="No invoices recorded yet" />
      )}
    </div>
  );
};
