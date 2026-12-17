import React, { useEffect, useState } from 'react';
import { Activity, KeyRound, Lock, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { VendorUser } from '../../../types';
import { PageHeader } from '../../../components/shared/PageHeader';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Tabs } from '../../../components/ui/Tabs';

export const PlatformSettingsPage: React.FC = () => {
  const [tab, setTab] = useState<'global' | 'security' | 'roles' | 'audit'>('global');
  const [vendorUsers, setVendorUsers] = useState<VendorUser[]>([]);
  const [auditData, setAuditData] = useState<{ onboarding_events: any[]; remote_sessions: any[] }>({
    onboarding_events: [],
    remote_sessions: [],
  });
  const [loading, setLoading] = useState(true);

  const loadSettings = async () => {
    setLoading(true);
    try {
      const [uRes, aRes] = await Promise.all([
        apiRequest<VendorUser[]>('/admin/users').catch(() => []),
        apiRequest<{ onboarding_events: any[]; remote_sessions: any[] }>('/admin/audit-events').catch(() => ({
          onboarding_events: [],
          remote_sessions: [],
        })),
      ]);
      setVendorUsers(Array.isArray(uRes) ? uRes : []);
      setAuditData(aRes || { onboarding_events: [], remote_sessions: [] });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSettings();
  }, []);

  const userColumns: DataColumn<VendorUser>[] = [
    {
      key: 'name',
      header: 'Team Member',
      render: (u) => (
        <div>
          <p className="font-bold text-slate-900">{u.full_name}</p>
          <p className="text-[11px] text-slate-500">{u.email}</p>
        </div>
      ),
    },
    { key: 'role', header: 'Platform Role', render: (u) => <StatusBadge status={u.role} domain="general" /> },
    { key: 'active', header: 'Status', render: (u) => <StatusBadge status={u.is_active ? 'ACTIVE' : 'INACTIVE'} domain="general" dot /> },
  ];

  const auditColumns: DataColumn<any>[] = [
    { key: 'ts', header: 'Timestamp', render: (e) => <span className="font-mono text-xs text-slate-600">{String(e.created_at || '').replace('T', ' ').slice(0, 16)}</span> },
    { key: 'clinic', header: 'Tenant', render: (e) => <span className="font-bold text-slate-900">{e.clinic_name}</span> },
    { key: 'step', header: 'Action', render: (e) => <span className="font-mono text-xs text-blue-700">{e.step_key}</span> },
    { key: 'summary', header: 'Details', render: (e) => <span className="text-xs text-slate-600">{e.summary}</span> },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Platform Admin', to: '/admin/overview' }, { label: 'Platform Settings' }]}
        title="Platform Settings & Governance"
        description="Global SaaS architecture policies, tenant isolation guarantees, vendor team access, and central audit logs."
        primaryAction={
          <Button variant="outline" leftIcon={<RefreshCw className="w-4 h-4" />} onClick={loadSettings}>
            Refresh
          </Button>
        }
      />

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-4 pt-3 bg-slate-50/70">
          <Tabs
            variant="underline"
            activeId={tab}
            onChange={setTab}
            items={[
              { id: 'global', label: 'Global Settings', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
              { id: 'security', label: 'Security Policy', icon: <Lock className="w-3.5 h-3.5" /> },
              { id: 'roles', label: 'Platform Roles & Team', count: vendorUsers.length, icon: <Users className="w-3.5 h-3.5" /> },
              { id: 'audit', label: 'Audit Events', count: auditData.onboarding_events.length, icon: <Activity className="w-3.5 h-3.5" /> },
            ]}
          />
        </div>

        <div className="p-6">
          {tab === 'global' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                <p className="font-bold text-slate-900">Architecture Model</p>
                <p className="text-slate-600">BYOS Multi-Clinic Isolation: Each clinic operates on its own dedicated Supabase Postgres, Auth, Storage, and Vault instance.</p>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                <p className="font-bold text-slate-900">Central Data Boundary</p>
                <p className="text-slate-600">Central tables (`saas_clinic_registry`, `saas_webhook_routing`) store tenant routing metadata only — zero patient clinical records or PHI.</p>
              </div>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-3 text-xs">
              {[
                { title: 'Browser Secret Blocking', detail: 'Frontend workspace config rejects service_role JWTs and sb_secret_ keys before client instantiation.' },
                { title: 'Supabase Vault Credential Storage', detail: 'WhatsApp Access Tokens, App Secrets, and Gemini API keys are stored encrypted server-side in Supabase Vault.' },
                { title: 'HMAC-SHA256 Webhook Enforcement', detail: 'All inbound Meta webhook POST events require valid X-Hub-Signature-256 verification before processing.' },
                { title: 'Vendor Portal Isolation', detail: 'Platform vendor_users cannot query clinic encounters, clinical_photos, or prescriptions without tenant credentials & explicit clinic RLS.' },
              ].map((item) => (
                <div key={item.title} className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 flex items-start gap-3">
                  <KeyRound className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-slate-900">{item.title}</p>
                    <p className="text-slate-600 mt-0.5">{item.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'roles' && (
            <DataTable columns={userColumns} rows={vendorUsers} rowKey={(u) => u.id} loading={loading} emptyTitle="No vendor team users registered" />
          )}

          {tab === 'audit' && (
            <DataTable columns={auditColumns} rows={auditData.onboarding_events} rowKey={(e) => e.id} loading={loading} emptyTitle="No platform audit events recorded" />
          )}
        </div>
      </div>
    </div>
  );
};
