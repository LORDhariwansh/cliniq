import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BellRing,
  Camera,
  FileText,
  FlaskConical,
  Pill,
  Plus,
  Printer,
  Stethoscope,
  Users,
} from 'lucide-react';
import { apiRequest, openAuthenticatedFile } from '../../../lib/api';
import { getClinicalPhotoSignedUrl } from '../../../lib/supabaseRouter';
import { useDebounce } from '../../../hooks/useDebounce';
import { FilterPanel } from '../../../components/shared/FilterPanel';
import { PageHeader } from '../../../components/shared/PageHeader';
import { PatientCard } from '../../../components/shared/PatientCard';
import { SearchBar } from '../../../components/shared/SearchBar';
import { Button } from '../../../components/ui/Button';
import { EmptyState } from '../../../components/ui/EmptyState';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { Pagination } from '../../../components/ui/Pagination';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Tabs } from '../../../components/ui/Tabs';
import { PatientAllergiesAndHistoryPanel } from '../../../components/emr/PatientAllergiesAndHistoryPanel';

const SignedPhotoPreview: React.FC<{ photoId: string; alt: string }> = ({ photoId, alt }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let mounted = true;
    getClinicalPhotoSignedUrl(photoId, true).then((u) => {
      if (mounted && u) setUrl(u);
    }).catch(() => {});
    return () => {
      mounted = false;
    };
  }, [photoId]);

  if (!url) {
    return <div className="h-36 rounded-xl bg-slate-100 animate-pulse flex items-center justify-center text-xs text-slate-400">Loading...</div>;
  }
  return <img src={url} alt={alt} className="h-36 w-full object-cover rounded-xl border border-slate-200" />;
};

export const DoctorPatientsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [patients, setPatients] = useState<any[]>([]);
  const [selected, setSelected] = useState<any | null>(null);
  const [tab, setTab] = useState<'profile' | 'history' | 'consultations' | 'photos' | 'diagnoses' | 'prescriptions' | 'labs' | 'followups'>('profile');

  const [searchInput, setSearchInput] = useState(searchParams.get('q') || '');
  const debouncedQuery = useDebounce(searchInput, 280);
  const [page, setPage] = useState(1);

  const [consultations, setConsultations] = useState<any[]>([]);
  const [photos, setPhotos] = useState<any[]>([]);
  const [prescriptions, setPrescriptions] = useState<any[]>([]);
  const [labOrders, setLabOrders] = useState<any[]>([]);
  const [followups, setFollowups] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPatients = async (q = '') => {
    setLoading(true);
    setError(null);
    try {
      const endpoint = q ? `/patients?q=${encodeURIComponent(q)}` : '/patients';
      const rows = await apiRequest<any[]>(endpoint);
      const list = Array.isArray(rows) ? rows : [];
      setPatients(list);
      setPage(1);
      if (list.length > 0 && !selected) {
        setSelected(list[0]);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load EMR patient directory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPatients(debouncedQuery);
  }, [debouncedQuery]);

  useEffect(() => {
    if (!selected?.id) return;
    void apiRequest('/governance/audit-access', {
      method: 'POST',
      body: JSON.stringify({
        patient_id: selected.id,
        access_type: 'VIEW_CHART',
        details: `Doctor viewed EMR for ${selected.full_name} (${selected.patient_id})`,
      }),
    }).catch(() => {});
    Promise.all([
      apiRequest<any[]>(`/consultations/patient/${selected.id}`).catch(() => []),
      apiRequest<any[]>(`/photos/patient/${selected.id}`).catch(() => []),
      apiRequest<any[]>(`/prescriptions/patient/${selected.id}`).catch(() => []),
      apiRequest<any[]>(`/labs/orders?patient_id=${selected.id}`).catch(() => []),
      apiRequest<any[]>('/consultations/follow-ups').catch(() => []),
    ]).then(([cons, ph, rx, labs, fups]) => {
      setConsultations(Array.isArray(cons) ? cons : []);
      setPhotos(Array.isArray(ph) ? ph : []);
      setPrescriptions(Array.isArray(rx) ? rx : []);
      setLabOrders(Array.isArray(labs) ? labs : []);
      setFollowups((Array.isArray(fups) ? fups : []).filter((f) => f.patient_id === selected.id));
    });
  }, [selected?.id]);

  const diagnosesList = useMemo(() => {
    const items: Array<{ name: string; date: string; category?: string }> = [];
    consultations.forEach((c) => {
      if (Array.isArray(c.diagnoses) && c.diagnoses.length > 0) {
        c.diagnoses.forEach((d: any) =>
          items.push({ name: d.diagnosis_name, category: d.category, date: c.encounter_date }),
        );
      } else if (c.assessment) {
        items.push({ name: c.assessment, date: c.encounter_date });
      }
    });
    return items;
  }, [consultations]);

  const pageSize = 10;
  const paged = useMemo(() => patients.slice((page - 1) * pageSize, page * pageSize), [patients, page]);

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Doctor', to: '/doctor/dashboard' }, { label: 'Patients / EMR' }]}
        title="Patients & Dermatology EMR"
        description="Complete clinical patient profiles, dermatology medical history, past consultations, clinical photographs, diagnoses, prescriptions, and follow-ups."
        primaryAction={
          selected ? (
            <Button
              leftIcon={<Stethoscope className="w-4 h-4" />}
              onClick={() => navigate(`/doctor/consultations?patient=${selected.id}`)}
            >
              Start Consultation
            </Button>
          ) : undefined
        }
      />

      <FilterPanel
        rightSlot={
          <span className="text-xs font-semibold text-slate-500">{patients.length} patient records</span>
        }
      >
        <SearchBar
          value={searchInput}
          onChange={setSearchInput}
          placeholder="Search patient name, MRN ID, or mobile..."
          className="max-w-md"
        />
      </FilterPanel>

      {error ? (
        <ErrorState message={error} onRetry={() => loadPatients(debouncedQuery)} />
      ) : loading && patients.length === 0 ? (
        <LoadingSkeleton variant="table" rows={6} />
      ) : patients.length === 0 ? (
        <EmptyState icon={<Users className="w-5 h-5" />} title="No patient EMR records found" />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">Patient List</h2>
            </div>
            <div className="divide-y divide-slate-100">
              {paged.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelected(p)}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    selected?.id === p.id ? 'bg-blue-50/80 border-l-4 border-l-blue-600' : 'hover:bg-slate-50'
                  }`}
                >
                  <p className="text-sm font-bold text-slate-900 truncate">{p.full_name}</p>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono">
                    {p.patient_id} • {p.age ? `${p.age}y` : ''} {p.gender}
                  </p>
                </button>
              ))}
            </div>
            <Pagination page={page} pageSize={pageSize} totalItems={patients.length} onPageChange={setPage} />
          </div>

          <div className="lg:col-span-8 space-y-4">
            {selected ? (
              <>
                <PatientCard
                  mode="clinical"
                  patient={{
                    id: selected.id,
                    patient_id: selected.patient_id,
                    full_name: selected.full_name,
                    phone: selected.phone,
                    age: selected.age,
                    gender: selected.gender,
                    last_visit_date: consultations[0]?.encounter_date,
                    allergies: selected.medical_history?.known_allergies,
                  }}
                  actions={
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        leftIcon={<Camera className="w-3.5 h-3.5" />}
                        onClick={() => navigate(`/doctor/photography?patientId=${selected.id}`)}
                      >
                        Photos
                      </Button>
                      <Button
                        size="sm"
                        leftIcon={<Plus className="w-3.5 h-3.5" />}
                        onClick={() => navigate(`/doctor/consultations?patient=${selected.id}`)}
                      >
                        Consult
                      </Button>
                    </div>
                  }
                />

                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                  <div className="px-4 pt-3 bg-slate-50/70">
                    <Tabs
                      variant="underline"
                      activeId={tab}
                      onChange={setTab}
                      items={[
                        { id: 'profile', label: 'Patient Profile' },
                        { id: 'history', label: 'Medical History' },
                        { id: 'consultations', label: 'Consultations', count: consultations.length },
                        { id: 'photos', label: 'Clinical Photos', count: photos.length },
                        { id: 'diagnoses', label: 'Diagnoses', count: diagnosesList.length },
                        { id: 'prescriptions', label: 'Prescriptions', count: prescriptions.length },
                        { id: 'labs', label: 'Lab Reports', count: labOrders.length },
                        { id: 'followups', label: 'Follow-ups', count: followups.length },
                      ]}
                    />
                  </div>

                  <div className="p-5">
                    {tab === 'profile' && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                          <span className="text-slate-500">Mobile</span>
                          <p className="font-bold text-slate-900 mt-0.5">{selected.phone}</p>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                          <span className="text-slate-500">City</span>
                          <p className="font-bold text-slate-900 mt-0.5">{selected.city || '—'}</p>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                          <span className="text-slate-500">Blood Group</span>
                          <p className="font-bold text-slate-900 mt-0.5">{selected.blood_group || '—'}</p>
                        </div>
                      </div>
                    )}

                    {tab === 'history' && (
                      <PatientAllergiesAndHistoryPanel
                        patientId={selected.id}
                        onUpdated={() => {
                          void loadPatients(debouncedQuery);
                        }}
                      />
                    )}

                    {tab === 'consultations' && (
                      consultations.length === 0 ? (
                        <EmptyState compact title="No consultations logged yet" />
                      ) : (
                        <div className="space-y-3">
                          {consultations.map((c) => (
                            <div key={c.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-mono font-bold text-blue-700">{c.encounter_date}</span>
                                <span className="font-semibold text-slate-600">{c.doctor_name}</span>
                              </div>
                              <p className="text-sm font-bold text-slate-900">
                                {c.diagnoses?.[0]?.diagnosis_name || c.assessment || 'Dermatology Evaluation'}
                              </p>
                              <p className="text-xs text-slate-600">Chief Complaint: {c.chief_complaint}</p>
                              {c.treatment_plan && (
                                <p className="text-xs text-slate-700 bg-white p-2.5 rounded-lg border border-slate-200">
                                  Plan: {c.treatment_plan}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )
                    )}

                    {tab === 'photos' && (
                      photos.length === 0 ? (
                        <EmptyState
                          compact
                          icon={<Camera className="w-5 h-5" />}
                          title="No clinical photographs captured"
                          action={
                            <Button size="sm" onClick={() => navigate(`/doctor/photography?patientId=${selected.id}`)}>
                              Upload Clinical Photo
                            </Button>
                          }
                        />
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                          {photos.map((ph) => (
                            <div key={ph.id} className="bg-slate-50 p-2.5 rounded-xl border border-slate-200/80 space-y-2">
                              <SignedPhotoPreview photoId={ph.id} alt={ph.body_area || 'Clinical photo'} />
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="font-bold text-slate-800">{ph.photo_type}</span>
                                <span className="font-mono text-slate-500">{String(ph.taken_date || '').slice(0, 10)}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )
                    )}

                    {tab === 'diagnoses' && (
                      diagnosesList.length === 0 ? (
                        <EmptyState compact title="No diagnoses documented yet" />
                      ) : (
                        <div className="space-y-2">
                          {diagnosesList.map((d, i) => (
                            <div key={`${d.name}-${i}`} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs">
                              <div>
                                <p className="font-bold text-slate-900">{d.name}</p>
                                {d.category && <p className="text-slate-500">{d.category}</p>}
                              </div>
                              <span className="font-mono text-slate-600">{d.date}</span>
                            </div>
                          ))}
                        </div>
                      )
                    )}

                    {tab === 'prescriptions' && (
                      prescriptions.length === 0 ? (
                        <EmptyState compact icon={<Pill className="w-5 h-5" />} title="No prescriptions issued" />
                      ) : (
                        <div className="space-y-2.5">
                          {prescriptions.map((rx) => (
                            <div key={rx.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs">
                              <div>
                                <p className="font-mono font-bold text-blue-700">{rx.prescription_number}</p>
                                <p className="text-slate-600 mt-0.5">{rx.prescription_date} • {rx.items?.length || 0} medicines</p>
                              </div>
                              <Button
                                variant="outline"
                                size="sm"
                                leftIcon={<Printer className="w-3.5 h-3.5" />}
                                onClick={() => openAuthenticatedFile(`/prescriptions/${rx.id}/pdf`, `rx-${rx.prescription_number}.pdf`)}
                              >
                                Print PDF
                              </Button>
                            </div>
                          ))}
                        </div>
                      )
                    )}

                    {tab === 'labs' && (
                      <div className="space-y-3">
                        <div className="flex justify-end">
                          <Button size="sm" leftIcon={<FlaskConical className="w-3.5 h-3.5" />} onClick={() => navigate(`/doctor/labs?patientId=${selected.id}`)}>
                            Order / Manage Lab Reports
                          </Button>
                        </div>
                        {labOrders.length === 0 ? (
                          <EmptyState compact icon={<FlaskConical className="w-5 h-5" />} title="No lab orders recorded" />
                        ) : (
                          labOrders.map((ord) => (
                            <div key={ord.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs">
                              <div>
                                <p className="font-mono font-bold text-blue-700">{ord.order_number} • <span className="text-slate-700">{ord.status}</span></p>
                                <p className="text-slate-600 mt-0.5">{ord.order_date} • {(ord.results || []).map((r: any) => r.test_name).join(', ')}</p>
                              </div>
                              <Button
                                variant="outline"
                                size="sm"
                                leftIcon={<Printer className="w-3.5 h-3.5" />}
                                onClick={() => openAuthenticatedFile(`/labs/orders/${ord.id}/pdf`, `LAB_${ord.order_number}.pdf`)}
                              >
                                Report PDF
                              </Button>
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    {tab === 'followups' && (
                      followups.length === 0 ? (
                        <EmptyState compact icon={<BellRing className="w-5 h-5" />} title="No follow-ups recorded" />
                      ) : (
                        <div className="space-y-2.5">
                          {followups.map((f) => (
                            <div key={f.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs">
                              <div>
                                <p className="font-bold text-slate-900">Due {f.due_date}</p>
                                <p className="text-slate-500">Original visit: {f.original_visit_date} • {f.diagnosis}</p>
                              </div>
                              <StatusBadge status={f.status} domain="general" />
                            </div>
                          ))}
                        </div>
                      )
                    )}
                  </div>
                </div>
              </>
            ) : (
              <EmptyState icon={<FileText className="w-5 h-5" />} title="Select a patient to review EMR" />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
