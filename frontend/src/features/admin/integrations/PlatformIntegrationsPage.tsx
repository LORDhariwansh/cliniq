import React, { useEffect, useState } from 'react';
import { Bot, Database, Plug, RefreshCw, Webhook } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { PageHeader } from '../../../components/shared/PageHeader';
import { StatCard } from '../../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { StatusBadge } from '../../../components/ui/StatusBadge';

export const PlatformIntegrationsPage: React.FC = () => {
  const [data, setData] = useState<{ clinics: any[]; routes: any[] }>({ clinics: [], routes: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadIntegrations = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ clinics: any[]; routes: any[] }>('/admin/integrations');
      setData(res || { clinics: [], routes: [] });
    } catch (err: any) {
      setError(err?.message || 'Unable to inspect tenant integrations');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadIntegrations();
  }, []);

  const clinics = data.clinics || [];
  const routes = data.routes || [];
  const waConnected = clinics.filter((c) => c.whatsapp_connection_status === 'CONNECTED').length;
  const aiReady = clinics.filter((c) => c.ai_connection_status === 'CONNECTED').length;
  const supabaseReady = clinics.filter((c) => c.supabase_connection_status === 'CONNECTED').length;
  const errorsCount = clinics.filter((c) => ['ERROR', 'NEEDS_ATTENTION'].includes(c.whatsapp_connection_status) || c.supabase_connection_status === 'ERROR').length;

  const clinicColumns: DataColumn<any>[] = [
    {
      key: 'clinic',
      header: 'Clinic',
      render: (c) => (
        <div>
          <p className="font-bold text-slate-900">{c.clinic_name}</p>
          <p className="text-[11px] font-mono text-slate-500">Ref: {c.supabase_project_ref}</p>
        </div>
      ),
    },
    {
      key: 'meta',
      header: 'Meta WABA / Phone ID',
      render: (c) => (
        <div className="font-mono text-xs text-slate-600">
          <p>WABA: {c.whatsapp_business_account_id || 'Clinic-local'}</p>
          <p>Phone ID: {c.whatsapp_phone_number_id || 'Clinic-local'}</p>
        </div>
      ),
    },
    {
      key: 'wa',
      header: 'WhatsApp',
      render: (c) => <StatusBadge status={c.whatsapp_connection_status || 'NOT_CONFIGURED'} domain="whatsapp" dot />,
    },
    {
      key: 'ai',
      header: 'Gemini AI',
      render: (c) => <StatusBadge status={c.ai_connection_status || 'NOT_CONFIGURED'} domain="general" />,
    },
    {
      key: 'sb',
      header: 'Supabase',
      render: (c) => <StatusBadge status={c.supabase_connection_status || 'NOT_CONFIGURED'} domain="general" />,
    },
  ];

  const routeColumns: DataColumn<any>[] = [
    { key: 'phone', header: 'WhatsApp Phone Number ID', render: (r) => <span className="font-mono font-bold text-slate-900">{r.whatsapp_phone_number_id}</span> },
    { key: 'target', header: 'Target Webhook Endpoint', render: (r) => <span className="font-mono text-xs text-slate-600 break-all">{r.target_webhook_url}</span> },
    { key: 'routed', header: 'Last Routed', render: (r) => <span className="font-mono text-xs text-slate-500">{r.last_routed_at ? String(r.last_routed_at).slice(0, 16) : 'Idle'}</span> },
    { key: 'status', header: 'State', render: (r) => <StatusBadge status={r.is_active ? 'ACTIVE' : 'INACTIVE'} domain="general" dot /> },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Platform Admin', to: '/admin/overview' }, { label: 'Integrations' }]}
        title="Platform Integrations"
        description="Meta Developer App connectivity, per-tenant WhatsApp Cloud status, central webhook routing health, Gemini AI readiness, and BYOS Supabase projects."
        primaryAction={
          <Button variant="outline" leftIcon={<RefreshCw className="w-4 h-4" />} onClick={loadIntegrations}>
            Refresh Connections
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="WhatsApp Connected" value={`${waConnected} / ${clinics.length}`} tone="green" icon={<Plug className="w-5 h-5" />} />
        <StatCard label="Webhook Routes" value={routes.length} tone="blue" icon={<Webhook className="w-5 h-5" />} />
        <StatCard label="Gemini Configured" value={aiReady} tone="teal" icon={<Bot className="w-5 h-5" />} />
        <StatCard label="Supabase Healthy" value={`${supabaseReady} / ${clinics.length}`} subtitle={`${errorsCount} integration alert(s)`} tone={errorsCount > 0 ? 'amber' : 'blue'} icon={<Database className="w-5 h-5" />} />
      </div>

      <div className="space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Tenant Integration Matrix</h2>
        <DataTable columns={clinicColumns} rows={clinics} rowKey={(r) => r.id} loading={loading} error={error} onRetry={loadIntegrations} emptyTitle="No registered clinics" />
      </div>

      <div className="space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Central Webhook Routing Table</h2>
        <DataTable columns={routeColumns} rows={routes} rowKey={(r) => r.id} loading={loading} emptyTitle="No central webhook routes active (direct Supabase webhook mode in use)" />
      </div>
    </div>
  );
};
