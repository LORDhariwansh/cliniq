import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Clock,
  UserPlus,
  Calendar,
  CheckCircle2,
  AlertCircle,
  Phone,
  Search,
  Stethoscope,
  Receipt,
  X,
  RefreshCw
} from 'lucide-react';
import { apiRequest, getLocalTodayIso } from '../../lib/api';

interface QueueItem {
  id: string;
  patient_id: string;
  patient_code: string;
  patient_name: string;
  patient_phone: string;
  token_number: number;
  doctor_name: string;
  visit_type: string;
  status: string;
  appointment_time: string;
  waiting_minutes: number;
  chief_complaint?: string;
}

const BOOKED_STATUSES = ['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'SCHEDULED'];
const WAITING_STATUSES = ['WAITING', 'ARRIVED'];

const computeWaitMinutes = (startTime?: string | null): number => {
  if (!startTime) return 0;
  const parts = startTime.split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return 0;
  const now = new Date();
  const target = new Date();
  target.setHours(parts[0], parts[1], 0, 0);
  const diff = Math.floor((now.getTime() - target.getTime()) / 60000);
  return diff > 0 ? diff : 0;
};

const formatTime12 = (rawTime?: string | null): string => {
  if (!rawTime) return 'Walk-in';
  const parts = rawTime.split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return rawTime;
  const h = parts[0];
  const m = parts[1];
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
};

export const ReceptionDashboard: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'BOOKED' | 'WAITING' | 'WITH_DOCTOR' | 'DONE'>('ALL');
  const [stats, setStats] = useState({
    waiting: 0,
    withDoctor: 0,
    completed: 0,
    totalToday: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmittingWalkIn, setIsSubmittingWalkIn] = useState(false);
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    full_name: '',
    phone: '',
    gender: 'Female',
    age: 28,
    visit_type: 'NEW_CONSULTATION',
    chief_complaint: 'Skin rash & itching',
    immediate_checkin: true,
  });

  useEffect(() => {
    if (location.pathname === '/reception/register' || location.search.includes('register=1')) {
      setIsRegisterOpen(true);
    }
  }, [location.pathname, location.search]);

  const loadDashboardData = async () => {
    try {
      setIsLoading(true);
      setActionError(null);
      const data = await apiRequest<any[]>('/appointments/queue');
      const rawList = Array.isArray(data) ? data : [];
      const items: QueueItem[] = rawList.map((q: any, idx: number) => ({
        id: q.id,
        patient_id: q.patient_id,
        patient_code: q.patient_code || '',
        patient_name: q.patient_name || `Patient #${idx + 1}`,
        patient_phone: q.patient_phone || '',
        token_number: q.token_number || idx + 1,
        doctor_name: q.doctor_name || 'Dr. Sarah Jenkins',
        visit_type: q.appointment_type || q.visit_type || 'Consultation',
        status: (q.status || 'BOOKED').toUpperCase(),
        appointment_time: formatTime12(q.start_time),
        waiting_minutes: WAITING_STATUSES.includes((q.status || '').toUpperCase())
          ? computeWaitMinutes(q.start_time)
          : 0,
        chief_complaint: q.chief_complaint || '',
      }));
      setQueue(items);

      const waitingCount = items.filter((i) => WAITING_STATUSES.includes(i.status)).length;
      const withDocCount = items.filter((i) => i.status === 'IN_CONSULTATION').length;
      const completedCount = items.filter((i) => i.status === 'COMPLETED').length;

      setStats({
        waiting: waitingCount,
        withDoctor: withDocCount,
        completed: completedCount,
        totalToday: items.length,
      });
    } catch (err: any) {
      setActionError(err?.message || 'Unable to load today\'s patient queue from database.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadDashboardData();
    const timer = setInterval(loadDashboardData, 15000);
    const handleSync = (e: Event) => {
      const tbl = (e as CustomEvent)?.detail?.table;
      if (!tbl || tbl === '*' || tbl === 'appointments' || tbl === 'patients') {
        loadDashboardData();
      }
    };
    window.addEventListener('cliniq:realtime-sync', handleSync);
    window.addEventListener('cliniq:reconnected', loadDashboardData);
    return () => {
      clearInterval(timer);
      window.removeEventListener('cliniq:realtime-sync', handleSync);
      window.removeEventListener('cliniq:reconnected', loadDashboardData);
    };
  }, []);

  const handleUpdateStatus = async (appointmentId: string, newStatus: string, label?: string) => {
    setActionError(null);
    try {
      await apiRequest(`/appointments/${appointmentId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus }),
      });
      if (label) {
        setActionNotice(label);
        setTimeout(() => setActionNotice(null), 3500);
      }
      await loadDashboardData();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to update appointment status');
    }
  };

  const closeRegisterModal = () => {
    setIsRegisterOpen(false);
    if (location.pathname === '/reception/register') {
      navigate('/reception/dashboard');
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingWalkIn) return;
    setActionError(null);
    setActionNotice(null);
    setIsSubmittingWalkIn(true);

    try {
      const cleanPhone = formData.phone.trim();
      const dupRes = await apiRequest<{ is_duplicate: boolean; matches: any[] }>(
        `/patients/check-duplicates?phone=${encodeURIComponent(cleanPhone)}`
      ).catch(() => ({ is_duplicate: false, matches: [] }));

      let patient = dupRes.is_duplicate && dupRes.matches?.length ? dupRes.matches[0] : null;
      let reusedExisting = Boolean(patient);

      if (!patient) {
        const nameParts = formData.full_name.trim().split(/\s+/).filter(Boolean);
        const first_name = nameParts[0] || 'Patient';
        const last_name = nameParts.slice(1).join(' ') || '-';

        patient = await apiRequest<any>('/patients', {
          method: 'POST',
          body: JSON.stringify({
            first_name,
            last_name,
            phone: cleanPhone,
            gender: formData.gender,
            age: Number(formData.age) || undefined,
            referral_source: 'Walk-in',
          }),
        });
      }

      if (formData.immediate_checkin && patient?.id) {
        const doctors = await apiRequest<any[]>('/clinic/doctors');
        const activeDoctor = (doctors || []).find((d) => d.is_active) || doctors?.[0];
        if (!activeDoctor?.id) {
          throw new Error('No active doctor configured for walk-in check-in');
        }

        const now = new Date();
        // Offset walk-ins slightly if multiple check-ins occur in the same minute
        const offsetMins = queue.length % 5;
        const slotStart = new Date(now.getTime() + offsetMins * 60000);
        const pad = (n: number) => String(n).padStart(2, '0');
        const appointment_date = getLocalTodayIso();
        const start_time = `${pad(slotStart.getHours())}:${pad(slotStart.getMinutes())}:00`;
        const endDate = new Date(slotStart.getTime() + 15 * 60000);
        const end_time = `${pad(endDate.getHours())}:${pad(endDate.getMinutes())}:00`;

        const appt = await apiRequest<any>('/appointments', {
          method: 'POST',
          body: JSON.stringify({
            patient_id: patient.id,
            doctor_id: activeDoctor.id,
            appointment_date,
            start_time,
            end_time,
            duration_minutes: 15,
            appointment_type: formData.visit_type,
            source: 'FRONT_DESK',
            chief_complaint: formData.chief_complaint,
            is_override: true,
            override_reason: 'Walk-in front desk check-in',
          }),
        });

        if (appt?.id) {
          await apiRequest(`/appointments/${appt.id}/status`, {
            method: 'PUT',
            body: JSON.stringify({ status: 'WAITING' }),
          });
        }
      }

      setActionNotice(
        reusedExisting
          ? `Matched existing patient "${patient.full_name}" (${patient.patient_id}) & checked into Waiting Lounge!`
          : `Registered "${patient.full_name}" (${patient.patient_id}) & added to Waiting Lounge!`
      );
      setTimeout(() => setActionNotice(null), 5000);

      closeRegisterModal();
      setFormData({
        full_name: '',
        phone: '',
        gender: 'Female',
        age: 28,
        visit_type: 'NEW_CONSULTATION',
        chief_complaint: 'Skin rash & itching',
        immediate_checkin: true,
      });
      await loadDashboardData();
    } catch (err: any) {
      setActionError(err?.message || 'Error registering walk-in patient');
    } finally {
      setIsSubmittingWalkIn(false);
    }
  };

  const filteredQueue = queue.filter((item) => {
    if (statusFilter === 'BOOKED') return BOOKED_STATUSES.includes(item.status);
    if (statusFilter === 'WAITING') return WAITING_STATUSES.includes(item.status);
    if (statusFilter === 'WITH_DOCTOR') return item.status === 'IN_CONSULTATION';
    if (statusFilter === 'DONE') return item.status === 'COMPLETED';
    return true;
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {actionNotice && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center justify-between gap-2 animate-fadeIn">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>{actionNotice}</span>
          </div>
          <button type="button" onClick={() => setActionNotice(null)} className="text-emerald-600 hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {actionError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
            <span>{actionError}</span>
          </div>
          <button type="button" onClick={() => setActionError(null)} className="text-rose-500 hover:text-rose-700 underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Top Banner & Quick Action Buttons */}
      <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-extrabold text-[#20243A]">Front Desk Station</h1>
            <p className="text-sm font-medium text-slate-500">
              Manage live clinic check-ins, queue flow, and patient registrations.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex h-3 w-3 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-green-500"></span>
            </span>
            <span className="text-xs font-bold text-slate-700">Live Station Active</span>
          </div>
        </div>

        {/* 4 Large Touch-Friendly Reception Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            onClick={() => setIsRegisterOpen(true)}
            className="p-4 rounded-2xl bg-gradient-to-r from-[#4776E6] to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white flex items-center gap-3.5 shadow-md shadow-blue-500/20 transition-all transform active:scale-[0.99] text-left"
          >
            <div className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
              <UserPlus className="w-6 h-6 text-white" />
            </div>
            <div>
              <p className="text-base font-extrabold leading-tight">+ New Walk-In</p>
              <p className="text-xs text-blue-100 font-medium mt-0.5">Quick Register &amp; Check-in</p>
            </div>
          </button>

          <button
            onClick={() => navigate('/reception/appointments?action=book')}
            className="p-4 rounded-2xl bg-gradient-to-r from-[#0F9D91] to-teal-600 hover:from-teal-600 hover:to-teal-700 text-white flex items-center gap-3.5 shadow-md shadow-teal-500/20 transition-all transform active:scale-[0.99] text-left"
          >
            <div className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
              <Calendar className="w-6 h-6 text-white" />
            </div>
            <div>
              <p className="text-base font-extrabold leading-tight">Book Appointment</p>
              <p className="text-xs text-teal-100 font-medium mt-0.5">Schedule Future Visit</p>
            </div>
          </button>

          <button
            onClick={() => navigate('/reception/billing')}
            className="p-4 rounded-2xl bg-gradient-to-r from-[#20B26B] to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white flex items-center gap-3.5 shadow-md shadow-green-500/20 transition-all transform active:scale-[0.99] text-left"
          >
            <div className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
              <Receipt className="w-6 h-6 text-white" />
            </div>
            <div>
              <p className="text-base font-extrabold leading-tight">Front Billing</p>
              <p className="text-xs text-emerald-100 font-medium mt-0.5">Consultation &amp; Receipt</p>
            </div>
          </button>

          <button
            onClick={() => navigate('/reception/patients')}
            className="p-4 rounded-2xl bg-gradient-to-r from-[#8B5CF6] to-purple-600 hover:from-purple-600 hover:to-purple-700 text-white flex items-center gap-3.5 shadow-md shadow-purple-500/20 transition-all transform active:scale-[0.99] text-left"
          >
            <div className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
              <Search className="w-6 h-6 text-white" />
            </div>
            <div>
              <p className="text-base font-extrabold leading-tight">Search Directory</p>
              <p className="text-xs text-purple-100 font-medium mt-0.5">Find by Mobile / MRN</p>
            </div>
          </button>
        </div>
      </div>

      {/* 4 Live Queue Counter KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          onClick={() => setStatusFilter('WAITING')}
          className="cursor-pointer p-5 rounded-2xl bg-white border border-[#E8ECF4] shadow-xs flex items-center justify-between hover:border-orange-300 transition-colors"
        >
          <div>
            <p className="text-xs font-bold text-orange-600 uppercase tracking-wider">In Waiting Lounge</p>
            <p className="text-3xl font-extrabold text-[#20243A] mt-1">{stats.waiting}</p>
            <p className="text-[11px] text-slate-500 mt-1 font-medium">Ready for doctor</p>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center flex-shrink-0">
            <Clock className="w-6 h-6" />
          </div>
        </div>

        <div
          onClick={() => setStatusFilter('WITH_DOCTOR')}
          className="cursor-pointer p-5 rounded-2xl bg-white border border-[#E8ECF4] shadow-xs flex items-center justify-between hover:border-purple-300 transition-colors"
        >
          <div>
            <p className="text-xs font-bold text-purple-600 uppercase tracking-wider">With Doctor</p>
            <p className="text-3xl font-extrabold text-[#20243A] mt-1">{stats.withDoctor}</p>
            <p className="text-[11px] text-slate-500 mt-1 font-medium">Suite 1 In Progress</p>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-purple-100 text-purple-600 flex items-center justify-center flex-shrink-0">
            <Stethoscope className="w-6 h-6" />
          </div>
        </div>

        <div
          onClick={() => setStatusFilter('DONE')}
          className="cursor-pointer p-5 rounded-2xl bg-white border border-[#E8ECF4] shadow-xs flex items-center justify-between hover:border-green-300 transition-colors"
        >
          <div>
            <p className="text-xs font-bold text-green-600 uppercase tracking-wider">Completed Today</p>
            <p className="text-3xl font-extrabold text-[#20243A] mt-1">{stats.completed}</p>
            <p className="text-[11px] text-slate-500 mt-1 font-medium">Prescriptions signed</p>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-green-100 text-green-600 flex items-center justify-center flex-shrink-0">
            <CheckCircle2 className="w-6 h-6" />
          </div>
        </div>

        <div
          onClick={() => setStatusFilter('ALL')}
          className="cursor-pointer p-5 rounded-2xl bg-white border border-[#E8ECF4] shadow-xs flex items-center justify-between hover:border-blue-300 transition-colors"
        >
          <div>
            <p className="text-xs font-bold text-blue-600 uppercase tracking-wider">Total Scheduled</p>
            <p className="text-3xl font-extrabold text-[#20243A] mt-1">{stats.totalToday}</p>
            <p className="text-[11px] text-slate-500 mt-1 font-medium">Today&apos;s appointments</p>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center flex-shrink-0">
            <Calendar className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Live Patient Queue List with 1-Click Status Controls */}
      <div className="bg-white rounded-3xl border border-[#E8ECF4] shadow-xs overflow-hidden">
        <div className="p-6 border-b border-[#E8ECF4] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#20243A]">Live Patient Queue ({filteredQueue.length})</h2>
            <p className="text-xs text-slate-500">Click an action button to transition patient flow directly to the Doctor Suite.</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {([
              { id: 'ALL', label: 'All' },
              { id: 'BOOKED', label: 'Booked' },
              { id: 'WAITING', label: 'Waiting' },
              { id: 'WITH_DOCTOR', label: 'With Doctor' },
              { id: 'DONE', label: 'Done' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
            <button
              onClick={loadDashboardData}
              className="px-3.5 py-1.5 text-xs font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-xl transition-colors flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          {filteredQueue.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-bold text-slate-500">No patients matching this filter in today&apos;s queue.</p>
              <p className="text-xs text-slate-400">
                Click &quot;+ New Walk-In&quot; or &quot;Book Appointment&quot; above to add a patient to today&apos;s live queue.
              </p>
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F7F8FC] text-slate-500 font-semibold text-xs border-b border-[#E8ECF4]">
                <tr>
                  <th className="py-3 px-5">Token #</th>
                  <th className="py-3 px-5">Patient Details</th>
                  <th className="py-3 px-5">Visit Type</th>
                  <th className="py-3 px-5">Time / Wait</th>
                  <th className="py-3 px-5">Current Status</th>
                  <th className="py-3 px-5 text-right">Quick 1-Click Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8ECF4]">
                {filteredQueue.map((item) => {
                  const isWaiting = WAITING_STATUSES.includes(item.status);
                  const isWithDoctor = item.status === 'IN_CONSULTATION';
                  const isDone = item.status === 'COMPLETED';
                  const isNoShow = item.status === 'NO_SHOW';
                  const isBooked = BOOKED_STATUSES.includes(item.status);

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-4 px-5">
                        <span className="w-9 h-9 rounded-xl bg-slate-100 text-[#20243A] font-extrabold text-base flex items-center justify-center">
                          #{item.token_number}
                        </span>
                      </td>

                      <td className="py-4 px-5">
                        <p className="font-bold text-[#20243A] text-base">
                          {item.patient_name}{' '}
                          {item.patient_code && (
                            <span className="text-[11px] font-mono font-bold text-slate-400">({item.patient_code})</span>
                          )}
                        </p>
                        <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3" />
                          {item.patient_phone}
                          {item.chief_complaint ? ` • ${item.chief_complaint}` : ''}
                        </p>
                      </td>

                      <td className="py-4 px-5">
                        <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 text-slate-700">
                          {item.visit_type.replace(/_/g, ' ')}
                        </span>
                      </td>

                      <td className="py-4 px-5">
                        <p className="font-semibold text-slate-700">{item.appointment_time}</p>
                        {isWaiting && (
                          <p className="text-xs text-orange-600 font-bold mt-0.5">
                            Waiting {item.waiting_minutes} mins
                          </p>
                        )}
                      </td>

                      <td className="py-4 px-5">
                        {isBooked && (
                          <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-blue-100 text-blue-700">
                            Booked
                          </span>
                        )}
                        {isWaiting && (
                          <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-orange-100 text-orange-700">
                            Waiting in Lounge
                          </span>
                        )}
                        {isWithDoctor && (
                          <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-purple-100 text-purple-700">
                            With Doctor
                          </span>
                        )}
                        {isDone && (
                          <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-green-100 text-green-700">
                            Completed
                          </span>
                        )}
                        {isNoShow && (
                          <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-rose-100 text-rose-700">
                            No-Show
                          </span>
                        )}
                      </td>

                      <td className="py-4 px-5 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {isBooked && (
                            <>
                              <button
                                onClick={() =>
                                  handleUpdateStatus(item.id, 'WAITING', `${item.patient_name} marked Arrived in Waiting Lounge`)
                                }
                                className="px-3.5 py-2 bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs rounded-xl shadow-xs transition-all"
                              >
                                Mark Arrived
                              </button>
                              <button
                                onClick={() =>
                                  handleUpdateStatus(item.id, 'NO_SHOW', `${item.patient_name} marked No-Show`)
                                }
                                className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs rounded-xl transition-all"
                              >
                                No-Show
                              </button>
                            </>
                          )}
                          {isWaiting && (
                            <>
                              <button
                                onClick={() =>
                                  handleUpdateStatus(item.id, 'IN_CONSULTATION', `${item.patient_name} sent to Dr. Consultation Suite`)
                                }
                                className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all"
                              >
                                Send to Doctor →
                              </button>
                              <button
                                onClick={() =>
                                  handleUpdateStatus(item.id, 'NO_SHOW', `${item.patient_name} marked No-Show`)
                                }
                                className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs rounded-xl transition-all"
                              >
                                No-Show
                              </button>
                            </>
                          )}
                          {isWithDoctor && (
                            <>
                              <button
                                onClick={() =>
                                  handleUpdateStatus(item.id, 'COMPLETED', `Marked ${item.patient_name}'s visit Done`)
                                }
                                className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all"
                              >
                                Mark Done ✓
                              </button>
                              <button
                                onClick={() => navigate(`/reception/billing?patient=${item.patient_id}`)}
                                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-all"
                              >
                                Billing
                              </button>
                            </>
                          )}
                          {isDone && (
                            <button
                              onClick={() => navigate(`/reception/billing?patient=${item.patient_id}`)}
                              className="px-4 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold text-xs rounded-xl transition-all"
                            >
                              Collect Bill / Receipt
                            </button>
                          )}
                          {isNoShow && (
                            <button
                              onClick={() =>
                                handleUpdateStatus(item.id, 'WAITING', `Restored ${item.patient_name} to Waiting Lounge`)
                              }
                              className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs rounded-xl transition-all"
                            >
                              Re-Check In
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Quick Walk-In Registration Modal */}
      {isRegisterOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-8 border border-[#E8ECF4] shadow-2xl relative">
            <button
              onClick={closeRegisterModal}
              className="absolute top-6 right-6 p-2 rounded-xl text-slate-400 hover:bg-slate-100 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="mb-6">
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-800">
                Front-Desk Express
              </span>
              <h3 className="text-xl font-bold text-[#20243A] mt-2">Register Walk-In Patient</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Automatically checks mobile duplicates, assigns token, and places patient in waiting queue.
              </p>
            </div>

            <form onSubmit={handleRegisterSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Full Patient Name *</label>
                <input
                  type="text"
                  required
                  value={formData.full_name}
                  onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                  placeholder="e.g. Meera Desai"
                  className="w-full px-4 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-semibold focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Mobile Number *</label>
                  <input
                    type="tel"
                    required
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="+91 98..."
                    className="w-full px-4 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-semibold focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Age &amp; Gender</label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={1}
                      max={115}
                      value={formData.age}
                      onChange={(e) => setFormData({ ...formData, age: Number(e.target.value) })}
                      className="w-20 px-3 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-semibold focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                    <select
                      value={formData.gender}
                      onChange={(e) => setFormData({ ...formData, gender: e.target.value })}
                      className="flex-1 px-3 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-semibold focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    >
                      <option>Female</option>
                      <option>Male</option>
                      <option>Other</option>
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Visit Type</label>
                <select
                  value={formData.visit_type}
                  onChange={(e) => setFormData({ ...formData, visit_type: e.target.value })}
                  className="w-full px-4 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-semibold focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                >
                  <option value="NEW_CONSULTATION">New Consultation (₹600)</option>
                  <option value="FOLLOW_UP">Follow-Up Visit (₹400)</option>
                  <option value="PROCEDURE">Procedure Session</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Chief Complaint</label>
                <input
                  type="text"
                  value={formData.chief_complaint}
                  onChange={(e) => setFormData({ ...formData, chief_complaint: e.target.value })}
                  placeholder="e.g. Skin pigmentation / Acne breakout"
                  className="w-full px-4 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-semibold focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div className="pt-2">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formData.immediate_checkin}
                    onChange={(e) => setFormData({ ...formData, immediate_checkin: e.target.checked })}
                    className="w-4 h-4 text-blue-600 rounded border-slate-300"
                  />
                  <span className="text-xs font-bold text-slate-700">Check in to Live Waiting Lounge immediately</span>
                </label>
              </div>

              <div className="pt-4 flex gap-3">
                <button
                  type="button"
                  onClick={closeRegisterModal}
                  className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-sm transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingWalkIn}
                  className="flex-1 py-3 bg-gradient-to-r from-blue-600 to-teal-600 text-white font-bold rounded-xl text-sm shadow-md shadow-blue-500/25 hover:opacity-95 transition-all disabled:opacity-50"
                >
                  {isSubmittingWalkIn ? 'Saving...' : 'Confirm & Check In'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
