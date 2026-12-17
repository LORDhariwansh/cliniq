import React, { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Headphones, KeyRound, RefreshCw, Server, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { SupportTicket } from '../../../types';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { FilterPanel } from '../../../components/shared/FilterPanel';
import { PageHeader } from '../../../components/shared/PageHeader';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Tabs } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/ToastNotification';

export const PlatformSupportPage: React.FC = () => {
  const { notify } = useToast();
  const [tab, setTab] = useState<'tickets' | 'diagnostics' | 'deployment'>('tickets');

  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [clinics, setClinics] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Ticket Resolution Modal
  const [activeTicket, setActiveTicket] = useState<SupportTicket | null>(null);
  const [ticketStatus, setTicketStatus] = useState('IN_PROGRESS');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [savingTicket, setSavingTicket] = useState(false);

  // Remote Diagnostics
  const [diagClinicId, setDiagClinicId] = useState('');
  const [diagReason, setDiagReason] = useState('Diagnostic health & webhook inspection');
  const [approvedBy, setApprovedBy] = useState('Clinic Administrator');
  const [accessType, setAccessType] = useState('DIAGNOSTICS_ONLY');
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  const loadSupportData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [tRes, cRes] = await Promise.all([
        apiRequest<SupportTicket[]>(`/admin/tickets${statusFilter !== 'ALL' ? `?status=${statusFilter}` : ''}`),
        apiRequest<any[]>('/admin/clinics').catch(() => []),
      ]);
      setTickets(Array.isArray(tRes) ? tRes : []);
      setClinics(Array.isArray(cRes) ? cRes : []);
      if (Array.isArray(cRes) && cRes[0] && !diagClinicId) {
        setDiagClinicId(cRes[0].clinic_id || cRes[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load support workspace');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSupportData();
  }, [statusFilter]);

  const handleUpdateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket) return;
    setSavingTicket(true);
    try {
      await apiRequest(`/admin/tickets/${activeTicket.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: ticketStatus, resolution_notes: resolutionNotes }),
      });
      notify(`Updated ticket ${activeTicket.ticket_number}`, 'success');
      setActiveTicket(null);
      await loadSupportData();
    } catch (err: any) {
      notify(err?.message || 'Failed to update ticket', 'error');
    } finally {
      setSavingTicket(false);
    }
  };

  const handleGenerateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    try {
      const res = await apiRequest<any>('/admin/support/remote-session', {
        method: 'POST',
        body: JSON.stringify({
          clinic_id: diagClinicId || undefined,
          reason: diagReason,
          authorized_by_clinic_user: approvedBy,
          access_type: accessType,
          duration_minutes: 60,
        }),
      });
      setGeneratedCode(res.session_code);
      notify('Generated 60-minute authorized remote session token', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to issue remote diagnostics token', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const ticketColumns: DataColumn<SupportTicket>[] = [
    {
      key: 'num',
      header: 'Ticket',
      render: (t) => (
        <div>
          <p className="font-mono font-bold text-slate-900">{t.ticket_number}</p>
          <p className="text-[11px] text-slate-500">{t.clinic_name}</p>
        </div>
      ),
    },
    {
      key: 'title',
      header: 'Issue Summary',
      render: (t) => (
        <div>
          <p className="font-semibold text-slate-900">{t.title}</p>
          <p className="text-[11px] text-slate-500 truncate max-w-md">{t.description}</p>
        </div>
      ),
    },
    { key: 'priority', header: 'Priority', render: (t) => <StatusBadge status={t.priority} domain="general" /> },
    { key: 'status', header: 'Status', render: (t) => <StatusBadge status={t.status} domain="general" dot /> },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (t) => (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setActiveTicket(t);
            setTicketStatus(t.status);
            setResolutionNotes(t.resolution_notes || '');
          }}
        >
          Manage
        </Button>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Platform Admin', to: '/admin/overview' }, { label: 'Support' }]}
        title="Platform Support & Diagnostics"
        description="Resolve clinic support tickets, issue zero-trust time-limited diagnostic sessions, and verify deployment readiness."
        primaryAction={
          <Button variant="outline" leftIcon={<RefreshCw className="w-4 h-4" />} onClick={loadSupportData}>
            Refresh
          </Button>
        }
      />

      <FilterPanel>
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'tickets', label: 'Support Requests', count: tickets.length, icon: <Headphones className="w-3.5 h-3.5" /> },
            { id: 'diagnostics', label: 'Remote Diagnostics', icon: <KeyRound className="w-3.5 h-3.5" /> },
            { id: 'deployment', label: 'Deployment Status', icon: <Server className="w-3.5 h-3.5" /> },
          ]}
        />
        {tab === 'tickets' && (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 ml-auto"
          >
            <option value="ALL">All Statuses</option>
            <option value="OPEN">Open</option>
            <option value="IN_PROGRESS">In Progress</option>
            <option value="WAITING_ON_CLINIC">Waiting on Clinic</option>
            <option value="RESOLVED">Resolved</option>
          </select>
        )}
      </FilterPanel>

      {tab === 'tickets' && (
        <DataTable columns={ticketColumns} rows={tickets} rowKey={(t) => t.id} loading={loading} error={error} onRetry={loadSupportData} emptyTitle="No support tickets found" />
      )}

      {tab === 'diagnostics' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-6 max-w-2xl space-y-5">
          <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
            <span>Zero-trust policy: diagnostics sessions expire in 60 minutes, are logged cleanly, and never grant unrestricted access to patient clinical notes or photos.</span>
          </div>
          <form onSubmit={handleGenerateSession} className="space-y-4">
            <FormField label="Target Clinic">
              <select value={diagClinicId} onChange={(e) => setDiagClinicId(e.target.value)} className={INPUT_CONTROL_CLASS}>
                {clinics.map((c) => <option key={c.id} value={c.clinic_id || c.id}>{c.clinic_name}</option>)}
              </select>
            </FormField>
            <FormField label="Reason" required>
              <input type="text" required value={diagReason} onChange={(e) => setDiagReason(e.target.value)} className={INPUT_CONTROL_CLASS} />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Clinic Approver" required>
                <input type="text" required value={approvedBy} onChange={(e) => setApprovedBy(e.target.value)} className={INPUT_CONTROL_CLASS} />
              </FormField>
              <FormField label="Scope">
                <select value={accessType} onChange={(e) => setAccessType(e.target.value)} className={INPUT_CONTROL_CLASS}>
                  <option value="DIAGNOSTICS_ONLY">Diagnostics Only (Logs &amp; Schema)</option>
                  <option value="SYSTEM_REPAIR">System Configuration Assistance</option>
                </select>
              </FormField>
            </div>
            <Button type="submit" loading={generating} leftIcon={<KeyRound className="w-4 h-4" />}>
              Generate 60-Minute Support Code
            </Button>
          </form>

          {generatedCode && (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase text-slate-500">Active Diagnostic Code</p>
                <code className="text-lg font-mono font-extrabold text-blue-700">{generatedCode}</code>
              </div>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<Copy className="w-3.5 h-3.5" />}
                onClick={() => {
                  navigator.clipboard.writeText(generatedCode);
                  notify('Diagnostic code copied', 'info');
                }}
              >
                Copy
              </Button>
            </div>
          )}
        </div>
      )}

      {tab === 'deployment' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {clinics.map((c) => (
            <div key={c.id} className="bg-white p-5 rounded-2xl border border-slate-200/80 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">{c.clinic_name}</h3>
                <StatusBadge status={c.status} domain="general" dot />
              </div>
              <p className="text-slate-600"><CheckCircle2 className="w-3.5 h-3.5 inline text-emerald-600 mr-1" />Schema: <strong className="font-mono">{c.app_version}</strong></p>
              <p className="text-slate-600">Runtime: <strong>{c.os_version}</strong></p>
              <p className="text-slate-500 font-mono truncate">URL: {c.machine_name}</p>
            </div>
          ))}
        </div>
      )}

      <Modal
        isOpen={Boolean(activeTicket)}
        onClose={() => setActiveTicket(null)}
        title={activeTicket ? `Ticket ${activeTicket.ticket_number}` : 'Update Ticket'}
        footer={
          <>
            <Button variant="outline" onClick={() => setActiveTicket(null)}>Cancel</Button>
            <Button type="submit" form="ticket-update-form" loading={savingTicket}>Save Resolution</Button>
          </>
        }
      >
        <form id="ticket-update-form" onSubmit={handleUpdateTicket} className="space-y-4">
          <FormField label="Status">
            <select value={ticketStatus} onChange={(e) => setTicketStatus(e.target.value)} className={INPUT_CONTROL_CLASS}>
              <option value="OPEN">Open</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="WAITING_ON_CLINIC">Waiting on Clinic</option>
              <option value="RESOLVED">Resolved</option>
              <option value="CLOSED">Closed</option>
            </select>
          </FormField>
          <FormField label="Resolution Notes">
            <textarea rows={3} value={resolutionNotes} onChange={(e) => setResolutionNotes(e.target.value)} className={INPUT_CONTROL_CLASS} />
          </FormField>
        </form>
      </Modal>
    </div>
  );
};
