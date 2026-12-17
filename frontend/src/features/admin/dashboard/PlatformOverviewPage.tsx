import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Headphones,
  Plus,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { PageHeader } from '../../../components/shared/PageHeader';
import { StatCard } from '../../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { StatusBadge } from '../../../components/ui/StatusBadge';

export const PlatformOverviewPage: React.FC = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<any>('/admin/overview');
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to load platform overview');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  if (loading && !data) {
    return (
      <div className="max-w-7xl mx-auto">
        <LoadingSkeleton variant="page" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-7xl mx-auto">
        <ErrorState message={error} onRetry={loadOverview} />
      </div>
    );
  }

  const onboardingEvents = Array.isArray(data?.recent_onboarding_events) ? data.recent_onboarding_events : [];

  const eventColumns: DataColumn<any>[] = [
    {
      key: 'time',
      header: 'Timestamp',
      render: (e) => <span className="font-mono text-xs text-slate-600">{String(e.created_at || '').replace('T', ' ').slice(0, 16)}</span>,
    },
    {
      key: 'clinic',
      header: 'Clinic',
      render: (e) => <span className="font-bold text-slate-900">{e.clinic_name}</span>,
    },
    {
      key: 'step',
      header: 'Event',
      render: (e) => <span className="font-mono text-xs text-blue-700 font-semibold">{e.step_key}</span>,
    },
    {
      key: 'summary',
      header: 'Details',
      render: (e) => <span className="text-xs text-slate-600">{e.summary}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (e) => <StatusBadge status={e.status} domain="general" />,
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Platform Admin' }, { label: 'Platform Overview' }]}
        title="CLINIQ Platform Overview"
        description="Central multi-clinic registry overview, tenant health status, integration readiness, and recent onboarding activity. Zero PHI is stored centrally."
        secondaryActions={
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadOverview}>
            Refresh
          </Button>
        }
        primaryAction={
          <Button leftIcon={<Plus className="w-4 h-4" />} onClick={() => navigate('/admin/clinics?action=add')}>
            Add Clinic
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard
          label="Total Clinics"
          value={data?.total_clinics ?? 0}
          tone="blue"
          icon={<Building2 className="w-5 h-5" />}
          onClick={() => navigate('/admin/clinics')}
        />
        <StatCard
          label="Active Clinics"
          value={data?.active_installations ?? 0}
          tone="green"
          icon={<CheckCircle2 className="w-5 h-5" />}
          onClick={() => navigate('/admin/clinics')}
        />
        <StatCard
          label="Inactive / Suspended"
          value={data?.offline_installations ?? 0}
          tone="slate"
          icon={<XCircle className="w-5 h-5" />}
          onClick={() => navigate('/admin/clinics')}
        />
        <StatCard
          label="Failed Integrations"
          value={data?.degraded_installations ?? 0}
          tone="amber"
          icon={<AlertTriangle className="w-5 h-5" />}
          onClick={() => navigate('/admin/integrations')}
        />
        <StatCard
          label="Open Support"
          value={data?.pending_tickets_count ?? 0}
          subtitle={`${data?.critical_tickets_count ?? 0} critical SLA`}
          tone="teal"
          icon={<Headphones className="w-5 h-5" />}
          onClick={() => navigate('/admin/support')}
        />
      </div>

      {/* System Health Summary */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
          <span className="font-semibold text-slate-600">Control Registry DB</span>
          <StatusBadge status={data?.integration_health?.database || 'CONNECTED'} domain="general" dot />
        </div>
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
          <span className="font-semibold text-slate-600">WhatsApp Fleet</span>
          <StatusBadge status={data?.integration_health?.whatsapp || 'NEEDS_ATTENTION'} domain="whatsapp" dot />
        </div>
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
          <span className="font-semibold text-slate-600">Storage Buckets</span>
          <StatusBadge status={data?.integration_health?.file_storage || 'HEALTHY'} domain="general" dot />
        </div>
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
          <span className="font-semibold text-slate-600">Schema Versions</span>
          <span className="font-mono font-bold text-slate-900">
            {Object.keys(data?.version_distribution || {}).join(', ') || 'schema-0015'}
          </span>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-600" />
            <span>Recent Onboarding &amp; Tenant Lifecycle Activity</span>
          </h2>
          <Button variant="ghost" size="sm" onClick={() => navigate('/admin/settings')}>
            Full Audit Log →
          </Button>
        </div>
        <DataTable
          columns={eventColumns}
          rows={onboardingEvents}
          rowKey={(e) => e.id}
          emptyTitle="No onboarding activity recorded yet"
          emptyDescription="Registering a clinic or updating tenant configuration logs an auditable event here."
        />
      </div>
    </div>
  );
};
