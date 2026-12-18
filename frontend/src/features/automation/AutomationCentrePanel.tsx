import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Clock,
  Cog,
  History,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { StatCard } from '../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../components/tables/DataTable';
import { Button } from '../../components/ui/Button';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Tabs } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/ToastNotification';
import { FormField, INPUT_CONTROL_CLASS } from '../../components/forms/FormField';

type AutomationTabId = 'overview' | 'patient_comm' | 'clinic_ops' | 'history' | 'config';

export interface AutomationCentrePanelProps {
  isAdmin: boolean;
}

export const AutomationCentrePanel: React.FC<AutomationCentrePanelProps> = ({ isAdmin }) => {
  const { notify } = useToast();

  const [subTab, setSubTab] = useState<AutomationTabId>('overview');
  const [overview, setOverview] = useState<any>(null);
  const [rules, setRules] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [jobStatusFilter, setJobStatusFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [runningWorker, setRunningWorker] = useState(false);
  const [savingRuleId, setSavingRuleId] = useState<string | null>(null);
  const [savingGlobal, setSavingGlobal] = useState(false);

  const [globalPrefs, setGlobalPrefs] = useState({
    timezone: 'Asia/Kolkata',
    auto_share_prescription_whatsapp: false,
    auto_share_receipt_whatsapp: false,
    auto_send_checkin_link: false,
    feedback_delay_minutes: 15,
    daily_report_time: '21:00',
    owner_report_phone: '',
    payment_overdue_days: 3,
  });

  const loadAutomation = async () => {
    setLoading(true);
    try {
      const [ov, ruleRows, jobRows, eventRows] = await Promise.all([
        apiRequest<any>('/automation/overview'),
        apiRequest<any[]>('/automation/rules'),
        apiRequest<any[]>('/automation/jobs?limit=120'),
        apiRequest<any[]>('/automation/events?limit=80'),
      ]);
      setOverview(ov);
      setRules(Array.isArray(ruleRows) ? ruleRows : []);
      setJobs(Array.isArray(jobRows) ? jobRows : []);
      setEvents(Array.isArray(eventRows) ? eventRows : []);
      if (ov?.settings) {
        setGlobalPrefs((prev) => ({
          ...prev,
          timezone: ov.settings.timezone || 'Asia/Kolkata',
          auto_share_prescription_whatsapp: Boolean(ov.settings.auto_share_prescription_whatsapp),
          auto_share_receipt_whatsapp: Boolean(ov.settings.auto_share_receipt_whatsapp),
          auto_send_checkin_link: Boolean(ov.settings.auto_send_checkin_link),
          feedback_delay_minutes: Number(ov.settings.feedback_delay_minutes ?? 15),
          daily_report_time: ov.settings.daily_report_time || '21:00',
          owner_report_phone: ov.settings.owner_report_phone || '',
          payment_overdue_days: Number(ov.settings.payment_overdue_days ?? 3),
        }));
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to load Automation Centre data', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAutomation();
  }, []);

  const handleRunWorker = async () => {
    setRunningWorker(true);
    try {
      const res = await apiRequest<any>('/automation/worker/run', { method: 'POST' });
      const auto = res?.automation_jobs || {};
      notify(
        `Automation worker finished: ${auto.completed ?? 0} completed, ${auto.failed_retrying ?? 0} retrying, ${res?.sent ?? 0} reminders sent.`,
        'success',
      );
      await loadAutomation();
    } catch (err: any) {
      notify(err?.message || 'Worker execution failed', 'error');
    } finally {
      setRunningWorker(false);
    }
  };

  const handleToggleRule = async (rule: any) => {
    if (!isAdmin) {
      notify('Admin permissions required to toggle clinic automation rules.', 'warning');
      return;
    }
    setSavingRuleId(rule.id);
    try {
      await apiRequest(`/automation/rules/${rule.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_enabled: !rule.is_enabled }),
      });
      notify(`${rule.title} ${!rule.is_enabled ? 'enabled' : 'disabled'}`, 'success');
      await loadAutomation();
    } catch (err: any) {
      notify(err?.message || 'Unable to update rule status', 'error');
    } finally {
      setSavingRuleId(null);
    }
  };

  const handleSaveRuleDetails = async (rule: any) => {
    if (!isAdmin) return;
    setSavingRuleId(rule.id);
    try {
      await apiRequest(`/automation/rules/${rule.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          is_enabled: rule.is_enabled,
          delay_minutes: Number(rule.delay_minutes ?? 0),
          offset_hours: rule.offset_hours === '' || rule.offset_hours === null ? null : Number(rule.offset_hours),
          template_name: rule.template_name || null,
          requires_consent: Boolean(rule.requires_consent),
          requires_whatsapp: Boolean(rule.requires_whatsapp),
        }),
      });
      notify(`Saved configuration for "${rule.title}"`, 'success');
      await loadAutomation();
    } catch (err: any) {
      notify(err?.message || 'Unable to save rule config', 'error');
    } finally {
      setSavingRuleId(null);
    }
  };

  const handleSaveGlobalPrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSavingGlobal(true);
    try {
      await apiRequest('/clinic/settings', {
        method: 'PUT',
        body: JSON.stringify(globalPrefs),
      });
      notify('Clinic automation delivery defaults saved cleanly', 'success');
      await loadAutomation();
    } catch (err: any) {
      notify(err?.message || 'Unable to save global automation defaults', 'error');
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    try {
      await apiRequest(`/automation/jobs/${jobId}/retry`, { method: 'POST' });
      notify('Automation job queued for immediate retry', 'success');
      await loadAutomation();
    } catch (err: any) {
      notify(err?.message || 'Unable to retry automation job', 'error');
    }
  };

  const patientRules = useMemo(() => rules.filter((r) => r.category === 'PATIENT_COMMUNICATION'), [rules]);
  const opsRules = useMemo(() => rules.filter((r) => r.category !== 'PATIENT_COMMUNICATION'), [rules]);
  const filteredJobs = useMemo(
    () => (jobStatusFilter === 'ALL' ? jobs : jobs.filter((j) => j.status === jobStatusFilter)),
    [jobs, jobStatusFilter],
  );

  const jobColumns: DataColumn<any>[] = [
    {
      key: 'rule',
      header: 'Automation / Rule',
      render: (j) => (
        <div>
          <p className="font-bold text-slate-900">{j.rule_key}</p>
          <p className="text-[11px] font-mono text-slate-500">
            {j.event_type} • {j.patient_name || j.entity_type}
          </p>
        </div>
      ),
    },
    { key: 'channel', header: 'Channel', render: (j) => <StatusBadge status={j.channel} domain="general" /> },
    {
      key: 'scheduled',
      header: 'Scheduled / Attempts',
      render: (j) => (
        <div className="text-xs">
          <p className="font-mono text-slate-800">{String(j.scheduled_for || '').slice(0, 16).replace('T', ' ')}</p>
          <p className="text-[11px] text-slate-500">Retry {j.retry_count}/{j.max_retries}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (j) => (
        <div className="space-y-1">
          <StatusBadge status={j.status} domain={j.channel === 'WHATSAPP' ? 'whatsapp' : 'general'} dot />
          {j.last_error && <p className="text-[11px] text-red-600 max-w-xs truncate">{j.last_error}</p>}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Retry',
      align: 'right',
      render: (j) =>
        ['FAILED', 'DEAD_LETTER', 'SKIPPED'].includes(j.status) ? (
          <Button size="sm" variant="outline" leftIcon={<RotateCcw className="w-3.5 h-3.5" />} onClick={() => handleRetryJob(j.id)}>
            Retry
          </Button>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
  ];

  const renderRuleList = (list: any[]) => (
    <div className="space-y-3">
      {list.map((r) => (
        <div key={r.id} className="p-4 rounded-2xl border border-slate-200/80 bg-slate-50/70 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-sm text-slate-900">{r.title}</span>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-white border border-slate-200 text-slate-600">
                {r.event_type}
              </span>
              <StatusBadge status={r.channel} domain="general" />
              {r.requires_consent && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  <ShieldCheck className="w-3 h-3" /> Consent Checked
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">{r.description}</p>
            <p className="text-[11px] font-mono text-slate-500">
              {r.offset_hours ? `Offset: ${r.offset_hours}h before` : `Delay: ${r.delay_minutes ?? 0}m`}
              {r.template_name ? ` • Template: ${r.template_name}` : ''}
              {r.schedule_time ? ` • Daily Time: ${r.schedule_time}` : ''}
            </p>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-bold">
            <input
              type="checkbox"
              disabled={!isAdmin || savingRuleId === r.id}
              checked={Boolean(r.is_enabled)}
              onChange={() => handleToggleRule(r)}
              className="w-4 h-4 text-teal-600 rounded"
            />
            <span className={r.is_enabled ? 'text-teal-700' : 'text-slate-400'}>
              {r.is_enabled ? 'Enabled' : 'Disabled'}
            </span>
          </label>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-[#20243A] flex items-center gap-2">
            <Bot className="w-5 h-5 text-teal-600" />
            <span>CLINIQ Automation Centre</span>
          </h2>
          <p className="text-xs text-slate-500">
            Central event-driven scheduler, WhatsApp document delivery, clinic reminders, retry policies, and operational triggers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadAutomation} loading={loading}>
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                const res = await apiRequest<any>('/automation/dispatch-membership-expiry', { method: 'POST', body: JSON.stringify({}) });
                notify(`Queued ${res?.queued ?? 0} membership expiry reminder(s) out of ${res?.scanned ?? 0} expiring plans.`, 'success');
                await loadAutomation();
              } catch (err: any) {
                notify(err?.message || 'Unable to queue membership expiry alerts', 'error');
              }
            }}
          >
            Membership Expiry Alerts
          </Button>
          <Button size="sm" leftIcon={<Play className="w-3.5 h-3.5" />} onClick={handleRunWorker} loading={runningWorker}>
            Run Worker Now
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Active Automation Rules" value={`${overview?.rules_enabled ?? 0} / ${overview?.rules_total ?? 0}`} tone="teal" icon={<Cog className="w-5 h-5" />} />
        <StatCard label="Pending / Queued Jobs" value={overview?.jobs_pending ?? 0} tone="amber" icon={<Clock className="w-5 h-5" />} onClick={() => setSubTab('history')} />
        <StatCard label="Completed / Sent" value={overview?.jobs_completed ?? 0} tone="green" icon={<CheckCircle2 className="w-5 h-5" />} onClick={() => setSubTab('history')} />
        <StatCard label="Failed / Dead Letter" value={overview?.jobs_failed ?? 0} tone="red" icon={<Activity className="w-5 h-5" />} onClick={() => { setJobStatusFilter('FAILED'); setSubTab('history'); }} />
      </div>

      <Tabs
        activeId={subTab}
        onChange={setSubTab}
        items={[
          { id: 'overview', label: 'Overview', icon: <Activity className="w-3.5 h-3.5" /> },
          { id: 'patient_comm', label: 'Patient Communication', icon: <MessageSquare className="w-3.5 h-3.5" />, count: patientRules.length },
          { id: 'clinic_ops', label: 'Clinic Operations', icon: <Cog className="w-3.5 h-3.5" />, count: opsRules.length },
          { id: 'history', label: 'Execution History', icon: <History className="w-3.5 h-3.5" />, count: jobs.length },
          { id: 'config', label: 'Configuration', icon: <Sliders className="w-3.5 h-3.5" /> },
        ]}
      />

      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-5 rounded-2xl border border-slate-200/80 bg-slate-50/70 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Recent Durable Events ({events.length})</h3>
            {events.length === 0 ? (
              <p className="text-xs text-slate-500">No automation events emitted yet.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {events.slice(0, 15).map((ev) => (
                  <div key={ev.id} className="p-3 rounded-xl bg-white border border-slate-200/70 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-mono font-bold text-slate-900">{ev.event_type}</p>
                      <p className="text-[11px] text-slate-500">{ev.entity_type} • {ev.jobs_created ?? 0} job(s) queued</p>
                    </div>
                    <StatusBadge status={ev.status} domain="general" />
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="p-5 rounded-2xl border border-slate-200/80 bg-slate-50/70 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Engine Guardrails &amp; Safety</h3>
            <ul className="space-y-2 text-xs text-slate-700 list-disc pl-4">
              <li>All jobs persist durably in Postgres with unique idempotency keys and exponential backoff retries.</li>
              <li>Appointment cancellations automatically cancel pending 24h/2h reminder jobs.</li>
              <li>Full invoice settlements automatically stop overdue payment reminder jobs.</li>
              <li>Follow-up recalls &amp; daily owner reports strip clinical diagnoses (PHI-safe).</li>
              <li>Prescription PDFs require clinician sign-off and patient WhatsApp consent before dispatch.</li>
            </ul>
          </div>
        </div>
      )}

      {subTab === 'patient_comm' && renderRuleList(patientRules)}
      {subTab === 'clinic_ops' && renderRuleList(opsRules)}

      {subTab === 'history' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {['ALL', 'PENDING', 'COMPLETED', 'SENT', 'FAILED', 'DEAD_LETTER', 'SKIPPED', 'CANCELLED'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setJobStatusFilter(st)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  jobStatusFilter === st
                    ? 'bg-teal-600 text-white border-teal-600'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          <DataTable columns={jobColumns} rows={filteredJobs} rowKey={(r) => r.id} loading={loading} emptyTitle="No automation jobs match filter" />
        </div>
      )}

      {subTab === 'config' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveGlobalPrefs} className="p-5 rounded-2xl border border-slate-200/80 bg-slate-50/70 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Global Clinic Automation Preferences</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <FormField label="Clinic Timezone">
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={globalPrefs.timezone}
                  onChange={(e) => setGlobalPrefs((p) => ({ ...p, timezone: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Feedback Delay After Consultation (Min)">
                <input
                  type="number"
                  min={0}
                  max={1440}
                  disabled={!isAdmin}
                  value={globalPrefs.feedback_delay_minutes}
                  onChange={(e) => setGlobalPrefs((p) => ({ ...p, feedback_delay_minutes: Number(e.target.value) }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Daily Owner Report Time">
                <input
                  type="time"
                  disabled={!isAdmin}
                  value={globalPrefs.daily_report_time}
                  onChange={(e) => setGlobalPrefs((p) => ({ ...p, daily_report_time: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Owner WhatsApp Phone (Optional)">
                <input
                  type="tel"
                  disabled={!isAdmin}
                  placeholder="+91 98XXXXXXXX"
                  value={globalPrefs.owner_report_phone}
                  onChange={(e) => setGlobalPrefs((p) => ({ ...p, owner_report_phone: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Overdue Invoice Grace Period (Days)">
                <input
                  type="number"
                  min={1}
                  max={90}
                  disabled={!isAdmin}
                  value={globalPrefs.payment_overdue_days}
                  onChange={(e) => setGlobalPrefs((p) => ({ ...p, payment_overdue_days: Number(e.target.value) }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>
            <div className="flex flex-wrap gap-6 pt-2 text-xs font-semibold text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={globalPrefs.auto_share_prescription_whatsapp}
                  onChange={(e) => setGlobalPrefs((p) => ({ ...p, auto_share_prescription_whatsapp: e.target.checked }))}
                  className="w-4 h-4 text-teal-600 rounded"
                />
                <span>Auto-share signed Prescription PDFs on WhatsApp</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={globalPrefs.auto_share_receipt_whatsapp}
                  onChange={(e) => setGlobalPrefs((p) => ({ ...p, auto_share_receipt_whatsapp: e.target.checked }))}
                  className="w-4 h-4 text-teal-600 rounded"
                />
                <span>Auto-share Payment Receipt PDFs on WhatsApp</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={globalPrefs.auto_send_checkin_link}
                  onChange={(e) => setGlobalPrefs((p) => ({ ...p, auto_send_checkin_link: e.target.checked }))}
                  className="w-4 h-4 text-teal-600 rounded"
                />
                <span>Auto-send Digital Check-In Link on WhatsApp upon booking</span>
              </label>
            </div>
            {isAdmin && (
              <div className="flex justify-end">
                <Button type="submit" loading={savingGlobal} leftIcon={<Save className="w-4 h-4" />}>
                  Save Automation Preferences
                </Button>
              </div>
            )}
          </form>

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Per-Rule Timing &amp; Template Overrides</h3>
            {rules.map((r, idx) => (
              <div key={r.id} className="p-4 rounded-2xl border border-slate-200/80 bg-white grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-4">
                  <p className="font-bold text-xs text-slate-900">{r.title}</p>
                  <p className="text-[11px] font-mono text-slate-500">{r.rule_key}</p>
                </div>
                <div className="md:col-span-2">
                  <FormField label={r.offset_hours !== null ? 'Offset Hours' : 'Delay Min'}>
                    <input
                      type="number"
                      min={0}
                      disabled={!isAdmin}
                      value={r.offset_hours !== null ? r.offset_hours : r.delay_minutes}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setRules((prev) =>
                          prev.map((x, i) =>
                            i === idx
                              ? r.offset_hours !== null
                                ? { ...x, offset_hours: val }
                                : { ...x, delay_minutes: val }
                              : x,
                          ),
                        );
                      }}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                </div>
                <div className="md:col-span-3">
                  <FormField label="Meta Template">
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={r.template_name || ''}
                      onChange={(e) =>
                        setRules((prev) => prev.map((x, i) => (i === idx ? { ...x, template_name: e.target.value } : x)))
                      }
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                </div>
                <div className="md:col-span-3 flex items-center justify-end gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={Boolean(r.requires_consent)}
                      onChange={(e) =>
                        setRules((prev) => prev.map((x, i) => (i === idx ? { ...x, requires_consent: e.target.checked } : x)))
                      }
                    />
                    <span>Consent</span>
                  </label>
                  {isAdmin && (
                    <Button size="sm" variant="outline" loading={savingRuleId === r.id} onClick={() => handleSaveRuleDetails(r)}>
                      Save
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
