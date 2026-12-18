import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  Download,
  IndianRupee,
  RefreshCw,
  Star,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { triggerCsvDownload } from '../../../lib/gstCalculator';
import {
  aggregateDoctorPerformanceTotals,
  computeDoctorKpis,
  DoctorPerfRawRow,
  getDoctorPerformanceCsvTable,
} from '../../../lib/phase5Helpers';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { StatCard } from '../../../components/shared/StatCard';
import { useToast } from '../../../components/ui/ToastNotification';

function firstDayOfMonthIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function todayIso(): string {
  return new Date().toLocaleDateString('en-CA');
}

export const DoctorPerformancePanel: React.FC = () => {
  const { notify } = useToast();
  const [startDate, setStartDate] = useState(firstDayOfMonthIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [branchId, setBranchId] = useState<string>('ALL');
  const [branches, setBranches] = useState<any[]>([]);
  const [report, setReport] = useState<{
    start_date: string;
    end_date: string;
    prev_start_date?: string;
    prev_end_date?: string;
    doctors: DoctorPerfRawRow[];
    fallback_mode?: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const loadAnalytics = async (s = startDate, e = endDate, b = branchId) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ start_date: s, end_date: e });
      if (b && b !== 'ALL') qs.set('branch_id', b);
      const [perfData, branchList] = await Promise.all([
        apiRequest<any>(`/reports/doctor-performance?${qs.toString()}`),
        branches.length === 0 ? apiRequest<any[]>('/branches').catch(() => []) : Promise.resolve(branches),
      ]);
      setReport(perfData);
      if (Array.isArray(branchList) && branches.length === 0) {
        setBranches(branchList);
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to load doctor performance analytics', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAnalytics();
  }, []);

  const applyPreset = (preset: 'today' | 'week' | 'month' | 'last30') => {
    const now = new Date();
    const e = now.toLocaleDateString('en-CA');
    let s = e;
    if (preset === 'week') {
      const d = new Date(now);
      d.setDate(now.getDate() - 6);
      s = d.toLocaleDateString('en-CA');
    } else if (preset === 'month') {
      s = firstDayOfMonthIso();
    } else if (preset === 'last30') {
      const d = new Date(now);
      d.setDate(now.getDate() - 29);
      s = d.toLocaleDateString('en-CA');
    }
    setStartDate(s);
    setEndDate(e);
    void loadAnalytics(s, e, branchId);
  };

  const doctors = report?.doctors || [];
  const totals = useMemo(() => aggregateDoctorPerformanceTotals(doctors), [doctors]);

  const handleExportCsv = () => {
    const { headers, rows } = getDoctorPerformanceCsvTable(
      doctors,
      report?.start_date || startDate,
      report?.end_date || endDate,
    );
    triggerCsvDownload(`CLINIQ_Doctor_Performance_${startDate}_to_${endDate}.csv`, headers, rows);
    notify('Doctor performance report CSV downloaded.', 'success');
  };

  const columns: DataColumn<DoctorPerfRawRow>[] = [
    {
      key: 'doctor',
      header: 'Doctor',
      render: (d) => (
        <div>
          <p className="font-bold text-slate-900">{d.full_name}</p>
          <p className="text-[11px] text-slate-500">
            {d.specialization || 'Consultant'} {d.department ? `• ${d.department}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'consults',
      header: 'Consults / Appts',
      align: 'right',
      render: (d) => {
        const kpis = computeDoctorKpis(d);
        return (
          <div className="text-right">
            <p className="font-bold text-slate-900">
              {d.consultations_count}{' '}
              <span className="text-xs font-normal text-slate-500">
                ({d.completed_appointments}/{d.total_appointments})
              </span>
            </p>
            <p className="text-[11px] text-slate-500">
              Completion {kpis.completionRatePct}% • No-show {kpis.noShowRatePct}%
            </p>
          </div>
        );
      },
    },
    {
      key: 'duration',
      header: 'Avg Duration',
      align: 'right',
      render: (d) => <span className="font-mono text-xs text-slate-700">{d.avg_consult_minutes} min</span>,
    },
    {
      key: 'retention',
      header: 'Retention & F/U',
      align: 'right',
      render: (d) => {
        const kpis = computeDoctorKpis(d);
        return (
          <div className="text-right">
            <p className="font-semibold text-blue-700">{kpis.retentionRatePct}% repeat</p>
            <p className="text-[11px] text-slate-500">
              F/U: {d.followups_completed}/{d.followups_advised} ({kpis.followupCompliancePct}%)
            </p>
          </div>
        );
      },
    },
    {
      key: 'revenue',
      header: 'Revenue (INR)',
      align: 'right',
      render: (d) => {
        const kpis = computeDoctorKpis(d);
        return (
          <div className="text-right">
            <p className="font-bold text-emerald-700">₹{Number(d.billed_revenue || 0).toLocaleString('en-IN')}</p>
            <p className="text-[11px] text-slate-500 inline-flex items-center gap-1 justify-end">
              Collected ₹{Number(d.collected_revenue || 0).toLocaleString('en-IN')}
              {kpis.revenueDeltaPct !== null && (
                <span
                  className={`font-bold inline-flex items-center ${
                    kpis.revenueDeltaPct >= 0 ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {kpis.revenueDeltaPct >= 0 ? (
                    <TrendingUp className="w-3 h-3 mr-0.5" />
                  ) : (
                    <TrendingDown className="w-3 h-3 mr-0.5" />
                  )}
                  {kpis.revenueDeltaPct > 0 ? `+${kpis.revenueDeltaPct}%` : `${kpis.revenueDeltaPct}%`}
                </span>
              )}
            </p>
          </div>
        );
      },
    },
    {
      key: 'rating',
      header: 'Feedback',
      align: 'right',
      render: (d) =>
        d.avg_rating !== null ? (
          <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
            {d.avg_rating} ({d.feedback_count})
          </div>
        ) : (
          <span className="text-xs text-slate-400">No ratings</span>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Doctor Performance Analytics</h2>
            <p className="text-xs text-slate-500">
              Doctor-wise consultations, completion rates, retention, follow-up compliance, patient ratings &amp; period-over-period revenue comparison.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={() => applyPreset('today')}>
              Today
            </Button>
            <Button size="sm" variant="outline" onClick={() => applyPreset('week')}>
              7 Days
            </Button>
            <Button size="sm" variant="outline" onClick={() => applyPreset('month')}>
              This Month
            </Button>
            <Button size="sm" variant="outline" onClick={() => applyPreset('last30')}>
              30 Days
            </Button>
            <Button size="sm" variant="outline" leftIcon={<Download className="w-3.5 h-3.5" />} onClick={handleExportCsv}>
              Export CSV
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1">
          <FormField label="Start Date">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="End Date">
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Branch Filter">
            <select
              value={branchId}
              onChange={(e) => {
                const nextB = e.target.value;
                setBranchId(nextB);
                void loadAnalytics(startDate, endDate, nextB);
              }}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="ALL">All Branches (Consolidated)</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.is_headquarters ? ' (HQ)' : ''}
                </option>
              ))}
            </select>
          </FormField>
          <div className="flex items-end">
            <Button
              className="w-full"
              loading={loading}
              leftIcon={<RefreshCw className="w-4 h-4" />}
              onClick={() => loadAnalytics()}
            >
              Run Comparison
            </Button>
          </div>
        </div>

        {report?.prev_start_date && (
          <p className="text-[11px] text-slate-500">
            Comparing <span className="font-semibold text-slate-700">{report.start_date}</span> to{' '}
            <span className="font-semibold text-slate-700">{report.end_date}</span> against prior window{' '}
            <span className="font-mono">
              {report.prev_start_date} .. {report.prev_end_date}
            </span>
            .
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Consultations & Appts"
          value={totals.consultationsCount}
          subtitle={`${totals.completedAppointments}/${totals.totalAppointments} completed (${totals.avgCompletionPct}%)`}
          tone="blue"
          icon={<Activity className="w-5 h-5" />}
        />
        <StatCard
          label="Doctor-Attributable Billed"
          value={`₹${totals.billedRevenue.toLocaleString('en-IN')}`}
          subtitle={
            totals.revenueDeltaPct !== null
              ? `Collected ₹${totals.collectedRevenue.toLocaleString('en-IN')} (${totals.revenueDeltaPct >= 0 ? '+' : ''}${totals.revenueDeltaPct}% vs prev)`
              : `Collected ₹${totals.collectedRevenue.toLocaleString('en-IN')}`
          }
          tone="green"
          icon={<IndianRupee className="w-5 h-5" />}
        />
        <StatCard
          label="Patients Seen & Repeat"
          value={totals.uniquePatients}
          subtitle={`${totals.repeatPatients} multi-visit repeat patients`}
          tone="teal"
          icon={<Users className="w-5 h-5" />}
        />
        <StatCard
          label="Follow-up & Satisfaction"
          value={totals.avgRating !== null ? `${totals.avgRating} ★` : '—'}
          subtitle={`${totals.followupsCompleted}/${totals.followupsAdvised} follow-ups • ${totals.feedbackCount} reviews`}
          tone="amber"
          icon={<Award className="w-5 h-5" />}
        />
      </div>

      <DataTable
        columns={columns}
        rows={doctors}
        rowKey={(r) => r.doctor_id}
        loading={loading}
        emptyTitle="No active doctors found for this period or branch"
        emptyDescription="Select a wider date range or record consultations and invoices attributed to doctors."
      />
    </div>
  );
};
