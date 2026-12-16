import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Stethoscope,
  AlertCircle,
  ArrowRight,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  Clock
} from 'lucide-react';
import { apiRequest, getLocalTodayIso } from '../../lib/api';

interface PatientQueueItem {
  id: string;
  patient_id: string;
  patient_code: string;
  patient_name: string;
  patient_phone: string;
  token_number: number;
  visit_type: string;
  status: string;
  time: string;
  complaint: string;
  age_gender: string;
  waiting_minutes: number;
}

const computeWaitingMinutes = (startTime?: string | null): number => {
  if (!startTime) return 0;
  const parts = startTime.split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return 0;
  const now = new Date();
  const slot = new Date();
  slot.setHours(parts[0], parts[1], 0, 0);
  const diff = Math.floor((now.getTime() - slot.getTime()) / 60000);
  return diff > 0 ? diff : 0;
};

const formatDisplayTime = (rawTime?: string | null): string => {
  if (!rawTime) return 'Walk-in';
  const [hStr, mStr] = rawTime.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return rawTime;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
};

export const DoctorHome: React.FC = () => {
  const navigate = useNavigate();
  const [waitingPatients, setWaitingPatients] = useState<PatientQueueItem[]>([]);
  const [currentPatient, setCurrentPatient] = useState<PatientQueueItem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stats, setStats] = useState({
    seenToday: 0,
    waitingNow: 0,
    scheduledTotal: 0,
    prescriptionsSigned: 0,
  });

  const fetchQueue = async () => {
    try {
      setErrorMsg(null);
      const todayIso = getLocalTodayIso();
      const [queueRes, dashRes, rxRes] = await Promise.all([
        apiRequest<any[]>('/appointments/queue'),
        apiRequest<any>('/dashboard/stats').catch(() => null),
        apiRequest<any[]>(`/prescriptions?rx_date=${todayIso}`).catch(() => []),
      ]);

      const rawItems = Array.isArray(queueRes) ? queueRes : [];
      const activeItems: PatientQueueItem[] = rawItems
        .filter((i: any) => !['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(i.status))
        .map((q: any, idx: number) => {
          const ageTxt = q.patient_age ? `${q.patient_age} Y` : 'Adult';
          const genderTxt = q.patient_gender || 'Patient';
          return {
            id: q.id,
            patient_id: q.patient_id,
            patient_code: q.patient_code || '',
            patient_name: q.patient_name || `Patient #${idx + 1}`,
            patient_phone: q.patient_phone || '',
            token_number: q.token_number || idx + 1,
            visit_type: q.appointment_type || 'Consultation',
            status: q.status,
            time: formatDisplayTime(q.start_time),
            complaint: q.chief_complaint || 'Dermatology consultation',
            age_gender: `${ageTxt} / ${genderTxt}`,
            waiting_minutes: ['WAITING', 'ARRIVED'].includes(q.status) ? computeWaitingMinutes(q.start_time) : 0,
          };
        });

      // Prioritize: IN_CONSULTATION -> WAITING/ARRIVED -> BOOKED/CONFIRMED
      const inConsult = activeItems.filter((a) => a.status === 'IN_CONSULTATION');
      const waitingLounge = activeItems.filter((a) => ['WAITING', 'ARRIVED'].includes(a.status));
      const upcomingBooked = activeItems.filter((a) => !['IN_CONSULTATION', 'WAITING', 'ARRIVED'].includes(a.status));

      const ordered = [...inConsult, ...waitingLounge, ...upcomingBooked];
      setCurrentPatient(ordered[0] || null);
      setWaitingPatients(ordered.slice(1));

      const completedCount = rawItems.filter((i: any) => i.status === 'COMPLETED').length;
      setStats({
        seenToday: dashRes?.completed_consultations ?? completedCount,
        waitingNow: waitingLounge.length,
        scheduledTotal: rawItems.length,
        prescriptionsSigned: Array.isArray(rxRes) ? rxRes.length : completedCount,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load doctor queue from database');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchQueue();
    const timer = setInterval(fetchQueue, 15000);
    const handleSync = (e: Event) => {
      const tbl = (e as CustomEvent)?.detail?.table;
      if (!tbl || tbl === '*' || tbl === 'appointments' || tbl === 'prescriptions' || tbl === 'patients') {
        fetchQueue();
      }
    };
    window.addEventListener('cliniq:realtime-sync', handleSync);
    window.addEventListener('cliniq:reconnected', fetchQueue);
    return () => {
      clearInterval(timer);
      window.removeEventListener('cliniq:realtime-sync', handleSync);
      window.removeEventListener('cliniq:reconnected', fetchQueue);
    };
  }, []);

  const handleStartConsultation = async (item: PatientQueueItem) => {
    try {
      if (item.status !== 'IN_CONSULTATION') {
        await apiRequest(`/appointments/${item.id}/status`, {
          method: 'PUT',
          body: JSON.stringify({ status: 'IN_CONSULTATION' }),
        });
      }
    } catch {
      // Navigation still opens active consultation screen
    }
    navigate(`/doctor/consultation?patient=${item.patient_id}&appt=${item.id}`);
  };

  const getStatusBadge = (status: string) => {
    if (status === 'IN_CONSULTATION') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-800">
          In Consultation Suite
        </span>
      );
    }
    if (['WAITING', 'ARRIVED'].includes(status)) {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-orange-100 text-orange-800">
          Waiting in Lounge
        </span>
      );
    }
    return (
      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800">
        Booked
      </span>
    );
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={fetchQueue} className="underline">Retry</button>
        </div>
      )}

      {/* Doctor Header Banner */}
      <div className="bg-white p-6 sm:p-8 rounded-3xl border border-[#E8ECF4] shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-xs font-bold mb-3">
            <Sparkles className="w-3.5 h-3.5 text-teal-600" />
            <span>Consultation Suite #1 • CLINIQ Clinical Suite</span>
          </div>
          <h1 className="text-3xl font-extrabold text-[#20243A] tracking-tight">
            Good morning, Dr. Sarah Jenkins
          </h1>
          <p className="text-sm font-medium text-slate-500 mt-1">
            You have <span className="text-teal-700 font-bold">{stats.waitingNow} waiting</span> in lounge and{' '}
            <span className="text-purple-700 font-bold">{currentPatient ? 1 + waitingPatients.length : 0} active</span> in today&apos;s queue.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={fetchQueue}
            className="p-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
            title="Refresh Live Queue"
          >
            <RefreshCw className={`w-5 h-5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>

          {currentPatient && (
            <button
              onClick={() => handleStartConsultation(currentPatient)}
              className="px-6 py-4 rounded-2xl bg-gradient-to-r from-[#0F9D91] via-teal-600 to-[#4776E6] hover:opacity-95 text-white font-extrabold text-base shadow-lg shadow-teal-500/25 flex items-center gap-3 transition-all transform active:scale-[0.99] flex-shrink-0"
            >
              <Stethoscope className="w-6 h-6" />
              <div className="text-left">
                <p className="text-xs text-teal-100 font-semibold uppercase tracking-wider">
                  {currentPatient.status === 'IN_CONSULTATION' ? 'Resume Current' : 'Next in Queue'}
                </p>
                <p className="text-base font-extrabold">
                  {currentPatient.status === 'IN_CONSULTATION' ? 'OPEN CONSULTATION →' : 'START CONSULTATION →'}
                </p>
              </div>
            </button>
          )}
        </div>
      </div>

      {/* 4 Real Clinical Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-white border border-[#E8ECF4] shadow-xs">
          <p className="text-xs font-bold text-teal-700 uppercase tracking-wider">Consulted Today</p>
          <p className="text-3xl font-extrabold text-[#20243A] mt-1">{stats.seenToday}</p>
          <p className="text-xs text-slate-500 font-medium mt-1">Encounters finalized</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-[#E8ECF4] shadow-xs">
          <p className="text-xs font-bold text-orange-600 uppercase tracking-wider">Waiting in Lounge</p>
          <p className="text-3xl font-extrabold text-[#20243A] mt-1">{stats.waitingNow}</p>
          <p className="text-xs text-orange-600 font-semibold mt-1">Checked in by reception</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-[#E8ECF4] shadow-xs">
          <p className="text-xs font-bold text-purple-600 uppercase tracking-wider">Prescriptions Issued</p>
          <p className="text-3xl font-extrabold text-[#20243A] mt-1">{stats.prescriptionsSigned}</p>
          <p className="text-xs text-slate-500 font-medium mt-1">Signed PDFs today</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-[#E8ECF4] shadow-xs">
          <p className="text-xs font-bold text-blue-600 uppercase tracking-wider">Scheduled Today</p>
          <p className="text-3xl font-extrabold text-[#20243A] mt-1">{stats.scheduledTotal}</p>
          <p className="text-xs text-slate-500 font-medium mt-1">Full day schedule</p>
        </div>
      </div>

      {/* Next Up Patient Highlight Card */}
      {currentPatient ? (
        <div className="bg-gradient-to-r from-teal-500/10 via-blue-500/10 to-purple-500/10 p-6 rounded-3xl border border-teal-200 shadow-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-teal-600 text-white font-extrabold text-xl flex items-center justify-center shadow-md shadow-teal-500/20">
                #{currentPatient.token_number}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-xl font-extrabold text-[#20243A]">{currentPatient.patient_name}</h3>
                  {getStatusBadge(currentPatient.status)}
                  {currentPatient.waiting_minutes > 0 && (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      Waiting {currentPatient.waiting_minutes} mins
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 font-semibold mt-1">
                  {currentPatient.age_gender}
                  {currentPatient.patient_code ? ` • MRN: ${currentPatient.patient_code}` : ''}
                  {currentPatient.patient_phone ? ` • Phone: ${currentPatient.patient_phone}` : ''}
                  {` • Slot: ${currentPatient.time}`}
                </p>
                <p className="text-sm font-bold text-teal-900 mt-2">
                  Chief Complaint: <span className="font-medium text-slate-700">{currentPatient.complaint}</span>
                </p>
              </div>
            </div>

            <button
              onClick={() => handleStartConsultation(currentPatient)}
              className="px-6 py-3.5 bg-teal-600 hover:bg-teal-700 text-white font-extrabold text-sm rounded-xl shadow-md shadow-teal-600/20 flex items-center justify-center gap-2 transition-all self-start md:self-center"
            >
              <span>Open Patient EMR</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white p-10 rounded-3xl border border-[#E8ECF4] shadow-xs text-center space-y-2">
          <CheckCircle2 className="w-10 h-10 text-teal-600 mx-auto" />
          <h3 className="text-lg font-extrabold text-[#20243A]">All Caught Up</h3>
          <p className="text-sm text-slate-500">
            No patients are currently waiting in today&apos;s consultation queue. New check-ins from Reception Desk appear here automatically.
          </p>
        </div>
      )}

      {/* Waiting Queue List */}
      <div className="bg-white rounded-3xl border border-[#E8ECF4] shadow-xs overflow-hidden">
        <div className="p-6 border-b border-[#E8ECF4] flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-[#20243A]">Upcoming Consultation Queue ({waitingPatients.length})</h2>
            <p className="text-xs text-slate-500">Live checked-in & booked patients ordered by priority.</p>
          </div>
          <span className="text-xs font-bold text-slate-500">Auto-refreshes every 15s</span>
        </div>

        {waitingPatients.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400 font-medium">
            No additional patients waiting behind the active consultation.
          </div>
        ) : (
          <div className="divide-y divide-[#E8ECF4]">
            {waitingPatients.map((item) => (
              <div key={item.id} className="p-5 flex items-center justify-between hover:bg-slate-50/80 transition-colors gap-4">
                <div className="flex items-center gap-4">
                  <span className="w-10 h-10 rounded-xl bg-slate-100 text-[#20243A] font-extrabold text-sm flex items-center justify-center flex-shrink-0">
                    #{item.token_number}
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-base text-[#20243A]">{item.patient_name}</p>
                      {getStatusBadge(item.status)}
                    </div>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      {item.age_gender} • Slot: {item.time} • {item.complaint}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-700 hidden sm:inline-block">
                    {item.visit_type.replace('_', ' ')}
                  </span>
                  <button
                    onClick={() => handleStartConsultation(item)}
                    className="px-4 py-2 rounded-xl bg-teal-50 hover:bg-teal-600 hover:text-white font-bold text-xs text-teal-800 transition-colors"
                  >
                    Consult →
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
