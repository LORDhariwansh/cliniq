import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BellRing,
  Calendar,
  CheckCircle2,
  Clock,
  RefreshCw,
  Stethoscope,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { apiRequest } from '../../../lib/api';
import { PageHeader } from '../../../components/shared/PageHeader';
import { StatCard } from '../../../components/shared/StatCard';
import { Button } from '../../../components/ui/Button';
import { EmptyState } from '../../../components/ui/EmptyState';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { StatusBadge } from '../../../components/ui/StatusBadge';

export const DoctorDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['doctor', 'dashboard-home'],
    queryFn: async () => {
      const [queue, dash, followups] = await Promise.all([
        apiRequest<any[]>('/appointments/queue'),
        apiRequest<any>('/dashboard/stats').catch(() => null),
        apiRequest<any[]>('/consultations/follow-ups').catch(() => []),
      ]);
      return { queue: queue || [], dash, followups: followups || [] };
    },
    staleTime: 15_000,
  });

  if (isLoading && !data) {
    return (
      <div className="max-w-7xl mx-auto">
        <LoadingSkeleton variant="page" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-7xl mx-auto space-y-6">
        <PageHeader
          breadcrumbs={[{ label: 'Doctor' }, { label: 'Dashboard' }]}
          title="Doctor Workspace"
        />
        <ErrorState
          message={(error as Error).message || 'Unable to load consultation dashboard'}
          onRetry={() => refetch()}
        />
      </div>
    );
  }

  const rawQueue = data?.queue || [];
  const activeQueue = rawQueue.filter((q) => !['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(String(q.status || '').toUpperCase()));
  const inConsult = activeQueue.filter((q) => String(q.status).toUpperCase() === 'IN_CONSULTATION');
  const waiting = activeQueue.filter((q) => ['WAITING', 'ARRIVED', 'CHECKED_IN'].includes(String(q.status).toUpperCase()));
  const upcoming = activeQueue.filter((q) => !['IN_CONSULTATION', 'WAITING', 'ARRIVED', 'CHECKED_IN'].includes(String(q.status).toUpperCase()));
  const nextPatient = inConsult[0] || waiting[0] || upcoming[0] || null;
  const completedCount = rawQueue.filter((q) => String(q.status).toUpperCase() === 'COMPLETED').length;
  const dueFollowups = (data?.followups || []).filter((f: any) => f.status !== 'BOOKED');

  const handleOpenConsult = async (item: any) => {
    try {
      if (item.status !== 'IN_CONSULTATION') {
        await apiRequest(`/appointments/${item.id}/status`, {
          method: 'PUT',
          body: JSON.stringify({ status: 'IN_CONSULTATION' }),
        });
      }
    } catch {
      // Proceed even if already marked in consultation
    }
    navigate(`/doctor/consultations?patient=${item.patient_id}&appt=${item.id}`);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Doctor' }, { label: 'Dashboard' }]}
        title={`Welcome, ${user?.full_name || 'Doctor'}`}
        description="Today's clinical queue, next patient ready for examination, upcoming schedule, and follow-up alerts."
        secondaryActions={
          <Button
            variant="outline"
            size="sm"
            loading={isFetching}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => refetch()}
          >
            Refresh
          </Button>
        }
        primaryAction={
          nextPatient ? (
            <Button
              leftIcon={<Stethoscope className="w-4 h-4" />}
              rightIcon={<ArrowRight className="w-4 h-4" />}
              onClick={() => handleOpenConsult(nextPatient)}
            >
              {nextPatient.status === 'IN_CONSULTATION' ? 'Resume Consultation' : 'Start Next Consultation'}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => navigate('/doctor/queue')}>
              View Queue
            </Button>
          )
        }
      />

      {/* Clinical KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Today's Consultations"
          value={data?.dash?.today_appointments ?? rawQueue.length}
          subtitle="Total clinic visits today"
          tone="blue"
          icon={<Calendar className="w-5 h-5" />}
          onClick={() => navigate('/doctor/queue')}
        />
        <StatCard
          label="Waiting Patients"
          value={waiting.length}
          subtitle="Checked in at lounge"
          tone="amber"
          icon={<Clock className="w-5 h-5" />}
          onClick={() => navigate('/doctor/queue')}
        />
        <StatCard
          label="Completed"
          value={data?.dash?.completed_consultations ?? completedCount}
          subtitle="Encounters signed today"
          tone="green"
          icon={<CheckCircle2 className="w-5 h-5" />}
          onClick={() => navigate('/doctor/reports')}
        />
        <StatCard
          label="Follow-up Alerts"
          value={dueFollowups.length}
          subtitle="Patients awaiting recall"
          tone="teal"
          icon={<BellRing className="w-5 h-5" />}
          onClick={() => navigate('/doctor/patients')}
        />
      </div>

      {/* Next Patient Spotlight + Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-4">
          <h2 className="text-sm font-bold text-slate-900">Next Patient in Suite</h2>
          {nextPatient ? (
            <div className="bg-white rounded-2xl border-2 border-blue-200 p-6 shadow-xs space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-md bg-blue-50 text-blue-700 font-mono text-xs font-bold border border-blue-200">
                      Token #{nextPatient.token_number || 1}
                    </span>
                    <StatusBadge status={nextPatient.status} domain="appointment" dot />
                  </div>
                  <h3 className="text-xl font-extrabold text-slate-900 pt-1">{nextPatient.patient_name}</h3>
                  <p className="text-xs text-slate-500">
                    <span className="font-mono">{nextPatient.patient_code}</span> • {nextPatient.patient_age || 'Adult'}y • {nextPatient.patient_gender || 'Patient'} • Slot {String(nextPatient.start_time || 'Walk-in').slice(0, 5)}
                  </p>
                </div>
                <Button
                  size="lg"
                  leftIcon={<Stethoscope className="w-4 h-4" />}
                  onClick={() => handleOpenConsult(nextPatient)}
                >
                  Start Consultation
                </Button>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-700">
                <strong className="text-slate-900">Presenting Reason:</strong> {nextPatient.chief_complaint || nextPatient.appointment_type}
              </div>
            </div>
          ) : (
            <EmptyState
              compact
              icon={<Stethoscope className="w-5 h-5" />}
              title="No active patients waiting right now"
              description="Checked-in patients sent by Reception appear here automatically."
            />
          )}

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Upcoming Schedule Today</h3>
              <Button variant="ghost" size="sm" onClick={() => navigate('/doctor/queue')}>Full Queue →</Button>
            </div>
            {upcoming.length === 0 && waiting.length <= 1 ? (
              <p className="p-5 text-xs text-slate-500 text-center">No additional upcoming appointments scheduled today.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {[...waiting, ...upcoming]
                  .filter((p) => p.id !== nextPatient?.id)
                  .slice(0, 5)
                  .map((apt) => (
                    <div key={apt.id} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{apt.patient_name}</p>
                        <p className="text-[11px] text-slate-500">
                          Token #{apt.token_number} • {String(apt.start_time || 'Walk-in').slice(0, 5)} • {apt.chief_complaint || apt.appointment_type}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={apt.status} domain="appointment" />
                        <Button variant="outline" size="sm" onClick={() => handleOpenConsult(apt)}>
                          Open
                        </Button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>

        {/* Clinical Follow-Up Alerts */}
        <div className="lg:col-span-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">Clinical Follow-up Alerts</h2>
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs divide-y divide-slate-100">
            {dueFollowups.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">All scheduled follow-ups are booked or up to date.</div>
            ) : (
              dueFollowups.slice(0, 7).map((f: any) => (
                <div key={f.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{f.patient_name}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {f.diagnosis} • Due {f.due_date}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigate(`/doctor/patients?q=${encodeURIComponent(f.patient_code || f.patient_name)}`)}
                  >
                    EMR
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
