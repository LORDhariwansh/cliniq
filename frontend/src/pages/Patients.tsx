import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import {
  Users,
  Search,
  UserPlus,
  Calendar,
  AlertCircle,
  CheckCircle2,
  Phone,
  Mail,
  MapPin,
  Clock,
  Sparkles,
  ShieldAlert,
  ChevronRight,
  FileText,
  Stethoscope,
  Pill,
  Camera,
  Receipt,
  AlertTriangle,
  ExternalLink,
  Plus,
  XCircle,
  MessageSquare,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

interface PatientMedicalHistory {
  fitzpatrick_type: string;
  skin_type: string;
  chief_complaint?: string;
  complaint_duration?: string;
  affected_body_areas: string[];
  symptoms: Record<string, boolean>;
  hair_complaint?: string;
  nail_complaint?: string;
  known_allergies?: string;
  known_triggers?: string;
  past_dermatology_treatments?: string;
}

interface PatientRecord {
  id: string;
  patient_id: string;
  first_name: string;
  last_name: string;
  full_name: string;
  age?: number;
  gender: string;
  phone: string;
  alternate_phone?: string;
  email?: string;
  address?: string;
  city?: string;
  referral_source: string;
  patient_category: string;
  created_at: string;
  medical_history?: PatientMedicalHistory;
}

interface PatientConsultation {
  id: string;
  encounter_date: string;
  doctor_name: string;
  chief_complaint: string;
  diagnosis_primary: string;
  treatment_plan?: string;
}

interface PatientPrescription {
  id: string;
  prescription_number: string;
  created_at: string;
  doctor_name: string;
  items_count: number;
}

interface PatientInvoice {
  id: string;
  invoice_number: string;
  invoice_date: string;
  grand_total: number;
  amount_paid: number;
  balance_due: number;
  payment_status: string;
}

const FITZPATRICK_TYPES = [
  { type: 'Type I', desc: 'Pale white; always burns, never tans' },
  { type: 'Type II', desc: 'White; usually burns, tans with difficulty' },
  { type: 'Type III', desc: 'White to light brown; sometimes mild burn, tans average' },
  { type: 'Type IV', desc: 'Moderate brown / Olive (Common Indian); rarely burns, tans easily' },
  { type: 'Type V', desc: 'Dark brown (Deep Indian); very rarely burns, tans very easily' },
  { type: 'Type VI', desc: 'Deeply pigmented dark brown to darkest brown' },
];

const BODY_AREAS = [
  'Face (Cheeks/Jawline)', 'Forehead/Nose', 'Scalp', 'Neck',
  'Chest', 'Upper Back', 'Arms/Hands', 'Legs/Feet', 'Full Body'
];

export const PatientsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isDoctorPortal = location.pathname.startsWith('/doctor');
  const isReceptionPortal = location.pathname.startsWith('/reception');

  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<PatientRecord | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'history' | 'consultations' | 'prescriptions' | 'billing'>('overview');

  // Sub-records for selected patient
  const [consultations, setConsultations] = useState<PatientConsultation[]>([]);
  const [prescriptions, setPrescriptions] = useState<PatientPrescription[]>([]);
  const [invoices, setInvoices] = useState<PatientInvoice[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [genderFilter, setGenderFilter] = useState<string>('ALL');
  const [isLoading, setIsLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  // New Patient Form State
  const [form, setForm] = useState({
    first_name: '',
    last_name: '',
    age: '',
    gender: 'Female',
    phone: '',
    alternate_phone: '',
    email: '',
    address: '',
    city: 'Mumbai',
    referral_source: 'Walk-in',
    patient_category: 'General',
    fitzpatrick_type: 'Type IV',
    skin_type: 'Combination',
    chief_complaint: '',
    complaint_duration: '',
    affected_body_areas: [] as string[],
    symptoms: {
      itching: false,
      burning: false,
      pain: false,
      redness: false,
      dryness: false,
    },
    known_allergies: '',
    known_triggers: '',
  });

  const fetchPatients = async (query = '') => {
    setIsLoading(true);
    try {
      const endpoint = query ? `/patients?q=${encodeURIComponent(query)}` : '/patients';
      const data = await apiRequest<PatientRecord[]>(endpoint);
      setPatients(data);
      if (data.length > 0 && !selectedPatient) {
        setSelectedPatient(data[0]);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load patients');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const q = searchParams.get('search') || searchParams.get('q') || '';
    if (q) setSearchQuery(q);
    fetchPatients(q);
    if (searchParams.get('action') === 'new') {
      setIsModalOpen(true);
    }
  }, [searchParams]);

  // Fetch patient sub-records when selected
  useEffect(() => {
    if (!selectedPatient) return;
    // Load consultations
    apiRequest<any[]>(`/consultations/patient/${selectedPatient.id}`)
      .then((data) => {
        setConsultations(
          (Array.isArray(data) ? data : []).map((c) => ({
            id: c.id,
            encounter_date: c.encounter_date || c.created_at?.slice(0, 10),
            doctor_name: c.doctor_name || 'Clinic Doctor',
            chief_complaint: c.chief_complaint || 'Dermatology Consultation',
            diagnosis_primary: c.diagnoses?.[0]?.diagnosis_name || c.assessment || 'Recorded Evaluation',
            treatment_plan: c.treatment_plan,
          }))
        );
      })
      .catch(() => setConsultations([]));

    // Load prescriptions
    apiRequest<any[]>(`/prescriptions/patient/${selectedPatient.id}`)
      .then((data) => {
        setPrescriptions(
          (Array.isArray(data) ? data : []).map((p) => ({
            id: p.id,
            prescription_number: p.prescription_number,
            created_at: p.prescription_date || p.created_at?.slice(0, 10),
            doctor_name: p.doctor_name || 'Doctor',
            items_count: p.items?.length || 0,
          }))
        );
      })
      .catch(() => setPrescriptions([]));

    // Load invoices
    apiRequest<any[]>(`/billing/invoices?patient_id=${selectedPatient.id}`)
      .then((data) => {
        setInvoices(
          (Array.isArray(data) ? data : []).map((inv) => ({
            id: inv.id,
            invoice_number: inv.invoice_number,
            invoice_date: inv.invoice_date,
            grand_total: inv.total_amount ?? inv.grand_total ?? 0,
            amount_paid: inv.amount_paid ?? 0,
            balance_due: inv.balance_amount ?? inv.balance_due ?? 0,
            payment_status: inv.status ?? inv.payment_status ?? 'UNPAID',
          }))
        );
      })
      .catch(() => setInvoices([]));
  }, [selectedPatient?.id]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchPatients(searchQuery);
  };

  const checkDuplicatePhone = async (phone: string) => {
    if (phone.length < 8) return;
    try {
      const res = await apiRequest<{ is_duplicate: boolean; matches: PatientRecord[] }>(
        `/patients/check-duplicates?phone=${encodeURIComponent(phone)}`
      );
      if (res.is_duplicate) {
        setDuplicateWarning(
          `Warning: Phone matches registered patient "${res.matches[0].full_name}" (${res.matches[0].patient_id}).`
        );
      } else {
        setDuplicateWarning(null);
      }
    } catch {
      // Ignore
    }
  };

  const handleCreatePatient = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);

    try {
      const payload = {
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        age: form.age ? parseInt(form.age) : undefined,
        gender: form.gender,
        phone: form.phone.trim(),
        alternate_phone: form.alternate_phone.trim() || undefined,
        email: form.email.trim() || undefined,
        address: form.address.trim() || undefined,
        city: form.city.trim() || undefined,
        referral_source: form.referral_source,
        patient_category: form.patient_category,
        medical_history: {
          fitzpatrick_type: form.fitzpatrick_type,
          skin_type: form.skin_type,
          chief_complaint: form.chief_complaint.trim() || undefined,
          complaint_duration: form.complaint_duration.trim() || undefined,
          affected_body_areas: form.affected_body_areas,
          symptoms: form.symptoms,
          known_allergies: form.known_allergies.trim() || undefined,
          known_triggers: form.known_triggers.trim() || undefined,
        },
      };

      const created = await apiRequest<PatientRecord>('/patients', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setIsModalOpen(false);
      setSuccessMsg(`Patient ${created.full_name} registered successfully with ID ${created.patient_id}!`);
      setTimeout(() => setSuccessMsg(null), 4000);

      // Reset form
      setForm({
        first_name: '',
        last_name: '',
        age: '',
        gender: 'Female',
        phone: '',
        alternate_phone: '',
        email: '',
        address: '',
        city: 'Mumbai',
        referral_source: 'Walk-in',
        patient_category: 'General',
        fitzpatrick_type: 'Type IV',
        skin_type: 'Combination',
        chief_complaint: '',
        complaint_duration: '',
        affected_body_areas: [],
        symptoms: { itching: false, burning: false, pain: false, redness: false, dryness: false },
        known_allergies: '',
        known_triggers: '',
      });
      setDuplicateWarning(null);

      await fetchPatients();
      setSelectedPatient(created);
    } catch (err: any) {
      setError(err.message || 'Failed to register patient');
    } finally {
      setIsSaving(false);
    }
  };

  const toggleArea = (area: string) => {
    setForm((prev) => {
      const exists = prev.affected_body_areas.includes(area);
      return {
        ...prev,
        affected_body_areas: exists
          ? prev.affected_body_areas.filter((a) => a !== area)
          : [...prev.affected_body_areas, area],
      };
    });
  };

  const filteredPatients = patients.filter((p) => {
    if (genderFilter !== 'ALL' && p.gender.toUpperCase() !== genderFilter) return false;
    return true;
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Notifications */}
      {successMsg && (
        <div className="p-4 bg-green-50 border border-green-200 text-green-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-green-600" />
          <span>{successMsg}</span>
        </div>
      )}
      {error && (
        <div className="p-4 bg-coral-50 border border-coral-200 text-coral-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <AlertCircle className="w-4 h-4 text-coral-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Top Header Card */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-[#E8ECF4] shadow-card">
        <div>
          <div className="flex items-center gap-2 text-purple-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Dermatology Medical Records</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Patient Profiles & Health Records
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Complete demographic details, Fitzpatrick phototyping, clinical encounters, past prescriptions, and billing ledger.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-2.5 px-5 py-3 bg-purple-600 hover:bg-purple-700 active:bg-purple-800 text-white rounded-xl text-sm font-bold shadow-md shadow-purple-500/25 transition-all"
          >
            <UserPlus className="w-4 h-4" />
            <span>+ Register Patient</span>
          </button>
        </div>
      </div>

      {/* Main Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Search & Patient List (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          {/* Search & Gender Filter Box */}
          <div className="bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-card space-y-3">
            <form onSubmit={handleSearchSubmit} className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by name, phone, PT ID..."
                className="w-full bg-[#F7F8FC] pl-9 pr-20 py-2 rounded-xl text-xs text-[#20243A] border border-[#E8ECF4] focus:outline-none focus:border-purple-500 focus:bg-white"
              />
              <button
                type="submit"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1 bg-purple-600 text-white rounded-lg text-xs font-bold hover:bg-purple-700"
              >
                Search
              </button>
            </form>

            {/* Filter Pills */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => setGenderFilter('ALL')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                  genderFilter === 'ALL'
                    ? 'bg-[#20243A] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                All ({patients.length})
              </button>
              <button
                onClick={() => setGenderFilter('FEMALE')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                  genderFilter === 'FEMALE'
                    ? 'bg-purple-600 text-white'
                    : 'bg-purple-50 text-purple-700 hover:bg-purple-100'
                }`}
              >
                Female
              </button>
              <button
                onClick={() => setGenderFilter('MALE')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all ${
                  genderFilter === 'MALE'
                    ? 'bg-blue-600 text-white'
                    : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                }`}
              >
                Male
              </button>
            </div>
          </div>

          {/* Patients List Box */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card overflow-hidden">
            <div className="p-3.5 bg-[#F7F8FC] border-b border-[#E8ECF4] flex items-center justify-between text-xs font-bold text-slate-600">
              <span>Directory ({filteredPatients.length})</span>
              <span className="text-[11px] text-slate-400">Click to inspect</span>
            </div>

            <div className="divide-y divide-[#E8ECF4] max-h-[620px] overflow-y-auto custom-scrollbar">
              {isLoading ? (
                <div className="p-8 text-center text-slate-400">
                  <div className="w-6 h-6 border-2 border-purple-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                  <p className="text-xs font-mono">Loading patient database...</p>
                </div>
              ) : filteredPatients.length > 0 ? (
                filteredPatients.map((p) => {
                  const isSelected = selectedPatient?.id === p.id;
                  return (
                    <div
                      key={p.id}
                      onClick={() => setSelectedPatient(p)}
                      className={`p-4 cursor-pointer transition-all flex items-center justify-between ${
                        isSelected
                          ? 'bg-purple-50/70 border-l-4 border-purple-600'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm ${
                            isSelected
                              ? 'bg-purple-600 text-white shadow-xs'
                              : 'bg-purple-100 text-purple-700'
                          }`}
                        >
                          {p.first_name.charAt(0)}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="font-bold text-[#20243A] text-sm leading-tight">
                              {p.full_name}
                            </h4>
                            <span className="text-[10px] font-mono text-purple-700 bg-purple-50 border border-purple-200 px-1.5 py-0.2 rounded font-bold">
                              {p.patient_id}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {p.gender} &bull; {p.age ? `${p.age} yrs` : 'Age N/A'} &bull;{' '}
                            <span className="font-mono text-slate-700">{p.phone}</span>
                          </p>
                          {p.medical_history?.fitzpatrick_type && (
                            <span className="inline-block text-[10px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.2 rounded mt-1">
                              {p.medical_history.fitzpatrick_type}
                            </span>
                          )}
                        </div>
                      </div>
                      <ChevronRight
                        className={`w-4 h-4 transition-transform ${
                          isSelected ? 'text-purple-600 translate-x-1' : 'text-slate-300'
                        }`}
                      />
                    </div>
                  );
                })
              ) : (
                <div className="p-8 text-center text-slate-400 text-xs">
                  No patients matching query. Click "+ Register Patient" to add one.
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Comprehensive Patient Profile & Timeline (7 cols) */}
        <div className="lg:col-span-7">
          {selectedPatient ? (
            <div className="space-y-4">
              {/* Patient Hero Card */}
              <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#E8ECF4]">
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-purple-600 to-teal-500 text-white flex items-center justify-center font-extrabold text-2xl shadow-md shadow-purple-500/20">
                      {selectedPatient.first_name.charAt(0)}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-xl font-extrabold text-[#20243A]">
                          {selectedPatient.full_name}
                        </h2>
                        <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-700 font-mono">
                          {selectedPatient.patient_id}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-slate-500 mt-1">
                        <span>{selectedPatient.gender}</span>
                        <span>&bull;</span>
                        <span>{selectedPatient.age ? `${selectedPatient.age} years` : 'Age N/A'}</span>
                        <span>&bull;</span>
                        <span className="font-mono text-[#20243A] font-semibold flex items-center gap-1">
                          <Phone className="w-3 h-3 text-teal-600" />
                          {selectedPatient.phone}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-2">
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200">
                          {selectedPatient.medical_history?.fitzpatrick_type || 'Fitzpatrick Type IV'}
                        </span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                          {selectedPatient.medical_history?.skin_type || 'Combination Skin'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Fast Action Buttons for this patient */}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() =>
                        navigate(
                          isReceptionPortal
                            ? `/reception/appointments?action=book&patient=${selectedPatient.id}`
                            : `/legacy/appointments?action=book&patient=${selectedPatient.id}`
                        )
                      }
                      className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      <span>Book Visit</span>
                    </button>
                    {isDoctorPortal && (
                      <button
                        onClick={() => navigate(`/doctor/consultation?patient=${selectedPatient.id}`)}
                        className="px-3 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5"
                      >
                        <Stethoscope className="w-3.5 h-3.5" />
                        <span>Consult</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Profile Tabs */}
                <div className="flex items-center gap-1 pt-4 overflow-x-auto custom-scrollbar">
                  <button
                    onClick={() => setActiveTab('overview')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                      activeTab === 'overview'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Overview
                  </button>
                  <button
                    onClick={() => setActiveTab('history')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                      activeTab === 'history'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Medical History & Allergies
                  </button>
                  <button
                    onClick={() => setActiveTab('consultations')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                      activeTab === 'consultations'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Consultations ({consultations.length})
                  </button>
                  <button
                    onClick={() => setActiveTab('prescriptions')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                      activeTab === 'prescriptions'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Prescriptions ({prescriptions.length})
                  </button>
                  <button
                    onClick={() => setActiveTab('billing')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
                      activeTab === 'billing'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Billing ({invoices.length})
                  </button>
                </div>
              </div>

              {/* Tab 1: Overview */}
              {activeTab === 'overview' && (
                <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-5 text-xs">
                  <div>
                    <h3 className="font-bold text-[#20243A] text-sm mb-3">Demographic & Contact Profile</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                      <div className="p-3 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4]">
                        <span className="text-[10px] font-bold text-slate-400 uppercase">City</span>
                        <p className="font-semibold text-[#20243A] mt-0.5">{selectedPatient.city || 'Mumbai'}</p>
                      </div>
                      <div className="p-3 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4]">
                        <span className="text-[10px] font-bold text-slate-400 uppercase">Category</span>
                        <p className="font-semibold text-[#20243A] mt-0.5">{selectedPatient.patient_category || 'General'}</p>
                      </div>
                      <div className="p-3 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4]">
                        <span className="text-[10px] font-bold text-slate-400 uppercase">Referral Source</span>
                        <p className="font-semibold text-[#20243A] mt-0.5">{selectedPatient.referral_source || 'Walk-in'}</p>
                      </div>
                    </div>
                  </div>

                  {selectedPatient.medical_history && (
                    <div>
                      <h3 className="font-bold text-[#20243A] text-sm mb-3">Dermatology Assessment Summary</h3>
                      <div className="p-4 rounded-xl bg-purple-50/50 border border-purple-200/60 space-y-3">
                        <div className="flex items-start justify-between">
                          <div>
                            <span className="text-[10px] font-bold text-purple-700 uppercase">Initial Chief Complaint</span>
                            <p className="font-bold text-[#20243A] text-sm mt-0.5">
                              {selectedPatient.medical_history.chief_complaint || 'General Skin Consultation'}
                            </p>
                          </div>
                          {selectedPatient.medical_history.complaint_duration && (
                            <span className="text-[11px] font-mono text-purple-700 bg-white px-2 py-0.5 rounded border border-purple-200">
                              Duration: {selectedPatient.medical_history.complaint_duration}
                            </span>
                          )}
                        </div>

                        {selectedPatient.medical_history.affected_body_areas?.length > 0 && (
                          <div>
                            <span className="text-[10px] font-bold text-purple-700 uppercase block mb-1">
                              Affected Body Areas
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {selectedPatient.medical_history.affected_body_areas.map((area) => (
                                <span
                                  key={area}
                                  className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-white text-slate-700 border border-purple-200"
                                >
                                  {area}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Tab 2: Medical History & Allergies */}
              {activeTab === 'history' && (
                <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4 text-xs">
                  {/* Allergies Highlight Card */}
                  <div className="p-4 rounded-xl bg-coral-50/70 border border-coral-200 flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-coral-600 flex-shrink-0 mt-0.5" />
                    <div>
                      <h4 className="font-bold text-coral-900 text-sm">Known Drug & Contact Allergies</h4>
                      <p className="text-coral-800 text-xs mt-0.5">
                        {selectedPatient.medical_history?.known_allergies || 'No drug or topical allergies recorded.'}
                      </p>
                    </div>
                  </div>

                  {/* Triggers & Past Treatments */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4]">
                      <h4 className="font-bold text-[#20243A] text-xs uppercase mb-1 text-slate-600">
                        Environmental & Food Triggers
                      </h4>
                      <p className="text-slate-700 leading-relaxed">
                        {selectedPatient.medical_history?.known_triggers || 'None reported.'}
                      </p>
                    </div>

                    <div className="p-4 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4]">
                      <h4 className="font-bold text-[#20243A] text-xs uppercase mb-1 text-slate-600">
                        Past Dermatology Treatments
                      </h4>
                      <p className="text-slate-700 leading-relaxed">
                        {selectedPatient.medical_history?.past_dermatology_treatments || 'None recorded.'}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 3: Consultations Timeline */}
              {activeTab === 'consultations' && (
                <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-[#20243A] text-sm">Clinical Encounters Timeline</h3>
                    {isDoctorPortal && (
                      <button
                        onClick={() => navigate(`/doctor/consultation?patient=${selectedPatient.id}`)}
                        className="px-3 py-1 bg-teal-600 text-white rounded-lg text-xs font-bold hover:bg-teal-700"
                      >
                        + New Encounter
                      </button>
                    )}
                  </div>

                  {consultations.length > 0 ? (
                    <div className="space-y-3">
                      {consultations.map((c) => (
                        <div
                          key={c.id}
                          className="p-4 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] hover:bg-slate-50 transition-colors"
                        >
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="font-bold text-teal-700 flex items-center gap-1.5">
                              <Calendar className="w-3.5 h-3.5" />
                              {c.encounter_date}
                            </span>
                            <span className="font-semibold text-slate-600">{c.doctor_name}</span>
                          </div>
                          <h4 className="font-bold text-[#20243A] text-sm mt-1">{c.diagnosis_primary}</h4>
                          <p className="text-xs text-slate-600 mt-0.5">Complaint: {c.chief_complaint}</p>
                          {c.treatment_plan && (
                            <p className="text-xs text-slate-500 mt-2 bg-white p-2.5 rounded-lg border border-[#E8ECF4]">
                              <strong>Plan:</strong> {c.treatment_plan}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-8 text-center text-slate-400 text-xs">
                      No recorded consultations yet. Click "+ New Encounter" to launch doctor EMR workspace.
                    </div>
                  )}
                </div>
              )}

              {/* Tab 4: Prescriptions */}
              {activeTab === 'prescriptions' && (
                <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-[#20243A] text-sm">Issued Prescriptions</h3>
                    {isDoctorPortal && (
                      <button
                        onClick={() => navigate(`/doctor/prescriptions?patient_id=${selectedPatient.id}`)}
                        className="px-3 py-1 bg-orange-500 text-white rounded-lg text-xs font-bold hover:bg-orange-600"
                      >
                        + Write Prescription
                      </button>
                    )}
                  </div>

                  {prescriptions.length > 0 ? (
                    <div className="space-y-2.5">
                      {prescriptions.map((p) => (
                        <div
                          key={p.id}
                          className="p-3.5 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] flex items-center justify-between text-xs"
                        >
                          <div>
                            <span className="font-mono font-bold text-orange-700 bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
                              {p.prescription_number}
                            </span>
                            <p className="font-semibold text-[#20243A] mt-1">
                              Issued on {p.created_at} &bull; {p.items_count} Medications
                            </p>
                          </div>
                          {isDoctorPortal && (
                            <button
                              onClick={() => navigate(`/doctor/prescriptions?patient_id=${selectedPatient.id}`)}
                              className="px-3 py-1 bg-white border border-[#E8ECF4] text-slate-700 font-bold rounded-lg hover:bg-slate-50"
                            >
                              View &amp; Print PDF
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-8 text-center text-slate-400 text-xs">
                      No prescriptions on file for this patient.
                    </div>
                  )}
                </div>
              )}

              {/* Tab 5: Billing */}
              {activeTab === 'billing' && (
                <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-[#20243A] text-sm">Billing Ledger &amp; Receipts</h3>
                    <button
                      onClick={() =>
                        navigate(
                          isReceptionPortal
                            ? `/reception/billing?patient=${selectedPatient.id}`
                            : `/legacy/billing?patient_id=${selectedPatient.id}`
                        )
                      }
                      className="px-3 py-1 bg-green-600 text-white rounded-lg text-xs font-bold hover:bg-green-700"
                    >
                      + New Invoice
                    </button>
                  </div>

                  {invoices.length > 0 ? (
                    <div className="space-y-2.5">
                      {invoices.map((inv) => (
                        <div
                          key={inv.id}
                          className="p-3.5 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] flex items-center justify-between text-xs"
                        >
                          <div>
                            <span className="font-mono font-bold text-green-700 bg-green-50 px-2 py-0.5 rounded border border-green-200">
                              {inv.invoice_number}
                            </span>
                            <p className="font-semibold text-[#20243A] mt-1">
                              Date: {inv.invoice_date} &bull; Total: ₹{inv.grand_total}
                            </p>
                          </div>
                          <div className="flex items-center gap-3">
                            <span
                              className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                                inv.payment_status === 'PAID'
                                  ? 'bg-green-100 text-green-700'
                                  : 'bg-orange-100 text-orange-700'
                              }`}
                            >
                              {inv.payment_status}
                            </span>
                            <button
                              onClick={() =>
                                navigate(
                                  isReceptionPortal
                                    ? `/reception/billing?patient=${selectedPatient.id}`
                                    : `/legacy/billing?patient_id=${selectedPatient.id}`
                                )
                              }
                              className="px-3 py-1 bg-white border border-[#E8ECF4] text-slate-700 font-bold rounded-lg hover:bg-slate-50"
                            >
                              Details
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-8 text-center text-slate-400 text-xs">
                      No invoices recorded for this patient.
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-dashed border-[#E8ECF4] p-16 text-center text-slate-400">
              <Users className="w-12 h-12 mx-auto text-slate-300 mb-3" />
              <h3 className="text-base font-bold text-slate-700">No Patient Selected</h3>
              <p className="text-xs text-slate-400 mt-1">
                Select a patient from the list on the left to review their complete clinical profile.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Register Patient Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white w-full max-w-3xl rounded-2xl shadow-modal border border-[#E8ECF4] overflow-hidden my-8">
            <div className="px-6 py-4 bg-[#F7F8FC] border-b border-[#E8ECF4] flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#20243A]">Register New Dermatology Patient</h3>
                <p className="text-xs text-slate-500">Auto-assigns unique sequential PT-ID and creates clinical record.</p>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleCreatePatient}
              className="p-6 space-y-5 text-xs max-h-[80vh] overflow-y-auto custom-scrollbar"
            >
              {duplicateWarning && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                  <span className="font-medium text-xs">{duplicateWarning}</span>
                </div>
              )}

              {/* Personal & Contact Details */}
              <div>
                <h4 className="font-bold text-purple-700 text-xs uppercase tracking-wider mb-2.5">
                  1. Personal & Contact Details
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">First Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Aarav"
                      value={form.first_name}
                      onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-purple-500 font-medium"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Last Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Sharma"
                      value={form.last_name}
                      onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-purple-500 font-medium"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Gender *</label>
                    <select
                      value={form.gender}
                      onChange={(e) => setForm({ ...form, gender: e.target.value })}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-purple-500 font-medium"
                    >
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Age</label>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      placeholder="e.g. 28"
                      value={form.age}
                      onChange={(e) => setForm({ ...form, age: e.target.value })}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-purple-500 font-medium"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Mobile Phone *</label>
                    <input
                      type="tel"
                      required
                      placeholder="e.g. 9876543210"
                      value={form.phone}
                      onChange={(e) => {
                        setForm({ ...form, phone: e.target.value });
                        checkDuplicatePhone(e.target.value);
                      }}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-mono focus:bg-white focus:outline-none focus:border-purple-500"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">City</label>
                    <input
                      type="text"
                      placeholder="City"
                      value={form.city}
                      onChange={(e) => setForm({ ...form, city: e.target.value })}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-purple-500"
                    />
                  </div>
                </div>
              </div>

              {/* Dermatology Phototype & Skin Type */}
              <div>
                <h4 className="font-bold text-teal-700 text-xs uppercase tracking-wider mb-2.5">
                  2. Dermatology Assessment & Phototyping
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Fitzpatrick Skin Phototype *</label>
                    <select
                      value={form.fitzpatrick_type}
                      onChange={(e) => setForm({ ...form, fitzpatrick_type: e.target.value })}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-teal-500"
                    >
                      {FITZPATRICK_TYPES.map((f) => (
                        <option key={f.type} value={f.type}>
                          {f.type} - {f.desc}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Skin Type *</label>
                    <select
                      value={form.skin_type}
                      onChange={(e) => setForm({ ...form, skin_type: e.target.value })}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-teal-500"
                    >
                      <option value="Oily">Oily</option>
                      <option value="Dry">Dry</option>
                      <option value="Combination">Combination</option>
                      <option value="Sensitive">Sensitive</option>
                      <option value="Normal">Normal</option>
                    </select>
                  </div>
                </div>

                <div className="mt-3">
                  <label className="block font-bold text-slate-700 mb-1">Chief Complaint</label>
                  <input
                    type="text"
                    placeholder="e.g. Acne flare up, Pigmentation on cheeks, Dandruff / Scalp itching"
                    value={form.chief_complaint}
                    onChange={(e) => setForm({ ...form, chief_complaint: e.target.value })}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-teal-500"
                  />
                </div>

                <div className="mt-3">
                  <label className="block font-bold text-slate-700 mb-1.5">Affected Body Regions</label>
                  <div className="flex flex-wrap gap-2">
                    {BODY_AREAS.map((area) => {
                      const active = form.affected_body_areas.includes(area);
                      return (
                        <button
                          key={area}
                          type="button"
                          onClick={() => toggleArea(area)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                            active
                              ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                              : 'bg-white text-slate-700 border-[#E8ECF4] hover:bg-slate-50'
                          }`}
                        >
                          {area}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Allergies & Triggers */}
              <div>
                <h4 className="font-bold text-coral-600 text-xs uppercase tracking-wider mb-2.5">
                  3. Allergies & Clinical Cautions
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Known Drug / Topical Allergies</label>
                    <input
                      type="text"
                      placeholder="e.g. Sulfa drugs, Benzoyl Peroxide"
                      value={form.known_allergies}
                      onChange={(e) => setForm({ ...form, known_allergies: e.target.value })}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-coral-500"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Triggers (Sun, Stress, Foods)</label>
                    <input
                      type="text"
                      placeholder="e.g. UV sunlight, Dairy, Spicy food"
                      value={form.known_triggers}
                      onChange={(e) => setForm({ ...form, known_triggers: e.target.value })}
                      className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-coral-500"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-purple-600 hover:bg-purple-700 active:bg-purple-800 text-white font-bold rounded-xl shadow-xs disabled:opacity-50"
                >
                  {isSaving ? 'Registering...' : 'Register Patient'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
