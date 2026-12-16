import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import {
  Stethoscope,
  User,
  Calendar,
  Clock,
  Sparkles,
  Save,
  FileText,
  History,
  CheckCircle2,
  AlertCircle,
  Camera,
  ChevronRight,
  ClipboardList,
  Layers,
  MapPin,
  Pill,
  Search,
  ExternalLink,
  Plus,
  ArrowRight,
} from 'lucide-react';
import { BodyMap, BodyPin } from '../components/emr/BodyMap';
import { apiRequest, getLocalTodayIso } from '../lib/api';

interface PatientOption {
  id: string;
  patient_id: string;
  first_name: string;
  last_name: string;
  phone: string;
  gender: string;
  age?: number;
}

interface DoctorOption {
  id: string;
  name: string;
  specialty: string;
}

interface ClinicalTemplate {
  id: string;
  name: string;
  category: string;
  chief_complaint: string;
  primary_lesion: string;
  secondary_lesion?: string;
  distribution: string;
  suggested_diagnoses: string[];
  treatment_plan: string;
  investigations?: string;
}

export const ConsultationsPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const basePrefix = location.pathname.startsWith('/doctor') ? '/doctor' : '/legacy';

  const urlPatientId = searchParams.get('patientId') || searchParams.get('patient_id');
  const urlAppointmentId = searchParams.get('appointmentId') || searchParams.get('appointment_id');

  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>(urlPatientId || '');
  const [selectedPatient, setSelectedPatient] = useState<PatientOption | null>(null);
  const [patientSearchQuery, setPatientSearchQuery] = useState('');

  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');

  const [templates, setTemplates] = useState<ClinicalTemplate[]>([]);
  const [diagnosesCatalogue, setDiagnosesCatalogue] = useState<{ name: string; category: string }[]>([]);

  // Past Consultations
  const [pastEncounters, setPastEncounters] = useState<any[]>([]);
  const [isLoadingPast, setIsLoadingPast] = useState(false);

  // Form State
  const [encounterDate, setEncounterDate] = useState<string>(getLocalTodayIso());
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [duration, setDuration] = useState('2 weeks');
  const [hpi, setHpi] = useState('');
  const [symptoms, setSymptoms] = useState<{ [key: string]: boolean }>({
    itching: false,
    burning: false,
    pain: false,
    redness: true,
    scaling: false,
    bleeding: false,
    photosensitivity: false,
  });

  // Dermatological Lesion Examination
  const [primaryLesion, setPrimaryLesion] = useState('Papule');
  const [secondaryLesion, setSecondaryLesion] = useState('None');
  const [distribution, setDistribution] = useState('Facial');
  const [bodyLocation, setBodyLocation] = useState('Cheeks and Forehead');
  const [laterality, setLaterality] = useState('Bilateral');
  const [color, setColor] = useState('Erythematous');
  const [border, setBorder] = useState('Well-defined');
  const [scaling, setScaling] = useState('None');
  const [erythema, setErythema] = useState('Moderate');
  const [dermoscopy, setDermoscopy] = useState('');

  // Interactive Body Pins
  const [bodyPins, setBodyPins] = useState<BodyPin[]>([]);

  // Diagnosis & Treatment
  const [primaryDiagnosis, setPrimaryDiagnosis] = useState('Acne Vulgaris (Grade II)');
  const [differentialDiagnosis, setDifferentialDiagnosis] = useState('');
  const [assessment, setAssessment] = useState('');
  const [treatmentPlan, setTreatmentPlan] = useState('');
  const [followUpDays, setFollowUpDays] = useState('14');
  const [followUpInstructions, setFollowUpInstructions] = useState('Review response after 2 weeks. Strict sunscreen usage.');

  // Status & Feedback
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedEncounterId, setSavedEncounterId] = useState<string | null>(null);

  useEffect(() => {
    loadPrerequisites();
  }, []);

  useEffect(() => {
    if (selectedPatientId) {
      const match = patients.find((p) => p.id === selectedPatientId);
      if (match) setSelectedPatient(match);
      fetchPastEncounters(selectedPatientId);
    }
  }, [selectedPatientId, patients]);

  const loadPrerequisites = async () => {
    try {
      // 1. Fetch Patients
      const ptsData = await apiRequest<any[]>('/patients');
      const mappedPts: PatientOption[] = ptsData.map((p: any) => ({
        id: p.id,
        patient_id: p.patient_id,
        first_name: p.first_name,
        last_name: p.last_name,
        phone: p.phone,
        gender: p.gender,
        age: p.age,
      }));
      setPatients(mappedPts);

      if (urlPatientId) {
        setSelectedPatientId(urlPatientId);
      } else if (mappedPts.length > 0) {
        setSelectedPatientId(mappedPts[0].id);
      }

      // 2. Fetch Doctors
      const docsData = await apiRequest<any[]>('/clinic/doctors');
      const mappedDocs = docsData.map((d: any) => ({
        id: d.id,
        name: d.full_name || `Dr. ${d.user?.full_name || 'Physician'}`,
        specialty: d.specialization || d.specialty || 'Dermatology',
      }));
      setDoctors(mappedDocs);
      if (mappedDocs.length > 0) setSelectedDoctorId(mappedDocs[0].id);

      // 3. Fetch Templates
      const tData = await apiRequest<ClinicalTemplate[]>('/consultations/templates');
      setTemplates(tData);

      // 4. Fetch Diagnoses Catalogue
      const diagData = await apiRequest<{ name: string; category: string }[]>('/consultations/diagnoses-catalogue');
      setDiagnosesCatalogue(diagData);
    } catch (err) {
      console.error('Failed to load consultation prerequisites:', err);
    }
  };

  const fetchPastEncounters = async (pId: string) => {
    setIsLoadingPast(true);
    try {
      const data = await apiRequest<any[]>(`/consultations/patient/${pId}`);
      setPastEncounters(data);
    } catch (err) {
      console.error('Failed to load past encounters:', err);
    } finally {
      setIsLoadingPast(false);
    }
  };

  const applyTemplate = (template: ClinicalTemplate) => {
    setChiefComplaint(template.chief_complaint);
    setPrimaryLesion(template.primary_lesion);
    if (template.secondary_lesion) setSecondaryLesion(template.secondary_lesion);
    setDistribution(template.distribution);
    if (template.suggested_diagnoses && template.suggested_diagnoses.length > 0) {
      setPrimaryDiagnosis(template.suggested_diagnoses[0]);
      if (template.suggested_diagnoses.length > 1) {
        setDifferentialDiagnosis(template.suggested_diagnoses.slice(1).join(', '));
      }
    }
    setTreatmentPlan(template.treatment_plan);
    setAssessment(`${template.name}: ${template.chief_complaint}`);
    setSuccessMessage(`Applied template: "${template.name}"`);
    setTimeout(() => setSuccessMessage(null), 3000);
  };

  const handleSubmitEncounter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatientId) {
      setErrorMessage('Please select a patient before saving consultation');
      return;
    }
    if (!selectedDoctorId) {
      setErrorMessage('Please select an attending doctor');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const followUpDateObj = new Date();
    followUpDateObj.setDate(followUpDateObj.getDate() + parseInt(followUpDays || '14'));

    const payload = {
      patient_id: selectedPatientId,
      doctor_id: selectedDoctorId,
      appointment_id: urlAppointmentId || null,
      encounter_date: encounterDate,
      encounter_type: 'Consultation',
      chief_complaint: chiefComplaint,
      duration: duration,
      hpi: hpi,
      symptoms: symptoms,
      assessment: assessment || primaryDiagnosis,
      treatment_plan: treatmentPlan,
      follow_up_instructions: followUpInstructions,
      follow_up_date: followUpDateObj.toISOString().split('T')[0],
      examination_findings: [
        {
          primary_lesion_morphology: primaryLesion,
          secondary_lesion_morphology: secondaryLesion === 'None' ? null : secondaryLesion,
          distribution: distribution,
          body_location: bodyLocation,
          laterality: laterality,
          color: color,
          border_characteristics: border,
          scaling: scaling === 'None' ? null : scaling,
          erythema: erythema,
          dermoscopy_findings: dermoscopy || null,
        },
      ],
      diagnoses: [
        {
          diagnosis_name: primaryDiagnosis,
          category: 'Primary Dermatology',
          is_primary: true,
        },
        ...(differentialDiagnosis
          ? [
              {
                diagnosis_name: differentialDiagnosis,
                category: 'Differential',
                is_primary: false,
              },
            ]
          : []),
      ],
      body_map_annotations: [
        {
          body_region: 'Face',
          coordinates_json: bodyPins,
          notes: `${bodyPins.length} clinical markers pinned`,
        },
      ],
    };

    try {
      const savedData = await apiRequest<any>('/consultations', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setSavedEncounterId(savedData.id);
      setSuccessMessage('Consultation encounter recorded successfully in database!');
      fetchPastEncounters(selectedPatientId);
    } catch (err: any) {
      setErrorMessage(err.message || 'Error saving consultation');
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredPatients = patients.filter(
    (p) =>
      p.first_name.toLowerCase().includes(patientSearchQuery.toLowerCase()) ||
      p.last_name.toLowerCase().includes(patientSearchQuery.toLowerCase()) ||
      p.patient_id.toLowerCase().includes(patientSearchQuery.toLowerCase()) ||
      p.phone.includes(patientSearchQuery)
  );

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Notifications */}
      {successMessage && (
        <div className="p-4 bg-green-50 border border-green-200 text-green-800 rounded-2xl flex items-center justify-between text-xs font-semibold shadow-xs animate-fadeIn">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-green-600" />
            <span>{successMessage}</span>
          </div>
          {savedEncounterId && (
            <button
              onClick={() => navigate(`${basePrefix}/prescriptions?patient_id=${selectedPatientId}&encounter_id=${savedEncounterId}`)}
              className="px-3 py-1 bg-green-600 hover:bg-green-700 text-white rounded-lg font-bold text-xs shadow-xs"
            >
              Write Prescription Now &rarr;
            </button>
          )}
        </div>
      )}

      {errorMessage && (
        <div className="p-4 bg-coral-50 border border-coral-200 text-coral-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <AlertCircle className="w-4 h-4 text-coral-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Header & Patient Queue Selector Bar */}
      <div className="bg-white p-6 rounded-2xl border border-[#E8ECF4] shadow-card flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-teal-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Doctor Clinical Workspace</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Dermatology Consultation & EMR
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            16-point lesion morphology, interactive SVG body map, SOAP clinical records, and prescription issuer.
          </p>
        </div>

        {/* Selected Patient Banner */}
        {selectedPatient ? (
          <div className="flex items-center gap-3 p-3 bg-teal-50/70 border border-teal-200 rounded-xl">
            <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center font-bold text-sm shadow-xs">
              {selectedPatient.first_name.charAt(0)}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-[#20243A] text-sm leading-tight">
                  {selectedPatient.first_name} {selectedPatient.last_name}
                </h3>
                <span className="font-mono text-[10px] text-teal-700 bg-white px-1.5 py-0.2 rounded border border-teal-200">
                  {selectedPatient.patient_id}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {selectedPatient.gender} &bull; {selectedPatient.age ? `${selectedPatient.age} yrs` : 'Age N/A'} &bull;{' '}
                <span className="font-mono text-slate-700">{selectedPatient.phone}</span>
              </p>
            </div>
          </div>
        ) : (
          <div className="text-xs text-slate-400 font-semibold p-3 bg-slate-50 rounded-xl border border-dashed border-[#E8ECF4]">
            No patient selected for consultation. Select from queue below.
          </div>
        )}
      </div>

      {/* 1-Click Clinical Templates Strip */}
      <div className="bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-card">
        <div className="flex items-center gap-2 mb-2.5">
          <ClipboardList className="w-4 h-4 text-teal-600" />
          <span className="text-xs font-bold text-[#20243A] uppercase tracking-wider">
            1-Click Dermatology Templates
          </span>
          <span className="text-[11px] text-slate-400">(Click to auto-populate exam findings & plan)</span>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
          {templates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => applyTemplate(tpl)}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#F7F8FC] hover:bg-teal-50 hover:text-teal-700 hover:border-teal-300 text-slate-700 border border-[#E8ECF4] transition-all flex items-center gap-1.5 flex-shrink-0"
            >
              <span className="w-2 h-2 rounded-full bg-teal-500" />
              <span>{tpl.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Main Consultation Form & Side History */}
      <form onSubmit={handleSubmitEncounter} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Clinical Documentation Form (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          {/* Section 1: Subjective & Symptoms */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <h3 className="text-sm font-bold text-[#20243A] flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600" />
                1. Subjective & Chief Complaint
              </h3>
              <div className="flex items-center gap-3">
                <label className="font-semibold text-slate-600">Encounter Date:</label>
                <input
                  type="date"
                  value={encounterDate}
                  onChange={(e) => setEncounterDate(e.target.value)}
                  className="bg-[#F7F8FC] border border-[#E8ECF4] rounded-lg px-2.5 py-1 text-xs font-mono font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Chief Complaint *</label>
                <input
                  type="text"
                  required
                  value={chiefComplaint}
                  onChange={(e) => setChiefComplaint(e.target.value)}
                  placeholder="e.g. Inflammatory papules and pustules on cheeks and chin"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-teal-500 font-medium"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Duration</label>
                <input
                  type="text"
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  placeholder="e.g. 3 weeks, 6 months"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-teal-500"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">History of Present Illness (HPI)</label>
              <textarea
                rows={2}
                value={hpi}
                onChange={(e) => setHpi(e.target.value)}
                placeholder="Patient reports progressive worsening following cosmetic sunscreen use..."
                className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-teal-500"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1.5">Associated Clinical Symptoms</label>
              <div className="flex flex-wrap gap-2">
                {Object.keys(symptoms).map((sKey) => {
                  const active = symptoms[sKey];
                  return (
                    <button
                      key={sKey}
                      type="button"
                      onClick={() => setSymptoms({ ...symptoms, [sKey]: !active })}
                      className={`px-3 py-1.5 rounded-xl font-bold capitalize transition-all ${
                        active
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'bg-[#F7F8FC] text-slate-600 border border-[#E8ECF4] hover:bg-slate-100'
                      }`}
                    >
                      {sKey}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Section 2: Objective 16-Point Examination & Body Map */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <h3 className="text-sm font-bold text-[#20243A] flex items-center gap-2">
                <Layers className="w-4 h-4 text-teal-600" />
                2. Objective Dermatology Physical Examination
              </h3>
              <span className="text-[11px] font-semibold text-teal-700 bg-teal-50 px-2.5 py-0.5 rounded-full border border-teal-200">
                16-Point Clinical Lesion Sheet
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Primary Lesion *</label>
                <select
                  value={primaryLesion}
                  onChange={(e) => setPrimaryLesion(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-semibold"
                >
                  <option value="Papule">Papule</option>
                  <option value="Pustule">Pustule</option>
                  <option value="Macule">Macule</option>
                  <option value="Plaque">Plaque</option>
                  <option value="Nodule">Nodule</option>
                  <option value="Vesicle">Vesicle</option>
                  <option value="Wheal">Wheal</option>
                  <option value="Comedone">Comedone</option>
                  <option value="Cyst">Cyst</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Secondary Lesion</label>
                <select
                  value={secondaryLesion}
                  onChange={(e) => setSecondaryLesion(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-semibold"
                >
                  <option value="None">None</option>
                  <option value="Scale">Scale</option>
                  <option value="Crust">Crust</option>
                  <option value="Erosion">Erosion</option>
                  <option value="Excoriation">Excoriation</option>
                  <option value="Lichenification">Lichenification</option>
                  <option value="Atrophy">Atrophy</option>
                  <option value="Scar">Scar</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Distribution</label>
                <select
                  value={distribution}
                  onChange={(e) => setDistribution(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-semibold"
                >
                  <option value="Facial">Facial / Centrofacial</option>
                  <option value="Symmetrical">Symmetrical Bilateral</option>
                  <option value="Sun-exposed">Sun-exposed areas</option>
                  <option value="Generalized">Generalized</option>
                  <option value="Acral">Acral (Hands/Feet)</option>
                  <option value="Flexural">Flexural</option>
                  <option value="Extensor">Extensor</option>
                  <option value="Follicular">Follicular</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Color / Tone</label>
                <select
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-semibold"
                >
                  <option value="Erythematous">Erythematous (Red)</option>
                  <option value="Hyperpigmented">Hyperpigmented (Dark/Brown)</option>
                  <option value="Hypopigmented">Hypopigmented</option>
                  <option value="Violaceous">Violaceous (Purple)</option>
                  <option value="Skin-colored">Skin-colored</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Border Characteristics</label>
                <select
                  value={border}
                  onChange={(e) => setBorder(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                >
                  <option value="Well-defined">Well-defined / Crisp</option>
                  <option value="Ill-defined">Ill-defined / Blended</option>
                  <option value="Active border">Active spreading border</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Erythema Severity</label>
                <select
                  value={erythema}
                  onChange={(e) => setErythema(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                >
                  <option value="None">None</option>
                  <option value="Mild">Mild</option>
                  <option value="Moderate">Moderate</option>
                  <option value="Severe">Severe</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Dermoscopy Findings</label>
                <input
                  type="text"
                  value={dermoscopy}
                  onChange={(e) => setDermoscopy(e.target.value)}
                  placeholder="e.g. Comedo-like openings, vascular pattern"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                />
              </div>
            </div>

            {/* Interactive Anatomical SVG Body Map */}
            <div className="pt-2">
              <BodyMap
                pins={bodyPins}
                onAddPin={(pin) => setBodyPins([...bodyPins, pin])}
                onRemovePin={(idx) => setBodyPins(bodyPins.filter((_, i) => i !== idx))}
              />
            </div>
          </div>

          {/* Section 3: Assessment, Diagnoses & Treatment Plan */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-[#20243A] flex items-center gap-2 pb-3 border-b border-[#E8ECF4]">
              <Stethoscope className="w-4 h-4 text-purple-600" />
              3. Assessment, Diagnosis & Treatment Plan
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Primary Clinical Diagnosis *</label>
                <input
                  type="text"
                  required
                  value={primaryDiagnosis}
                  onChange={(e) => setPrimaryDiagnosis(e.target.value)}
                  placeholder="e.g. Acne Vulgaris (Grade II), Melasma"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-bold focus:bg-white focus:outline-none focus:border-purple-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Differential Diagnosis</label>
                <input
                  type="text"
                  value={differentialDiagnosis}
                  onChange={(e) => setDifferentialDiagnosis(e.target.value)}
                  placeholder="e.g. Folliculitis, Rosacea"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-purple-500"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Treatment Plan & Clinical Notes</label>
              <textarea
                rows={3}
                value={treatmentPlan}
                onChange={(e) => setTreatmentPlan(e.target.value)}
                placeholder="Prescribed topical retinoid at bedtime. Advised non-comedogenic cleanser and mineral sunscreen..."
                className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-purple-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Follow-up In</label>
                <select
                  value={followUpDays}
                  onChange={(e) => setFollowUpDays(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-semibold"
                >
                  <option value="7">1 Week</option>
                  <option value="14">2 Weeks</option>
                  <option value="21">3 Weeks</option>
                  <option value="30">1 Month</option>
                  <option value="60">2 Months</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Follow-up Instructions</label>
                <input
                  type="text"
                  value={followUpInstructions}
                  onChange={(e) => setFollowUpInstructions(e.target.value)}
                  placeholder="Review response to topical retinoid. Avoid scrubs."
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                />
              </div>
            </div>

            {/* Form Action Controls */}
            <div className="flex items-center justify-between pt-4 border-t border-[#E8ECF4]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate(`${basePrefix}/photography?patient_id=${selectedPatientId}`)}
                  className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold transition-colors flex items-center gap-1.5"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Clinical Photos</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`${basePrefix}/prescriptions?patient_id=${selectedPatientId}`)}
                  className="px-3.5 py-2 bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 rounded-xl font-bold transition-colors flex items-center gap-1.5"
                >
                  <Pill className="w-3.5 h-3.5" />
                  <span>Write Prescription</span>
                </button>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="px-6 py-2.5 bg-teal-600 hover:bg-teal-700 active:bg-teal-800 text-white rounded-xl font-bold text-sm shadow-md shadow-teal-500/20 transition-all flex items-center gap-2 disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{isSubmitting ? 'Saving Encounter...' : 'Save Consultation'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Patient Selector & Previous Visit History (4 cols) */}
        <div className="lg:col-span-4 space-y-6">
          {/* Patient Selection Queue Box */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-5 space-y-3">
            <h3 className="font-bold text-[#20243A] text-xs uppercase tracking-wider flex items-center gap-2">
              <User className="w-4 h-4 text-purple-600" />
              Patient Selection
            </h3>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={patientSearchQuery}
                onChange={(e) => setPatientSearchQuery(e.target.value)}
                placeholder="Search patient..."
                className="w-full bg-[#F7F8FC] pl-8 pr-3 py-1.5 rounded-xl text-xs border border-[#E8ECF4] focus:outline-none focus:border-purple-500"
              />
            </div>

            <div className="max-h-48 overflow-y-auto space-y-1 custom-scrollbar">
              {filteredPatients.map((p) => {
                const isSelected = p.id === selectedPatientId;
                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedPatientId(p.id)}
                    className={`p-2.5 rounded-xl cursor-pointer transition-all text-xs flex items-center justify-between ${
                      isSelected
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'bg-[#F7F8FC] hover:bg-slate-100 text-[#20243A]'
                    }`}
                  >
                    <div>
                      <p className="font-bold">{p.first_name} {p.last_name}</p>
                      <p className={`text-[10px] font-mono ${isSelected ? 'text-purple-200' : 'text-slate-400'}`}>
                        {p.patient_id} &bull; {p.phone}
                      </p>
                    </div>
                    {isSelected && <CheckCircle2 className="w-4 h-4 text-white" />}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Previous Encounters History */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-5 space-y-3">
            <h3 className="font-bold text-[#20243A] text-xs uppercase tracking-wider flex items-center gap-2">
              <History className="w-4 h-4 text-teal-600" />
              Patient Previous Visits
            </h3>

            <div className="space-y-2.5 max-h-96 overflow-y-auto custom-scrollbar">
              {isLoadingPast ? (
                <div className="p-4 text-center text-slate-400 text-xs">
                  Loading previous encounters...
                </div>
              ) : pastEncounters.length > 0 ? (
                pastEncounters.map((enc) => (
                  <div
                    key={enc.id}
                    className="p-3 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="font-bold text-teal-700">{enc.encounter_date}</span>
                      <span className="font-mono text-[10px]">{enc.encounter_type}</span>
                    </div>
                    <p className="font-bold text-[#20243A]">{enc.assessment || enc.chief_complaint}</p>
                    {enc.treatment_plan && (
                      <p className="text-[11px] text-slate-600 line-clamp-2">Plan: {enc.treatment_plan}</p>
                    )}
                  </div>
                ))
              ) : (
                <div className="p-6 text-center text-slate-400 text-xs">
                  No previous consultation records for this patient.
                </div>
              )}
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};
