import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Clock,
  Calendar,
  Users,
  UserPlus,
  Plus,
  Search,
  CheckCircle2,
  AlertCircle,
  Stethoscope,
  XCircle,
  Phone,
  Sparkles,
  RefreshCw,
  DoorClosed,
  ChevronRight,
  ArrowRight,
  Receipt,
  UserCheck,
  Filter,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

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
  status: 'BOOKED' | 'ARRIVED' | 'WAITING' | 'IN_CONSULTATION' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
  token_number?: number;
  patient_id?: string;
  patient_name?: string;
  patient_phone?: string;
  patient_code?: string;
  doctor_name?: string;
  doctor_id?: string;
  room_name?: string;
  chief_complaint?: string;
  notes?: string;
}

export const ReceptionPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [appointments, setAppointments] = useState<AppointmentRecord[]>([]);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Filter States
  const [searchFilter, setSearchFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'BOOKED' | 'ARRIVED' | 'IN_CONSULTATION' | 'COMPLETED' | 'NO_SHOW'>('ALL');
  const [selectedDoctorId, setSelectedDoctorId] = useState('');

  // Modals
  const [isBookingModalOpen, setIsBookingModalOpen] = useState(false);
  const [isWalkinModalOpen, setIsWalkinModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // New Booking Form State
  const [patientSearch, setPatientSearch] = useState('');
  const [patientResults, setPatientResults] = useState<PatientOption[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<PatientOption | null>(null);
  const [bookingForm, setBookingForm] = useState({
    doctor_id: '',
    room_id: '',
    start_time: '10:30',
    duration_minutes: 15,
    appointment_type: 'Consultation',
    chief_complaint: '',
  });

  // Walk-in Registration Form State
  const [walkinForm, setWalkinForm] = useState({
    full_name: '',
    phone: '',
    age: '',
    gender: 'FEMALE',
    doctor_id: '',
    visit_reason: 'Skin Consultation',
  });

  // Load initial reference data
  const loadReference = async () => {
    try {
      const [docs, rms] = await Promise.all([
        apiRequest<DoctorOption[]>('/clinic/doctors'),
        apiRequest<RoomOption[]>('/clinic/rooms'),
      ]);
      setDoctors(docs);
      setRooms(rms);
      if (docs.length > 0) {
        setBookingForm((prev) => ({ ...prev, doctor_id: docs[0].id }));
        setWalkinForm((prev) => ({ ...prev, doctor_id: docs[0].id }));
      }
    } catch {
      // Ignore
    }
  };

  const fetchTodayAppointments = async () => {
    try {
      const today = new Date().toISOString().split('T')[0];
      let url = `/appointments?appointment_date=${today}`;
      if (selectedDoctorId) url += `&doctor_id=${selectedDoctorId}`;
      const data = await apiRequest<AppointmentRecord[]>(url);
      setAppointments(data);
    } catch (err: any) {
      console.error('Failed to load today appointments', err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    loadReference();
    fetchTodayAppointments();
    const interval = setInterval(fetchTodayAppointments, 8000);
    const handleSync = () => fetchTodayAppointments();
    window.addEventListener('cliniq:realtime-sync', handleSync);
    return () => {
      clearInterval(interval);
      window.removeEventListener('cliniq:realtime-sync', handleSync);
    };
  }, [selectedDoctorId]);

  // Open modals via URL param
  useEffect(() => {
    if (searchParams.get('action') === 'new-booking') {
      setIsBookingModalOpen(true);
    } else if (searchParams.get('action') === 'walkin') {
      setIsWalkinModalOpen(true);
    }
  }, [searchParams]);

  // Search patients for booking modal
  useEffect(() => {
    if (patientSearch.trim().length >= 2) {
      apiRequest<PatientOption[]>(`/patients?q=${encodeURIComponent(patientSearch)}&limit=5`)
        .then(setPatientResults)
        .catch(() => setPatientResults([]));
    } else {
      setPatientResults([]);
    }
  }, [patientSearch]);

  // 1-Click Status Update Handler
  const handleUpdateStatus = async (appointmentId: string, newStatus: string) => {
    try {
      await apiRequest(`/appointments/${appointmentId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus }),
      });
      setActionSuccess(`Appointment status updated to ${newStatus}`);
      setTimeout(() => setActionSuccess(null), 3000);
      fetchTodayAppointments();
    } catch (err: any) {
      setActionError(err.message || 'Failed to update status');
      setTimeout(() => setActionError(null), 4000);
    }
  };

  // Submit New Booking
  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) {
      setActionError('Please select a registered patient');
      return;
    }
    setIsSubmitting(true);
    try {
      const today = new Date().toISOString().split('T')[0];
      await apiRequest('/appointments', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: selectedPatient.id,
          doctor_id: bookingForm.doctor_id,
          room_id: bookingForm.room_id || null,
          appointment_date: today,
          start_time: bookingForm.start_time,
          duration_minutes: Number(bookingForm.duration_minutes),
          appointment_type: bookingForm.appointment_type,
          chief_complaint: bookingForm.chief_complaint,
          status: 'BOOKED',
        }),
      });
      setIsBookingModalOpen(false);
      setSelectedPatient(null);
      setPatientSearch('');
      setSearchParams({});
      setActionSuccess('Appointment booked successfully!');
      setTimeout(() => setActionSuccess(null), 3000);
      fetchTodayAppointments();
    } catch (err: any) {
      setActionError(err.message || 'Failed to book appointment');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Walk-In Registration
  const handleCreateWalkin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkinForm.full_name || !walkinForm.phone) {
      setActionError('Patient full name and phone number are required');
      return;
    }
    setIsSubmitting(true);
    try {
      // 1. Create Patient
      const newPatient = await apiRequest<any>('/patients', {
        method: 'POST',
        body: JSON.stringify({
          full_name: walkinForm.full_name,
          phone: walkinForm.phone,
          age: walkinForm.age ? parseInt(walkinForm.age) : undefined,
          gender: walkinForm.gender,
        }),
      });

      // 2. Book appointment today as ARRIVED
      const now = new Date();
      const currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const today = now.toISOString().split('T')[0];

      await apiRequest('/appointments', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: newPatient.id,
          doctor_id: walkinForm.doctor_id,
          appointment_date: today,
          start_time: currentTimeStr,
          duration_minutes: 15,
          appointment_type: 'Walk-in',
          chief_complaint: walkinForm.visit_reason,
          status: 'ARRIVED',
        }),
      });

      setIsWalkinModalOpen(false);
      setWalkinForm({
        full_name: '',
        phone: '',
        age: '',
        gender: 'FEMALE',
        doctor_id: doctors[0]?.id || '',
        visit_reason: 'Skin Consultation',
      });
      setSearchParams({});
      setActionSuccess(`Walk-in patient registered and added to queue!`);
      setTimeout(() => setActionSuccess(null), 3000);
      fetchTodayAppointments();
    } catch (err: any) {
      setActionError(err.message || 'Failed to register walk-in patient');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filtered Appointments
  const filteredAppointments = appointments.filter((appt) => {
    // Status Filter
    if (statusFilter !== 'ALL') {
      if (statusFilter === 'ARRIVED') {
        if (appt.status !== 'ARRIVED' && appt.status !== 'WAITING') return false;
      } else if (appt.status !== statusFilter) {
        return false;
      }
    }
    // Search Filter
    if (searchFilter.trim()) {
      const q = searchFilter.toLowerCase();
      const matchName = appt.patient_name?.toLowerCase().includes(q);
      const matchPhone = appt.patient_phone?.includes(q);
      const matchCode = appt.patient_code?.toLowerCase().includes(q);
      const matchToken = String(appt.token_number || '').includes(q);
      if (!matchName && !matchPhone && !matchCode && !matchToken) return false;
    }
    return true;
  });

  // Calculate status counts
  const countBooked = appointments.filter((a) => a.status === 'BOOKED').length;
  const countArrived = appointments.filter((a) => a.status === 'ARRIVED' || a.status === 'WAITING').length;
  const countInConsult = appointments.filter((a) => a.status === 'IN_CONSULTATION').length;
  const countDone = appointments.filter((a) => a.status === 'COMPLETED').length;
  const countNoShow = appointments.filter((a) => a.status === 'NO_SHOW').length;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Notifications / Alerts */}
      {actionSuccess && (
        <div className="p-4 bg-green-50 border border-green-200 text-green-800 rounded-2xl flex items-center justify-between text-xs font-semibold shadow-xs animate-fadeIn">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-green-600" />
            <span>{actionSuccess}</span>
          </div>
        </div>
      )}
      {actionError && (
        <div className="p-4 bg-coral-50 border border-coral-200 text-coral-800 rounded-2xl flex items-center justify-between text-xs font-semibold shadow-xs animate-fadeIn">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-coral-600" />
            <span>{actionError}</span>
          </div>
        </div>
      )}

      {/* Top Header & Large Attractive Action Buttons */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-[#E8ECF4] shadow-card">
        <div>
          <div className="flex items-center gap-2 text-blue-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Reception Desk Workflow Blueprint</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Today's Reception & Patient Flow
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage check-ins, walk-in triage, live consultation queue, and 1-click status transitions.
          </p>
        </div>

        {/* The Two Large Attractive Buttons required by prompt */}
        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={() => setIsBookingModalOpen(true)}
            className="flex items-center gap-2.5 px-5 py-3 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-xl text-sm font-bold shadow-md shadow-blue-500/25 transition-all transform hover:-translate-y-0.5"
          >
            <Calendar className="w-4 h-4" />
            <span>+ New Booking</span>
          </button>

          <button
            onClick={() => setIsWalkinModalOpen(true)}
            className="flex items-center gap-2.5 px-5 py-3 bg-teal-600 hover:bg-teal-700 active:bg-teal-800 text-white rounded-xl text-sm font-bold shadow-md shadow-teal-500/25 transition-all transform hover:-translate-y-0.5"
          >
            <UserPlus className="w-4 h-4" />
            <span>+ Walk-In Patient</span>
          </button>

          <button
            onClick={() => {
              setIsRefreshing(true);
              fetchTodayAppointments();
            }}
            className="p-3 bg-[#F7F8FC] hover:bg-slate-100 text-slate-600 border border-[#E8ECF4] rounded-xl transition-colors"
            title="Refresh appointments"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-teal-600' : ''}`} />
          </button>
        </div>
      </div>

      {/* Metric Cards Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white p-4 rounded-xl border border-[#E8ECF4] shadow-xs">
          <span className="text-[11px] font-bold text-slate-500 uppercase">Total Today</span>
          <p className="text-2xl font-extrabold text-[#20243A] mt-1">{appointments.length}</p>
        </div>
        <div className="bg-blue-50/50 p-4 rounded-xl border border-blue-200/60 shadow-xs">
          <span className="text-[11px] font-bold text-blue-700 uppercase">Booked</span>
          <p className="text-2xl font-extrabold text-blue-600 mt-1">{countBooked}</p>
        </div>
        <div className="bg-orange-50/50 p-4 rounded-xl border border-orange-200/60 shadow-xs">
          <span className="text-[11px] font-bold text-orange-700 uppercase">Arrived / Waiting</span>
          <p className="text-2xl font-extrabold text-orange-600 mt-1">{countArrived}</p>
        </div>
        <div className="bg-purple-50/50 p-4 rounded-xl border border-purple-200/60 shadow-xs">
          <span className="text-[11px] font-bold text-purple-700 uppercase">With Doctor</span>
          <p className="text-2xl font-extrabold text-purple-600 mt-1">{countInConsult}</p>
        </div>
        <div className="bg-green-50/50 p-4 rounded-xl border border-green-200/60 shadow-xs">
          <span className="text-[11px] font-bold text-green-700 uppercase">Done / Finished</span>
          <p className="text-2xl font-extrabold text-green-600 mt-1">{countDone}</p>
        </div>
        <div className="bg-coral-50/50 p-4 rounded-xl border border-coral-200/60 shadow-xs">
          <span className="text-[11px] font-bold text-coral-700 uppercase">No-Show</span>
          <p className="text-2xl font-extrabold text-coral-600 mt-1">{countNoShow}</p>
        </div>
      </div>

      {/* Control Bar: Status Filter Tabs & Search */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-card">
        {/* Status Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0 custom-scrollbar">
          <button
            onClick={() => setStatusFilter('ALL')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              statusFilter === 'ALL'
                ? 'bg-[#20243A] text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            All ({appointments.length})
          </button>
          <button
            onClick={() => setStatusFilter('BOOKED')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              statusFilter === 'BOOKED'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
            }`}
          >
            Booked ({countBooked})
          </button>
          <button
            onClick={() => setStatusFilter('ARRIVED')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              statusFilter === 'ARRIVED'
                ? 'bg-orange-500 text-white shadow-xs'
                : 'bg-orange-50 text-orange-700 hover:bg-orange-100'
            }`}
          >
            Arrived ({countArrived})
          </button>
          <button
            onClick={() => setStatusFilter('IN_CONSULTATION')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              statusFilter === 'IN_CONSULTATION'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'bg-purple-50 text-purple-700 hover:bg-purple-100'
            }`}
          >
            With Doctor ({countInConsult})
          </button>
          <button
            onClick={() => setStatusFilter('COMPLETED')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              statusFilter === 'COMPLETED'
                ? 'bg-green-600 text-white shadow-xs'
                : 'bg-green-50 text-green-700 hover:bg-green-100'
            }`}
          >
            Done ({countDone})
          </button>
          <button
            onClick={() => setStatusFilter('NO_SHOW')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              statusFilter === 'NO_SHOW'
                ? 'bg-coral-600 text-white shadow-xs'
                : 'bg-coral-50 text-coral-700 hover:bg-coral-100'
            }`}
          >
            No-Show ({countNoShow})
          </button>
        </div>

        {/* Search & Doctor Filter */}
        <div className="flex items-center gap-3">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Search patient, phone, token..."
              className="w-full bg-[#F7F8FC] text-xs text-[#20243A] pl-8 pr-3 py-2 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-blue-500 focus:bg-white"
            />
          </div>

          <select
            value={selectedDoctorId}
            onChange={(e) => setSelectedDoctorId(e.target.value)}
            className="bg-[#F7F8FC] text-xs font-semibold text-slate-700 px-3 py-2 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-blue-500"
          >
            <option value="">All Doctors</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.full_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Appointment Management Table */}
      <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card overflow-hidden">
        {isLoading ? (
          <div className="p-12 text-center text-slate-400">
            <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-xs font-mono">Loading today's clinical appointments...</p>
          </div>
        ) : filteredAppointments.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F8FC] border-b border-[#E8ECF4] text-slate-500 uppercase tracking-wider font-bold">
                  <th className="py-3.5 px-5">Time & Token</th>
                  <th className="py-3.5 px-5">Patient Name & Phone</th>
                  <th className="py-3.5 px-5">Visit Reason</th>
                  <th className="py-3.5 px-5">Doctor & Room</th>
                  <th className="py-3.5 px-5">Appointment Status</th>
                  <th className="py-3.5 px-5 text-right">1-Click Next Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8ECF4]">
                {filteredAppointments.map((appt) => {
                  const isBooked = appt.status === 'BOOKED';
                  const isArrived = appt.status === 'ARRIVED' || appt.status === 'WAITING';
                  const isWithDoc = appt.status === 'IN_CONSULTATION';
                  const isDone = appt.status === 'COMPLETED';
                  const isNoShow = appt.status === 'NO_SHOW';

                  return (
                    <tr key={appt.id} className="hover:bg-slate-50/80 transition-colors">
                      {/* Time & Token */}
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-xs text-[#20243A]">
                            {appt.start_time.slice(0, 5)}
                          </span>
                          {appt.token_number ? (
                            <span className="font-mono font-bold text-[11px] px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200">
                              #{String(appt.token_number).padStart(3, '0')}
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400 font-mono">No token</span>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {appt.appointment_number}
                        </span>
                      </td>

                      {/* Patient Name & Phone */}
                      <td className="py-3.5 px-5">
                        <div className="font-bold text-sm text-[#20243A]">
                          {appt.patient_name || 'Patient'}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5">
                          {appt.patient_phone && (
                            <a
                              href={`tel:${appt.patient_phone}`}
                              className="text-[11px] font-semibold text-blue-600 hover:underline flex items-center gap-1"
                            >
                              <Phone className="w-3 h-3 text-blue-500" />
                              <span>{appt.patient_phone}</span>
                            </a>
                          )}
                          {appt.patient_code && (
                            <span className="text-[10px] text-slate-400 font-mono">
                              ({appt.patient_code})
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Visit Reason */}
                      <td className="py-3.5 px-5">
                        <span className="font-medium text-slate-800">
                          {appt.chief_complaint || appt.appointment_type || 'General Consultation'}
                        </span>
                        <p className="text-[11px] text-slate-400 mt-0.5">{appt.appointment_type}</p>
                      </td>

                      {/* Doctor & Room */}
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-slate-800">
                          {appt.doctor_name || 'Doctor'}
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5">
                          <DoorClosed className="w-3 h-3" />
                          <span>{appt.room_name || 'Suite 1'}</span>
                        </div>
                      </td>

                      {/* Appointment Status with EXACT requested colors */}
                      <td className="py-3.5 px-5">
                        {isBooked && (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                            <span className="w-2 h-2 rounded-full bg-blue-500" />
                            Booked
                          </span>
                        )}
                        {isArrived && (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-orange-50 text-orange-700 border border-orange-200">
                            <span className="w-2 h-2 rounded-full bg-orange-500" />
                            Arrived
                          </span>
                        )}
                        {isWithDoc && (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-purple-50 text-purple-700 border border-purple-200">
                            <span className="w-2 h-2 rounded-full bg-purple-500" />
                            With Doctor
                          </span>
                        )}
                        {isDone && (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-green-50 text-green-700 border border-green-200">
                            <span className="w-2 h-2 rounded-full bg-green-500" />
                            Done
                          </span>
                        )}
                        {isNoShow && (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-coral-50 text-coral-700 border border-coral-200">
                            <span className="w-2 h-2 rounded-full bg-coral-500" />
                            No-Show
                          </span>
                        )}
                      </td>

                      {/* 1-Click Next Action Buttons */}
                      <td className="py-3.5 px-5 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {isBooked && (
                            <>
                              <button
                                onClick={() => handleUpdateStatus(appt.id, 'ARRIVED')}
                                className="px-3.5 py-1.5 bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5"
                                title="Patient arrived at clinic desk"
                              >
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>Mark Arrived</span>
                              </button>
                              <button
                                onClick={() => handleUpdateStatus(appt.id, 'NO_SHOW')}
                                className="px-2.5 py-1.5 bg-slate-100 hover:bg-coral-50 hover:text-coral-700 text-slate-500 rounded-xl text-xs font-semibold transition-all"
                                title="Patient did not show up"
                              >
                                No-Show
                              </button>
                            </>
                          )}

                          {isArrived && (
                            <button
                              onClick={() => handleUpdateStatus(appt.id, 'IN_CONSULTATION')}
                              className="px-3.5 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5"
                              title="Send patient into doctor's consultation suite"
                            >
                              <Stethoscope className="w-3.5 h-3.5" />
                              <span>Send to Doctor</span>
                            </button>
                          )}

                          {isWithDoc && (
                            <button
                              onClick={() => handleUpdateStatus(appt.id, 'COMPLETED')}
                              className="px-3.5 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5"
                              title="Doctor finished consultation"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Complete</span>
                            </button>
                          )}

                          {isDone && (
                            <button
                              onClick={() => navigate(`/billing?patient_id=${appt.patient_id || ''}`)}
                              className="px-3.5 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                              title="Generate billing receipt"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              <span>Bill & Receipt</span>
                            </button>
                          )}

                          {isNoShow && (
                            <button
                              onClick={() => handleUpdateStatus(appt.id, 'ARRIVED')}
                              className="px-2.5 py-1 text-xs text-blue-600 hover:underline"
                            >
                              Undo No-Show
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-16 text-center text-slate-400 bg-white">
            <Calendar className="w-12 h-12 mx-auto text-slate-300 mb-3" />
            <h3 className="text-base font-bold text-slate-700">No appointments found for this filter</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
              Use the buttons above to book a new appointment or register a walk-in patient.
            </p>
            <div className="flex items-center justify-center gap-3 mt-4">
              <button
                onClick={() => setIsBookingModalOpen(true)}
                className="px-4 py-2 bg-blue-600 text-white rounded-xl text-xs font-bold shadow-xs hover:bg-blue-700"
              >
                + New Booking
              </button>
              <button
                onClick={() => setIsWalkinModalOpen(true)}
                className="px-4 py-2 bg-teal-600 text-white rounded-xl text-xs font-bold shadow-xs hover:bg-teal-700"
              >
                + Walk-In Patient
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modal 1: New Booking Modal */}
      {isBookingModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-modal max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                  <Calendar className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#20243A]">Schedule New Appointment</h3>
                  <p className="text-xs text-slate-500">Book slot for registered patient</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setIsBookingModalOpen(false);
                  setSearchParams({});
                }}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateBooking} className="space-y-4 text-xs">
              {/* Patient Search & Select */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Select Patient *</label>
                {selectedPatient ? (
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-blue-900">{selectedPatient.full_name}</p>
                      <p className="text-[11px] text-blue-700 font-mono">
                        {selectedPatient.phone} &bull; {selectedPatient.patient_id}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedPatient(null)}
                      className="text-xs text-blue-700 font-bold hover:underline"
                    >
                      Change
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={patientSearch}
                      onChange={(e) => setPatientSearch(e.target.value)}
                      placeholder="Type name, phone or PT ID..."
                      className="w-full bg-[#F7F8FC] pl-8 pr-3 py-2 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-blue-500"
                    />
                    {patientResults.length > 0 && (
                      <div className="absolute left-0 right-0 mt-1 bg-white rounded-xl shadow-modal border border-[#E8ECF4] py-1 z-10 max-h-48 overflow-y-auto">
                        {patientResults.map((p) => (
                          <div
                            key={p.id}
                            onClick={() => {
                              setSelectedPatient(p);
                              setPatientResults([]);
                            }}
                            className="p-2.5 hover:bg-slate-50 cursor-pointer flex items-center justify-between"
                          >
                            <div>
                              <p className="font-bold text-[#20243A]">{p.full_name}</p>
                              <p className="text-[10px] text-slate-400 font-mono">{p.phone}</p>
                            </div>
                            <span className="text-[10px] font-mono text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded">
                              {p.patient_id}
                            </span>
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
                  <label className="block font-bold text-slate-700 mb-1">Doctor *</label>
                  <select
                    value={bookingForm.doctor_id}
                    onChange={(e) => setBookingForm({ ...bookingForm, doctor_id: e.target.value })}
                    className="w-full bg-[#F7F8FC] p-2 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-blue-500"
                    required
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Consultation Room</label>
                  <select
                    value={bookingForm.room_id}
                    onChange={(e) => setBookingForm({ ...bookingForm, room_id: e.target.value })}
                    className="w-full bg-[#F7F8FC] p-2 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-blue-500"
                  >
                    <option value="">Default Room</option>
                    {rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Time & Duration */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Start Time *</label>
                  <input
                    type="time"
                    value={bookingForm.start_time}
                    onChange={(e) => setBookingForm({ ...bookingForm, start_time: e.target.value })}
                    className="w-full bg-[#F7F8FC] p-2 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-blue-500"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Duration (Mins)</label>
                  <select
                    value={bookingForm.duration_minutes}
                    onChange={(e) =>
                      setBookingForm({ ...bookingForm, duration_minutes: Number(e.target.value) })
                    }
                    className="w-full bg-[#F7F8FC] p-2 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-blue-500"
                  >
                    <option value={15}>15 Minutes</option>
                    <option value={30}>30 Minutes</option>
                    <option value={45}>45 Minutes</option>
                    <option value={60}>60 Minutes</option>
                  </select>
                </div>
              </div>

              {/* Appointment Type & Chief Complaint */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Appointment Type</label>
                <select
                  value={bookingForm.appointment_type}
                  onChange={(e) => setBookingForm({ ...bookingForm, appointment_type: e.target.value })}
                  className="w-full bg-[#F7F8FC] p-2 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-blue-500"
                >
                  <option value="Consultation">First Consultation</option>
                  <option value="Follow-up">Follow-up Review</option>
                  <option value="Procedure">Dermatology Procedure</option>
                  <option value="Emergency">Urgent / Walk-in</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Visit Reason / Chief Complaint</label>
                <input
                  type="text"
                  value={bookingForm.chief_complaint}
                  onChange={(e) => setBookingForm({ ...bookingForm, chief_complaint: e.target.value })}
                  placeholder="e.g. Acne Vulgaris, Hair Fall, Chemical Peel Session 2"
                  className="w-full bg-[#F7F8FC] p-2 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsBookingModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold rounded-xl shadow-xs disabled:opacity-50"
                >
                  {isSubmitting ? 'Booking...' : 'Confirm Booking'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Walk-In Registration Modal */}
      {isWalkinModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-modal max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#20243A]">Walk-In Patient Registration</h3>
                  <p className="text-xs text-slate-500">Fast 1-step registration & instant queue token</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setIsWalkinModalOpen(false);
                  setSearchParams({});
                }}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateWalkin} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Patient Full Name *</label>
                <input
                  type="text"
                  value={walkinForm.full_name}
                  onChange={(e) => setWalkinForm({ ...walkinForm, full_name: e.target.value })}
                  placeholder="e.g. Priya Sharma"
                  className="w-full bg-[#F7F8FC] p-2.5 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-teal-500 font-medium"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Mobile Phone *</label>
                  <input
                    type="tel"
                    value={walkinForm.phone}
                    onChange={(e) => setWalkinForm({ ...walkinForm, phone: e.target.value })}
                    placeholder="10-digit mobile"
                    className="w-full bg-[#F7F8FC] p-2.5 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-teal-500 font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Age</label>
                  <input
                    type="number"
                    value={walkinForm.age}
                    onChange={(e) => setWalkinForm({ ...walkinForm, age: e.target.value })}
                    placeholder="e.g. 28"
                    className="w-full bg-[#F7F8FC] p-2.5 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-teal-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Gender</label>
                  <select
                    value={walkinForm.gender}
                    onChange={(e) => setWalkinForm({ ...walkinForm, gender: e.target.value })}
                    className="w-full bg-[#F7F8FC] p-2.5 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-teal-500"
                  >
                    <option value="FEMALE">Female</option>
                    <option value="MALE">Male</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Consulting Doctor *</label>
                  <select
                    value={walkinForm.doctor_id}
                    onChange={(e) => setWalkinForm({ ...walkinForm, doctor_id: e.target.value })}
                    className="w-full bg-[#F7F8FC] p-2.5 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-teal-500"
                    required
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Visit Reason</label>
                <input
                  type="text"
                  value={walkinForm.visit_reason}
                  onChange={(e) => setWalkinForm({ ...walkinForm, visit_reason: e.target.value })}
                  placeholder="e.g. Skin consultation, Acute rash, Sudden outbreak"
                  className="w-full bg-[#F7F8FC] p-2.5 rounded-xl border border-[#E8ECF4] focus:outline-none focus:border-teal-500"
                />
              </div>

              <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200/60 text-teal-800 text-[11px] leading-relaxed">
                Walk-in will automatically create the patient record, allocate the next sequential waiting token, and add them to the doctor's live queue.
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsWalkinModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-teal-600 hover:bg-teal-700 active:bg-teal-800 text-white font-bold rounded-xl shadow-xs disabled:opacity-50"
                >
                  {isSubmitting ? 'Registering...' : 'Register & Check In'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
