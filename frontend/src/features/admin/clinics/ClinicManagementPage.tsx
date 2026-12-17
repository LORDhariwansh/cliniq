import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ExternalLink, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { FilterPanel } from '../../../components/shared/FilterPanel';
import { PageHeader } from '../../../components/shared/PageHeader';
import { SearchBar } from '../../../components/shared/SearchBar';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { ConfirmationDialog } from '../../../components/ui/ConfirmationDialog';
import { Drawer } from '../../../components/ui/Drawer';
import { Modal } from '../../../components/ui/Modal';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { useToast } from '../../../components/ui/ToastNotification';

export const ClinicManagementPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { notify } = useToast();

  const [clinics, setClinics] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(searchParams.get('q') || '');

  const [addOpen, setAddOpen] = useState(searchParams.get('action') === 'add');
  const [saving, setSaving] = useState(false);
  const [newClinic, setNewClinic] = useState({
    clinic_name: '',
    clinic_slug: '',
    clinic_code: '',
    supabase_project_url: '',
    supabase_publishable_key: '',
    database_schema_version: '0015',
  });

  const [configDrawer, setConfigDrawer] = useState<any | null>(null);
  const [probeStatus, setProbeStatus] = useState<string | null>(null);
  const [toggleTarget, setToggleTarget] = useState<any | null>(null);

  const loadClinics = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<any[]>('/admin/clinics');
      setClinics(Array.isArray(res) ? res : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load registered clinics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadClinics();
  }, []);

  const handleAddClinic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClinic.clinic_name.trim() || !newClinic.clinic_slug.trim() || !newClinic.supabase_project_url.trim()) {
      notify('Enter clinic name, slug, and Supabase project HTTPS URL.', 'warning');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/admin/clinics', {
        method: 'POST',
        body: JSON.stringify(newClinic),
      });
      notify(`Registered clinic ${newClinic.clinic_name}`, 'success');
      setAddOpen(false);
      setNewClinic({
        clinic_name: '',
        clinic_slug: '',
        clinic_code: '',
        supabase_project_url: '',
        supabase_publishable_key: '',
        database_schema_version: '0015',
      });
      await loadClinics();
    } catch (err: any) {
      notify(err?.message || 'Unable to add clinic', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleProbeSupabase = async (clinic: any) => {
    const url = clinic.supabase_project_url || clinic.machine_name;
    const key = clinic.supabase_publishable_key;
    if (!url || !key) {
      setProbeStatus('Missing Supabase URL or publishable key in registry');
      return;
    }
    setProbeStatus('Testing Supabase endpoint...');
    try {
      const resp = await fetch(`${String(url).replace(/\/+$/, '')}/auth/v1/health`, {
        headers: { apikey: key },
      });
      const nextStatus = resp.ok ? 'CONNECTED' : 'ERROR';
      await apiRequest(`/admin/clinics/${clinic.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ supabase_connection_status: nextStatus }),
      });
      setProbeStatus(resp.ok ? `Healthy (HTTP ${resp.status})` : `Returned HTTP ${resp.status}`);
      await loadClinics();
    } catch (err: any) {
      setProbeStatus(`Unreachable: ${err?.message || 'network failure'}`);
    }
  };

  const handleToggleActivation = async (clinic: any) => {
    const nextStatus = clinic.is_active ? 'SUSPENDED' : 'ACTIVE';
    try {
      await apiRequest(`/admin/clinics/${clinic.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ clinic_status: nextStatus }),
      });
      notify(`${clinic.clinic_name} is now ${nextStatus}`, 'success');
      setToggleTarget(null);
      await loadClinics();
    } catch (err: any) {
      notify(err?.message || 'Failed to update clinic status', 'error');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return clinics;
    return clinics.filter(
      (c) =>
        String(c.clinic_name || '').toLowerCase().includes(q) ||
        String(c.clinic_slug || '').toLowerCase().includes(q) ||
        String(c.installation_id || '').toLowerCase().includes(q),
    );
  }, [clinics, search]);

  const columns: DataColumn<any>[] = [
    {
      key: 'clinic',
      header: 'Clinic Tenant',
      render: (c) => (
        <div>
          <p className="font-bold text-slate-900">{c.clinic_name}</p>
          <p className="text-[11px] font-mono text-slate-500">
            {c.clinic_slug || c.clinic_code} • ref: {c.installation_id}
          </p>
        </div>
      ),
    },
    {
      key: 'supabase',
      header: 'Supabase Connection',
      render: (c) => <StatusBadge status={c.database_status || c.status} domain="general" dot />,
    },
    {
      key: 'schema',
      header: 'Schema Version',
      render: (c) => <span className="font-mono text-xs font-semibold text-slate-700">{c.app_version}</span>,
    },
    {
      key: 'wa',
      header: 'WhatsApp',
      render: (c) => <StatusBadge status={c.integration_status || 'NOT_CONFIGURED'} domain="whatsapp" />,
    },
    {
      key: 'state',
      header: 'Clinic Status',
      render: (c) => <StatusBadge status={c.is_active ? 'ACTIVE' : 'SUSPENDED'} domain="general" />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (c) => (
        <div className="inline-flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setProbeStatus(null);
              setConfigDrawer(c);
            }}
          >
            Configure
          </Button>
          <Button
            variant={c.is_active ? 'danger' : 'success'}
            size="sm"
            onClick={() => setToggleTarget(c)}
          >
            {c.is_active ? 'Suspend' : 'Activate'}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Platform Admin', to: '/admin/overview' }, { label: 'Clinic Management' }]}
        title="Clinic Management & Onboarding"
        description="Manage registered clinic tenants, validate BYOS Supabase connections and schema versions, and control activation status."
        secondaryActions={
          <Link
            to="/onboarding"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            <span>Open Onboarding Wizard</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        }
        primaryAction={
          <Button leftIcon={<Plus className="w-4 h-4" />} onClick={() => setAddOpen(true)}>
            Add Clinic
          </Button>
        }
      />

      <FilterPanel
        rightSlot={
          <Button variant="ghost" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadClinics}>
            Refresh
          </Button>
        }
      >
        <SearchBar
          value={search}
          onChange={setSearch}
          placeholder="Search clinic name, slug, or Supabase ref..."
          className="max-w-md"
        />
      </FilterPanel>

      <DataTable
        columns={columns}
        rows={filtered}
        rowKey={(r) => r.id}
        loading={loading}
        error={error}
        onRetry={loadClinics}
        emptyTitle="No registered clinics found"
        emptyAction={<Button onClick={() => setAddOpen(true)}>Register First Clinic</Button>}
      />

      <Modal
        isOpen={addOpen}
        onClose={() => setAddOpen(false)}
        title="Register New Clinic Tenant"
        subtitle="Stores operational metadata and publishable connection info only. Never enter service_role keys."
        footer={
          <>
            <Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button type="submit" form="add-clinic-form" loading={saving}>Register Clinic</Button>
          </>
        }
      >
        <form id="add-clinic-form" onSubmit={handleAddClinic} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Clinic Name" required>
              <input
                type="text"
                required
                value={newClinic.clinic_name}
                onChange={(e) => setNewClinic((p) => ({ ...p, clinic_name: e.target.value }))}
                placeholder="e.g. Radiance Skin Clinic"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Clinic Slug" required>
              <input
                type="text"
                required
                value={newClinic.clinic_slug}
                onChange={(e) => setNewClinic((p) => ({ ...p, clinic_slug: e.target.value }))}
                placeholder="e.g. radiance-skin"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Clinic Code">
              <input
                type="text"
                value={newClinic.clinic_code}
                onChange={(e) => setNewClinic((p) => ({ ...p, clinic_code: e.target.value }))}
                placeholder="CLINIQ-002"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Target Schema Version">
              <input
                type="text"
                value={newClinic.database_schema_version}
                onChange={(e) => setNewClinic((p) => ({ ...p, database_schema_version: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <FormField label="Supabase Project HTTPS URL" required>
            <input
              type="url"
              required
              value={newClinic.supabase_project_url}
              onChange={(e) => setNewClinic((p) => ({ ...p, supabase_project_url: e.target.value }))}
              placeholder="https://your-project-ref.supabase.co"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Supabase Publishable / Anon Key" required>
            <input
              type="text"
              required
              value={newClinic.supabase_publishable_key}
              onChange={(e) => setNewClinic((p) => ({ ...p, supabase_publishable_key: e.target.value }))}
              placeholder="sb_publishable_... (Never service_role)"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </form>
      </Modal>

      <Drawer
        isOpen={Boolean(configDrawer)}
        onClose={() => setConfigDrawer(null)}
        title={configDrawer?.clinic_name || 'Clinic Configuration'}
        subtitle={`Project Ref: ${configDrawer?.installation_id || '—'}`}
      >
        {configDrawer && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
              <p><span className="text-slate-500">Supabase URL:</span> <strong className="font-mono break-all">{configDrawer.supabase_project_url || configDrawer.machine_name}</strong></p>
              <p><span className="text-slate-500">Schema Version:</span> <strong className="font-mono">{configDrawer.app_version}</strong></p>
              <p><span className="text-slate-500">Onboarding Status:</span> <strong>{configDrawer.license_type}</strong></p>
              <p><span className="text-slate-500">Support Notes:</span> {configDrawer.notes || 'None'}</p>
            </div>
            <div className="flex items-center gap-3">
              <Button size="sm" leftIcon={<ShieldCheck className="w-4 h-4" />} onClick={() => handleProbeSupabase(configDrawer)}>
                Verify Supabase Health
              </Button>
              {probeStatus && <span className="font-semibold text-blue-700">{probeStatus}</span>}
            </div>
          </div>
        )}
      </Drawer>

      <ConfirmationDialog
        isOpen={Boolean(toggleTarget)}
        onClose={() => setToggleTarget(null)}
        title={toggleTarget?.is_active ? 'Suspend Clinic Access?' : 'Activate Clinic Access?'}
        message={
          toggleTarget
            ? toggleTarget.is_active
              ? `Suspend ${toggleTarget.clinic_name}? Workspace slug resolution will pause until reactivated.`
              : `Activate ${toggleTarget.clinic_name}? Clinic staff will regain full workspace resolution.`
            : ''
        }
        confirmLabel={toggleTarget?.is_active ? 'Suspend Clinic' : 'Activate Clinic'}
        tone={toggleTarget?.is_active ? 'danger' : 'primary'}
        onConfirm={() => toggleTarget && handleToggleActivation(toggleTarget)}
      />
    </div>
  );
};
