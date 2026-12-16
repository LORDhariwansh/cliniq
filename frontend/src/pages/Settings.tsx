import React, { useState, useEffect } from 'react';
import {
  Building2,
  Clock,
  Coins,
  FileSpreadsheet,
  Stethoscope,
  DoorClosed,
  Save,
  Plus,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Users,
  KeyRound,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { getSupabaseClient, isSupabaseReady, getFunctionUrl } from '../lib/supabase';
import { ClinicInfo, ClinicSettings } from '../types';

interface DoctorData {
  id: string;
  full_name: string;
  qualification: string;
  specialization: string;
  registration_number: string;
  phone?: string;
  email?: string;
  consultation_fee: number;
  appointment_duration: number;
  is_active: boolean;
}

interface RoomData {
  id: string;
  name: string;
  room_type: string;
  is_active: boolean;
}

export const SettingsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'profile' | 'fees' | 'hours' | 'docs' | 'doctors' | 'rooms' | 'staff'>('profile');
  const [clinic, setClinic] = useState<ClinicInfo | null>(null);
  const [settings, setSettings] = useState<ClinicSettings | null>(null);
  const [doctors, setDoctors] = useState<DoctorData[]>([]);
  const [rooms, setRooms] = useState<RoomData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // New Doctor Modal
  const [isDoctorModalOpen, setIsDoctorModalOpen] = useState(false);
  const [newDoctor, setNewDoctor] = useState({
    full_name: '',
    qualification: 'MBBS, MD (Dermatology)',
    specialization: 'Consultant Dermatologist',
    registration_number: '',
    phone: '',
    email: '',
    consultation_fee: 600,
    appointment_duration: 15,
  });

  // New Room Modal
  const [isRoomModalOpen, setIsRoomModalOpen] = useState(false);
  const [newRoom, setNewRoom] = useState({
    name: '',
    room_type: 'Consultation',
  });

  // Staff Accounts & Password Management (Supabase Auth)
  const [staffList, setStaffList] = useState<any[]>([]);
  const [newStaff, setNewStaff] = useState({ full_name: '', email: '', password: '', role: 'RECEPTIONIST', phone: '' });
  const [linkStaff, setLinkStaff] = useState({ full_name: '', email: '', role: 'RECEPTIONIST' });
  const [newPassword, setNewPassword] = useState('');
  const [isStaffBusy, setIsStaffBusy] = useState(false);

  const loadStaff = async () => {
    const client = getSupabaseClient();
    if (!isSupabaseReady() || !client) return;
    try {
      const { data: sessionData } = await client.auth.getSession();
      const jwt = sessionData?.session?.access_token;
      if (jwt) {
        const resp = await fetch(getFunctionUrl('staff-admin'), {
          headers: { Authorization: `Bearer ${jwt}` },
        }).catch(() => null);
        if (resp && resp.ok) {
          const json = await resp.json();
          setStaffList(Array.isArray(json.staff) ? json.staff : []);
          return;
        }
      }
      // Fallback to RBAC-enforced Postgres RPC when staff-admin Edge Function is not yet deployed
      const { data: rpcStaff } = await client.rpc('list_clinic_staff_profiles');
      if (Array.isArray(rpcStaff)) {
        setStaffList(rpcStaff);
      }
    } catch {
      // Caller lacks ADMIN/DOCTOR staff view privileges
    }
  };

  const handleLinkExistingAuthUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = getSupabaseClient();
    if (!client) return;
    setIsStaffBusy(true);
    setError(null);
    try {
      const { data, error: rpcErr } = await client.rpc('link_clinic_staff_profile', {
        p_email: linkStaff.email,
        p_role: linkStaff.role,
        p_full_name: linkStaff.full_name || null,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      setSaveSuccess(`Linked existing Auth user ${linkStaff.email} cleanly as ${data?.role || linkStaff.role}.`);
      setLinkStaff({ full_name: '', email: '', role: 'RECEPTIONIST' });
      await loadStaff();
      setTimeout(() => setSaveSuccess(null), 5000);
    } catch (err: any) {
      setError(err?.message || 'Unable to link Auth account.');
    } finally {
      setIsStaffBusy(false);
    }
  };

  const handleCreateStaffAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = getSupabaseClient();
    if (!client) return;
    setIsStaffBusy(true);
    setError(null);
    try {
      const { data: sessionData } = await client.auth.getSession();
      const jwt = sessionData?.session?.access_token;
      if (!jwt) throw new Error('Active session required');
      const resp = await fetch(getFunctionUrl('staff-admin'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
        },
        body: JSON.stringify({ action: 'create_staff', ...newStaff }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(json?.error || 'Deploy staff-admin Edge Function to provision accounts remotely.');
      setSaveSuccess(`Created ${newStaff.role} login for ${newStaff.email}`);
      setNewStaff({ full_name: '', email: '', password: '', role: 'RECEPTIONIST', phone: '' });
      await loadStaff();
    } catch (err: any) {
      setError(err?.message || 'Unable to create staff login');
    } finally {
      setIsStaffBusy(false);
    }
  };

  const handleChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = getSupabaseClient();
    if (!client || newPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    setIsStaffBusy(true);
    setError(null);
    try {
      const { error: upErr } = await client.auth.updateUser({ password: newPassword });
      if (upErr) throw new Error(upErr.message);
      setNewPassword('');
      setSaveSuccess('Your password has been updated cleanly in Supabase Auth.');
      setTimeout(() => setSaveSuccess(null), 4000);
    } catch (err: any) {
      setError(err?.message || 'Failed updating password');
    } finally {
      setIsStaffBusy(false);
    }
  };

  const loadData = async () => {
    setIsLoading(true);
    try {
      const clinicData = await apiRequest<ClinicInfo>('/clinic');
      setClinic(clinicData);
      setSettings(clinicData.settings || null);

      const [docsData, roomsData] = await Promise.all([
        apiRequest<DoctorData[]>('/clinic/doctors'),
        apiRequest<RoomData[]>('/clinic/rooms'),
      ]);
      setDoctors(docsData);
      setRooms(roomsData);
    } catch (err: any) {
      setError(err.message || 'Failed to load clinic settings');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clinic) return;
    setIsSaving(true);
    setError(null);
    setSaveSuccess(null);
    try {
      const updated = await apiRequest<ClinicInfo>('/clinic', {
        method: 'PUT',
        body: JSON.stringify({
          name: clinic.name,
          phone: clinic.phone,
          email: clinic.email,
          address: clinic.address,
          city: clinic.city,
          state: clinic.state,
          postal_code: clinic.postal_code,
          tax_id: clinic.tax_id,
        }),
      });
      setClinic(updated);
      setSaveSuccess('Clinic profile successfully updated.');
      setTimeout(() => setSaveSuccess(null), 3500);
    } catch (err: any) {
      setError(err.message || 'Failed to update clinic profile');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setIsSaving(true);
    setError(null);
    setSaveSuccess(null);
    try {
      const updated = await apiRequest<ClinicSettings>('/clinic/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(updated);
      setSaveSuccess('Operational settings successfully updated.');
      setTimeout(() => setSaveSuccess(null), 3500);
    } catch (err: any) {
      setError(err.message || 'Failed to update settings');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      await apiRequest<DoctorData>('/clinic/doctors', {
        method: 'POST',
        body: JSON.stringify(newDoctor),
      });
      setIsDoctorModalOpen(false);
      setNewDoctor({
        full_name: '',
        qualification: 'MBBS, MD (Dermatology)',
        specialization: 'Consultant Dermatologist',
        registration_number: '',
        phone: '',
        email: '',
        consultation_fee: 600,
        appointment_duration: 15,
      });
      const docsData = await apiRequest<DoctorData[]>('/clinic/doctors');
      setDoctors(docsData);
      setSaveSuccess('Doctor profile successfully created.');
      setTimeout(() => setSaveSuccess(null), 3500);
    } catch (err: any) {
      setError(err.message || 'Failed to create doctor');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      await apiRequest<RoomData>('/clinic/rooms', {
        method: 'POST',
        body: JSON.stringify(newRoom),
      });
      setIsRoomModalOpen(false);
      setNewRoom({ name: '', room_type: 'Consultation' });
      const roomsData = await apiRequest<RoomData[]>('/clinic/rooms');
      setRooms(roomsData);
      setSaveSuccess('Room added successfully.');
      setTimeout(() => setSaveSuccess(null), 3500);
    } catch (err: any) {
      setError(err.message || 'Failed to add room');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="h-96 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-slate-500">
          <div className="w-7 h-7 border-2 border-sky-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-xs font-mono">Loading clinic configuration...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl pb-12">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sky-600 text-xs font-semibold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Clinic Administration</span>
          </div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Clinic Settings & Configuration</h2>
          <p className="text-slate-500 text-xs mt-0.5">
            Configure clinic identity, doctors, rooms, consultation fees, and operational policies.
          </p>
        </div>
      </div>

      {/* Notifications */}
      {saveSuccess && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs flex items-center gap-2.5 animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span className="font-medium">{saveSuccess}</span>
        </div>
      )}

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          <span className="font-medium">{error}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
        <button
          onClick={() => setActiveTab('profile')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTab === 'profile'
              ? 'bg-[#20243A] text-white shadow-xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E8ECF4]'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>Clinic Identity</span>
        </button>

        <button
          onClick={() => setActiveTab('fees')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTab === 'fees'
              ? 'bg-[#20243A] text-white shadow-xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E8ECF4]'
          }`}
        >
          <Coins className="w-4 h-4" />
          <span>Consultation & Fees</span>
        </button>

        <button
          onClick={() => setActiveTab('hours')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTab === 'hours'
              ? 'bg-[#20243A] text-white shadow-xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E8ECF4]'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span>Working Hours</span>
        </button>

        <button
          onClick={() => setActiveTab('docs')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTab === 'docs'
              ? 'bg-[#20243A] text-white shadow-xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E8ECF4]'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>Numbering & Layout</span>
        </button>

        <button
          onClick={() => setActiveTab('doctors')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTab === 'doctors'
              ? 'bg-[#20243A] text-white shadow-xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E8ECF4]'
          }`}
        >
          <Stethoscope className="w-4 h-4" />
          <span>Consulting Doctors ({doctors.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('rooms')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTab === 'rooms'
              ? 'bg-[#20243A] text-white shadow-xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E8ECF4]'
          }`}
        >
          <DoorClosed className="w-4 h-4" />
          <span>Rooms ({rooms.length})</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('staff');
            loadStaff();
          }}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTab === 'staff'
              ? 'bg-[#20243A] text-white shadow-xs'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E8ECF4]'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Staff &amp; Passwords</span>
        </button>
      </div>

      {/* Tab 1: Clinic Profile */}
      {activeTab === 'profile' && clinic && (
        <form onSubmit={handleSaveProfile} className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Clinic Name *</label>
              <input
                type="text"
                required
                value={clinic.name}
                onChange={(e) => setClinic({ ...clinic, name: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Clinic Code</label>
              <input
                type="text"
                disabled
                value={clinic.code}
                className="w-full text-sm bg-slate-100 border border-slate-200 rounded-lg p-2.5 text-slate-500 font-mono cursor-not-allowed"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Primary Phone *</label>
              <input
                type="text"
                required
                value={clinic.phone || ''}
                onChange={(e) => setClinic({ ...clinic, phone: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Clinic Email</label>
              <input
                type="email"
                value={clinic.email || ''}
                onChange={(e) => setClinic({ ...clinic, email: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Physical Address</label>
              <textarea
                rows={2}
                value={clinic.address || ''}
                onChange={(e) => setClinic({ ...clinic, address: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">City</label>
              <input
                type="text"
                value={clinic.city || ''}
                onChange={(e) => setClinic({ ...clinic, city: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">State</label>
              <input
                type="text"
                value={clinic.state || ''}
                onChange={(e) => setClinic({ ...clinic, state: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Postal Code</label>
              <input
                type="text"
                value={clinic.postal_code || ''}
                onChange={(e) => setClinic({ ...clinic, postal_code: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Tax ID / GSTIN / Reg No</label>
              <input
                type="text"
                value={clinic.tax_id || ''}
                onChange={(e) => setClinic({ ...clinic, tax_id: e.target.value })}
                placeholder="e.g. 27AAAAA0000A1Z5"
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500 font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-100">
            <button
              type="submit"
              disabled={isSaving}
              className="flex items-center gap-2 px-5 py-2.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? 'Saving Profile...' : 'Save Clinic Profile'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Tab 2: Consultation & Fees */}
      {activeTab === 'fees' && settings && (
        <form onSubmit={handleSaveSettings} className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Currency Code</label>
              <input
                type="text"
                value={settings.currency}
                onChange={(e) => setSettings({ ...settings, currency: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Currency Symbol</label>
              <input
                type="text"
                value={settings.currency_symbol}
                onChange={(e) => setSettings({ ...settings, currency_symbol: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Timezone</label>
              <input
                type="text"
                value={settings.timezone}
                onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Default Consultation Fee (₹)</label>
              <input
                type="number"
                min={0}
                step={50}
                value={settings.default_consultation_fee}
                onChange={(e) => setSettings({ ...settings, default_consultation_fee: parseFloat(e.target.value) || 0 })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white font-mono font-bold"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Default Follow-up Fee (₹)</label>
              <input
                type="number"
                min={0}
                step={50}
                value={settings.default_follow_up_fee}
                onChange={(e) => setSettings({ ...settings, default_follow_up_fee: parseFloat(e.target.value) || 0 })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white font-mono font-bold"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Appointment Duration (Minutes)</label>
              <input
                type="number"
                min={5}
                max={60}
                value={settings.default_appointment_duration}
                onChange={(e) => setSettings({ ...settings, default_appointment_duration: parseInt(e.target.value) || 15 })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Default Service Tax Rate (%)</label>
              <input
                type="number"
                min={0}
                max={28}
                step={0.5}
                value={settings.default_tax_rate}
                onChange={(e) => setSettings({ ...settings, default_tax_rate: parseFloat(e.target.value) || 0 })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:bg-white font-mono"
              />
              <p className="text-[10px] text-slate-400 mt-1">Medical consultations in India are typically exempt from GST.</p>
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-100">
            <button
              type="submit"
              disabled={isSaving}
              className="flex items-center gap-2 px-5 py-2.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? 'Saving...' : 'Save Fee Configuration'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Tab 3: Working Hours */}
      {activeTab === 'hours' && settings && (
        <form onSubmit={handleSaveSettings} className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm space-y-5">
          <div className="space-y-3">
            {['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => {
              const dayConfig = settings.working_hours[day] || { start: '09:00', end: '20:00' };
              const isHoliday = settings.weekly_holidays.includes(day.charAt(0).toUpperCase() + day.slice(1));

              return (
                <div key={day} className="flex items-center justify-between p-3 rounded-lg border border-slate-100 bg-slate-50 text-xs">
                  <span className="w-32 font-semibold text-slate-800 capitalize">{day}</span>

                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isHoliday}
                        onChange={(e) => {
                          const capDay = day.charAt(0).toUpperCase() + day.slice(1);
                          let newHolidays = [...settings.weekly_holidays];
                          if (e.target.checked) {
                            if (!newHolidays.includes(capDay)) newHolidays.push(capDay);
                          } else {
                            newHolidays = newHolidays.filter((h) => h !== capDay);
                          }
                          setSettings({ ...settings, weekly_holidays: newHolidays });
                        }}
                        className="rounded text-sky-600 focus:ring-sky-500"
                      />
                      <span className="text-slate-600">Weekly Off</span>
                    </label>

                    {!isHoliday && (
                      <div className="flex items-center gap-2">
                        <input
                          type="time"
                          value={dayConfig.start}
                          onChange={(e) => {
                            const newHours = { ...settings.working_hours };
                            newHours[day] = { ...dayConfig, start: e.target.value };
                            setSettings({ ...settings, working_hours: newHours });
                          }}
                          className="bg-white border border-slate-200 rounded px-2 py-1 text-slate-700 text-xs font-mono"
                        />
                        <span className="text-slate-400">to</span>
                        <input
                          type="time"
                          value={dayConfig.end}
                          onChange={(e) => {
                            const newHours = { ...settings.working_hours };
                            newHours[day] = { ...dayConfig, end: e.target.value };
                            setSettings({ ...settings, working_hours: newHours });
                          }}
                          className="bg-white border border-slate-200 rounded px-2 py-1 text-slate-700 text-xs font-mono"
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-100">
            <button
              type="submit"
              disabled={isSaving}
              className="flex items-center gap-2 px-5 py-2.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? 'Saving...' : 'Save Working Hours'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Tab 4: Numbering & Print Layout */}
      {activeTab === 'docs' && settings && (
        <form onSubmit={handleSaveSettings} className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Patient ID Prefix</label>
              <input
                type="text"
                value={settings.patient_id_prefix}
                onChange={(e) => setSettings({ ...settings, patient_id_prefix: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 font-mono font-bold"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Invoice Prefix</label>
              <input
                type="text"
                value={settings.invoice_prefix}
                onChange={(e) => setSettings({ ...settings, invoice_prefix: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 font-mono font-bold"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Prescription Prefix</label>
              <input
                type="text"
                value={settings.prescription_prefix}
                onChange={(e) => setSettings({ ...settings, prescription_prefix: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 font-mono font-bold"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Receipt Prefix</label>
              <input
                type="text"
                value={settings.receipt_prefix}
                onChange={(e) => setSettings({ ...settings, receipt_prefix: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 font-mono font-bold"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Prescription Footer Note</label>
              <textarea
                rows={2}
                value={settings.prescription_footer || ''}
                onChange={(e) => setSettings({ ...settings, prescription_footer: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Invoice Footer Note</label>
              <textarea
                rows={2}
                value={settings.invoice_footer || ''}
                onChange={(e) => setSettings({ ...settings, invoice_footer: e.target.value })}
                className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
              />
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-100">
            <button
              type="submit"
              disabled={isSaving}
              className="flex items-center gap-2 px-5 py-2.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? 'Saving...' : 'Save Layout & Numbering'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Tab 5: Doctor Management */}
      {activeTab === 'doctors' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              onClick={() => setIsDoctorModalOpen(true)}
              className="flex items-center gap-2 px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold shadow-sm transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>Add Consulting Doctor</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {doctors.map((doc) => (
              <div key={doc.id} className="bg-white p-5 rounded-xl border border-slate-200/80 shadow-sm flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">{doc.full_name}</h4>
                      <p className="text-xs text-sky-600 font-medium">{doc.specialization}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">{doc.qualification}</p>
                    </div>
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Active
                    </span>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs text-slate-600">
                    <div>
                      <span className="text-slate-400 block text-[10px]">Medical Council Reg</span>
                      <span className="font-mono font-medium">{doc.registration_number}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10px]">Consultation Fee</span>
                      <span className="font-semibold text-slate-800">₹ {doc.consultation_fee}</span>
                    </div>
                    {doc.phone && (
                      <div className="col-span-2">
                        <span className="text-slate-400 block text-[10px]">Phone</span>
                        <span>{doc.phone}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Add Doctor Modal */}
          {isDoctorModalOpen && (
            <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-100 overflow-hidden animate-fadeIn">
                <div className="px-6 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-800">Add Consulting Doctor</h3>
                  <button onClick={() => setIsDoctorModalOpen(false)} className="text-slate-400 hover:text-slate-600 text-sm">
                    ✕
                  </button>
                </div>
                <form onSubmit={handleAddDoctor} className="p-6 space-y-3.5 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="Dr. Full Name"
                      value={newDoctor.full_name}
                      onChange={(e) => setNewDoctor({ ...newDoctor, full_name: e.target.value })}
                      className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Qualification *</label>
                      <input
                        type="text"
                        required
                        value={newDoctor.qualification}
                        onChange={(e) => setNewDoctor({ ...newDoctor, qualification: e.target.value })}
                        className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Registration Number *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. MMC-2018-09-88"
                        value={newDoctor.registration_number}
                        onChange={(e) => setNewDoctor({ ...newDoctor, registration_number: e.target.value })}
                        className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Specialization</label>
                    <input
                      type="text"
                      value={newDoctor.specialization}
                      onChange={(e) => setNewDoctor({ ...newDoctor, specialization: e.target.value })}
                      className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Consultation Fee (₹)</label>
                      <input
                        type="number"
                        min={0}
                        step={50}
                        value={newDoctor.consultation_fee}
                        onChange={(e) => setNewDoctor({ ...newDoctor, consultation_fee: parseFloat(e.target.value) || 0 })}
                        className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 font-mono font-bold"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Contact Phone</label>
                      <input
                        type="text"
                        value={newDoctor.phone}
                        onChange={(e) => setNewDoctor({ ...newDoctor, phone: e.target.value })}
                        className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setIsDoctorModalOpen(false)}
                      className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg font-semibold hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSaving}
                      className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg font-semibold shadow-sm"
                    >
                      {isSaving ? 'Adding...' : 'Add Doctor'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 6: Room Management */}
      {activeTab === 'rooms' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              onClick={() => setIsRoomModalOpen(true)}
              className="flex items-center gap-2 px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold shadow-sm transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>Add Clinic Room</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {rooms.map((room) => (
              <div key={room.id} className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-sm flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-slate-800">{room.name}</h4>
                  <span className="inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600">
                    {room.room_type}
                  </span>
                </div>
                <div className="w-8 h-8 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center">
                  <DoorClosed className="w-4 h-4" />
                </div>
              </div>
            ))}
          </div>

          {/* Add Room Modal */}
          {isRoomModalOpen && (
            <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-100 overflow-hidden animate-fadeIn">
                <div className="px-6 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-800">Add Clinic Room</h3>
                  <button onClick={() => setIsRoomModalOpen(false)} className="text-slate-400 hover:text-slate-600 text-sm">
                    ✕
                  </button>
                </div>
                <form onSubmit={handleAddRoom} className="p-6 space-y-3.5 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Room Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Laser Suite 2, Consultation 3"
                      value={newRoom.name}
                      onChange={(e) => setNewRoom({ ...newRoom, name: e.target.value })}
                      className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Room Type</label>
                    <select
                      value={newRoom.room_type}
                      onChange={(e) => setNewRoom({ ...newRoom, room_type: e.target.value })}
                      className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                    >
                      <option value="Consultation">Consultation Room</option>
                      <option value="Procedure">Procedure / Minor OT</option>
                      <option value="Laser">Laser Suite</option>
                      <option value="Cosmetology">Cosmetology / Facial Room</option>
                      <option value="Pharmacy">Pharmacy Counter</option>
                    </select>
                  </div>

                  <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setIsRoomModalOpen(false)}
                      className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg font-semibold hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSaving}
                      className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg font-semibold shadow-sm"
                    >
                      {isSaving ? 'Adding...' : 'Add Room'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 7: Staff Accounts & Password Security */}
      {activeTab === 'staff' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm space-y-4">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-teal-600" />
              <h3 className="text-sm font-bold text-slate-900">Change My Login Password</h3>
            </div>
            <form onSubmit={handleChangeOwnPassword} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">New Password (min 8 chars)</label>
                <input
                  type="password"
                  minLength={8}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter strong new password"
                  className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
                />
              </div>
              <button
                type="submit"
                disabled={isStaffBusy}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-lg font-bold text-xs"
              >
                {isStaffBusy ? 'Updating...' : 'Update Password'}
              </button>
            </form>

            {staffList.length > 0 && (
              <div className="pt-4 border-t border-slate-100 space-y-2">
                <h4 className="text-xs font-bold text-slate-700">Active Clinic Accounts</h4>
                {staffList.map((s: any) => (
                  <div key={s.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold text-slate-800">{s.full_name}</p>
                      <p className="text-slate-500">{s.email}</p>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 font-bold text-[10px]">
                      {(
                        Array.isArray(s.roles)
                          ? s.roles
                          : (s.user_roles || []).map((ur: any) => ur?.roles?.name)
                      )
                        .filter(Boolean)
                        .join(', ') || 'STAFF'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm space-y-4">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-bold text-slate-900">Provision Receptionist / Doctor Login</h3>
            </div>
            <p className="text-xs text-slate-500">
              Creates an isolated role-bound login via the <code className="font-mono">staff-admin</code> Supabase Edge Function.
            </p>
            <form onSubmit={handleCreateStaffAccount} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={newStaff.full_name}
                  onChange={(e) => setNewStaff({ ...newStaff, full_name: e.target.value })}
                  placeholder="e.g. Priya Sharma"
                  className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Staff Email *</label>
                  <input
                    type="email"
                    required
                    value={newStaff.email}
                    onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                    placeholder="reception2@cliniq.local"
                    className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Portal Role *</label>
                  <select
                    value={newStaff.role}
                    onChange={(e) => setNewStaff({ ...newStaff, role: e.target.value })}
                    className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
                  >
                    <option value="RECEPTIONIST">Receptionist (Front Desk)</option>
                    <option value="DOCTOR">Consulting Doctor</option>
                    <option value="PHARMACIST">Pharmacist</option>
                    <option value="ADMIN">Clinic Administrator</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Initial Password (min 8 chars) *</label>
                <input
                  type="password"
                  minLength={8}
                  required
                  value={newStaff.password}
                  onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })}
                  placeholder="Temporary password"
                  className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
                />
              </div>
              <button
                type="submit"
                disabled={isStaffBusy}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs shadow-xs"
              >
                {isStaffBusy ? 'Creating Account...' : 'Create Staff Account'}
              </button>
            </form>

            <div className="pt-4 border-t border-slate-100 space-y-3">
              <h4 className="text-xs font-bold text-slate-800">Link Pre-Registered Supabase Auth User</h4>
              <p className="text-[11px] text-slate-500">
                Link an email already created in Supabase Authentication without creating duplicate Auth users.
              </p>
              <form onSubmit={handleLinkExistingAuthUser} className="space-y-2.5 text-xs">
                <input
                  type="email"
                  required
                  value={linkStaff.email}
                  onChange={(e) => setLinkStaff({ ...linkStaff, email: e.target.value })}
                  placeholder="existing-staff@clinic.com"
                  className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={linkStaff.full_name}
                    onChange={(e) => setLinkStaff({ ...linkStaff, full_name: e.target.value })}
                    placeholder="Display Name (optional)"
                    className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
                  />
                  <select
                    value={linkStaff.role}
                    onChange={(e) => setLinkStaff({ ...linkStaff, role: e.target.value })}
                    className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
                  >
                    <option value="RECEPTIONIST">Receptionist</option>
                    <option value="PHARMACIST">Pharmacist</option>
                    <option value="DOCTOR">Doctor (Admin only)</option>
                    <option value="ADMIN">Clinic Admin (Admin only)</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={isStaffBusy}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs"
                >
                  {isStaffBusy ? 'Linking...' : 'Link Existing Auth User'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
