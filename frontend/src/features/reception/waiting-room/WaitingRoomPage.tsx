import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Bell,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  Link2,
  MessageCircle,
  Receipt,
  RefreshCw,
  Share2,
  SkipForward,
  Stethoscope,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import {
  buildWhatsAppShareUrl,
  canUseNativeShare,
  copyTextReliably,
  shareViaNativeSheet,
} from '../../../lib/shareUtils';
import { AppointmentCard } from '../../../components/shared/AppointmentCard';
import { FilterPanel } from '../../../components/shared/FilterPanel';
import { PageHeader } from '../../../components/shared/PageHeader';
import { SearchBar } from '../../../components/shared/SearchBar';
import { StatCard } from '../../../components/shared/StatCard';
import { Button } from '../../../components/ui/Button';
import { ConfirmationDialog } from '../../../components/ui/ConfirmationDialog';
import { EmptyState } from '../../../components/ui/EmptyState';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { Modal } from '../../../components/ui/Modal';
import { Tabs } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/ToastNotification';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';

interface QueueRow {
  id: string;
  patient_id: string;
  patient_code: string;
  patient_name: string;
  patient_phone: string;
  token_number: number;
  doctor_name: string;
  appointment_type: string;
  status: string;
  start_time: string;
  waiting_minutes: number;
  estimated_wait_minutes?: number | null;
  queue_position?: number | null;
  checkin_method?: string | null;
  chief_complaint?: string;
}

const BOOKED_SET = new Set(['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'SCHEDULED']);
const WAITING_SET = new Set(['WAITING', 'ARRIVED', 'CHECKED_IN']);

function computeWaitMinutes(startTime?: string | null): number {
  if (!startTime) return 0;
  const parts = startTime.split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return 0;
  const now = new Date();
  const target = new Date();
  target.setHours(parts[0], parts[1], 0, 0);
  const diff = Math.floor((now.getTime() - target.getTime()) / 60000);
  return diff > 0 ? diff : 0;
}

function formatTime12(raw?: string | null): string {
  if (!raw) return 'Walk-in';
  const parts = raw.split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return raw;
  const h = parts[0];
  const m = parts[1];
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

export const WaitingRoomPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useToast();

  const [queue, setQueue] = useState<QueueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusTab, setStatusTab] = useState<'ALL' | 'SCHEDULED' | 'WAITING' | 'IN_CONSULTATION' | 'COMPLETED' | 'SKIPPED'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [checkinShare, setCheckinShare] = useState<{ patientName: string; patientPhone?: string; url: string } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<QueueRow | null>(null);

  const [walkinOpen, setWalkinOpen] = useState(false);
  const [submittingWalkin, setSubmittingWalkin] = useState(false);
  const [walkinForm, setWalkinForm] = useState({
    full_name: '',
    phone: '',
    gender: 'Female',
    age: 28,
    visit_type: 'NEW_CONSULTATION',
    reason: 'General dermatology consultation',
  });

  const loadQueue = async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await apiRequest<any[]>('/appointments/queue');
      const mapped: QueueRow[] = (Array.isArray(rows) ? rows : []).map((q, idx) => {
        const status = String(q.status || 'BOOKED').toUpperCase();
        return {
          id: q.id,
          patient_id: q.patient_id,
          patient_code: q.patient_code || '',
          patient_name: q.patient_name || `Patient #${idx + 1}`,
          patient_phone: q.patient_phone || '',
          token_number: q.token_number || idx + 1,
          doctor_name: q.doctor_name || 'Clinic Doctor',
          appointment_type: q.appointment_type || 'Consultation',
          status,
          start_time: formatTime12(q.start_time),
          waiting_minutes: WAITING_SET.has(status) ? computeWaitMinutes(q.checked_in_at || q.start_time) : 0,
          estimated_wait_minutes: q.estimated_wait_minutes ?? null,
          queue_position: q.queue_position ?? null,
          checkin_method: q.checkin_method ?? null,
          chief_complaint: q.chief_complaint || '',
        };
      });
      setQueue(mapped);
    } catch (err: any) {
      setError(err?.message || 'Unable to load waiting room queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadQueue();
    const onSync = () => void loadQueue();
    window.addEventListener('cliniq:realtime-sync', onSync);
    return () => window.removeEventListener('cliniq:realtime-sync', onSync);
  }, []);

  const handleCopyCheckinLink = async (row: QueueRow) => {
    setBusyId(row.id);
    try {
      const res = await apiRequest<{ checkin_url: string }>(`/appointments/${row.id}/checkin-token`, {
        method: 'POST',
      });
      if (res?.checkin_url) {
        const copied = await copyTextReliably(res.checkin_url);
        if (copied) {
          notify(`Digital Check-In link copied for ${row.patient_name}`, 'success');
        } else {
          notify(`Digital Check-In link ready for ${row.patient_name}`, 'info');
        }
        setCheckinShare({
          patientName: row.patient_name,
          patientPhone: row.patient_phone,
          url: res.checkin_url,
        });
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to create digital check-in link', 'error');
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    if (searchParams.get('walkin') === '1') {
      setWalkinOpen(true);
      searchParams.delete('walkin');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleStatusUpdate = async (row: QueueRow, nextStatus: string, customNotice?: string) => {
    setBusyId(row.id);
    try {
      await apiRequest(`/appointments/${row.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify(customNotice || `${row.patient_name} updated`, 'success');
      await loadQueue();
    } catch (err: any) {
      notify(err?.message || 'Status transition failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleNextPatient = async () => {
    const nextWaiting = queue.find((q) => WAITING_SET.has(q.status)) || queue.find((q) => BOOKED_SET.has(q.status));
    if (!nextWaiting) {
      notify('No waiting patients left in today\'s queue.', 'info');
      return;
    }
    await handleStatusUpdate(
      nextWaiting,
      'IN_CONSULTATION',
      `Notified Doctor Suite: ${nextWaiting.patient_name} (Token #${nextWaiting.token_number}) sent in.`,
    );
  };

  const handleWalkinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkinForm.full_name.trim() || walkinForm.phone.trim().length < 10) {
      notify('Enter valid patient name and 10-digit mobile number.', 'warning');
      return;
    }
    setSubmittingWalkin(true);
    try {
      const res = await apiRequest<{ patient: any; matched_existing?: boolean }>('/patients/register-walkin', {
        method: 'POST',
        body: JSON.stringify({
          full_name: walkinForm.full_name.trim(),
          phone: walkinForm.phone.trim(),
          gender: walkinForm.gender,
          age: Number(walkinForm.age) || 28,
          visit_type: walkinForm.visit_type,
          chief_complaint: walkinForm.reason.trim(),
          immediate_checkin: true,
        }),
      });
      notify(
        res.matched_existing
          ? `Checked in existing patient ${res.patient?.full_name || walkinForm.full_name}`
          : `Registered & checked in ${res.patient?.full_name || walkinForm.full_name}`,
        'success',
      );
      setWalkinOpen(false);
      setWalkinForm({
        full_name: '',
        phone: '',
        gender: 'Female',
        age: 28,
        visit_type: 'NEW_CONSULTATION',
        reason: 'General dermatology consultation',
      });
      await loadQueue();
    } catch (err: any) {
      notify(err?.message || 'Unable to register walk-in patient', 'error');
    } finally {
      setSubmittingWalkin(false);
    }
  };

  const counts = useMemo(() => {
    return {
      all: queue.length,
      scheduled: queue.filter((q) => BOOKED_SET.has(q.status)).length,
      waiting: queue.filter((q) => WAITING_SET.has(q.status)).length,
      consulting: queue.filter((q) => q.status === 'IN_CONSULTATION').length,
      completed: queue.filter((q) => q.status === 'COMPLETED').length,
      skipped: queue.filter((q) => ['SKIPPED', 'NO_SHOW', 'CANCELLED'].includes(q.status)).length,
    };
  }, [queue]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return queue.filter((item) => {
      const matchesTab =
        statusTab === 'ALL'
          ? true
          : statusTab === 'SCHEDULED'
          ? BOOKED_SET.has(item.status)
          : statusTab === 'WAITING'
          ? WAITING_SET.has(item.status)
          : statusTab === 'SKIPPED'
          ? ['SKIPPED', 'NO_SHOW', 'CANCELLED'].includes(item.status)
          : item.status === statusTab;
      if (!matchesTab) return false;
      if (!q) return true;
      return (
        item.patient_name.toLowerCase().includes(q) ||
        item.patient_phone.toLowerCase().includes(q) ||
        item.patient_code.toLowerCase().includes(q) ||
        String(item.token_number).includes(q)
      );
    });
  }, [queue, statusTab, searchTerm]);

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Reception', to: '/reception/dashboard' }, { label: 'Waiting Room' }]}
        title="Waiting Room & Queue"
        description="Check in arriving patients, monitor waiting durations, notify consulting doctors, and dispatch the next patient."
        secondaryActions={
          <>
            <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadQueue}>
              Refresh
            </Button>
            <Button variant="outline" size="sm" leftIcon={<Bell className="w-3.5 h-3.5 text-blue-600" />} onClick={handleNextPatient}>
              Next Patient
            </Button>
          </>
        }
        primaryAction={
          <Button leftIcon={<UserPlus className="w-4 h-4" />} onClick={() => setWalkinOpen(true)}>
            Walk-in Check-In
          </Button>
        }
      />

      {/* Waiting Room KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Checked In / Waiting" value={counts.waiting} tone="amber" icon={<Clock className="w-5 h-5" />} active={statusTab === 'WAITING'} onClick={() => setStatusTab('WAITING')} />
        <StatCard label="In Consultation" value={counts.consulting} tone="blue" icon={<Stethoscope className="w-5 h-5" />} active={statusTab === 'IN_CONSULTATION'} onClick={() => setStatusTab('IN_CONSULTATION')} />
        <StatCard label="Expected Arrivals" value={counts.scheduled} tone="slate" icon={<UserPlus className="w-5 h-5" />} active={statusTab === 'SCHEDULED'} onClick={() => setStatusTab('SCHEDULED')} />
        <StatCard label="Completed Today" value={counts.completed} tone="green" icon={<CheckCircle2 className="w-5 h-5" />} active={statusTab === 'COMPLETED'} onClick={() => setStatusTab('COMPLETED')} />
      </div>

      {/* Filters */}
      <FilterPanel
        rightSlot={
          <SearchBar
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Search patient, mobile, or token #..."
            className="w-64 sm:w-72"
          />
        }
      >
        <Tabs
          activeId={statusTab}
          onChange={setStatusTab}
          items={[
            { id: 'ALL', label: 'All Today', count: counts.all },
            { id: 'WAITING', label: 'Waiting', count: counts.waiting },
            { id: 'SCHEDULED', label: 'Scheduled', count: counts.scheduled },
            { id: 'IN_CONSULTATION', label: 'In Consultation', count: counts.consulting },
            { id: 'COMPLETED', label: 'Completed', count: counts.completed },
            { id: 'SKIPPED', label: 'Skipped / Cancelled', count: counts.skipped },
          ]}
        />
      </FilterPanel>

      {/* Queue List */}
      {loading && queue.length === 0 ? (
        <LoadingSkeleton variant="table" rows={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={loadQueue} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No patients match the current queue filter"
          description="Use Walk-in Check-In to add a patient directly to the waiting room or switch status filters."
          action={<Button onClick={() => setWalkinOpen(true)}>Add Walk-in Patient</Button>}
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const isBooked = BOOKED_SET.has(item.status);
            const isWaiting = WAITING_SET.has(item.status);
            const isConsulting = item.status === 'IN_CONSULTATION';
            const isClosed = ['COMPLETED', 'CANCELLED', 'NO_SHOW', 'SKIPPED'].includes(item.status);

            return (
              <AppointmentCard
                key={item.id}
                appointment={{
                  id: item.id,
                  token_number: item.token_number,
                  patient_name: item.patient_name,
                  patient_phone: item.patient_phone,
                  doctor_name: item.doctor_name,
                  appointment_time: item.start_time,
                  visit_reason: item.chief_complaint || item.appointment_type,
                  status: item.status,
                  waiting_minutes: isWaiting ? item.waiting_minutes : undefined,
                  estimated_wait_minutes: isWaiting ? item.estimated_wait_minutes : undefined,
                  queue_position: isWaiting ? item.queue_position : undefined,
                  checkin_method: item.checkin_method,
                }}
                actions={
                  <>
                    {isBooked && (
                      <>
                        <Button
                          size="sm"
                          loading={busyId === item.id}
                          onClick={() => handleStatusUpdate(item, 'WAITING', `${item.patient_name} checked in to Waiting Room`)}
                        >
                          Check In
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          loading={busyId === item.id}
                          leftIcon={<Link2 className="w-3.5 h-3.5 text-teal-600" />}
                          onClick={() => handleCopyCheckinLink(item)}
                        >
                          Check-In Link
                        </Button>
                      </>
                    )}
                    {isWaiting && (
                      <Button
                        size="sm"
                        loading={busyId === item.id}
                        leftIcon={<Bell className="w-3.5 h-3.5" />}
                        onClick={() =>
                          handleStatusUpdate(
                            item,
                            'IN_CONSULTATION',
                            `Doctor notified — ${item.patient_name} sent into consultation`,
                          )
                        }
                      >
                        Notify Doctor
                      </Button>
                    )}
                    {isConsulting && (
                      <Button
                        variant="success"
                        size="sm"
                        loading={busyId === item.id}
                        onClick={() => handleStatusUpdate(item, 'COMPLETED', `${item.patient_name} consultation completed`)}
                      >
                        Mark Complete
                      </Button>
                    )}
                    {isWaiting && (
                      <Button
                        variant="outline"
                        size="sm"
                        loading={busyId === item.id}
                        leftIcon={<SkipForward className="w-3.5 h-3.5" />}
                        onClick={() => handleStatusUpdate(item, 'SKIPPED', `${item.patient_name} moved to Skipped`)}
                      >
                        Skip
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      leftIcon={<Receipt className="w-3.5 h-3.5" />}
                      onClick={() => navigate(`/reception/billing?patient=${item.patient_id}`)}
                    >
                      Bill
                    </Button>
                    {!isClosed && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmCancel(item)}
                      >
                        No Show / Cancel
                      </Button>
                    )}
                  </>
                }
              />
            );
          })}
        </div>
      )}

      {/* Walk-in Modal */}
      <Modal
        isOpen={walkinOpen}
        onClose={() => setWalkinOpen(false)}
        title="Walk-in Patient Check-In"
        subtitle="Automatically identifies returning patients by mobile number or creates a new front-desk registration."
        footer={
          <>
            <Button variant="outline" onClick={() => setWalkinOpen(false)}>Cancel</Button>
            <Button type="submit" form="walkin-form" loading={submittingWalkin}>
              Check In to Waiting Room
            </Button>
          </>
        }
      >
        <form id="walkin-form" onSubmit={handleWalkinSubmit} className="space-y-4">
          <FormField label="Full Name" required>
            <input
              type="text"
              required
              value={walkinForm.full_name}
              onChange={(e) => setWalkinForm((p) => ({ ...p, full_name: e.target.value }))}
              placeholder="Patient full name"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Mobile Number" required>
              <input
                type="tel"
                required
                value={walkinForm.phone}
                onChange={(e) => setWalkinForm((p) => ({ ...p, phone: e.target.value }))}
                placeholder="+91 98XXXXXXXX"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Visit Type">
              <select
                value={walkinForm.visit_type}
                onChange={(e) => setWalkinForm((p) => ({ ...p, visit_type: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="NEW_CONSULTATION">New Consultation</option>
                <option value="FOLLOW_UP">Follow-up Review</option>
                <option value="PROCEDURE">Procedure Visit</option>
              </select>
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Age">
              <input
                type="number"
                min={0}
                max={120}
                value={walkinForm.age}
                onChange={(e) => setWalkinForm((p) => ({ ...p, age: Number(e.target.value) }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Gender">
              <select
                value={walkinForm.gender}
                onChange={(e) => setWalkinForm((p) => ({ ...p, gender: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Other">Other</option>
              </select>
            </FormField>
          </div>
          <FormField label="Visit Reason">
            <input
              type="text"
              value={walkinForm.reason}
              onChange={(e) => setWalkinForm((p) => ({ ...p, reason: e.target.value }))}
              placeholder="Reason for visit"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </form>
      </Modal>

      <ConfirmationDialog
        isOpen={Boolean(confirmCancel)}
        onClose={() => setConfirmCancel(null)}
        title="Mark Patient as No Show?"
        message={
          confirmCancel
            ? `Mark ${confirmCancel.patient_name}'s visit today as No Show? This frees the queue slot and updates today's metrics.`
            : ''
        }
        confirmLabel="Mark No Show"
        tone="danger"
        loading={Boolean(confirmCancel && busyId === confirmCancel.id)}
        onConfirm={async () => {
          if (!confirmCancel) return;
          const target = confirmCancel;
          setConfirmCancel(null);
          await handleStatusUpdate(target, 'NO_SHOW', `${target.patient_name} marked as No Show`);
        }}
      />

      <Modal
        isOpen={Boolean(checkinShare)}
        onClose={() => setCheckinShare(null)}
        title={`Share Check-In Link — ${checkinShare?.patientName || 'Patient'}`}
        size="md"
        footer={
          <Button variant="outline" onClick={() => setCheckinShare(null)}>
            Done
          </Button>
        }
      >
        {checkinShare && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={checkinShare.url}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800 select-all"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                leftIcon={<ClipboardCopy className="w-3.5 h-3.5" />}
                onClick={async () => {
                  const ok = await copyTextReliably(checkinShare.url);
                  notify(ok ? 'Check-in link copied.' : 'Select and copy the link manually.', ok ? 'success' : 'warning');
                }}
              >
                Copy
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {canUseNativeShare() && (
                <Button
                  type="button"
                  size="sm"
                  leftIcon={<Share2 className="w-3.5 h-3.5" />}
                  onClick={() =>
                    void shareViaNativeSheet({
                      title: 'Digital Check-In Link',
                      text: `Hello ${checkinShare.patientName}, check in online before arriving: ${checkinShare.url}`,
                      url: checkinShare.url,
                    })
                  }
                >
                  Share via Apps...
                </Button>
              )}
              <a
                href={buildWhatsAppShareUrl(
                  checkinShare.patientPhone,
                  `Hello ${checkinShare.patientName}, check in online before arriving at the clinic: ${checkinShare.url}`,
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Open in WhatsApp
              </a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
