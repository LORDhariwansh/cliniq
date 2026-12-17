import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BellRing,
  Calendar,
  CheckCircle2,
  Clock,
  IndianRupee,
  Plus,
  Receipt,
  RefreshCw,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { AppointmentCard } from '../../../components/shared/AppointmentCard';
import { PageHeader } from '../../../components/shared/PageHeader';
import { StatCard } from '../../../components/shared/StatCard';
import { Button } from '../../../components/ui/Button';
import { EmptyState } from '../../../components/ui/EmptyState';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { StatusBadge } from '../../../components/ui/StatusBadge';

interface DashboardPayload {
  today_appointments?: number;
  waiting_patients?: number;
  completed_consultations?: number;
  cancelled_appointments?: number;
  today_collection?: number;
  upcoming_appointments?: Array<{
    appointment_id: string;
    appointment_number: string;
    patient_name: string;
    doctor_name: string;
    start_time: string;
    appointment_type: string;
    status: string;
  }>;
  recent_activity?: Array<{
    id: string;
    title: string;
    detail: string;
    type: string;
    status: string;
  }>;
}

export const ReceptionDashboardPage: React.FC = () => {
  const navigate = useNavigate();

  const {
    data,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: ['reception', 'dashboard-stats'],
    queryFn: () => apiRequest<DashboardPayload>('/dashboard/stats'),
    staleTime: 15_000,
  });

  if (isLoading && !data) {
    return (
      <div className="max-w-7xl mx-auto space-y-6">
        <LoadingSkeleton variant="page" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-7xl mx-auto space-y-6">
        <PageHeader
          breadcrumbs={[{ label: 'Reception' }, { label: 'Dashboard' }]}
          title="Reception Dashboard"
          description="Daily clinic overview, front-desk queue status, collections, and upcoming arrivals."
        />
        <ErrorState
          message={(error as Error).message || 'Unable to load clinic overview'}
          onRetry={() => refetch()}
        />
      </div>
    );
  }

  const upcoming = data?.upcoming_appointments || [];
  const activity = data?.recent_activity || [];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Reception' }, { label: 'Dashboard' }]}
        title="Reception Dashboard"
        description="Today's front-desk overview, waiting room volume, collections, and upcoming appointments."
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
          <Button
            leftIcon={<Plus className="w-4 h-4" />}
            onClick={() => navigate('/reception/appointments?action=new')}
          >
            New Appointment
          </Button>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard
          label="Total Appointments"
          value={data?.today_appointments ?? 0}
          subtitle="Scheduled today"
          tone="blue"
          icon={<Calendar className="w-5 h-5" />}
          onClick={() => navigate('/reception/appointments')}
        />
        <StatCard
          label="Waiting Patients"
          value={data?.waiting_patients ?? 0}
          subtitle="Ready for doctor"
          tone="amber"
          icon={<Clock className="w-5 h-5" />}
          onClick={() => navigate('/reception/waiting-room')}
        />
        <StatCard
          label="Completed"
          value={data?.completed_consultations ?? 0}
          subtitle="Consultations finished"
          tone="green"
          icon={<CheckCircle2 className="w-5 h-5" />}
          onClick={() => navigate('/reception/appointments')}
        />
        <StatCard
          label="Cancelled"
          value={data?.cancelled_appointments ?? 0}
          subtitle="Cancelled today"
          tone="red"
          icon={<XCircle className="w-5 h-5" />}
          onClick={() => navigate('/reception/appointments')}
        />
        <StatCard
          label="Today's Revenue"
          value={`₹${Number(data?.today_collection ?? 0).toLocaleString('en-IN')}`}
          subtitle="Front-desk collections"
          tone="teal"
          icon={<IndianRupee className="w-5 h-5" />}
          onClick={() => navigate('/reception/billing')}
        />
      </div>

      {/* Quick Actions */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Quick Front-Desk Actions</h2>
          <p className="text-xs text-slate-500">Jump directly into common daily workflows</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="outline"
            size="sm"
            leftIcon={<UserPlus className="w-3.5 h-3.5 text-blue-600" />}
            onClick={() => navigate('/reception/patients?action=new')}
          >
            Register Patient
          </Button>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Clock className="w-3.5 h-3.5 text-amber-600" />}
            onClick={() => navigate('/reception/waiting-room?walkin=1')}
          >
            Walk-in Check-In
          </Button>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Receipt className="w-3.5 h-3.5 text-emerald-600" />}
            onClick={() => navigate('/reception/billing')}
          >
            Collect Payment
          </Button>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<BellRing className="w-3.5 h-3.5 text-blue-600" />}
            onClick={() => navigate('/reception/follow-ups')}
          >
            Follow-ups Due
          </Button>
        </div>
      </div>

      {/* Two-Column Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Upcoming Appointments Today</h2>
            <Button variant="ghost" size="sm" onClick={() => navigate('/reception/waiting-room')}>
              Open Waiting Room →
            </Button>
          </div>
          {upcoming.length === 0 ? (
            <EmptyState
              compact
              icon={<Calendar className="w-5 h-5" />}
              title="No upcoming scheduled appointments remaining today"
              description="New bookings or walk-ins will appear here immediately."
              action={
                <Button size="sm" onClick={() => navigate('/reception/appointments?action=new')}>
                  Schedule Appointment
                </Button>
              }
            />
          ) : (
            <div className="space-y-2.5">
              {upcoming.slice(0, 6).map((item) => (
                <AppointmentCard
                  key={item.appointment_id}
                  appointment={{
                    id: item.appointment_id,
                    patient_name: item.patient_name,
                    doctor_name: item.doctor_name,
                    appointment_time: item.start_time ? String(item.start_time).slice(0, 5) : 'Scheduled',
                    visit_reason: item.appointment_type,
                    status: item.status,
                  }}
                  actions={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate('/reception/waiting-room')}
                    >
                      Manage
                    </Button>
                  }
                />
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Recent Clinic Activity</h2>
            <Activity className="w-4 h-4 text-slate-400" />
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs divide-y divide-slate-100">
            {activity.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No clinic activity logged yet today.
              </div>
            ) : (
              activity.map((ev) => (
                <div key={ev.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{ev.title}</p>
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">{ev.detail}</p>
                  </div>
                  <StatusBadge status={ev.status} domain="appointment" />
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
