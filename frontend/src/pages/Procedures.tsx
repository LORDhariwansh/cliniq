import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  Package,
  Plus,
  Search,
  CheckCircle2,
  AlertCircle,
  Calendar,
  User,
  Clock,
  Sparkles,
  Zap,
  Check,
  ChevronRight,
  Layers,
  X,
  XCircle,
  ShieldCheck,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

interface PatientOption {
  id: string;
  patient_id: string;
  first_name: string;
  last_name: string;
  phone: string;
}

interface ProcedureCatalogueItem {
  id: string;
  code: string;
  name: string;
  category: string;
  default_price: number;
  duration_minutes: number;
  body_area: string;
  aftercare_instructions?: string;
}

interface TreatmentPackageItem {
  id: string;
  code: string;
  name: string;
  category: string;
  total_sessions: number;
  package_price: number;
  validity_months: number;
  description?: string;
}

interface PatientPackageRecord {
  id: string;
  package_number: string;
  package_name: string;
  patient_name: string;
  patient_number: string;
  purchase_date: string;
  expiry_date: string;
  total_sessions: number;
  completed_sessions: number;
  remaining_sessions: number;
  status: string;
}

interface ProcedureSessionRecord {
  id: string;
  procedure_name: string;
  doctor_name?: string;
  patient_name: string;
  session_number: number;
  session_date: string;
  machine_used?: string;
  body_area: string;
  clinician_notes?: string;
  post_procedure_reaction?: string;
  status: string;
}

export const ProceduresPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const urlPatientId = searchParams.get('patientId') || searchParams.get('patient_id');

  const [activeTab, setActiveTab] = useState<'PACKAGES' | 'SESSIONS' | 'CATALOGUE'>('PACKAGES');

  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>(urlPatientId || '');
  const [selectedPatient, setSelectedPatient] = useState<PatientOption | null>(null);

  const [catalogue, setCatalogue] = useState<ProcedureCatalogueItem[]>([]);
  const [packages, setPackages] = useState<TreatmentPackageItem[]>([]);
  const [patientPackages, setPatientPackages] = useState<PatientPackageRecord[]>([]);
  const [sessions, setSessions] = useState<ProcedureSessionRecord[]>([]);

  // Modals
  const [isRecordSessionOpen, setIsRecordSessionOpen] = useState(false);
  const [isAssignPackageOpen, setIsAssignPackageOpen] = useState(false);

  // Record Session Form
  const [sessionProcedureId, setSessionProcedureId] = useState('');
  const [sessionPackageId, setSessionPackageId] = useState('');
  const [sessionDate, setSessionDate] = useState(new Date().toISOString().split('T')[0]);
  const [machineUsed, setMachineUsed] = useState('Candela GentleLase Pro (Alexandrite 755nm)');
  const [energyParams, setEnergyParams] = useState('Fluence: 14 J/cm², Pulse duration: 3ms, Spot: 18mm');
  const [bodyArea, setBodyArea] = useState('Full Face');
  const [clinicianNotes, setClinicianNotes] = useState('Tolerated well. Mild erythema noted.');
  const [postReaction, setPostReaction] = useState('Mild transient erythema');

  // Assign Package Form
  const [selectedPkgId, setSelectedPkgId] = useState('');
  const [pkgNotes, setPkgNotes] = useState('');

  // Status & Feedback
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    loadPrerequisites();
  }, []);

  useEffect(() => {
    if (selectedPatientId) {
      const match = patients.find((p) => p.id === selectedPatientId);
      if (match) setSelectedPatient(match);
      fetchPatientData(selectedPatientId);
    }
  }, [selectedPatientId, patients]);

  const loadPrerequisites = async () => {
    try {
      const [ptsData, catData, pkgData] = await Promise.all([
        apiRequest<any[]>('/patients'),
        apiRequest<ProcedureCatalogueItem[]>('/procedures/catalogue'),
        apiRequest<TreatmentPackageItem[]>('/procedures/packages'),
      ]);

      const mappedPts: PatientOption[] = ptsData.map((p: any) => ({
        id: p.id,
        patient_id: p.patient_id,
        first_name: p.first_name,
        last_name: p.last_name,
        phone: p.phone,
      }));
      setPatients(mappedPts);

      if (urlPatientId) {
        setSelectedPatientId(urlPatientId);
      } else if (mappedPts.length > 0) {
        setSelectedPatientId(mappedPts[0].id);
      }

      setCatalogue(catData);
      if (catData.length > 0) setSessionProcedureId(catData[0].id);

      setPackages(pkgData);
      if (pkgData.length > 0) setSelectedPkgId(pkgData[0].id);
    } catch (err) {
      console.error('Failed to load procedure prerequisites:', err);
    }
  };

  const fetchPatientData = async (pId: string) => {
    try {
      const [ppData, sData] = await Promise.all([
        apiRequest<PatientPackageRecord[]>(`/procedures/patient-packages/patient/${pId}`),
        apiRequest<ProcedureSessionRecord[]>(`/procedures/sessions/patient/${pId}`),
      ]);
      setPatientPackages(ppData);
      setSessions(sData);
    } catch (err) {
      console.error('Failed to load patient procedure records:', err);
    }
  };

  const handleRecordSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatientId) {
      setErrorMessage('Please select a patient');
      return;
    }
    if (!sessionProcedureId) {
      setErrorMessage('Please select a procedure');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const payload = {
      patient_id: selectedPatientId,
      procedure_id: sessionProcedureId,
      patient_package_id: sessionPackageId || null,
      session_date: sessionDate,
      machine_used: machineUsed,
      energy_parameters: { notes: energyParams },
      body_area: bodyArea,
      clinician_notes: clinicianNotes,
      post_procedure_reaction: postReaction,
    };

    try {
      await apiRequest('/procedures/sessions', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setSuccessMessage('Procedure session successfully logged & deducted from package!');
      setIsRecordSessionOpen(false);
      fetchPatientData(selectedPatientId);
    } catch (err: any) {
      setErrorMessage(err.message || 'Error recording session');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAssignPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatientId || !selectedPkgId) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const payload = {
      patient_id: selectedPatientId,
      package_id: selectedPkgId,
      notes: pkgNotes || null,
    };

    try {
      await apiRequest('/procedures/patient-packages', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setSuccessMessage('Treatment package assigned to patient with punch card initialized!');
      setIsAssignPackageOpen(false);
      fetchPatientData(selectedPatientId);
    } catch (err: any) {
      setErrorMessage(err.message || 'Error assigning package');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Notifications */}
      {successMessage && (
        <div className="p-4 bg-green-50 border border-green-200 text-green-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-green-600" />
          <span>{successMessage}</span>
        </div>
      )}
      {errorMessage && (
        <div className="p-4 bg-coral-50 border border-coral-200 text-coral-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <AlertCircle className="w-4 h-4 text-coral-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Header Card */}
      <div className="bg-white p-6 rounded-2xl border border-[#E8ECF4] shadow-card flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-coral-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Cosmetic & Aesthetic Dermatology</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Procedures & Treatment Packages
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Laser hair removal, chemical peels, PRP therapy, multi-session punch cards, and machine fluence logs.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsAssignPackageOpen(true)}
            className="flex items-center gap-2 px-4 py-2.5 bg-coral-500 hover:bg-coral-600 text-white rounded-xl text-xs font-bold shadow-md shadow-coral-500/20 transition-all"
          >
            <Package className="w-4 h-4" />
            <span>+ Enroll in Package</span>
          </button>
          <button
            onClick={() => setIsRecordSessionOpen(true)}
            className="flex items-center gap-2 px-4 py-2.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold shadow-md shadow-teal-500/20 transition-all"
          >
            <Activity className="w-4 h-4" />
            <span>+ Log Procedure Session</span>
          </button>
        </div>
      </div>

      {/* Tabs Bar */}
      <div className="flex items-center gap-2 border-b border-[#E8ECF4] pb-2">
        <button
          onClick={() => setActiveTab('PACKAGES')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'PACKAGES'
              ? 'bg-coral-500 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Active Package Punch Cards ({patientPackages.length})
        </button>
        <button
          onClick={() => setActiveTab('SESSIONS')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'SESSIONS'
              ? 'bg-teal-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Logged Sessions History ({sessions.length})
        </button>
        <button
          onClick={() => setActiveTab('CATALOGUE')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'CATALOGUE'
              ? 'bg-purple-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Procedure Catalogue & Pricing ({catalogue.length})
        </button>
      </div>

      {/* Main Content Area */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Patient Selector (4 cols) */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-5 space-y-3">
            <h3 className="font-bold text-[#20243A] text-xs uppercase tracking-wider flex items-center gap-2">
              <User className="w-4 h-4 text-coral-600" />
              Patient Selection
            </h3>
            <div className="space-y-1.5 max-h-96 overflow-y-auto custom-scrollbar">
              {patients.map((p) => {
                const isSelected = p.id === selectedPatientId;
                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedPatientId(p.id)}
                    className={`p-3 rounded-xl cursor-pointer transition-all text-xs flex items-center justify-between ${
                      isSelected
                        ? 'bg-coral-500 text-white shadow-xs'
                        : 'bg-[#F7F8FC] hover:bg-slate-100 text-[#20243A]'
                    }`}
                  >
                    <div>
                      <p className="font-bold">{p.first_name} {p.last_name}</p>
                      <p className={`text-[10px] font-mono ${isSelected ? 'text-coral-100' : 'text-slate-400'}`}>
                        {p.patient_id} &bull; {p.phone}
                      </p>
                    </div>
                    {isSelected && <CheckCircle2 className="w-4 h-4 text-white" />}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Tabbed View (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          {/* TAB 1: PUNCH CARDS */}
          {activeTab === 'PACKAGES' && (
            <div className="space-y-4">
              {patientPackages.length > 0 ? (
                patientPackages.map((pkg) => (
                  <div
                    key={pkg.id}
                    className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 relative overflow-hidden"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[#E8ECF4]">
                      <div>
                        <span className="text-[10px] font-bold text-coral-600 bg-coral-50 border border-coral-200 px-2 py-0.5 rounded-full font-mono uppercase">
                          {pkg.package_number}
                        </span>
                        <h3 className="text-base font-bold text-[#20243A] mt-1">{pkg.package_name}</h3>
                        <p className="text-xs text-slate-500">
                          Purchased {pkg.purchase_date} &bull; Valid till {pkg.expiry_date}
                        </p>
                      </div>

                      <div className="text-right">
                        <span className="text-xs font-bold text-slate-500">Remaining</span>
                        <p className="text-2xl font-extrabold text-coral-600 font-mono">
                          {pkg.remaining_sessions} / {pkg.total_sessions}
                        </p>
                      </div>
                    </div>

                    {/* Visual Punch-Card Holes */}
                    <div className="pt-4">
                      <p className="text-xs font-bold text-slate-700 mb-2.5">Package Session Punch Card:</p>
                      <div className="flex flex-wrap gap-3">
                        {Array.from({ length: pkg.total_sessions }).map((_, idx) => {
                          const isDone = idx < pkg.completed_sessions;
                          return (
                            <div
                              key={idx}
                              className={`w-12 h-12 rounded-xl flex flex-col items-center justify-center text-xs font-bold border transition-all ${
                                isDone
                                  ? 'bg-green-500 text-white border-green-600 shadow-xs'
                                  : 'bg-[#F7F8FC] text-slate-400 border-dashed border-[#CBD5E1]'
                              }`}
                            >
                              {isDone ? (
                                <Check className="w-5 h-5 text-white" />
                              ) : (
                                <span className="text-[11px] font-mono">#{idx + 1}</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="bg-white rounded-2xl border border-dashed border-[#E8ECF4] p-12 text-center text-slate-400">
                  <Package className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                  <p className="text-sm font-bold text-slate-700">No active package for this patient</p>
                  <p className="text-xs text-slate-400 mt-1">Click "+ Enroll in Package" to assign a multi-session treatment plan.</p>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: SESSIONS HISTORY */}
          {activeTab === 'SESSIONS' && (
            <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card overflow-hidden">
              <div className="p-4 border-b border-[#E8ECF4]">
                <h3 className="text-sm font-bold text-[#20243A]">Logged Clinical Sessions ({sessions.length})</h3>
              </div>

              {sessions.length > 0 ? (
                <div className="divide-y divide-[#E8ECF4] text-xs">
                  {sessions.map((s) => (
                    <div key={s.id} className="p-4 hover:bg-slate-50/70 transition-colors space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-teal-700 flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5" />
                          {s.procedure_name} (Session #{s.session_number})
                        </span>
                        <span className="font-mono text-slate-500">{s.session_date}</span>
                      </div>
                      <p className="text-slate-600">
                        Area: <strong>{s.body_area}</strong> {s.machine_used ? `&bull; Device: ${s.machine_used}` : ''}
                      </p>
                      {s.clinician_notes && (
                        <p className="text-slate-500 text-[11px] bg-[#F7F8FC] p-2 rounded-lg border border-[#E8ECF4]">
                          Notes: {s.clinician_notes}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-10 text-center text-slate-400 text-xs">
                  No procedure sessions logged for this patient yet.
                </div>
              )}
            </div>
          )}

          {/* TAB 3: CATALOGUE & PRICING */}
          {activeTab === 'CATALOGUE' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {catalogue.map((cat) => (
                <div
                  key={cat.id}
                  className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-5 space-y-2 hover:shadow-card-hover transition-all"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded font-mono">
                      {cat.code}
                    </span>
                    <span className="text-xs font-bold text-slate-500">{cat.duration_minutes} mins</span>
                  </div>
                  <h4 className="font-bold text-[#20243A] text-sm">{cat.name}</h4>
                  <p className="text-xs text-slate-500">Category: {cat.category}</p>
                  <div className="pt-2 flex items-center justify-between border-t border-[#E8ECF4]">
                    <span className="text-xs text-slate-400">Standard Fee:</span>
                    <span className="text-base font-extrabold text-[#20243A] font-mono">₹{cat.default_price}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Record Session Modal */}
      {isRecordSessionOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-modal border border-[#E8ECF4] p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <h3 className="text-base font-bold text-[#20243A]">Log Procedure Session</h3>
              <button onClick={() => setIsRecordSessionOpen(false)} className="text-slate-400 hover:text-slate-600">
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleRecordSession} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Select Procedure *</label>
                <select
                  value={sessionProcedureId}
                  onChange={(e) => setSessionProcedureId(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                  required
                >
                  {catalogue.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.category}) - ₹{c.default_price}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Deduct from Package (Optional)</label>
                <select
                  value={sessionPackageId}
                  onChange={(e) => setSessionPackageId(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A]"
                >
                  <option value="">Stand-alone Session (No package deduction)</option>
                  {patientPackages.map((pp) => (
                    <option key={pp.id} value={pp.id}>
                      {pp.package_name} ({pp.remaining_sessions} sessions left)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Session Date</label>
                  <input
                    type="date"
                    value={sessionDate}
                    onChange={(e) => setSessionDate(e.target.value)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Body Region</label>
                  <input
                    type="text"
                    value={bodyArea}
                    onChange={(e) => setBodyArea(e.target.value)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Machine / Device Used</label>
                <input
                  type="text"
                  value={machineUsed}
                  onChange={(e) => setMachineUsed(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Energy & Fluence Parameters</label>
                <input
                  type="text"
                  value={energyParams}
                  onChange={(e) => setEnergyParams(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsRecordSessionOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl shadow-xs"
                >
                  {isSubmitting ? 'Recording...' : 'Save Session'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Enroll in Package Modal */}
      {isAssignPackageOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-modal border border-[#E8ECF4] p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <h3 className="text-base font-bold text-[#20243A]">Enroll Patient in Package</h3>
              <button onClick={() => setIsAssignPackageOpen(false)} className="text-slate-400 hover:text-slate-600">
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAssignPackage} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Treatment Package *</label>
                <select
                  value={selectedPkgId}
                  onChange={(e) => setSelectedPkgId(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                  required
                >
                  {packages.map((pkg) => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.name} ({pkg.total_sessions} Sessions) - ₹{pkg.package_price}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Clinical Notes</label>
                <input
                  type="text"
                  value={pkgNotes}
                  onChange={(e) => setPkgNotes(e.target.value)}
                  placeholder="e.g. Recommended for recurring pigmentation"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsAssignPackageOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-coral-500 hover:bg-coral-600 text-white font-bold rounded-xl shadow-xs"
                >
                  {isSubmitting ? 'Enrolling...' : 'Confirm Enrollment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
