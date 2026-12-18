import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BellRing,
  Calendar,
  Download,
  FolderOpen,
  Phone,
  Save,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiRequest, openAuthenticatedFile } from '../../../lib/api';
import { useDebounce } from '../../../hooks/useDebounce';
import { FilterPanel } from '../../../components/shared/FilterPanel';
import { PageHeader } from '../../../components/shared/PageHeader';
import { PatientCard } from '../../../components/shared/PatientCard';
import { SearchBar } from '../../../components/shared/SearchBar';
import { Button } from '../../../components/ui/Button';
import { EmptyState } from '../../../components/ui/EmptyState';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { Modal } from '../../../components/ui/Modal';
import { Pagination } from '../../../components/ui/Pagination';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Tabs } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/ToastNotification';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { PatientAllergiesAndHistoryPanel } from '../../../components/emr/PatientAllergiesAndHistoryPanel';

interface PatientRow {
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
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  referral_source: string;
  patient_category: string;
  created_at: string;
}

export const ReceptionPatientsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useToast();

  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<PatientRow | null>(null);
  const [activeTab, setActiveTab] = useState<'contact' | 'history' | 'appointments' | 'documents' | 'followups'>('contact');
  const [searchInput, setSearchInput] = useState(searchParams.get('q') || '');
  const debouncedQuery = useDebounce(searchInput, 280);
  const [page, setPage] = useState(1);

  const [appointments, setAppointments] = useState<any[]>([]);
  const [attachments, setAttachments] = useState<any[]>([]);
  const [followups, setFollowups] = useState<any[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [isSavingReg, setIsSavingReg] = useState(false);
  const [duplicateNotice, setDuplicateNotice] = useState<string | null>(null);
  const [isSavingContact, setIsSavingContact] = useState(false);

  const [regForm, setRegForm] = useState({
    first_name: '',
    last_name: '',
    phone: '',
    age: '',
    gender: 'Female',
    email: '',
    city: '',
    address: '',
    referral_source: 'Walk-in',
    patient_category: 'General',
    known_allergies: '',
    current_medications: '',
    previous_diseases: '',
  });

  const [contactEdit, setContactEdit] = useState({
    phone: '',
    alternate_phone: '',
    email: '',
    address: '',
    city: '',
    emergency_contact_name: '',
    emergency_contact_phone: '',
  });

  const loadPatients = async (q = '') => {
    setLoading(true);
    setError(null);
    try {
      const endpoint = q ? `/patients?q=${encodeURIComponent(q)}` : '/patients';
      const data = await apiRequest<PatientRow[]>(endpoint);
      const list = Array.isArray(data) ? data : [];
      setPatients(list);
      setPage(1);
      if (list.length > 0 && !selectedPatient) {
        setSelectedPatient(list[0]);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load patients');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPatients(debouncedQuery);
  }, [debouncedQuery]);

  useEffect(() => {
    if (searchParams.get('action') === 'new') {
      setIsRegisterOpen(true);
      searchParams.delete('action');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (!selectedPatient) return;
    void apiRequest('/governance/audit-access', {
      method: 'POST',
      body: JSON.stringify({
        patient_id: selectedPatient.id,
        access_type: 'VIEW_CHART',
        details: `Front-desk opened record for ${selectedPatient.full_name} (${selectedPatient.patient_id})`,
      }),
    }).catch(() => {});
    setContactEdit({
      phone: selectedPatient.phone || '',
      alternate_phone: selectedPatient.alternate_phone || '',
      email: selectedPatient.email || '',
      address: selectedPatient.address || '',
      city: selectedPatient.city || '',
      emergency_contact_name: selectedPatient.emergency_contact_name || '',
      emergency_contact_phone: selectedPatient.emergency_contact_phone || '',
    });

    Promise.all([
      apiRequest<any[]>(`/appointments?patient_id=${selectedPatient.id}`).catch(() => []),
      apiRequest<any[]>(`/patients/${selectedPatient.id}/attachments`).catch(() => []),
      apiRequest<any[]>('/consultations/follow-ups').catch(() => []),
    ]).then(([appts, docs, fups]) => {
      setAppointments(Array.isArray(appts) ? appts : []);
      setAttachments(Array.isArray(docs) ? docs : []);
      const patFups = (Array.isArray(fups) ? fups : []).filter((f) => f.patient_id === selectedPatient.id);
      setFollowups(patFups);
    });
  }, [selectedPatient?.id]);

  const checkDuplicatePhone = async (phone: string) => {
    if (phone.trim().length < 8) {
      setDuplicateNotice(null);
      return;
    }
    try {
      const res = await apiRequest<{ is_duplicate: boolean; matches: PatientRow[] }>(
        `/patients/check-duplicates?phone=${encodeURIComponent(phone.trim())}`,
      );
      if (res.is_duplicate && res.matches?.[0]) {
        setDuplicateNotice(`Existing patient match: ${res.matches[0].full_name} (${res.matches[0].patient_id})`);
      } else {
        setDuplicateNotice(null);
      }
    } catch {
      setDuplicateNotice(null);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regForm.first_name.trim() || regForm.phone.trim().length < 10) {
      notify('Provide patient first name and valid 10-digit mobile number.', 'warning');
      return;
    }
    setIsSavingReg(true);
    try {
      const created = await apiRequest<PatientRow>('/patients', {
        method: 'POST',
        body: JSON.stringify({
          first_name: regForm.first_name.trim(),
          last_name: regForm.last_name.trim(),
          phone: regForm.phone.trim(),
          age: regForm.age ? Number(regForm.age) : undefined,
          gender: regForm.gender,
          email: regForm.email.trim() || undefined,
          city: regForm.city.trim() || undefined,
          address: regForm.address.trim() || undefined,
          referral_source: regForm.referral_source,
          patient_category: regForm.patient_category,
          known_allergies: regForm.known_allergies.trim() || undefined,
          current_medications: regForm.current_medications.trim() || undefined,
        }),
      });
      if (created?.id && (regForm.previous_diseases.trim() || regForm.known_allergies.trim())) {
        if (regForm.previous_diseases.trim()) {
          await apiRequest(`/patients/${created.id}/medical-history`, {
            method: 'PUT',
            body: JSON.stringify({
              known_allergies: regForm.known_allergies.trim() || null,
              current_medications: regForm.current_medications.trim() || null,
              previous_diseases: regForm.previous_diseases.trim(),
            }),
          }).catch(() => {});
        }
        const allergyParts = regForm.known_allergies
          .split(/[,;]+/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 2 && !/^(none|nkda|nil)$/i.test(s));
        for (const alg of allergyParts) {
          await apiRequest(`/patients/${created.id}/allergies`, {
            method: 'POST',
            body: JSON.stringify({ allergen: alg, allergy_type: 'DRUG', severity: 'MODERATE' }),
          }).catch(() => {});
        }
      }
      notify(`Registered ${created.full_name} (${created.patient_id})`, 'success');
      setIsRegisterOpen(false);
      setSelectedPatient(created);
      setDuplicateNotice(null);
      setRegForm({
        first_name: '',
        last_name: '',
        phone: '',
        age: '',
        gender: 'Female',
        email: '',
        city: '',
        address: '',
        referral_source: 'Walk-in',
        patient_category: 'General',
        known_allergies: '',
        current_medications: '',
        previous_diseases: '',
      });
      await loadPatients(debouncedQuery);
    } catch (err: any) {
      notify(err?.message || 'Registration failed', 'error');
    } finally {
      setIsSavingReg(false);
    }
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) return;
    setIsSavingContact(true);
    try {
      const updated = await apiRequest<PatientRow>(`/patients/${selectedPatient.id}`, {
        method: 'PUT',
        body: JSON.stringify(contactEdit),
      });
      setSelectedPatient(updated);
      setPatients((prev) => prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)));
      notify('Patient contact details updated', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to update patient contact information', 'error');
    } finally {
      setIsSavingContact(false);
    }
  };

  const pageSize = 10;
  const pagedPatients = useMemo(() => {
    const start = (page - 1) * pageSize;
    return patients.slice(start, start + pageSize);
  }, [patients, page]);

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Reception', to: '/reception/dashboard' }, { label: 'Patients' }]}
        title="Patient Directory"
        description="Register patients, search front-desk records, update contact information, manage documents, and review appointment history."
        primaryAction={
          <Button leftIcon={<UserPlus className="w-4 h-4" />} onClick={() => setIsRegisterOpen(true)}>
            Register Patient
          </Button>
        }
      />

      <FilterPanel
        rightSlot={
          <span className="text-xs font-semibold text-slate-500">
            {patients.length} patient{patients.length === 1 ? '' : 's'}
          </span>
        }
      >
        <SearchBar
          value={searchInput}
          onChange={setSearchInput}
          placeholder="Search by patient name, mobile number, or ID..."
          className="max-w-md"
        />
      </FilterPanel>

      {error ? (
        <ErrorState message={error} onRetry={() => loadPatients(debouncedQuery)} />
      ) : loading && patients.length === 0 ? (
        <LoadingSkeleton variant="table" rows={6} />
      ) : patients.length === 0 ? (
        <EmptyState
          icon={<Users className="w-5 h-5" />}
          title="No patients found"
          description="Register a new patient or adjust your search criteria."
          action={<Button onClick={() => setIsRegisterOpen(true)}>Register New Patient</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Patient Directory List */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">All Patients</h2>
            </div>
            <div className="divide-y divide-slate-100">
              {pagedPatients.map((pt) => {
                const isSelected = selectedPatient?.id === pt.id;
                return (
                  <button
                    key={pt.id}
                    type="button"
                    onClick={() => setSelectedPatient(pt)}
                    className={`w-full text-left px-4 py-3.5 transition-colors flex items-center justify-between gap-3 ${
                      isSelected ? 'bg-blue-50/80 border-l-4 border-l-blue-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{pt.full_name}</p>
                      <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                        <span className="font-mono text-slate-700">{pt.patient_id}</span>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3 h-3" /> {pt.phone}
                        </span>
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500">{pt.gender}</span>
                  </button>
                );
              })}
            </div>
            <Pagination page={page} pageSize={pageSize} totalItems={patients.length} onPageChange={setPage} />
          </div>

          {/* Non-Clinical Administrative Profile */}
          <div className="lg:col-span-7 space-y-4">
            {selectedPatient ? (
              <>
                <PatientCard
                  mode="administrative"
                  patient={{
                    id: selectedPatient.id,
                    patient_id: selectedPatient.patient_id,
                    full_name: selectedPatient.full_name,
                    phone: selectedPatient.phone,
                    age: selectedPatient.age,
                    gender: selectedPatient.gender,
                    last_visit_date: appointments[0]?.appointment_date,
                    follow_up_status: followups[0]?.status,
                  }}
                  actions={
                    <Button
                      size="sm"
                      leftIcon={<Calendar className="w-3.5 h-3.5" />}
                      onClick={() => navigate(`/reception/appointments?action=new&patient=${selectedPatient.id}`)}
                    >
                      Book Visit
                    </Button>
                  }
                />

                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                  <div className="px-4 pt-3 bg-slate-50/70">
                    <Tabs
                      variant="underline"
                      activeId={activeTab}
                      onChange={setActiveTab}
                      items={[
                        { id: 'contact', label: 'Contact Information' },
                        { id: 'history', label: 'Medical History & Allergies' },
                        { id: 'appointments', label: 'Appointment History', count: appointments.length },
                        { id: 'documents', label: 'Documents', count: attachments.length },
                        { id: 'followups', label: 'Follow-up Status', count: followups.length },
                      ]}
                    />
                  </div>

                  <div className="p-5">
                    {activeTab === 'contact' && (
                      <form onSubmit={handleSaveContact} className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <FormField label="Primary Mobile" required>
                            <input
                              type="tel"
                              required
                              value={contactEdit.phone}
                              onChange={(e) => setContactEdit((p) => ({ ...p, phone: e.target.value }))}
                              className={INPUT_CONTROL_CLASS}
                            />
                          </FormField>
                          <FormField label="Alternate Phone">
                            <input
                              type="tel"
                              value={contactEdit.alternate_phone}
                              onChange={(e) => setContactEdit((p) => ({ ...p, alternate_phone: e.target.value }))}
                              className={INPUT_CONTROL_CLASS}
                            />
                          </FormField>
                          <FormField label="Email Address">
                            <input
                              type="email"
                              value={contactEdit.email}
                              onChange={(e) => setContactEdit((p) => ({ ...p, email: e.target.value }))}
                              className={INPUT_CONTROL_CLASS}
                            />
                          </FormField>
                          <FormField label="City">
                            <input
                              type="text"
                              value={contactEdit.city}
                              onChange={(e) => setContactEdit((p) => ({ ...p, city: e.target.value }))}
                              className={INPUT_CONTROL_CLASS}
                            />
                          </FormField>
                        </div>
                        <FormField label="Street Address">
                          <input
                            type="text"
                            value={contactEdit.address}
                            onChange={(e) => setContactEdit((p) => ({ ...p, address: e.target.value }))}
                            className={INPUT_CONTROL_CLASS}
                          />
                        </FormField>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <FormField label="Emergency Contact Name">
                            <input
                              type="text"
                              value={contactEdit.emergency_contact_name}
                              onChange={(e) => setContactEdit((p) => ({ ...p, emergency_contact_name: e.target.value }))}
                              className={INPUT_CONTROL_CLASS}
                            />
                          </FormField>
                          <FormField label="Emergency Contact Phone">
                            <input
                              type="tel"
                              value={contactEdit.emergency_contact_phone}
                              onChange={(e) => setContactEdit((p) => ({ ...p, emergency_contact_phone: e.target.value }))}
                              className={INPUT_CONTROL_CLASS}
                            />
                          </FormField>
                        </div>
                        <div className="flex justify-end pt-2">
                          <Button type="submit" loading={isSavingContact} leftIcon={<Save className="w-4 h-4" />}>
                            Save Contact Details
                          </Button>
                        </div>
                      </form>
                    )}

                    {activeTab === 'history' && (
                      <PatientAllergiesAndHistoryPanel patientId={selectedPatient.id} />
                    )}

                    {activeTab === 'appointments' && (
                      appointments.length === 0 ? (
                        <EmptyState
                          compact
                          icon={<Calendar className="w-5 h-5" />}
                          title="No appointment history"
                          description="Schedule this patient's first visit with an available clinic doctor."
                        />
                      ) : (
                        <div className="space-y-2.5">
                          {appointments.map((apt) => (
                            <div key={apt.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-3">
                              <div>
                                <p className="text-xs font-bold text-slate-900">
                                  {apt.appointment_date} • {String(apt.start_time || '').slice(0, 5)}
                                </p>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  {apt.doctor_name} • {apt.appointment_type} ({apt.appointment_number})
                                </p>
                              </div>
                              <StatusBadge status={apt.status} domain="appointment" />
                            </div>
                          ))}
                        </div>
                      )
                    )}

                    {activeTab === 'documents' && (
                      <div className="space-y-3">
                        <div className="flex justify-between items-center">
                          <p className="text-xs text-slate-500">Patient-uploaded IDs, consent forms &amp; reports</p>
                          <Button
                            variant="outline"
                            size="sm"
                            leftIcon={<FolderOpen className="w-3.5 h-3.5" />}
                            onClick={() => navigate(`/reception/documents?patientId=${selectedPatient.id}`)}
                          >
                            Manage &amp; Upload
                          </Button>
                        </div>
                        {attachments.length === 0 ? (
                          <EmptyState compact title="No documents uploaded" description="Upload consent or intake forms in Patient Documents." />
                        ) : (
                          <div className="space-y-2">
                            {attachments.map((doc) => (
                              <div key={doc.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-slate-900 truncate">{doc.file_name}</p>
                                  <p className="text-[11px] text-slate-500">{doc.category} • {String(doc.created_at || '').slice(0, 10)}</p>
                                </div>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  leftIcon={<Download className="w-3.5 h-3.5" />}
                                  onClick={() => openAuthenticatedFile(`/patients/attachments/${doc.id}/download`, doc.file_name)}
                                >
                                  Open
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {activeTab === 'followups' && (
                      followups.length === 0 ? (
                        <EmptyState
                          compact
                          icon={<BellRing className="w-5 h-5" />}
                          title="No scheduled follow-up pending"
                          description="Follow-up dates requested by the doctor appear here for front-desk scheduling."
                        />
                      ) : (
                        <div className="space-y-2.5">
                          {followups.map((f) => (
                            <div key={f.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-3">
                              <div>
                                <p className="text-xs font-bold text-slate-900">Due: {f.due_date}</p>
                                <p className="text-[11px] text-slate-500">From visit on {f.original_visit_date} • {f.diagnosis}</p>
                              </div>
                              <div className="flex items-center gap-2">
                                <StatusBadge status={f.status} domain="general" />
                                <Button
                                  size="sm"
                                  onClick={() => navigate(`/reception/appointments?action=new&patient=${selectedPatient.id}`)}
                                >
                                  Schedule
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )
                    )}
                  </div>
                </div>
              </>
            ) : (
              <EmptyState title="Select a patient" description="Choose a patient from the directory to view or edit contact information." />
            )}
          </div>
        </div>
      )}

      {/* Register Modal */}
      <Modal
        isOpen={isRegisterOpen}
        onClose={() => setIsRegisterOpen(false)}
        title="Register New Patient"
        subtitle="Create a clinic patient record with automatic duplicate mobile detection."
        footer={
          <>
            <Button variant="outline" onClick={() => setIsRegisterOpen(false)}>Cancel</Button>
            <Button type="submit" form="rx-register-patient" loading={isSavingReg}>
              Register Patient
            </Button>
          </>
        }
      >
        <form id="rx-register-patient" onSubmit={handleRegister} className="space-y-4">
          {duplicateNotice && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800">
              {duplicateNotice}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="First Name" required>
              <input
                type="text"
                required
                value={regForm.first_name}
                onChange={(e) => setRegForm((p) => ({ ...p, first_name: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Last Name">
              <input
                type="text"
                value={regForm.last_name}
                onChange={(e) => setRegForm((p) => ({ ...p, last_name: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="Mobile Number" required>
              <input
                type="tel"
                required
                value={regForm.phone}
                onChange={(e) => setRegForm((p) => ({ ...p, phone: e.target.value }))}
                onBlur={(e) => checkDuplicatePhone(e.target.value)}
                placeholder="+91 98XXXXXXXX"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Age">
              <input
                type="number"
                min={0}
                max={120}
                value={regForm.age}
                onChange={(e) => setRegForm((p) => ({ ...p, age: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Gender">
              <select
                value={regForm.gender}
                onChange={(e) => setRegForm((p) => ({ ...p, gender: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Other">Other</option>
              </select>
            </FormField>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Email">
              <input
                type="email"
                value={regForm.email}
                onChange={(e) => setRegForm((p) => ({ ...p, email: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="City">
              <input
                type="text"
                value={regForm.city}
                onChange={(e) => setRegForm((p) => ({ ...p, city: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <FormField label="Address">
            <input
              type="text"
              value={regForm.address}
              onChange={(e) => setRegForm((p) => ({ ...p, address: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
              Clinical Intake: Allergies &amp; Medical History (Optional)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Known Allergies">
                <input
                  type="text"
                  value={regForm.known_allergies}
                  onChange={(e) => setRegForm((p) => ({ ...p, known_allergies: e.target.value }))}
                  placeholder="e.g. Penicillin, Sulfa (or NKDA)"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Current Medications">
                <input
                  type="text"
                  value={regForm.current_medications}
                  onChange={(e) => setRegForm((p) => ({ ...p, current_medications: e.target.value }))}
                  placeholder="Ongoing tablets / creams"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>
            <FormField label="Previous Diseases / Chronic Conditions">
              <input
                type="text"
                value={regForm.previous_diseases}
                onChange={(e) => setRegForm((p) => ({ ...p, previous_diseases: e.target.value }))}
                placeholder="e.g. Diabetes, Hypertension, Thyroid, Asthma"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
        </form>
      </Modal>
    </div>
  );
};
