import React, { useEffect, useState } from 'react';
import { Activity, Cpu, Database, Radio, RefreshCw, Webhook } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { getSupabaseUrl } from '../../../lib/supabase';
import { PageHeader } from '../../../components/shared/PageHeader';
import { StatCard } from '../../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { StatusBadge } from '../../../components/ui/StatusBadge';

export const PlatformMonitoringPage: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [edgeStatuses, setEdgeStatuses] = useState<Record<string, { ok: boolean; latencyMs: number }>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMonitoring = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<any>('/admin/monitoring');
      setData(res);

      const base = getSupabaseUrl().replace(/\/+$/, '');
      const fns: string[] = Array.isArray(res?.edge_functions)
        ? res.edge_functions
        : ['whatsapp-webhook', 'whatsapp-send', 'reminder-worker', 'ai-assistant', 'staff-admin'];

      if (base) {
        const checks = await Promise.all(
          fns.map(async (slug) => {
            const t0 = performance.now();
            try {
              const resp = await fetch(`${base}/functions/v1/${slug}`, { method: 'OPTIONS' });
              return [slug, { ok: resp.ok || resp.status < 500, latencyMs: Math.round(performance.now() - t0) }] as const;
            } catch {
              return [slug, { ok: false, latencyMs: Math.round(performance.now() - t0) }] as const;
            }
          }),
        );
        const map: Record<string, { ok: boolean; latencyMs: number }> = {};
        checks.forEach(([slug, st]) => {
          map[slug] = st;
        });
        setEdgeStatuses(map);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load platform monitoring telemetry');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMonitoring();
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
        <ErrorState message={error} onRetry={loadMonitoring} />
      </div>
    );
  }

  const logs = Array.isArray(data?.recent_error_logs) ? data.recent_error_logs : [];
  const fnEntries = Object.entries(edgeStatuses);

  const logColumns: DataColumn<any>[] = [
    { key: 'ts', header: 'Timestamp', render: (l) => <span className="font-mono text-xs text-slate-600">{String(l.timestamp || '').replace('T', ' ').slice(0, 19)}</span> },
    { key: 'action', header: 'Event', render: (l) => <span className="font-mono text-xs font-bold text-blue-700">{l.action}</span> },
    { key: 'details', header: 'Summary', render: (l) => <span className="text-xs text-slate-700">{l.details}</span> },
    { key: 'src', header: 'Source', render: (l) => <span className="text-xs text-slate-500">{l.ip_address}</span> },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Platform Admin', to: '/admin/overview' }, { label: 'Monitoring' }]}
        title="Platform Health & Telemetry"
        description="Real-time API response latency, webhook router status, Supabase Edge Function availability, Realtime status, and operational logs."
        primaryAction={
          <Button variant="outline" leftIcon={<RefreshCw className="w-4 h-4" />} onClick={loadMonitoring}>
            Run Health Probe
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="API & PostgREST"
          value={data?.api_health || 'HEALTHY'}
          subtitle={`${data?.api_latency_ms ?? 0} ms probe round-trip`}
          tone="green"
          icon={<Activity className="w-5 h-5" />}
        />
        <StatCard
          label="Database Engine"
          value={data?.database_status || 'CONNECTED'}
          subtitle={data?.database_version || 'PostgreSQL 17'}
          tone="blue"
          icon={<Database className="w-5 h-5" />}
        />
        <StatCard
          label="Webhook Routes"
          value={data?.active_workers ?? 0}
          subtitle={`WhatsApp status: ${data?.whatsapp_status || 'UNKNOWN'}`}
          tone="teal"
          icon={<Webhook className="w-5 h-5" />}
        />
        <StatCard
          label="Realtime & Diagnostics"
          value="ONLINE"
          subtitle={`${data?.active_sessions_count ?? 0} active support session(s)`}
          tone="blue"
          icon={<Radio className="w-5 h-5" />}
        />
      </div>

      {/* Edge Functions Matrix */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-blue-600" />
            <span>Supabase Edge Functions Probe</span>
          </h2>
          <span className="text-xs text-slate-500">Live OPTIONS preflight health</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {fnEntries.map(([slug, st]) => (
            <div key={slug} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
              <p className="font-mono text-xs font-bold text-slate-900 truncate">{slug}</p>
              <div className="flex items-center justify-between">
                <StatusBadge status={st.ok ? 'ONLINE' : 'ERROR'} domain="general" dot />
                <span className="font-mono text-[11px] text-slate-500">{st.latencyMs}ms</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Operational Event &amp; Error Stream</h2>
        <DataTable columns={logColumns} rows={logs} rowKey={(r) => r.id} emptyTitle="No recent operational events recorded" />
      </div>
    </div>
  );
};
