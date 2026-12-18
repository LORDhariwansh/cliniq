import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  DatabaseBackup,
  HardDrive,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStatus } from '../../context/StatusContext';
import { apiRequest } from '../../lib/api';
import {
  flushOfflineOutbox,
  listOfflineOutbox,
  OfflineOutboxItem,
  removeOfflineOutboxItem,
  updateOfflineOutboxItem,
} from '../../lib/offlineStore';
import {
  formatByteSize,
  RESTORE_CONFIRMATION_PHRASE,
  summarizeOutboxState,
} from '../../lib/phase7Helpers';
import { FormField, INPUT_CONTROL_CLASS } from '../../components/forms/FormField';
import { PageHeader } from '../../components/shared/PageHeader';
import { StatCard } from '../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../components/tables/DataTable';
import { Button } from '../../components/ui/Button';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Tabs } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/ToastNotification';

export const BackupAndOfflineCenterPage: React.FC = () => {
  const { hasRole } = useAuth();
  const { isOnline } = useStatus();
  const { notify } = useToast();
  const isAdmin = hasRole('ADMIN');

  const [tab, setTab] = useState<'backups' | 'restore' | 'offline'>(isAdmin ? 'backups' : 'offline');
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<any[]>([]);
  const [restoreJobs, setRestoreJobs] = useState<any[]>([]);
  const [policyForm, setPolicyForm] = useState({
    auto_backup_enabled: true,
    backup_time_ist: '02:00',
    retention_days: 30,
    include_document_manifest: true,
    alert_on_failure: true,
    alert_email: '',
  });
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  // Restore controls
  const [selectedBackupId, setSelectedBackupId] = useState('');
  const [restorePreview, setRestorePreview] = useState<any | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);

  // Offline outbox & conflicts
  const [outbox, setOutbox] = useState<OfflineOutboxItem[]>([]);
  const [syncingOutbox, setSyncingOutbox] = useState(false);

  const loadOutbox = async () => {
    const items = await listOfflineOutbox();
    setOutbox(items);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      await loadOutbox();
      if (isAdmin && isOnline) {
        const res = await apiRequest<any>('/backups');
        const list = Array.isArray(res?.records) ? res.records : [];
        setRecords(list);
        setRestoreJobs(Array.isArray(res?.restore_jobs) ? res.restore_jobs : []);
        if (res?.policy) {
          setPolicyForm({
            auto_backup_enabled: Boolean(res.policy.auto_backup_enabled ?? true),
            backup_time_ist: String(res.policy.backup_time_ist || '02:00'),
            retention_days: Number(res.policy.retention_days || 30),
            include_document_manifest: Boolean(res.policy.include_document_manifest ?? true),
            alert_on_failure: Boolean(res.policy.alert_on_failure ?? true),
            alert_email: String(res.policy.alert_email || ''),
          });
        }
        if (list.length > 0 && !selectedBackupId) {
          const valid = list.find((r: any) => r.status === 'COMPLETED') || list[0];
          if (valid) setSelectedBackupId(valid.id);
        }
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to load backup history', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
    const handler = () => void loadOutbox();
    window.addEventListener('cliniq:offline-outbox-updated', handler);
    return () => window.removeEventListener('cliniq:offline-outbox-updated', handler);
  }, []);

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      await apiRequest('/backups/create', { method: 'POST', body: JSON.stringify({}) });
      notify('Encrypted AES-256-GCM cloud backup created and verified.', 'success');
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to create cloud backup', 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      await apiRequest('/backups/policy', {
        method: 'PUT',
        body: JSON.stringify({
          ...policyForm,
          schedule_cron: `0 ${Number(policyForm.backup_time_ist.split(':')[0] || 2)} * * *`,
        }),
      });
      notify('Automatic cloud backup policy & retention settings saved.', 'success');
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to save backup policy', 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleVerifyBackup = async (backupId: string) => {
    setVerifyingId(backupId);
    try {
      const res = await apiRequest<any>(`/backups/${backupId}/verify`, { method: 'POST', body: JSON.stringify({}) });
      notify(`Backup verified OK (SHA-256 ${String(res.checksum || '').slice(0, 12)}...).`, 'success');
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Backup integrity verification failed', 'error');
    } finally {
      setVerifyingId(null);
    }
  };

  const handlePreviewRestore = async () => {
    if (!selectedBackupId) return;
    setPreviewing(true);
    setRestorePreview(null);
    try {
      const prev = await apiRequest<any>(`/backups/${selectedBackupId}/preview-restore`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setRestorePreview(prev);
      notify('Backup decrypted & checksum verified for dry-run inspection.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to verify restore snapshot', 'error');
    } finally {
      setPreviewing(false);
    }
  };

  const handleExecuteRestore = async () => {
    if (!selectedBackupId || confirmPhrase.trim() !== RESTORE_CONFIRMATION_PHRASE) {
      notify(`Type exact phrase "${RESTORE_CONFIRMATION_PHRASE}" to confirm production restore.`, 'warning');
      return;
    }
    setRestoring(true);
    try {
      const res = await apiRequest<any>(`/backups/${selectedBackupId}/restore`, {
        method: 'POST',
        body: JSON.stringify({ confirmation_phrase: confirmPhrase.trim() }),
      });
      notify(
        `Verified restore complete. Pre-restore rollback point created (${String(res.pre_restore_backup_id || '').slice(0, 8)}...).`,
        'success',
      );
      setConfirmPhrase('');
      setRestorePreview(null);
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Data recovery failed — production state unchanged', 'error');
    } finally {
      setRestoring(false);
    }
  };

  const handleRollback = async (jobId: string) => {
    setRollingBackId(jobId);
    try {
      await apiRequest(`/backups/restore-jobs/${jobId}/rollback`, { method: 'POST', body: JSON.stringify({}) });
      notify('Safe rollback completed from pre-restore snapshot.', 'success');
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Rollback failed', 'error');
    } finally {
      setRollingBackId(null);
    }
  };

  const syncSingleItem = async (item: OfflineOutboxItem, forceOverwrite = false) => {
    return await apiRequest<any>('/offline/sync-item', {
      method: 'POST',
      body: JSON.stringify({
        op_type: item.op_type,
        client_idempotency_key: item.client_idempotency_key,
        client_base_updated_at: item.client_base_updated_at,
        force_overwrite: forceOverwrite,
        data: item.payload,
      }),
    });
  };

  const handleSyncOutbox = async () => {
    if (!isOnline) {
      notify('Reconnect to internet first before syncing queued offline drafts.', 'warning');
      return;
    }
    setSyncingOutbox(true);
    try {
      const summary = await flushOfflineOutbox(syncSingleItem);
      notify(
        `Sync finished: ${summary.synced} synced, ${summary.conflicts} conflict(s) needing review, ${summary.failed} failed.`,
        summary.conflicts > 0 || summary.failed > 0 ? 'warning' : 'success',
      );
      await loadOutbox();
    } finally {
      setSyncingOutbox(false);
    }
  };

  const handleResolveConflictForce = async (item: OfflineOutboxItem) => {
    try {
      const res = await syncSingleItem(item, true);
      if (res.status === 'SYNCED' || res.status === 'DEDUPLICATED') {
        await updateOfflineOutboxItem(item.id, { status: 'SYNCED', conflict_reason: null });
        notify('Offline draft forcefully committed to EMR.', 'success');
        await loadOutbox();
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to force-sync item', 'error');
    }
  };

  const outboxStats = summarizeOutboxState(outbox);
  const completedBackups = records.filter((r) => r.status === 'COMPLETED');
  const latestBackup = completedBackups[0] || records[0] || null;
  const totalBytes = completedBackups.reduce((s, r) => s + Number(r.file_size_bytes || 0), 0);

  const backupCols: DataColumn<any>[] = [
    {
      key: 'ts',
      header: 'Timestamp',
      render: (r) => <span className="font-mono text-xs text-slate-700">{String(r.created_at || '').slice(0, 19).replace('T', ' ')}</span>,
    },
    { key: 'type', header: 'Type', render: (r) => <StatusBadge status={r.backup_type || 'MANUAL'} domain="general" /> },
    {
      key: 'alg',
      header: 'Encryption & Size',
      render: (r) => (
        <span className="text-xs font-semibold text-slate-700">
          {r.encryption_alg || 'AES-256-GCM'} • {formatByteSize(r.file_size_bytes)}
        </span>
      ),
    },
    {
      key: 'sha',
      header: 'SHA-256 Checksum',
      render: (r) => <span className="font-mono text-[11px] text-slate-500">{r.checksum ? `${String(r.checksum).slice(0, 16)}...` : '—'}</span>,
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} domain="general" /> },
    {
      key: 'act',
      header: 'Verify Integrity',
      align: 'right',
      render: (r) =>
        r.status === 'COMPLETED' ? (
          <Button
            size="sm"
            variant="outline"
            loading={verifyingId === r.id}
            leftIcon={<ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />}
            onClick={() => handleVerifyBackup(r.id)}
          >
            Verify
          </Button>
        ) : (
          <span className="text-[11px] text-rose-600">{r.error_message || 'Failed'}</span>
        ),
    },
  ];

  const restoreCols: DataColumn<any>[] = [
    {
      key: 'ts',
      header: 'Date',
      render: (j) => <span className="font-mono text-xs text-slate-600">{String(j.created_at || '').slice(0, 19).replace('T', ' ')}</span>,
    },
    { key: 'mode', header: 'Mode', render: (j) => <StatusBadge status={j.restore_mode} domain="general" /> },
    {
      key: 'chk',
      header: 'Integrity',
      render: (j) => (
        <span className={`text-xs font-bold ${j.checksum_verified ? 'text-emerald-700' : 'text-amber-700'}`}>
          {j.checksum_verified ? 'SHA-256 Verified' : 'Unverified'}
        </span>
      ),
    },
    { key: 'st', header: 'Status', render: (j) => <StatusBadge status={j.status} domain="general" /> },
    {
      key: 'rb',
      header: 'Rollback',
      align: 'right',
      render: (j) =>
        j.restore_mode === 'FULL_RESTORE' && j.status === 'COMPLETED' && j.pre_restore_backup_id ? (
          <Button
            size="sm"
            variant="outline"
            loading={rollingBackId === j.id}
            leftIcon={<RotateCcw className="w-3.5 h-3.5 text-amber-600" />}
            onClick={() => handleRollback(j.id)}
          >
            Rollback
          </Button>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Infrastructure', to: '/reception/dashboard' }, { label: 'Backup, Recovery & Offline Sync' }]}
        title="Cloud Backup, Verified Recovery & Offline Queue"
        description="Automated AES-256-GCM clinic snapshots, checksum-verified restore with pre-restore rollback protection, and IndexedDB offline sync."
        secondaryActions={
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadAll}>
            Refresh
          </Button>
        }
        primaryAction={
          isAdmin && tab === 'backups' ? (
            <Button leftIcon={<UploadCloud className="w-4 h-4" />} loading={creatingBackup} onClick={handleCreateBackup}>
              Backup Now
            </Button>
          ) : (
            <Button leftIcon={<RefreshCw className="w-4 h-4" />} loading={syncingOutbox} onClick={handleSyncOutbox}>
              Sync Offline Queue ({outboxStats.attentionCount})
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Latest Cloud Snapshot"
          value={latestBackup ? String(latestBackup.created_at).slice(0, 10) : 'None yet'}
          subtitle={latestBackup ? `${latestBackup.backup_type} • ${latestBackup.status}` : 'Click Backup Now'}
          tone="blue"
          icon={<Cloud className="w-5 h-5" />}
        />
        <StatCard
          label="Encrypted Archives"
          value={completedBackups.length}
          subtitle={`Total size ${formatByteSize(totalBytes)} (${policyForm.retention_days}d retention)`}
          tone="green"
          icon={<DatabaseBackup className="w-5 h-5" />}
        />
        <StatCard
          label="Offline Outbox Queue"
          value={outboxStats.pending + outboxStats.failed}
          subtitle={outboxStats.conflicts > 0 ? `${outboxStats.conflicts} clinical conflict(s) awaiting review` : 'IndexedDB safe local persistence'}
          tone={outboxStats.conflicts > 0 ? 'amber' : 'teal'}
          icon={<HardDrive className="w-5 h-5" />}
        />
        <StatCard
          label="Connectivity Status"
          value={isOnline ? 'Online' : 'Offline Mode'}
          subtitle="Safe read cache + outbox enabled"
          tone={isOnline ? 'green' : 'amber'}
          icon={<ShieldCheck className="w-5 h-5" />}
        />
      </div>

      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            ...(isAdmin ? [{ id: 'backups' as const, label: 'Automatic Cloud Backups', count: records.length }] : []),
            ...(isAdmin ? [{ id: 'restore' as const, label: 'Data Recovery & Restore', count: restoreJobs.length }] : []),
            { id: 'offline', label: 'Offline Cache & Sync Conflicts', count: outboxStats.attentionCount },
          ]}
        />
      </div>

      {tab === 'backups' && isAdmin && (
        <div className="space-y-5">
          <form onSubmit={handleSavePolicy} className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Automated Backup Schedule &amp; Retention Policy</h3>
                <p className="text-xs text-slate-500">Snapshots encrypt with AES-256-GCM and store in private bucket `cliniq-backups`.</p>
              </div>
              <Button type="submit" size="sm" loading={savingPolicy} leftIcon={<Save className="w-3.5 h-3.5" />}>
                Save Policy
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <FormField label="Daily Schedule Time (IST)">
                <input
                  type="time"
                  value={policyForm.backup_time_ist}
                  onChange={(e) => setPolicyForm((p) => ({ ...p, backup_time_ist: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Retention Window (Days)">
                <input
                  type="number"
                  min={7}
                  max={365}
                  value={policyForm.retention_days}
                  onChange={(e) => setPolicyForm((p) => ({ ...p, retention_days: Number(e.target.value) }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Failure Alert Email">
                <input
                  type="email"
                  value={policyForm.alert_email}
                  onChange={(e) => setPolicyForm((p) => ({ ...p, alert_email: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <div className="flex flex-col justify-center gap-2 pt-2 text-xs font-semibold text-slate-700">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={policyForm.auto_backup_enabled}
                    onChange={(e) => setPolicyForm((p) => ({ ...p, auto_backup_enabled: e.target.checked }))}
                  />
                  Enable Scheduled Daily Backups
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={policyForm.alert_on_failure}
                    onChange={(e) => setPolicyForm((p) => ({ ...p, alert_on_failure: e.target.checked }))}
                  />
                  Alert Admin on Backup Failure
                </label>
              </div>
            </div>
          </form>

          <DataTable columns={backupCols} rows={records} rowKey={(r) => r.id} loading={loading} emptyTitle="No cloud backups yet" />
        </div>
      )}

      {tab === 'restore' && isAdmin && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-amber-200 p-5 space-y-4">
            <div className="flex items-start gap-2.5 text-xs text-amber-950 bg-amber-50 border border-amber-200 p-3.5 rounded-xl">
              <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Admin-Only Protected Recovery Workflow</p>
                <p>
                  Every restore first verifies SHA-256 integrity, takes an automatic pre-restore safety snapshot for rollback, runs inside one Postgres transaction, and refuses execution without explicit typed confirmation.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
              <FormField label="Select Verified Snapshot" className="sm:col-span-2">
                <select
                  value={selectedBackupId}
                  onChange={(e) => {
                    setSelectedBackupId(e.target.value);
                    setRestorePreview(null);
                  }}
                  className={INPUT_CONTROL_CLASS}
                >
                  <option value="">Choose encrypted backup...</option>
                  {completedBackups.map((b) => (
                    <option key={b.id} value={b.id}>
                      {String(b.created_at).slice(0, 19).replace('T', ' ')} ({b.backup_type} • {formatByteSize(b.file_size_bytes)})
                    </option>
                  ))}
                </select>
              </FormField>
              <Button variant="outline" loading={previewing} disabled={!selectedBackupId} onClick={handlePreviewRestore}>
                1. Verify &amp; Preview Snapshot
              </Button>
            </div>

            {restorePreview && (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-emerald-700 inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" /> Integrity Verified • Exported {String(restorePreview.exported_at).slice(0, 19).replace('T', ' ')}
                  </span>
                  <span className="font-mono text-slate-500">SHA-256: {String(restorePreview.checksum).slice(0, 20)}...</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  {Object.entries(restorePreview.snapshot_counts || {}).map(([tbl, cnt]) => (
                    <div key={tbl} className="p-2.5 rounded-xl bg-white border border-slate-200">
                      <p className="text-[11px] text-slate-500">{tbl}</p>
                      <p className="font-extrabold text-slate-900">{String(cnt)}</p>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-end gap-3">
                  <FormField label={`2. Type "${RESTORE_CONFIRMATION_PHRASE}" to confirm overwrite`} className="flex-1 min-w-[260px]">
                    <input
                      value={confirmPhrase}
                      onChange={(e) => setConfirmPhrase(e.target.value)}
                      placeholder={RESTORE_CONFIRMATION_PHRASE}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <Button
                    variant="danger"
                    loading={restoring}
                    disabled={confirmPhrase.trim() !== RESTORE_CONFIRMATION_PHRASE}
                    onClick={handleExecuteRestore}
                  >
                    3. Execute Verified Restore
                  </Button>
                </div>
              </div>
            )}
          </div>

          <DataTable columns={restoreCols} rows={restoreJobs} rowKey={(r) => r.id} loading={loading} emptyTitle="No verification or restore logs yet" />
        </div>
      )}

      {tab === 'offline' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">IndexedDB Offline Queue &amp; Conflict Resolution</h3>
              <p className="text-xs text-slate-500">
                Offline registrations, appointments, and SOAP drafts store safely with unique idempotency keys. Conflicting clinical records never overwrite cloud EMR automatically.
              </p>
            </div>
            <Button size="sm" loading={syncingOutbox} onClick={handleSyncOutbox} leftIcon={<RefreshCw className="w-3.5 h-3.5" />}>
              Sync Pending ({outboxStats.pending + outboxStats.failed})
            </Button>
          </div>

          {outbox.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center text-xs text-slate-500">
              No queued offline writes or conflicts in IndexedDB. All records are synchronized with Supabase Cloud.
            </div>
          ) : (
            <div className="space-y-3">
              {outbox.map((item) => (
                <div
                  key={item.id}
                  className={`p-4 rounded-2xl border text-xs space-y-2 ${
                    item.status === 'CONFLICT'
                      ? 'bg-amber-50 border-amber-300'
                      : item.status === 'FAILED'
                        ? 'bg-rose-50 border-rose-200'
                        : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{item.op_type}</span>
                      <StatusBadge status={item.status} domain="general" />
                      <span className="text-slate-500">{String(item.created_at).slice(0, 19).replace('T', ' ')}</span>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      leftIcon={<Trash2 className="w-3.5 h-3.5 text-rose-600" />}
                      onClick={() => void removeOfflineOutboxItem(item.id).then(loadOutbox)}
                    >
                      Discard
                    </Button>
                  </div>

                  {item.conflict_reason && (
                    <div className="p-3 rounded-xl bg-white border border-amber-300 space-y-2">
                      <p className="font-bold text-amber-900 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        Conflict Detected: {item.conflict_reason}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => void removeOfflineOutboxItem(item.id).then(loadOutbox)}>
                          Keep Cloud EMR (Discard Draft)
                        </Button>
                        {item.op_type === 'SAVE_SOAP_NOTE_OFFLINE' && (
                          <Button size="sm" variant="danger" onClick={() => handleResolveConflictForce(item)}>
                            Override Cloud EMR with Offline Draft
                          </Button>
                        )}
                      </div>
                    </div>
                  )}

                  {item.last_error && <p className="text-rose-700 font-semibold">Error: {item.last_error}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
