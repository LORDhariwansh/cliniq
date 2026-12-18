import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  List,
  Plus,
  RefreshCw,
  Stethoscope,
  Video,
} from 'lucide-react';
import { apiRequest, getLocalTodayIso } from '../../../lib/api';
import { buildTelemedicineJoinUrl } from '../../../lib/phase6Helpers';
import { copyTextReliably, resolvePublicAppOrigin } from '../../../lib/shareUtils';
import {
  ShareTelemedicineLinkModal,
  TelemedicineShareState,
} from '../../../components/telemedicine/ShareTelemedicineLinkModal';
import { NoShowPredictionsPanel } from './NoShowPredictionsPanel';
import { DatePicker } from '../../../components/forms/DatePicker';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { AppointmentCard } from '../../../components/shared/AppointmentCard';
import { FilterPanel } from '../../../components/shared/FilterPanel';
import { PageHeader } from '../../../components/shared/PageHeader';
import { SearchBar } from '../../../components/shared/SearchBar';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { ConfirmationDialog } from '../../../components/ui/ConfirmationDialog';
import { Drawer } from '../../../components/ui/Drawer';
import { EmptyState } from '../../../components/ui/EmptyState';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { Modal } from '../../../components/ui/Modal';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Tabs } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/ToastNotification';

interface AppointmentRow {
  id: string;
  appointment_number: string;
  appointment_date: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  appointment_type: string;
  status: string;
  token_number?: number;
  patient_id: string;
  doctor_id: string;
  patient_name?: string;
  patient_phone?: string;
  patient_code?: string;
  doctor_name?: string;
  chief_complaint?: string;
}

function addDays(iso: string, delta: number): string {
  const dt = new Date(`${iso}T00:00:00`);
  dt.setDate(dt.getDate() + delta);
  return dt.toLocaleDateString('en-CA');
}

function getWeekBounds(iso: string): { start: string; end: string; days: string[] } {
  const dt = new Date(`${iso}T00:00:00`);
  const day = dt.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const startDt = new Date(dt);
  startDt.setDate(dt.getDate() + mondayOffset);
  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(startDt);
    d.setDate(startDt.getDate() + i);
    days.push(d.toLocaleDateString('en-CA'));
  }
  return { start: days[0], end: days[6], days };
}

function getMonthGrid(iso: string): { start: string; end: string; cells: Array<{ iso: string; inMonth: boolean }> } {
  const dt = new Date(`${iso}T00:00:00`);
  const year = dt.getFullYear();
  const month = dt.getMonth();
  const first = new Date(year, month, 1);
  const last = new Date(year, month + 1, 0);
  const firstWeekday = (first.getDay() + 6) % 7; // Mon=0
  const gridStart = new Date(year, month, 1 - firstWeekday);
  const cells: Array<{ iso: string; inMonth: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const cur = new Date(gridStart);
    cur.setDate(gridStart.getDate() + i);
    cells.push({
      iso: cur.toLocaleDateString('en-CA'),
      inMonth: cur.getMonth() === month,
    });
  }
  return {
    start: first.toLocaleDateString('en-CA'),
    end: last.toLocaleDateString('en-CA'),
    cells,
  };
}

export const AppointmentsWorkspacePage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useToast();

  const [viewMode, setViewMode] = useState<'daily' | 'weekly' | 'calendar' | 'list'>('daily');
  const [selectedDate, setSelectedDate] = useState<string>(getLocalTodayIso());
  const [doctorFilter, setDoctorFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [searchText, setSearchText] = useState<string>('');

  const [appointments, setAppointments] = useState<AppointmentRow[]>([]);
  const [doctors, setDoctors] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [schedulesData, setSchedulesData] = useState<{ schedules: any[]; holidays: any[] }>({
    schedules: [],
    holidays: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noshowSummary, setNoshowSummary] = useState<any | null>(null);
  const [recalculatingNoshow, setRecalculatingNoshow] = useState(false);
  const [sendingReminderApptId, setSendingReminderApptId] = useState<string | null>(null);
  const [teleLaunchingId, setTeleLaunchingId] = useState<string | null>(null);
  const [teleShareState, setTeleShareState] = useState<TelemedicineShareState | null>(null);

  const [isBookOpen, setIsBookOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [patientQuery, setPatientQuery] = useState('');
  const [patientMatches, setPatientMatches] = useState<any[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<any | null>(null);
  const [bookForm, setBookForm] = useState({
    doctor_id: '',
    room_id: '',
    appointment_date: getLocalTodayIso(),
    start_time: '10:00',
    duration_minutes: 15,
    appointment_type: 'NEW_CONSULTATION',
    chief_complaint: '',
  });

  const [rescheduleTarget, setRescheduleTarget] = useState<AppointmentRow | null>(null);
  const [rescheduleForm, setRescheduleForm] = useState({
    appointment_date: getLocalTodayIso(),
    start_time: '10:00',
    duration_minutes: 15,
    doctor_id: '',
  });

  const [cancelTarget, setCancelTarget] = useState<AppointmentRow | null>(null);
  const [availabilityOpen, setAvailabilityOpen] = useState(false);

  useEffect(() => {
    Promise.all([
      apiRequest<any[]>('/clinic/doctors').catch(() => []),
      apiRequest<any[]>('/clinic/rooms').catch(() => []),
      apiRequest<{ schedules: any[]; holidays: any[] }>('/clinic/schedules').catch(() => ({ schedules: [], holidays: [] })),
    ]).then(([docs, rms, scheds]) => {
      setDoctors(Array.isArray(docs) ? docs : []);
      setRooms(Array.isArray(rms) ? rms : []);
      setSchedulesData(scheds || { schedules: [], holidays: [] });
      if (Array.isArray(docs) && docs.length > 0 && !bookForm.doctor_id) {
        setBookForm((p) => ({ ...p, doctor_id: docs[0].id }));
      }
    });
  }, []);

  useEffect(() => {
    const act = searchParams.get('action');
    const pid = searchParams.get('patient') || searchParams.get('patient_id');
    if (act === 'new' || act === 'book') {
      setIsBookOpen(true);
    }
    if (pid) {
      apiRequest(`/patients/${pid}`)
        .then((p) => {
          setSelectedPatient(p);
          setIsBookOpen(true);
        })
        .catch(() => {});
    }
    if (act) {
      searchParams.delete('action');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadAppointments = async () => {
    setLoading(true);
    setError(null);
    try {
      let url = '/appointments?';
      if (viewMode === 'daily') {
        url += `appointment_date=${selectedDate}`;
      } else if (viewMode === 'weekly') {
        const wk = getWeekBounds(selectedDate);
        url += `start_date=${wk.start}&end_date=${wk.end}`;
      } else if (viewMode === 'calendar') {
        const mg = getMonthGrid(selectedDate);
        url += `start_date=${mg.start}&end_date=${mg.end}`;
      } else {
        url += `appointment_date=${selectedDate}`;
      }
      if (doctorFilter) url += `&doctor_id=${doctorFilter}`;
      if (statusFilter) url += `&status=${statusFilter}`;
      const [rows, nsData] = await Promise.all([
        apiRequest<AppointmentRow[]>(url),
        apiRequest<any>('/no-show/predictions').catch(() => null),
      ]);
      setAppointments(Array.isArray(rows) ? rows : []);
      setNoshowSummary(nsData);
    } catch (err: any) {
      setError(err?.message || 'Unable to load appointments');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAppointments();
  }, [viewMode, selectedDate, doctorFilter, statusFilter]);

  const searchPatients = async (q: string) => {
    setPatientQuery(q);
    if (q.trim().length < 2) {
      setPatientMatches([]);
      return;
    }
    try {
      const list = await apiRequest<any[]>(`/patients?q=${encodeURIComponent(q.trim())}`);
      setPatientMatches((Array.isArray(list) ? list : []).slice(0, 6));
    } catch {
      setPatientMatches([]);
    }
  };

  const computeEndTime = (startTime: string, dur: number): string => {
    const [hh, mm] = startTime.split(':').map(Number);
    const total = (Number.isNaN(hh) ? 10 : hh) * 60 + (Number.isNaN(mm) ? 0 : mm) + (Number(dur) || 15);
    return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}:00`;
  };

  const noshowByApptId = useMemo(() => {
    const map: Record<string, any> = {};
    (noshowSummary?.predictions || []).forEach((p: any) => {
      if (p.appointment_id) map[p.appointment_id] = p;
    });
    return map;
  }, [noshowSummary]);

  const handleRecalculateNoshow = async () => {
    setRecalculatingNoshow(true);
    try {
      await apiRequest('/no-show/recalculate', { method: 'POST', body: JSON.stringify({}) });
      const fresh = await apiRequest<any>('/no-show/predictions');
      setNoshowSummary(fresh);
      notify('No-show risk scores recalculated across upcoming appointments.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to recalculate no-show risk scores', 'error');
    } finally {
      setRecalculatingNoshow(false);
    }
  };

  const handleQueueExtraReminder = async (appointmentId: string) => {
    setSendingReminderApptId(appointmentId);
    try {
      await apiRequest(`/no-show/${appointmentId}/reminder`, { method: 'POST', body: JSON.stringify({}) });
      notify('Queued extra preventive WhatsApp confirmation reminder.', 'success');
      const fresh = await apiRequest<any>('/no-show/predictions').catch(() => null);
      if (fresh) setNoshowSummary(fresh);
    } catch (err: any) {
      notify(err?.message || 'Unable to schedule extra reminder', 'error');
    } finally {
      setSendingReminderApptId(null);
    }
  };

  const handlePrepareTelemedicine = async (appt: AppointmentRow) => {
    setTeleLaunchingId(appt.id);
    try {
      const sess = await apiRequest<any>('/telemedicine/sessions', {
        method: 'POST',
        body: JSON.stringify({
          appointment_id: appt.id,
          send_whatsapp: true,
          app_base_url: resolvePublicAppOrigin(window.location.origin),
        }),
      });
      const joinUrl = sess?.raw_join_token
        ? buildTelemedicineJoinUrl(sess.raw_join_token, resolvePublicAppOrigin(window.location.origin))
        : '';
      const copied = joinUrl ? await copyTextReliably(joinUrl) : false;
      const delivery = sess?.whatsapp_delivery || null;
      const st = String(delivery?.status || '').toUpperCase();

      if (st === 'SENT') {
        notify(
          `Video room ${sess?.room_code || 'ready'} created, WhatsApp invite sent${copied ? ' & link copied!' : '!'}`,
          'success',
        );
      } else if (st === 'SKIPPED' || st === 'FAILED' || st === 'NO_PHONE') {
        notify(
          `Video room ${sess?.room_code || 'ready'} created. Auto-WhatsApp ${st.toLowerCase()}: ${delivery?.reason || 'share manually below.'}`,
          'warning',
        );
      } else {
        notify(
          `Video room ${sess?.room_code || 'ready'} created${copied ? ' & patient join link copied.' : '.'}`,
          'success',
        );
      }

      if (joinUrl) {
        setTeleShareState({
          appointmentId: appt.id,
          roomCode: sess?.room_code || 'Video Room',
          patientName: sess?.patient_name || appt.patient_name || 'Patient',
          patientPhone: sess?.patient_phone || appt.patient_phone || null,
          doctorName: sess?.doctor_name || appt.doctor_name || null,
          appointmentDate: sess?.appointment_date || appt.appointment_date || null,
          startTime: sess?.start_time || appt.start_time || null,
          joinUrl,
          copiedAutomatically: copied,
          whatsappDelivery: delivery,
        });
      }
      await loadAppointments();
    } catch (err: any) {
      notify(err?.message || 'Unable to prepare telemedicine room', 'error');
    } finally {
      setTeleLaunchingId(null);
    }
  };

  const handleRetryTeleWhatsapp = async (appointmentId: string) => {
    setTeleLaunchingId(appointmentId);
    try {
      const sess = await apiRequest<any>('/telemedicine/sessions', {
        method: 'POST',
        body: JSON.stringify({
          appointment_id: appointmentId,
          send_whatsapp: true,
          app_base_url: resolvePublicAppOrigin(window.location.origin),
        }),
      });
      const joinUrl = sess?.raw_join_token
        ? buildTelemedicineJoinUrl(sess.raw_join_token, resolvePublicAppOrigin(window.location.origin))
        : teleShareState?.joinUrl || '';
      const delivery = sess?.whatsapp_delivery || null;
      const st = String(delivery?.status || '').toUpperCase();
      if (st === 'SENT') {
        notify(`WhatsApp video invite sent for ${sess?.room_code || 'session'}.`, 'success');
      } else {
        notify(
          `Auto-WhatsApp ${st.toLowerCase()}: ${delivery?.reason || 'use Share or Open in WhatsApp below.'}`,
          'warning',
        );
      }
      setTeleShareState((prev) =>
        prev
          ? {
              ...prev,
              joinUrl,
              whatsappDelivery: delivery,
            }
          : prev,
      );
    } catch (err: any) {
      notify(err?.message || 'Unable to resend WhatsApp video invite', 'error');
    } finally {
      setTeleLaunchingId(null);
    }
  };

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) {
      notify('Select a patient before booking an appointment.', 'warning');
      return;
    }
    setIsSaving(true);
    try {
      await apiRequest('/appointments', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: selectedPatient.id,
          doctor_id: bookForm.doctor_id,
          room_id: bookForm.room_id || null,
          appointment_date: bookForm.appointment_date,
          start_time: `${bookForm.start_time}:00`.slice(0, 8),
          end_time: computeEndTime(bookForm.start_time, bookForm.duration_minutes),
          duration_minutes: Number(bookForm.duration_minutes),
          appointment_type: bookForm.appointment_type,
          chief_complaint: bookForm.chief_complaint.trim() || undefined,
        }),
      });
      notify(`Appointment scheduled for ${selectedPatient.full_name}`, 'success');
      setIsBookOpen(false);
      setSelectedPatient(null);
      setPatientQuery('');
      await loadAppointments();
    } catch (err: any) {
      notify(err?.message || 'Booking failed', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget) return;
    setIsSaving(true);
    try {
      await apiRequest(`/appointments/${rescheduleTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          doctor_id: rescheduleForm.doctor_id,
          appointment_date: rescheduleForm.appointment_date,
          start_time: `${rescheduleForm.start_time}:00`.slice(0, 8),
          end_time: computeEndTime(rescheduleForm.start_time, rescheduleForm.duration_minutes),
          duration_minutes: Number(rescheduleForm.duration_minutes),
          status: 'CONFIRMED',
        }),
      });
      notify(`Rescheduled ${rescheduleTarget.patient_name} to ${rescheduleForm.appointment_date} at ${rescheduleForm.start_time}`, 'success');
      setRescheduleTarget(null);
      await loadAppointments();
    } catch (err: any) {
      notify(err?.message || 'Unable to reschedule appointment', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleStatusChange = async (appt: AppointmentRow, nextStatus: string, reason?: string) => {
    try {
      await apiRequest(`/appointments/${appt.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus, reason }),
      });
      notify(`${appt.patient_name} status updated`, 'success');
      await loadAppointments();
    } catch (err: any) {
      notify(err?.message || 'Failed to update status', 'error');
    }
  };

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return appointments;
    return appointments.filter(
      (a) =>
        (a.patient_name || '').toLowerCase().includes(q) ||
        (a.patient_phone || '').toLowerCase().includes(q) ||
        (a.appointment_number || '').toLowerCase().includes(q) ||
        (a.doctor_name || '').toLowerCase().includes(q),
    );
  }, [appointments, searchText]);

  const weekInfo = useMemo(() => getWeekBounds(selectedDate), [selectedDate]);
  const monthInfo = useMemo(() => getMonthGrid(selectedDate), [selectedDate]);

  const columns: DataColumn<AppointmentRow>[] = [
    {
      key: 'time',
      header: 'Date & Time',
      render: (a) => (
        <div>
          <p className="font-mono font-bold text-slate-900">
            {String(a.start_time).slice(0, 5)} – {String(a.end_time).slice(0, 5)}
          </p>
          <p className="text-[11px] text-slate-500 font-mono">{a.appointment_date}</p>
        </div>
      ),
    },
    {
      key: 'patient',
      header: 'Patient',
      render: (a) => (
        <div>
          <p className="font-bold text-slate-900">{a.patient_name}</p>
          <p className="text-[11px] text-slate-500">
            <span className="font-mono">{a.appointment_number}</span> • {a.patient_phone}
          </p>
        </div>
      ),
    },
    {
      key: 'doctor',
      header: 'Doctor',
      render: (a) => <span className="font-medium text-slate-800">{a.doctor_name}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (a) => <StatusBadge status={a.status} domain="appointment" dot />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (a) => {
        const st = a.status.toUpperCase();
        const isClosed = st === 'COMPLETED' || st === 'CANCELLED' || st === 'NO_SHOW';
        return (
          <div className="inline-flex items-center flex-wrap gap-1.5 justify-end">
            {(st === 'BOOKED' || st === 'SCHEDULED') && (
              <Button variant="outline" size="sm" onClick={() => handleStatusChange(a, 'CONFIRMED')}>
                Confirm
              </Button>
            )}
            {(st === 'BOOKED' || st === 'SCHEDULED' || st === 'CONFIRMED') && (
              <Button size="sm" onClick={() => handleStatusChange(a, 'WAITING')}>
                Check In
              </Button>
            )}
            {!isClosed && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setRescheduleTarget(a);
                  setRescheduleForm({
                    appointment_date: a.appointment_date,
                    start_time: String(a.start_time || '10:00').slice(0, 5),
                    duration_minutes: a.duration_minutes || 15,
                    doctor_id: a.doctor_id,
                  });
                }}
              >
                Reschedule
              </Button>
            )}
            {!isClosed && (
              <Button variant="ghost" size="sm" onClick={() => setCancelTarget(a)}>
                Cancel
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Reception', to: '/reception/dashboard' }, { label: 'Appointments' }]}
        title="Appointments & Schedule"
        description="Manage daily, weekly, and monthly clinic schedules, inspect doctor availability, book slots, or reschedule visits."
        secondaryActions={
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Stethoscope className="w-3.5 h-3.5 text-blue-600" />}
            onClick={() => setAvailabilityOpen(true)}
          >
            Doctor Availability
          </Button>
        }
        primaryAction={
          <Button leftIcon={<Plus className="w-4 h-4" />} onClick={() => setIsBookOpen(true)}>
            New Appointment
          </Button>
        }
      />

      <FilterPanel
        rightSlot={
          <Tabs
            activeId={viewMode}
            onChange={setViewMode}
            items={[
              { id: 'daily', label: 'Daily', icon: <Clock className="w-3.5 h-3.5" /> },
              { id: 'weekly', label: 'Weekly', icon: <CalendarDays className="w-3.5 h-3.5" /> },
              { id: 'calendar', label: 'Calendar', icon: <Calendar className="w-3.5 h-3.5" /> },
              { id: 'list', label: 'List', icon: <List className="w-3.5 h-3.5" /> },
            ]}
          />
        }
      >
        <DatePicker value={selectedDate} onChange={setSelectedDate} quickToday />
        <select
          value={doctorFilter}
          onChange={(e) => setDoctorFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800"
        >
          <option value="">All Doctors</option>
          {doctors.map((d) => (
            <option key={d.id} value={d.id}>{d.full_name}</option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800"
        >
          <option value="">All Statuses</option>
          <option value="BOOKED">Scheduled</option>
          <option value="CONFIRMED">Confirmed</option>
          <option value="WAITING">Waiting</option>
          <option value="IN_CONSULTATION">In Consultation</option>
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="NO_SHOW">No Show</option>
        </select>
        <SearchBar value={searchText} onChange={setSearchText} placeholder="Filter patient or ID..." className="w-52" />
        <Button variant="ghost" size="sm" onClick={loadAppointments} leftIcon={<RefreshCw className="w-3.5 h-3.5" />}>
          Refresh
        </Button>
      </FilterPanel>

      <NoShowPredictionsPanel
        summary={noshowSummary}
        recalculating={recalculatingNoshow}
        sendingApptId={sendingReminderApptId}
        onRecalculate={handleRecalculateNoshow}
        onScheduleExtraReminder={handleQueueExtraReminder}
      />

      {error ? (
        <ErrorState message={error} onRetry={loadAppointments} />
      ) : loading && appointments.length === 0 ? (
        <LoadingSkeleton variant="table" rows={6} />
      ) : viewMode === 'daily' ? (
        filtered.length === 0 ? (
          <EmptyState
            icon={<Calendar className="w-5 h-5" />}
            title={`No appointments for ${selectedDate}`}
            description="Create a new booking or check another doctor/date."
            action={<Button onClick={() => setIsBookOpen(true)}>Book Appointment</Button>}
          />
        ) : (
          <div className="space-y-3">
            {filtered.map((a) => {
              const st = a.status.toUpperCase();
              const isClosed = st === 'COMPLETED' || st === 'CANCELLED' || st === 'NO_SHOW';
              return (
                <AppointmentCard
                  key={a.id}
                  appointment={{
                    id: a.id,
                    token_number: a.token_number,
                    patient_name: a.patient_name || 'Patient',
                    patient_phone: a.patient_phone,
                    doctor_name: a.doctor_name,
                    appointment_time: `${String(a.start_time).slice(0, 5)} – ${String(a.end_time).slice(0, 5)}`,
                    visit_reason: a.chief_complaint || a.appointment_type,
                    status: a.status,
                    appointment_type: a.appointment_type,
                    noshow_risk: noshowByApptId[a.id] || null,
                  }}
                  actions={
                    <>
                      {!isClosed && (
                        <Button
                          variant="outline"
                          size="sm"
                          loading={teleLaunchingId === a.id}
                          leftIcon={<Video className="w-3.5 h-3.5 text-indigo-600" />}
                          onClick={() => handlePrepareTelemedicine(a)}
                        >
                          Video Link
                        </Button>
                      )}
                      {(st === 'BOOKED' || st === 'SCHEDULED') && (
                        <Button variant="outline" size="sm" onClick={() => handleStatusChange(a, 'CONFIRMED')}>
                          Confirm
                        </Button>
                      )}
                      {(st === 'BOOKED' || st === 'SCHEDULED' || st === 'CONFIRMED') && (
                        <Button size="sm" onClick={() => handleStatusChange(a, 'WAITING')}>
                          Check In
                        </Button>
                      )}
                      {!isClosed && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setRescheduleTarget(a);
                            setRescheduleForm({
                              appointment_date: a.appointment_date,
                              start_time: String(a.start_time || '10:00').slice(0, 5),
                              duration_minutes: a.duration_minutes || 15,
                              doctor_id: a.doctor_id,
                            });
                          }}
                        >
                          Reschedule
                        </Button>
                      )}
                      {!isClosed && (
                        <Button variant="ghost" size="sm" onClick={() => setCancelTarget(a)}>
                          Cancel
                        </Button>
                      )}
                    </>
                  }
                />
              );
            })}
          </div>
        )
      ) : viewMode === 'weekly' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between bg-white px-4 py-3 rounded-2xl border border-slate-200/80">
            <Button variant="outline" size="sm" leftIcon={<ChevronLeft className="w-3.5 h-3.5" />} onClick={() => setSelectedDate(addDays(selectedDate, -7))}>
              Previous Week
            </Button>
            <span className="text-xs font-bold text-slate-900 font-mono">
              {weekInfo.start} → {weekInfo.end}
            </span>
            <Button variant="outline" size="sm" rightIcon={<ChevronRight className="w-3.5 h-3.5" />} onClick={() => setSelectedDate(addDays(selectedDate, 7))}>
              Next Week
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
            {weekInfo.days.map((dayIso) => {
              const dayItems = filtered.filter((a) => a.appointment_date === dayIso);
              const dt = new Date(`${dayIso}T00:00:00`);
              const isSelected = dayIso === selectedDate;
              return (
                <div
                  key={dayIso}
                  className={`bg-white rounded-2xl border p-3 space-y-2 min-h-[180px] ${
                    isSelected ? 'border-blue-400 ring-1 ring-blue-500/20' : 'border-slate-200/80'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(dayIso);
                      setViewMode('daily');
                    }}
                    className="w-full text-left border-b border-slate-100 pb-2"
                  >
                    <p className="text-[11px] font-bold uppercase text-slate-400">
                      {dt.toLocaleDateString('en-US', { weekday: 'short' })}
                    </p>
                    <p className="text-xs font-extrabold text-slate-900">{dayIso.slice(5)}</p>
                  </button>
                  {dayItems.length === 0 ? (
                    <p className="text-[11px] text-slate-400 py-4 text-center">No visits</p>
                  ) : (
                    <div className="space-y-1.5">
                      {dayItems.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setSelectedDate(dayIso);
                            setViewMode('daily');
                          }}
                          className="w-full text-left p-2 rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-200/70 text-[11px]"
                        >
                          <p className="font-mono font-bold text-blue-700">{String(item.start_time).slice(0, 5)}</p>
                          <p className="font-semibold text-slate-900 truncate">{item.patient_name}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : viewMode === 'calendar' ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              {new Date(`${selectedDate}T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
            </h2>
            <span className="text-xs text-slate-500">Select any day to inspect or schedule appointments</span>
          </div>
          <div className="grid grid-cols-7 gap-2 text-center text-[11px] font-bold uppercase text-slate-400">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d}>{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-2">
            {monthInfo.cells.map((c) => {
              const count = filtered.filter((a) => a.appointment_date === c.iso).length;
              const isSelected = c.iso === selectedDate;
              return (
                <button
                  key={c.iso}
                  type="button"
                  onClick={() => {
                    setSelectedDate(c.iso);
                    setViewMode('daily');
                  }}
                  className={`p-2.5 rounded-xl border text-left min-h-[72px] transition-colors flex flex-col justify-between ${
                    isSelected
                      ? 'bg-blue-50 border-blue-500 text-blue-900'
                      : c.inMonth
                      ? 'bg-white border-slate-200 hover:border-blue-300'
                      : 'bg-slate-50 border-slate-100 text-slate-400'
                  }`}
                >
                  <span className="text-xs font-bold">{Number(c.iso.slice(8))}</span>
                  {count > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-bold w-max">
                      {count} visit{count > 1 ? 's' : ''}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <DataTable
          columns={columns}
          rows={filtered}
          rowKey={(r) => r.id}
          loading={loading}
          error={error}
          onRetry={loadAppointments}
          emptyTitle="No scheduled appointments found"
          emptyDescription="Book an appointment or widen the selected date/doctor filters."
        />
      )}

      {/* New Appointment Modal */}
      <Modal
        isOpen={isBookOpen}
        onClose={() => setIsBookOpen(false)}
        title="Schedule Appointment"
        subtitle="Uses atomic slot conflict verification to prevent double booking."
        footer={
          <>
            <Button variant="outline" onClick={() => setIsBookOpen(false)}>Cancel</Button>
            <Button type="submit" form="book-appt-form" loading={isSaving}>
              Confirm Booking
            </Button>
          </>
        }
      >
        <form id="book-appt-form" onSubmit={handleBook} className="space-y-4">
          <FormField label="Search & Select Patient" required>
            {selectedPatient ? (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-slate-900">{selectedPatient.full_name}</p>
                  <p className="text-slate-600 font-mono">{selectedPatient.patient_id} • {selectedPatient.phone}</p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setSelectedPatient(null)}>Change</Button>
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  type="text"
                  value={patientQuery}
                  onChange={(e) => searchPatients(e.target.value)}
                  placeholder="Type mobile number or patient name..."
                  className={INPUT_CONTROL_CLASS}
                />
                {patientMatches.length > 0 && (
                  <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-40 overflow-y-auto">
                    {patientMatches.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedPatient(m);
                          setPatientMatches([]);
                        }}
                        className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50 flex items-center justify-between"
                      >
                        <span className="font-bold text-slate-900">{m.full_name}</span>
                        <span className="font-mono text-slate-500">{m.phone}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Doctor" required>
              <select
                required
                value={bookForm.doctor_id}
                onChange={(e) => setBookForm((p) => ({ ...p, doctor_id: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
              </select>
            </FormField>
            <FormField label="Consultation Room">
              <select
                value={bookForm.room_id}
                onChange={(e) => setBookForm((p) => ({ ...p, room_id: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="">Auto-assign</option>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="Date" required>
              <input
                type="date"
                required
                value={bookForm.appointment_date}
                onChange={(e) => setBookForm((p) => ({ ...p, appointment_date: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Start Time" required>
              <input
                type="time"
                required
                value={bookForm.start_time}
                onChange={(e) => setBookForm((p) => ({ ...p, start_time: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Duration (min)">
              <input
                type="number"
                min={5}
                max={120}
                value={bookForm.duration_minutes}
                onChange={(e) => setBookForm((p) => ({ ...p, duration_minutes: Number(e.target.value) }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Visit Type">
              <select
                value={bookForm.appointment_type}
                onChange={(e) => setBookForm((p) => ({ ...p, appointment_type: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="NEW_CONSULTATION">New Consultation</option>
                <option value="FOLLOW_UP">Follow-up Review</option>
                <option value="PROCEDURE">Procedure Session</option>
                <option value="TELEMEDICINE">Telemedicine (Video Consult)</option>
              </select>
            </FormField>
            <FormField label="Visit Reason">
              <input
                type="text"
                value={bookForm.chief_complaint}
                onChange={(e) => setBookForm((p) => ({ ...p, chief_complaint: e.target.value }))}
                placeholder="Optional note..."
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
        </form>
      </Modal>

      {/* Reschedule Modal */}
      <Modal
        isOpen={Boolean(rescheduleTarget)}
        onClose={() => setRescheduleTarget(null)}
        title="Reschedule Appointment"
        subtitle={rescheduleTarget ? `${rescheduleTarget.patient_name} (${rescheduleTarget.appointment_number})` : ''}
        footer={
          <>
            <Button variant="outline" onClick={() => setRescheduleTarget(null)}>Cancel</Button>
            <Button type="submit" form="reschedule-form" loading={isSaving}>Save New Slot</Button>
          </>
        }
      >
        <form id="reschedule-form" onSubmit={handleReschedule} className="space-y-4">
          <FormField label="Doctor" required>
            <select
              value={rescheduleForm.doctor_id}
              onChange={(e) => setRescheduleForm((p) => ({ ...p, doctor_id: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
            </select>
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="New Date" required>
              <input
                type="date"
                required
                value={rescheduleForm.appointment_date}
                onChange={(e) => setRescheduleForm((p) => ({ ...p, appointment_date: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="New Start Time" required>
              <input
                type="time"
                required
                value={rescheduleForm.start_time}
                onChange={(e) => setRescheduleForm((p) => ({ ...p, start_time: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Duration (min)">
              <input
                type="number"
                min={5}
                max={120}
                value={rescheduleForm.duration_minutes}
                onChange={(e) => setRescheduleForm((p) => ({ ...p, duration_minutes: Number(e.target.value) }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
        </form>
      </Modal>

      {/* Doctor Availability Drawer */}
      <Drawer
        isOpen={availabilityOpen}
        onClose={() => setAvailabilityOpen(false)}
        title="Doctor Availability & Holidays"
        subtitle="Configured consultation hours and clinic holidays"
      >
        <div className="space-y-5">
          <div className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Active Doctors</h3>
            {doctors.map((d) => (
              <div key={d.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <p className="text-sm font-bold text-slate-900">{d.full_name}</p>
                <p className="text-xs text-slate-500">{d.specialization} • Fee ₹{d.consultation_fee}</p>
              </div>
            ))}
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Weekly Schedules</h3>
            {schedulesData.schedules.length === 0 ? (
              <p className="text-xs text-slate-500">Using clinic working hours configured in Settings.</p>
            ) : (
              schedulesData.schedules.map((s) => (
                <div key={s.id} className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-slate-900">{s.doctor_name}</p>
                    <p className="text-slate-500">{s.day_of_week}</p>
                  </div>
                  <span className="font-mono font-semibold text-blue-700">
                    {String(s.start_time).slice(0, 5)} – {String(s.end_time).slice(0, 5)}
                  </span>
                </div>
              ))
            )}
          </div>

          {schedulesData.holidays.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Upcoming Holidays</h3>
              {schedulesData.holidays.map((h) => (
                <div key={h.id} className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs flex justify-between">
                  <span className="font-bold text-amber-900">{h.holiday_name || h.reason || 'Clinic Holiday'}</span>
                  <span className="font-mono text-amber-800">{h.holiday_date}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Drawer>

      <ConfirmationDialog
        isOpen={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title="Cancel Appointment?"
        message={cancelTarget ? `Cancel appointment ${cancelTarget.appointment_number} for ${cancelTarget.patient_name}?` : ''}
        confirmLabel="Cancel Appointment"
        tone="danger"
        onConfirm={async () => {
          if (!cancelTarget) return;
          const t = cancelTarget;
          setCancelTarget(null);
          await handleStatusChange(t, 'CANCELLED', 'Cancelled at reception desk');
        }}
      />

      <ShareTelemedicineLinkModal
        shareState={teleShareState}
        onClose={() => setTeleShareState(null)}
        onRetryAutoWhatsApp={handleRetryTeleWhatsapp}
        retryingAutoWhatsApp={Boolean(teleShareState && teleLaunchingId === teleShareState.appointmentId)}
      />
    </div>
  );
};
