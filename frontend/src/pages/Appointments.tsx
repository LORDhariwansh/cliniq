import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Calendar as CalendarIcon,
  Clock,
  User,
  Plus,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Filter,
  Sparkles,
  Search,
  DoorClosed,
  ArrowRight,
  RefreshCw,
  Phone,
} from 'lucide-react';
import { apiRequest, getLocalTodayIso } from '../lib/api';

interface DoctorOption {
  id: string;
  full_name: string;
  specialization: string;
}

interface RoomOption {
  id: string;
  name: string;
}

interface PatientOption {
  id: string;
  patient_id: string;
  full_name: string;
  phone: string;
}

interface AppointmentRecord {
  id: string;
  appointment_number: string;
  appointment_date: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  appointment_type: string;
  status: string;
  token_number?: number;
  patient_name?: string;
  patient_phone?: string;
  patient_code?: string;
  doctor_name?: string;
  room_name?: string;
  chief_complaint?: string;
  is_override: boolean;
  override_reason?: string;
}

export const AppointmentsPage: React.FC = () => {
  const [searchParams] = useSearchParams();

  const [appointments, setAppointments] = useState<AppointmentRecord[]>([]);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [patientMatches, setPatientMatches] = useState<PatientOption[]>([]);

  // Filter states
  const [selectedDate, setSelectedDate] = useState<string>(getLocalTodayIso());
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');
  const [selectedStatus, setSelectedStatus] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);

  // Booking Modal
  const [isBookModalOpen, setIsBookModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Collision override states
  const [collisionWarning, setCollisionWarning] = useState<string | null>(null);
  const [isOverrideEnabled, setIsOverrideEnabled] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  // Patient Selection for Booking
  const [patientSearchQuery, setPatientSearchQuery] = useState('');
  const [selectedPatientForBooking, setSelectedPatientForBooking] = useState<PatientOption | null>(null);

  // Form State
  const [form, setForm] = useState({
    doctor_id: '',
    room_id: '',
    appointment_date: getLocalTodayIso(),
    start_time: '10:00',
    duration_minutes: 15,
    appointment_type: 'Consultation',
    chief_complaint: '',
  });

  const loadReferenceData = async () => {
    try {
      const [docsData, roomsData] = await Promise.all([
        apiRequest<DoctorOption[]>('/clinic/doctors'),
        apiRequest<RoomOption[]>('/clinic/rooms'),
      ]);
      setDoctors(docsData);
      setRooms(roomsData);
      if (docsData.length > 0 && !form.doctor_id) {
        setForm((prev) => ({ ...prev, doctor_id: docsData[0].id }));
      }
    } catch {
      // Ignore
    }
  };

  const fetchAppointments = async () => {
    setIsLoading(true);
    try {
      let url = `/appointments?appointment_date=${selectedDate}`;
      if (selectedDoctorId) url += `&doctor_id=${selectedDoctorId}`;
      if (selectedStatus) url += `&status=${selectedStatus}`;
      const data = await apiRequest<AppointmentRecord[]>(url);
      setAppointments(data);
    } catch (err: any) {
      setError(err.message || 'Failed to load appointments');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadReferenceData();
    if (searchParams.get('action') === 'book') {
      setIsBookModalOpen(true);
    }
    const pParam = searchParams.get('patient') || searchParams.get('patient_id');
    if (pParam) {
      apiRequest<PatientOption>(`/patients/${pParam}`)
        .then((p) => setSelectedPatientForBooking(p))
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    fetchAppointments();
    const handleSync = (e: Event) => {
      const tbl = (e as CustomEvent)?.detail?.table;
      if (!tbl || tbl === '*' || tbl === 'appointments' || tbl === 'patients') {
        fetchAppointments();
      }
    };
    window.addEventListener('cliniq:realtime-sync', handleSync);
    return () => window.removeEventListener('cliniq:realtime-sync', handleSync);
  }, [selectedDate, selectedDoctorId, selectedStatus]);

  const searchPatientsForBooking = async (query: string) => {
    setPatientSearchQuery(query);
    if (query.trim().length < 2) {
      setPatientMatches([]);
      return;
    }
    try {
      const data = await apiRequest<PatientOption[]>(`/patients?q=${encodeURIComponent(query)}&limit=5`);
      setPatientMatches(data);
    } catch {
      setPatientMatches([]);
    }
  };

  const handleStatusChange = async (appointmentId: string, newStatus: string) => {
    try {
      await apiRequest(`/appointments/${appointmentId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus }),
      });
      setSuccessMsg(`Status updated to ${newStatus}`);
      setTimeout(() => setSuccessMsg(null), 3000);
      fetchAppointments();
    } catch (err: any) {
      setError(err.message || 'Failed to update appointment status');
      setTimeout(() => setError(null), 4000);
    }
  };

  const handleBookSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatientForBooking) {
      setError('Please select a patient before booking.');
      return;
    }

    setIsSaving(true);
    setError(null);

    const [hh, mm] = form.start_time.split(':').map(Number);
    const totalEndMins = (Number.isNaN(hh) ? 10 : hh) * 60 + (Number.isNaN(mm) ? 0 : mm) + Number(form.duration_minutes || 15);
    const endHh = String(Math.floor(totalEndMins / 60) % 24).padStart(2, '0');
    const endMm = String(totalEndMins % 60).padStart(2, '0');

    const payload = {
      patient_id: selectedPatientForBooking.id,
      doctor_id: form.doctor_id,
      room_id: form.room_id || null,
      appointment_date: form.appointment_date,
      start_time: `${form.start_time}:00`.slice(0, 8),
      end_time: `${endHh}:${endMm}:00`,
      duration_minutes: Number(form.duration_minutes),
      appointment_type: form.appointment_type,
      chief_complaint: form.chief_complaint.trim() || undefined,
      is_override: isOverrideEnabled,
      override_reason: isOverrideEnabled ? overrideReason : undefined,
    };

    try {
      await apiRequest('/appointments', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setIsBookModalOpen(false);
      setSuccessMsg('Appointment successfully scheduled!');
      setTimeout(() => setSuccessMsg(null), 4000);

      // Reset
      setSelectedPatientForBooking(null);
      setPatientSearchQuery('');
      setCollisionWarning(null);
      setIsOverrideEnabled(false);
      setOverrideReason('');

      fetchAppointments();
    } catch (err: any) {
      if (err.message && err.message.includes('COLLISION')) {
        setCollisionWarning(err.message);
      } else {
        setError(err.message || 'Failed to schedule appointment');
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Notifications */}
      {successMsg && (
        <div className="p-4 bg-green-50 border border-green-200 text-green-800 rounded-2xl text-xs font-semibold flex items-center gap-2.5 shadow-xs animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-green-600 flex-shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && (
        <div className="p-4 bg-coral-50 border border-coral-200 text-coral-800 rounded-2xl text-xs font-semibold flex items-center gap-2.5 shadow-xs animate-fadeIn">
          <AlertTriangle className="w-4 h-4 text-coral-600 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Header Card */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-[#E8ECF4] shadow-card">
        <div>
          <div className="flex items-center gap-2 text-blue-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Clinic Scheduling Engine</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Appointment Management & Calendar
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Doctor availability, slot scheduling, collision detection, and queue dispatching.
          </p>
        </div>

        <button
          onClick={() => {
            setError(null);
            setCollisionWarning(null);
            setIsBookModalOpen(true);
          }}
          className="flex items-center gap-2 px-5 py-3 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-xl text-sm font-bold shadow-md shadow-blue-500/25 transition-all"
        >
          <Plus className="w-4 h-4" />
          <span>+ Book New Appointment</span>
        </button>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-card flex flex-wrap items-center gap-4 text-xs">
        {/* Date Filter */}
        <div className="flex items-center gap-2">
          <CalendarIcon className="w-4 h-4 text-blue-600" />
          <span className="font-bold text-slate-700">Date:</span>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="border border-[#E8ECF4] rounded-xl px-3 py-1.5 text-[#20243A] bg-[#F7F8FC] focus:bg-white font-mono text-xs font-semibold"
          />
        </div>

        {/* Doctor Filter */}
        <div className="flex items-center gap-2">
          <User className="w-4 h-4 text-purple-600" />
          <span className="font-bold text-slate-700">Doctor:</span>
          <select
            value={selectedDoctorId}
            onChange={(e) => setSelectedDoctorId(e.target.value)}
            className="border border-[#E8ECF4] rounded-xl px-3 py-1.5 text-[#20243A] bg-[#F7F8FC] focus:bg-white text-xs font-semibold"
          >
            <option value="">All Doctors</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.full_name}
              </option>
            ))}
          </select>
        </div>

        {/* Status Filter */}
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-teal-600" />
          <span className="font-bold text-slate-700">Status:</span>
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="border border-[#E8ECF4] rounded-xl px-3 py-1.5 text-[#20243A] bg-[#F7F8FC] focus:bg-white text-xs font-semibold"
          >
            <option value="">All Statuses</option>
            <option value="BOOKED">Booked</option>
            <option value="ARRIVED">Arrived</option>
            <option value="WAITING">Waiting in Queue</option>
            <option value="IN_CONSULTATION">In Consultation</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
            <option value="NO_SHOW">No Show</option>
          </select>
        </div>

        {/* Quick Date Shortcuts */}
        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={() => setSelectedDate(getLocalTodayIso())}
            className="px-3 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-xl text-xs font-bold transition-colors"
          >
            Today
          </button>
          <button
            onClick={() => {
              const tomorrow = new Date();
              tomorrow.setDate(tomorrow.getDate() + 1);
              const y = tomorrow.getFullYear();
              const m = String(tomorrow.getMonth() + 1).padStart(2, '0');
              const d = String(tomorrow.getDate()).padStart(2, '0');
              setSelectedDate(`${y}-${m}-${d}`);
            }}
            className="px-3 py-1.5 bg-[#F7F8FC] text-slate-700 hover:bg-slate-200 rounded-xl text-xs font-bold transition-colors"
          >
            Tomorrow
          </button>
        </div>
      </div>

      {/* Appointments List View Table */}
      <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card overflow-hidden">
        <div className="p-4 border-b border-[#E8ECF4] flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#20243A]">
            Scheduled Appointments ({appointments.length})
          </h3>
          <span className="text-xs text-slate-400 font-mono">{selectedDate}</span>
        </div>

        <div className="overflow-x-auto">
          {isLoading ? (
            <div className="p-12 text-center text-slate-400">
              <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
              <span className="text-xs font-mono">Loading schedule...</span>
            </div>
          ) : appointments.length > 0 ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F8FC] border-b border-[#E8ECF4] text-slate-500 uppercase tracking-wider font-bold">
                  <th className="py-3 px-5">Time Slot</th>
                  <th className="py-3 px-5">Appt No & Token</th>
                  <th className="py-3 px-5">Patient Details</th>
                  <th className="py-3 px-5">Consultant Doctor</th>
                  <th className="py-3 px-5">Visit Type</th>
                  <th className="py-3 px-5">Status</th>
                  <th className="py-3 px-5 text-right">Workflow Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8ECF4]">
                {appointments.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3.5 px-5 font-mono font-bold text-[#20243A]">
                      {a.start_time.slice(0, 5)} - {a.end_time.slice(0, 5)}
                    </td>
                    <td className="py-3.5 px-5">
                      <span className="font-mono text-blue-600 font-bold">{a.appointment_number}</span>
                      {a.token_number && (
                        <span className="ml-2 font-mono font-bold text-[10px] px-1.5 py-0.2 rounded bg-blue-50 text-blue-700 border border-blue-200">
                          #{String(a.token_number).padStart(3, '0')}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-5">
                      <p className="font-bold text-[#20243A]">{a.patient_name || 'Patient'}</p>
                      <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                        {a.patient_code} &bull; {a.patient_phone}
                      </p>
                    </td>
                    <td className="py-3.5 px-5 text-slate-800 font-medium">{a.doctor_name}</td>
                    <td className="py-3.5 px-5">
                      <span className="px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-[#F7F8FC] text-slate-700 border border-[#E8ECF4]">
                        {a.appointment_type}
                      </span>
                    </td>
                    <td className="py-3.5 px-5">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                          a.status === 'COMPLETED'
                            ? 'bg-green-50 text-green-700 border border-green-200'
                            : a.status === 'WAITING' || a.status === 'ARRIVED'
                            ? 'bg-orange-50 text-orange-700 border border-orange-200'
                            : a.status === 'IN_CONSULTATION'
                            ? 'bg-purple-50 text-purple-700 border border-purple-200'
                            : a.status === 'CANCELLED' || a.status === 'NO_SHOW'
                            ? 'bg-coral-50 text-coral-700 border border-coral-200'
                            : 'bg-blue-50 text-blue-700 border border-blue-200'
                        }`}
                      >
                        {a.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 text-right space-x-1.5">
                      {a.status === 'BOOKED' && (
                        <button
                          onClick={() => handleStatusChange(a.id, 'ARRIVED')}
                          className="px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white rounded-xl font-bold text-xs shadow-xs"
                        >
                          Mark Arrived
                        </button>
                      )}

                      {a.status === 'ARRIVED' && (
                        <button
                          onClick={() => handleStatusChange(a.id, 'IN_CONSULTATION')}
                          className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl font-bold text-xs shadow-xs"
                        >
                          Call In
                        </button>
                      )}

                      {a.status === 'IN_CONSULTATION' && (
                        <button
                          onClick={() => handleStatusChange(a.id, 'COMPLETED')}
                          className="px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-xl font-bold text-xs shadow-xs"
                        >
                          Complete
                        </button>
                      )}

                      {a.status !== 'COMPLETED' && a.status !== 'CANCELLED' && (
                        <button
                          onClick={() => handleStatusChange(a.id, 'CANCELLED')}
                          className="px-2 py-1 text-slate-400 hover:text-coral-600 hover:bg-coral-50 rounded-lg text-xs"
                          title="Cancel"
                        >
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-16 text-center text-slate-400">
              <CalendarIcon className="w-10 h-10 mx-auto text-slate-300 mb-2" />
              <p className="text-sm font-bold text-slate-700">No appointments scheduled for this date</p>
              <p className="text-xs text-slate-400 mt-1">Click "+ Book New Appointment" to schedule a patient visit.</p>
            </div>
          )}
        </div>
      </div>

      {/* Book Appointment Modal */}
      {isBookModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white w-full max-w-xl rounded-2xl shadow-modal border border-[#E8ECF4] overflow-hidden my-8">
            <div className="px-6 py-4 bg-[#F7F8FC] border-b border-[#E8ECF4] flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#20243A]">Book Patient Appointment</h3>
                <p className="text-xs text-slate-500">Enforces schedule slot limits and collision prevention.</p>
              </div>
              <button
                onClick={() => setIsBookModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleBookSubmit} className="p-6 space-y-4 text-xs">
              {/* Collision Warning Alert */}
              {collisionWarning && (
                <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                    <p className="text-xs font-semibold">{collisionWarning}</p>
                  </div>
                  <div className="pt-2 border-t border-amber-200 flex flex-col gap-1.5">
                    <label className="flex items-center gap-2 font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isOverrideEnabled}
                        onChange={(e) => setIsOverrideEnabled(e.target.checked)}
                        className="rounded text-amber-600 focus:ring-amber-500"
                      />
                      <span>Authorize Emergency Slot Override</span>
                    </label>
                    {isOverrideEnabled && (
                      <input
                        type="text"
                        required
                        placeholder="State clinical reason for double-booking override..."
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        className="w-full text-xs bg-white border border-amber-300 rounded-lg p-2 text-slate-800"
                      />
                    )}
                  </div>
                </div>
              )}

              {/* Patient Selector */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Select Patient *</label>
                {selectedPatientForBooking ? (
                  <div className="p-3 rounded-xl border border-blue-200 bg-blue-50 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-blue-900">{selectedPatientForBooking.full_name}</p>
                      <p className="text-[11px] text-blue-700 font-mono">
                        {selectedPatientForBooking.patient_id} &bull; {selectedPatientForBooking.phone}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedPatientForBooking(null)}
                      className="text-xs text-blue-700 hover:underline font-bold"
                    >
                      Change
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Type patient name or mobile to search..."
                      value={patientSearchQuery}
                      onChange={(e) => searchPatientsForBooking(e.target.value)}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl pl-9 pr-3 py-2 text-[#20243A] focus:bg-white focus:outline-none focus:border-blue-500"
                    />

                    {patientMatches.length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-[#E8ECF4] rounded-xl shadow-modal z-20 max-h-40 overflow-y-auto divide-y divide-[#E8ECF4]">
                        {patientMatches.map((p) => (
                          <div
                            key={p.id}
                            onClick={() => {
                              setSelectedPatientForBooking(p);
                              setPatientMatches([]);
                            }}
                            className="p-2.5 hover:bg-blue-50 cursor-pointer flex items-center justify-between"
                          >
                            <div>
                              <p className="font-bold text-[#20243A]">{p.full_name}</p>
                              <p className="text-[10px] text-slate-400 font-mono">{p.patient_id} &bull; {p.phone}</p>
                            </div>
                            <ArrowRight className="w-3.5 h-3.5 text-blue-600" />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Doctor & Room */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Consulting Doctor *</label>
                  <select
                    required
                    value={form.doctor_id}
                    onChange={(e) => setForm({ ...form, doctor_id: e.target.value })}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.full_name} ({d.specialization})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Room</label>
                  <select
                    value={form.room_id}
                    onChange={(e) => setForm({ ...form, room_id: e.target.value })}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A]"
                  >
                    <option value="">Auto-assign Room</option>
                    {rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Date, Time & Duration */}
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={form.appointment_date}
                    onChange={(e) => setForm({ ...form, appointment_date: e.target.value })}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-mono"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Start Time *</label>
                  <input
                    type="time"
                    required
                    value={form.start_time}
                    onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-mono"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Duration</label>
                  <select
                    value={form.duration_minutes}
                    onChange={(e) => setForm({ ...form, duration_minutes: Number(e.target.value) })}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                  >
                    <option value={15}>15 mins</option>
                    <option value={30}>30 mins</option>
                    <option value={45}>45 mins</option>
                    <option value={60}>60 mins</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Appointment Type</label>
                <select
                  value={form.appointment_type}
                  onChange={(e) => setForm({ ...form, appointment_type: e.target.value })}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A]"
                >
                  <option value="Consultation">First Dermatology Consultation</option>
                  <option value="Follow-up">Follow-up Review</option>
                  <option value="Procedure">Clinical Procedure</option>
                  <option value="Review">Medication Response Review</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Chief Complaint</label>
                <input
                  type="text"
                  placeholder="e.g. Flare up, Prescription refill, Chemical peel session"
                  value={form.chief_complaint}
                  onChange={(e) => setForm({ ...form, chief_complaint: e.target.value })}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsBookModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold rounded-xl shadow-xs disabled:opacity-50"
                >
                  {isSaving ? 'Scheduling...' : 'Confirm Appointment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
