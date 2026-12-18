import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  Stethoscope,
  FileCheck2,
  Sparkles,
  Camera,
  MapPin,
  Pill,
  Plus,
  Trash2,
  Printer,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Clock,
  Send,
  Upload,
  History
} from 'lucide-react';
import { apiRequest, getLocalTodayIso, openAuthenticatedFile } from '../../lib/api';
import { getClinicalPhotoSignedUrl } from '../../lib/supabaseRouter';
import { enqueueOfflineOperation } from '../../lib/offlineStore';
import { generateClientIdempotencyKey } from '../../lib/phase7Helpers';
import { BodyMap, BodyPin } from '../../components/emr/BodyMap';
import {
  AllergyRecordInput,
  PRESCRIPTION_LANGUAGE_LABELS,
  PrescriptionLanguage,
  detectAllergyConflicts,
  normalizeRxLanguage,
} from '../../lib/prescriptionTranslations';
import {
  PrescriptionTemplatesModal,
  RxTemplateRecord,
} from '../../components/emr/PrescriptionTemplatesModal';
import { AiClinicalScribePanel } from '../../components/emr/AiClinicalScribePanel';

interface MedicineItem {
  id: string;
  name: string;
  form: string;
  dosage: string;
  frequency: string;
  duration: string;
  quantity: string;
  instructions: string;
}

interface PatientProfile {
  id: string;
  name: string;
  mrn: string;
  age: number | null;
  gender: string;
  phone: string;
  allergies: string;
  previous_visits: number;
  last_visit: string;
}

interface PhotoThumbProps {
  photoId: string;
  alt: string;
  className?: string;
}

const AuthenticatedPhoto: React.FC<PhotoThumbProps> = ({ photoId, alt, className }) => {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getClinicalPhotoSignedUrl(photoId, true)
      .then((signedUrl) => {
        if (!cancelled && signedUrl) {
          setSrc(signedUrl);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [photoId]);

  if (!src) {
    return (
      <div className={`bg-slate-100 flex items-center justify-center text-xs text-slate-400 ${className || ''}`}>
        Loading photo...
      </div>
    );
  }
  return <img src={src} alt={alt} className={className} />;
};

const addDaysIso = (days: number): string => {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const DoctorConsultation: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const patientParam = searchParams.get('patient') || searchParams.get('patient_id');
  const apptParam = searchParams.get('appt');

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [activeApptId, setActiveApptId] = useState<string | null>(apptParam);
  const [activeDoctorId, setActiveDoctorId] = useState<string>('');
  const [patient, setPatient] = useState<PatientProfile | null>(null);
  const [structuredAllergies, setStructuredAllergies] = useState<AllergyRecordInput[]>([]);
  const [pastEncounters, setPastEncounters] = useState<any[]>([]);
  const [pastSoapNotes, setPastSoapNotes] = useState<any[]>([]);
  const [quickMedicines, setQuickMedicines] = useState<any[]>([]);
  const [selectedQuickMed, setSelectedQuickMed] = useState<string>('');
  const [patientPhotos, setPatientPhotos] = useState<any[]>([]);

  // Clinical Consultation + Structured SOAP State
  const [activeTab, setActiveTab] = useState<'clinical' | 'soap' | 'bodymap' | 'prescription' | 'photos'>('clinical');
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [historyOfIllness, setHistoryOfIllness] = useState('');
  const [provisionalDiagnosis, setProvisionalDiagnosis] = useState('');
  const [examFindings, setExamFindings] = useState('');
  const [vitals, setVitals] = useState({ bp: '', pulse: '', temp: '', spo2: '', weight: '' });
  const [soapPlan, setSoapPlan] = useState('');
  const [bodyPins, setBodyPins] = useState<BodyPin[]>([]);
  const [medicines, setMedicines] = useState<MedicineItem[]>([]);
  const [generalAdvice, setGeneralAdvice] = useState('Gentle cleanser twice daily. Broad-spectrum SPF 50 sunscreen in the morning.');
  const [investigationsAdvised, setInvestigationsAdvised] = useState('');
  const [rxLanguage, setRxLanguage] = useState<PrescriptionLanguage>('en');
  const [rxPaperFormat, setRxPaperFormat] = useState<'A4' | 'A5'>('A4');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [customHeader, setCustomHeader] = useState<string>('');
  const [customFooter, setCustomFooter] = useState<string>('');
  const [dbTemplates, setDbTemplates] = useState<RxTemplateRecord[]>([]);
  const [isTemplatesModalOpen, setIsTemplatesModalOpen] = useState(false);
  const [saveAsTemplateDraft, setSaveAsTemplateDraft] = useState<Partial<RxTemplateRecord> | null>(null);
  const [followupDays, setFollowupDays] = useState<number>(15);
  const [followupMode, setFollowupMode] = useState<'none' | '3' | '7' | '15' | '30' | 'custom'>('15');
  const [customFollowupDate, setCustomFollowupDate] = useState<string>('');
  const [sendWhatsappRx, setSendWhatsappRx] = useState(true);

  // Photo Upload State
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoType, setPhotoType] = useState<'BEFORE' | 'AFTER' | 'PROGRESS' | 'DERMOSCOPY'>('BEFORE');
  const [photoBodyArea, setPhotoBodyArea] = useState('Face');
  const [photoNotes, setPhotoNotes] = useState('');
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  // Finishing & Draft State
  const [isFinishing, setIsFinishing] = useState(false);
  const [isCompleted, setIsCompleted] = useState(false);
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  const [generatedRxNumber, setGeneratedRxNumber] = useState('');
  const [generatedRxUuid, setGeneratedRxUuid] = useState<string | null>(null);
  const [whatsappDispatchStatus, setWhatsappDispatchStatus] = useState<string | null>(null);
  const [noNextPatientNotice, setNoNextPatientNotice] = useState(false);

  // Dermatology 1-Click Templates
  const templates = [
    {
      name: 'Acne Vulgaris (Grade II)',
      diagnosis: 'Acne Vulgaris (Grade II - Papulopustular)',
      complaint: 'Inflammatory papules and pustules on cheeks and forehead.',
      exam: 'Multiple erythematous papules and closed comedones on cheeks. No keloidal scarring.',
      advice: 'Gentle salicylic cleanser. Avoid picking lesions. Non-comedogenic sunscreen SPF 50.',
      meds: [
        { id: 't1', name: 'Adapalene 0.1% + Benzoyl Peroxide 2.5% Gel', form: 'Gel', dosage: '0.1% / 2.5%', frequency: 'Once Daily (Night)', duration: '30 Days', quantity: '1 Tube', instructions: 'Apply thin layer at bedtime' },
        { id: 't2', name: 'Doxycycline 100mg Capsules', form: 'Capsule', dosage: '100mg', frequency: 'Once Daily after meals', duration: '14 Days', quantity: '14 Caps', instructions: 'Take with full glass of water' },
      ],
    },
    {
      name: 'Melasma & Pigmentation',
      diagnosis: 'Melasma (Centrofacial Pattern - Epidermal)',
      complaint: 'Bilateral brownish hyperpigmented patches across malar cheeks.',
      exam: 'Irregular light-to-dark brown macules on bilateral zygomatic arches and bridge of nose.',
      advice: 'Strict UV protection with mineral sunscreen. Avoid hot steam facials.',
      meds: [
        { id: 't3', name: 'Azelaic Acid 20% Cream', form: 'Cream', dosage: '20%', frequency: 'Twice Daily', duration: '30 Days', quantity: '1 Tube', instructions: 'Apply thinly over hyperpigmented spots' },
        { id: 't4', name: 'Mineral Sunscreen SPF 50+ PA++++', form: 'Gel', dosage: 'SPF 50+', frequency: 'Every 3 hours', duration: 'Ongoing', quantity: '1 Tube', instructions: 'Apply 20 mins before sun exposure' },
      ],
    },
    {
      name: 'Atopic Dermatitis / Eczema',
      diagnosis: 'Atopic Eczema (Subacute Stage)',
      complaint: 'Pruritic dry scaling patches over flexural creases with nocturnal itch.',
      exam: 'Xerosis, lichenification, and excoriations on antecubital and popliteal fossae.',
      advice: 'Apply ceramide barrier cream within 3 minutes of bathing. Use lukewarm water.',
      meds: [
        { id: 't5', name: 'Mometasone Furoate 0.1% Cream', form: 'Cream', dosage: '0.1%', frequency: 'Once Daily (Morning)', duration: '7 Days', quantity: '1 Tube', instructions: 'Apply thinly on inflamed areas only' },
        { id: 't6', name: 'Levocetirizine 5mg Tablets', form: 'Tablet', dosage: '5mg', frequency: 'Once Daily (Bedtime)', duration: '10 Days', quantity: '10 Tabs', instructions: 'Take at bedtime for pruritus' },
      ],
    },
    {
      name: 'Alopecia (Hair Loss)',
      diagnosis: 'Androgenetic Alopecia',
      complaint: 'Progressive diffuse hair thinning over crown and frontoparietal area.',
      exam: 'Increased miniaturization on trichoscopy. Scalp clean without erythema.',
      advice: 'Gentle sulfate-free shampoo twice weekly. Massage minoxidil onto dry scalp.',
      meds: [
        { id: 't7', name: 'Minoxidil 5% Topical Solution', form: 'Solution', dosage: '1 ml', frequency: 'Twice Daily', duration: '60 Days', quantity: '1 Bottle', instructions: 'Apply 1ml to dry scalp gently' },
        { id: 't8', name: 'Biotin + Amino Acids Hair Supplement', form: 'Tablet', dosage: '1 Tab', frequency: 'Once Daily', duration: '30 Days', quantity: '30 Tabs', instructions: 'Take after breakfast' },
      ],
    },
    {
      name: 'Tinea / Fungal Infection',
      diagnosis: 'Tinea Corporis & Cruris',
      complaint: 'Centrifugally expanding annular erythematous plaques with central clearing.',
      exam: 'Annular erythematous scaly plaques with active vesicular border.',
      advice: 'Keep skin folds dry. Wear loose cotton clothing. Wash clothes in warm water.',
      meds: [
        { id: 't9', name: 'Luliconazole 1% Cream', form: 'Cream', dosage: '1%', frequency: 'Once Daily', duration: '21 Days', quantity: '1 Tube', instructions: 'Apply 2 cm beyond active margin' },
        { id: 't10', name: 'Itraconazole 100mg Capsules', form: 'Capsule', dosage: '100mg', frequency: 'BD after meals', duration: '14 Days', quantity: '28 Caps', instructions: 'Take immediately after heavy meals' },
      ],
    },
  ];

  const loadWorkspace = async () => {
    setIsLoading(true);
    setLoadError(null);
    setActionError(null);
    setIsCompleted(false);
    setGeneratedRxUuid(null);
    setWhatsappDispatchStatus(null);
    setNoNextPatientNotice(false);

    try {
      const [queueData, docsData, quickMeds, tplList, clinicCfg] = await Promise.all([
        apiRequest<any[]>('/appointments/queue').catch(() => []),
        apiRequest<any[]>('/clinic/doctors').catch(() => []),
        apiRequest<any[]>('/prescriptions/quick-medicines').catch(() => []),
        apiRequest<RxTemplateRecord[]>('/prescriptions/templates').catch(() => []),
        apiRequest<any>('/clinic/settings').catch(() => ({})),
      ]);
      setQuickMedicines(Array.isArray(quickMeds) ? quickMeds : []);
      if (Array.isArray(tplList) && tplList.length > 0) {
        setDbTemplates(tplList);
      }
      if (clinicCfg?.default_prescription_language) {
        setRxLanguage(normalizeRxLanguage(clinicCfg.default_prescription_language));
      }
      if (clinicCfg?.print_format) {
        setRxPaperFormat(String(clinicCfg.print_format).toUpperCase() === 'A5' ? 'A5' : 'A4');
      }

      const activeDoc = (docsData || []).find((d) => d.is_active) || docsData?.[0];
      let resolvedDoctorId = activeDoc?.id || '';

      let targetPatientId = patientParam;
      let targetAppt: any = null;

      if (apptParam && apptParam !== 'demo-1' && apptParam !== 'appt-1') {
        targetAppt = queueData.find((q) => q.id === apptParam) || null;
      }

      if (!targetPatientId || targetPatientId === 'pt-1' || targetPatientId === 'PT-1001') {
        const activeQueue = queueData.filter((q) => !['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(q.status));
        const inConsult = activeQueue.find((q) => q.status === 'IN_CONSULTATION');
        const nextWaiting = activeQueue.find((q) => ['WAITING', 'ARRIVED'].includes(q.status));
        const nextBooked = activeQueue.find((q) => ['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'SCHEDULED'].includes(q.status));
        targetAppt = inConsult || nextWaiting || nextBooked || null;
        if (targetAppt) {
          targetPatientId = targetAppt.patient_id;
        }
      }

      if (!targetPatientId) {
        setPatient(null);
        setActiveApptId(null);
        setIsLoading(false);
        return;
      }

      if (targetAppt) {
        setActiveApptId(targetAppt.id);
        if (targetAppt.doctor_id) resolvedDoctorId = targetAppt.doctor_id;
        if (['BOOKED', 'CONFIRMED', 'WAITING', 'ARRIVED', 'SCHEDULED'].includes(targetAppt.status)) {
          try {
            await apiRequest(`/appointments/${targetAppt.id}/status`, {
              method: 'PUT',
              body: JSON.stringify({ status: 'IN_CONSULTATION' }),
            });
          } catch {
            // Non-blocking
          }
        }
      } else {
        setActiveApptId(null);
      }
      setActiveDoctorId(resolvedDoctorId);

      const [ptData, encData, photoData, soapData] = await Promise.all([
        apiRequest<any>(`/patients/${targetPatientId}`),
        apiRequest<any[]>(`/consultations/patient/${targetPatientId}`).catch(() => []),
        apiRequest<any[]>(`/photos/patient/${targetPatientId}`).catch(() => []),
        apiRequest<any[]>(`/consultations/soap-notes/patient/${targetPatientId}`).catch(() => []),
      ]);

      const encList = Array.isArray(encData) ? encData : [];
      setPastEncounters(encList);
      setPastSoapNotes(Array.isArray(soapData) ? soapData : []);
      setPatientPhotos(Array.isArray(photoData) ? photoData : []);
      setStructuredAllergies(Array.isArray(ptData.allergies_list) ? ptData.allergies_list : []);

      const allergiesText = ptData.medical_history?.known_allergies || 'None known (NKDA)';
      const lastEnc = encList[0];
      const lastDiag = lastEnc?.diagnoses?.[0]?.diagnosis_name || lastEnc?.assessment || '';
      const lastVisitLabel = lastEnc
        ? `${lastEnc.encounter_date}${lastDiag ? ` (${lastDiag})` : ''}`
        : 'First Clinic Visit';

      setPatient({
        id: ptData.id,
        name: ptData.full_name || `${ptData.first_name || ''} ${ptData.last_name || ''}`.trim(),
        mrn: ptData.patient_id,
        age: ptData.age ?? null,
        gender: ptData.gender || 'Unknown',
        phone: ptData.phone,
        allergies: allergiesText,
        previous_visits: encList.length,
        last_visit: lastVisitLabel,
      });

      // Reset clinical documentation for this patient cleanly, then restore draft if present
      let restoredDraft: any = null;
      try {
        const rawDraft = localStorage.getItem(`cliniq_consult_draft_${ptData.id}`);
        if (rawDraft) restoredDraft = JSON.parse(rawDraft);
      } catch {
        restoredDraft = null;
      }
      setChiefComplaint(restoredDraft?.chiefComplaint ?? (targetAppt?.chief_complaint || ptData.medical_history?.chief_complaint || ''));
      setHistoryOfIllness(restoredDraft?.historyOfIllness ?? '');
      setExamFindings(restoredDraft?.examFindings ?? '');
      setProvisionalDiagnosis(restoredDraft?.provisionalDiagnosis ?? '');
      setVitals(restoredDraft?.vitals ?? { bp: ptData.medical_history?.blood_pressure || '', pulse: '', temp: '', spo2: '', weight: '' });
      setSoapPlan(restoredDraft?.soapPlan ?? '');
      setInvestigationsAdvised(restoredDraft?.investigationsAdvised ?? '');
      setBodyPins(Array.isArray(restoredDraft?.bodyPins) ? restoredDraft.bodyPins : []);
      setMedicines(Array.isArray(restoredDraft?.medicines) ? restoredDraft.medicines : []);
      setGeneralAdvice(restoredDraft?.generalAdvice ?? 'Gentle non-foaming cleanser twice daily. Broad-spectrum SPF 50 sunscreen in the morning.');
      setFollowupDays(Number(restoredDraft?.followupDays ?? 14));
      setDraftSavedAt(restoredDraft?.savedAt ?? null);
      setActiveTab('clinical');
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load active consultation from database.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadWorkspace();
  }, [patientParam, apptParam]);

  const applyTemplate = (t: typeof templates[0]) => {
    setProvisionalDiagnosis(t.diagnosis);
    setChiefComplaint(t.complaint);
    setExamFindings(t.exam);
    setGeneralAdvice(t.advice);
    setSelectedTemplateId(null);
    setMedicines(t.meds.map((m, idx) => ({ ...m, id: `${Date.now()}_${idx}` })));
  };

  const applyDbTemplate = (t: RxTemplateRecord) => {
    if (t.diagnosis) setProvisionalDiagnosis(t.diagnosis);
    if (t.chief_complaint) setChiefComplaint(t.chief_complaint);
    if (t.exam_findings) setExamFindings(t.exam_findings);
    if (t.advice) setGeneralAdvice(t.advice);
    if (t.investigations_advised) setInvestigationsAdvised(t.investigations_advised);
    if (t.follow_up_days !== undefined) {
      const fd = Number(t.follow_up_days || 0);
      setFollowupDays(fd);
      setFollowupMode(fd === 0 ? 'none' : ([3, 7, 15, 30].includes(fd) ? (String(fd) as any) : '15'));
    }
    if (t.default_language) setRxLanguage(normalizeRxLanguage(t.default_language));
    if (t.paper_format) setRxPaperFormat(String(t.paper_format).toUpperCase() === 'A5' ? 'A5' : 'A4');
    setCustomHeader(t.custom_header || '');
    setCustomFooter(t.custom_footer || '');
    setSelectedTemplateId(t.is_builtin_fallback ? null : t.id);
    setMedicines(
      (t.items || []).map((m, idx) => ({
        id: `${Date.now()}_${idx}`,
        name: m.medicine_name || '',
        form: m.dosage_form || 'Gel',
        dosage: m.strength || '',
        frequency: m.frequency || 'Once Daily',
        duration: m.duration || '14 Days',
        quantity: m.quantity || '1 Unit',
        instructions: m.instructions || '',
      })),
    );
  };

  const handleAddQuickMedicine = () => {
    if (!selectedQuickMed) {
      setMedicines((prev) => [
        ...prev,
        {
          id: `${Date.now()}`,
          name: '',
          form: 'Gel',
          dosage: '',
          frequency: 'Once Daily (Night)',
          duration: '14 Days',
          quantity: '1 Unit',
          instructions: '',
        },
      ]);
      return;
    }
    const qm = quickMedicines.find((m) => m.name === selectedQuickMed);
    if (qm) {
      setMedicines((prev) => [
        ...prev,
        {
          id: `${Date.now()}`,
          name: qm.name,
          form: qm.form || 'Gel',
          dosage: qm.strength || '',
          frequency: qm.frequency || 'Once Daily',
          duration: '30 Days',
          quantity: '1 Unit',
          instructions: qm.instructions || '',
        },
      ]);
      setSelectedQuickMed('');
    }
  };

  const updateMedicineField = (id: string, field: keyof MedicineItem, value: string) => {
    setMedicines((prev) => prev.map((m) => (m.id === id ? { ...m, [field]: value } : m)));
  };

  const handleUploadPhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patient || !photoFile) return;
    setIsUploadingPhoto(true);
    setActionError(null);
    try {
      const fd = new FormData();
      fd.append('patient_id', patient.id);
      fd.append('body_area', photoBodyArea);
      fd.append('photo_type', photoType);
      if (photoNotes.trim()) fd.append('clinical_notes', photoNotes.trim());
      fd.append('has_clinical_consent', 'true');
      fd.append('has_promotional_consent', 'false');
      fd.append('file', photoFile);

      const saved = await apiRequest<any>('/photos/upload', { method: 'POST', body: fd });
      setPatientPhotos((prev) => [saved, ...prev]);
      setPhotoFile(null);
      setPhotoNotes('');
    } catch (err: any) {
      setActionError(err?.message || 'Failed to upload clinical photo');
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleFinishConsultation = async () => {
    if (!patient) return;
    setActionError(null);

    if (!provisionalDiagnosis.trim()) {
      setActiveTab('clinical');
      setActionError('Please enter Provisional & Confirmed Diagnosis (or pick a 1-Click Template) before finishing.');
      return;
    }

    if (!activeDoctorId) {
      setActionError('No active consulting doctor found in Clinic Settings.');
      return;
    }

    const activeConflicts = detectAllergyConflicts(medicines, patient.allergies, structuredAllergies);
    if (activeConflicts.length > 0) {
      const proceed = window.confirm(
        `ALLERGY ALERT: ${activeConflicts.map((c) => `${c.medicineName} vs ${c.matchedAllergen} (${c.severity})`).join('; ')}.\n\nConfirm you want to proceed signing this prescription?`,
      );
      if (!proceed) {
        setActiveTab('prescription');
        return;
      }
    }

    setIsFinishing(true);
    try {
      const todayIso = getLocalTodayIso();
      const effectiveFollowupDays =
        followupMode === 'none'
          ? 0
          : followupMode === 'custom' && customFollowupDate
          ? Math.max(0, Math.round((new Date(`${customFollowupDate}T00:00:00`).getTime() - new Date(`${todayIso}T00:00:00`).getTime()) / 86400000))
          : Math.max(0, Number(followupDays) || 0);
      const followDateIso =
        followupMode === 'none'
          ? null
          : followupMode === 'custom'
          ? customFollowupDate || null
          : effectiveFollowupDays > 0
          ? addDaysIso(effectiveFollowupDays)
          : null;

      // 1. Save Consultation EMR Encounter (matches EncounterCreate schema)
      const encounterPayload = {
        patient_id: patient.id,
        doctor_id: activeDoctorId,
        appointment_id: activeApptId || null,
        encounter_date: todayIso,
        encounter_type: 'Consultation',
        chief_complaint: chiefComplaint.trim() || 'Dermatology consultation',
        hpi: historyOfIllness.trim() || null,
        allergies: patient.allergies,
        assessment: provisionalDiagnosis.trim(),
        treatment_plan: (soapPlan.trim() || generalAdvice.trim()) || null,
        follow_up_instructions: followDateIso ? `Review on ${followDateIso} (${effectiveFollowupDays} days)` : null,
        follow_up_date: followDateIso,
        soap_note: {
          subjective: [chiefComplaint.trim(), historyOfIllness.trim()].filter(Boolean).join('\n\n'),
          objective: examFindings.trim() || 'Dermatological examination completed.',
          assessment: provisionalDiagnosis.trim(),
          plan: [soapPlan.trim(), generalAdvice.trim(), investigationsAdvised.trim() ? `Labs: ${investigationsAdvised.trim()}` : '']
            .filter(Boolean)
            .join('\n'),
          vitals_json: vitals,
        },
        examination_findings: examFindings.trim()
          ? [{ clinician_observations: examFindings.trim(), body_location: 'Primary affected site' }]
          : [],
        diagnoses: [
          {
            diagnosis_name: provisionalDiagnosis.trim(),
            category: 'General Dermatology',
            is_primary: true,
          },
        ],
        body_map_annotations: bodyPins.length
          ? [
              {
                body_region: 'Face',
                coordinates_json: bodyPins,
                notes: `${bodyPins.length} clinical lesion marker(s)`,
              },
            ]
          : [],
      };

      const savedEncounter = await apiRequest<any>('/consultations', {
        method: 'POST',
        body: JSON.stringify(encounterPayload),
      });

      // 2. Generate and Sign Prescription
      const validMeds = medicines.filter((m) => m.name.trim().length > 0);
      const rxPayload = {
        patient_id: patient.id,
        doctor_id: activeDoctorId,
        encounter_id: savedEncounter.id,
        prescription_date: todayIso,
        diagnosis_summary: provisionalDiagnosis.trim(),
        general_advice: generalAdvice.trim() || null,
        investigations_advised: investigationsAdvised.trim() || null,
        follow_up_days: effectiveFollowupDays,
        language: rxLanguage,
        paper_format: rxPaperFormat,
        template_id: selectedTemplateId,
        custom_header: customHeader.trim() || null,
        custom_footer: customFooter.trim() || null,
        items: validMeds.map((m) => ({
          medicine_name: m.name.trim(),
          dosage_form: m.form || 'Gel',
          strength: m.dosage || null,
          frequency: m.frequency || 'Once daily',
          timing: 'As directed',
          duration: m.duration || '14 Days',
          quantity: m.quantity || '1 Unit',
          instructions: m.instructions || null,
        })),
      };

      const savedRx = await apiRequest<any>('/prescriptions', {
        method: 'POST',
        body: JSON.stringify(rxPayload),
      });
      setGeneratedRxNumber(savedRx.prescription_number);
      setGeneratedRxUuid(savedRx.id);

      // 3. Mark appointment COMPLETED via PUT
      if (activeApptId) {
        await apiRequest(`/appointments/${activeApptId}/status`, {
          method: 'PUT',
          body: JSON.stringify({ status: 'COMPLETED' }),
        });
      }

      // 4. Optional WhatsApp Rx PDF dispatch (non-blocking)
      if (sendWhatsappRx && savedRx?.id) {
        try {
          const waRes = await apiRequest<any>(`/whatsapp-ai/notifications/send-prescription/${savedRx.id}`, {
            method: 'POST',
          });
          setWhatsappDispatchStatus(
            waRes?.success ? 'Sent via WhatsApp' : 'PDF ready (queued for WhatsApp delivery)'
          );
        } catch {
          setWhatsappDispatchStatus('PDF generated (WhatsApp dispatch skipped/unconfigured)');
        }
      }

      if (patient?.id) {
        try {
          localStorage.removeItem(`cliniq_consult_draft_${patient.id}`);
          setDraftSavedAt(null);
        } catch {
          // Ignore
        }
      }
      setIsCompleted(true);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to finalize consultation. Please verify required fields.');
    } finally {
      setIsFinishing(false);
    }
  };

  const handleCallNextPatient = async () => {
    setActionError(null);
    try {
      const queue = await apiRequest<any[]>('/appointments/queue');
      const sentOrWaiting = queue.filter(
        (q) => ['IN_CONSULTATION', 'WAITING', 'ARRIVED'].includes(q.status) && q.id !== activeApptId
      );
      const bookedFallback = queue.filter(
        (q) => ['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'SCHEDULED'].includes(q.status) && q.id !== activeApptId
      );
      const next = sentOrWaiting[0] || bookedFallback[0];

      if (!next) {
        setNoNextPatientNotice(true);
        return;
      }

      await apiRequest(`/appointments/${next.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: 'IN_CONSULTATION' }),
      }).catch(() => {});

      setIsCompleted(false);
      navigate(`/doctor/consultation?patient=${next.patient_id}&appt=${next.id}`);
    } catch (err: any) {
      setActionError(err?.message || 'Unable to load next waiting patient');
    }
  };

  const handleSaveDraft = () => {
    if (!patient?.id) return;
    const timestamp = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    try {
      localStorage.setItem(
        `cliniq_consult_draft_${patient.id}`,
        JSON.stringify({
          chiefComplaint,
          historyOfIllness,
          examFindings,
          provisionalDiagnosis,
          vitals,
          soapPlan,
          investigationsAdvised,
          bodyPins,
          medicines,
          generalAdvice,
          followupDays,
          savedAt: timestamp,
        }),
      );
      if (typeof navigator !== 'undefined' && !navigator.onLine && activeDoctorId) {
        const baselineTs = pastSoapNotes[0]?.updated_at || pastSoapNotes[0]?.created_at || new Date().toISOString();
        void enqueueOfflineOperation({
          op_type: 'SAVE_SOAP_NOTE_OFFLINE',
          label: `Offline SOAP Draft — ${patient.name}`,
          client_idempotency_key: generateClientIdempotencyKey('soap_draft'),
          client_base_updated_at: baselineTs,
          payload: {
            patient_id: patient.id,
            doctor_id: activeDoctorId,
            note_date: getLocalTodayIso(),
            subjective: [chiefComplaint, historyOfIllness].filter(Boolean).join('\n'),
            objective: examFindings,
            assessment: provisionalDiagnosis,
            plan: soapPlan,
          },
        });
      }
      setDraftSavedAt(timestamp);
    } catch {
      setActionError('Unable to persist consultation draft in browser storage.');
    }
  };

  const handleHoldEncounter = async () => {
    if (activeApptId) {
      await apiRequest(`/appointments/${activeApptId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: 'WAITING' }),
      }).catch(() => {});
    }
    navigate('/doctor/dashboard');
  };

  if (isLoading) {
    return (
      <div className="max-w-7xl mx-auto p-12 text-center">
        <div className="w-10 h-10 border-4 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-sm font-bold text-slate-500">Loading patient EMR & consultation suite...</p>
      </div>
    );
  }

  if (loadError || !patient) {
    return (
      <div className="max-w-3xl mx-auto bg-white p-10 rounded-3xl border border-[#E8ECF4] shadow-xs text-center space-y-4">
        <Stethoscope className="w-12 h-12 text-teal-600 mx-auto" />
        <h2 className="text-2xl font-extrabold text-[#20243A]">
          {loadError ? 'Unable to Load Consultation' : 'No Waiting Patient Selected'}
        </h2>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          {loadError || 'No active or waiting patients are in today\'s consultation queue yet. Select a patient from Doctor Desk or check in a patient at Reception.'}
        </p>
        <div className="flex justify-center gap-3 pt-2">
          <button
            onClick={() => navigate('/doctor/dashboard')}
            className="px-6 py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-sm"
          >
            Go to Doctor Desk
          </button>
          <button
            onClick={() => navigate('/doctor/patients')}
            className="px-6 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm"
          >
            Patient EMR Records
          </button>
        </div>
      </div>
    );
  }

  const initials = patient.name
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || '')
    .join('') || 'PT';

  const allergyConflicts = detectAllergyConflicts(medicines, patient.allergies, structuredAllergies);

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-8">
      {allergyConflicts.length > 0 && (
        <div className="p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-900 text-xs font-bold flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-600 flex-shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="uppercase tracking-wider text-[11px] font-extrabold text-rose-700">
              Drug Allergy &amp; Cross-Reactivity Warning ({allergyConflicts.length})
            </p>
            {allergyConflicts.map((c, idx) => (
              <p key={idx}>
                • <strong>{c.medicineName}</strong> conflicts with recorded allergen{' '}
                <strong>{c.matchedAllergen}</strong> [{c.severity}] — {c.reason}
              </p>
            ))}
          </div>
        </div>
      )}
      {actionError && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
            <span>{actionError}</span>
          </div>
          <button onClick={() => setActionError(null)} className="underline">Dismiss</button>
        </div>
      )}

      {/* Patient Profile Header Strip */}
      <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#0F9D91] to-[#4776E6] text-white flex items-center justify-center font-extrabold text-xl shadow-md shadow-teal-500/20">
            {initials}
          </div>
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-2xl font-extrabold text-[#20243A]">{patient.name}</h1>
              <span className="px-3 py-0.5 rounded-full text-xs font-bold bg-teal-100 text-teal-800">
                MRN: {patient.mrn}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700">
                {patient.age ? `${patient.age} Y` : 'Age N/A'} • {patient.gender}
              </span>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-1">
              Phone: {patient.phone} • Prev Visits: {patient.previous_visits} • Last Visit: {patient.last_visit}
            </p>
          </div>
        </div>

        {/* Allergy Alert Pill */}
        <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
          <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
          <span>Allergies: {patient.allergies}</span>
        </div>
      </div>

      {/* Previous Visits Quick Timeline Strip */}
      {pastEncounters.length > 0 && (
        <div className="bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-xs flex items-center gap-3 overflow-x-auto">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-500 uppercase tracking-wider flex-shrink-0">
            <History className="w-4 h-4 text-teal-600" />
            <span>Recent Visits:</span>
          </div>
          {pastEncounters.slice(0, 3).map((enc) => (
            <div key={enc.id} className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex-shrink-0">
              <span className="font-bold text-teal-700">{enc.encounter_date}</span>:{' '}
              <span className="font-semibold text-slate-700">
                {enc.diagnoses?.[0]?.diagnosis_name || enc.assessment || enc.chief_complaint}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* 1-Click Clinical & Custom Rx Templates Bar */}
      <div className="bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-500 uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5 text-teal-600" />
            <span>Clinical &amp; Custom Rx Templates (review &amp; edit before saving):</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSaveAsTemplateDraft({
                  name: provisionalDiagnosis ? `${provisionalDiagnosis} Protocol` : '',
                  specialty: 'Dermatology',
                  diagnosis: provisionalDiagnosis,
                  chief_complaint: chiefComplaint,
                  exam_findings: examFindings,
                  advice: generalAdvice,
                  investigations_advised: investigationsAdvised,
                  default_language: rxLanguage,
                  paper_format: rxPaperFormat,
                  follow_up_days: followupDays,
                  items: medicines.map((m) => ({
                    medicine_name: m.name,
                    dosage_form: m.form,
                    strength: m.dosage,
                    frequency: m.frequency,
                    duration: m.duration,
                    quantity: m.quantity,
                    instructions: m.instructions,
                  })),
                });
                setIsTemplatesModalOpen(true);
              }}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold"
            >
              Save Current as Template
            </button>
            <button
              type="button"
              onClick={() => {
                setSaveAsTemplateDraft(null);
                setIsTemplatesModalOpen(true);
              }}
              className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-bold border border-blue-200"
            >
              Manage Templates
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {(dbTemplates.length > 0 ? dbTemplates : templates).map((tpl: any, i: number) => (
            <button
              key={tpl.id || i}
              type="button"
              onClick={() => ('meds' in tpl ? applyTemplate(tpl) : applyDbTemplate(tpl))}
              className="px-3.5 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 font-bold text-xs border border-teal-200/80 transition-all flex items-center gap-1.5"
            >
              <span>+ {tpl.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Main Tabbed EMR Workspace */}
      <div className="bg-white rounded-3xl border border-[#E8ECF4] shadow-xs overflow-hidden">
        <div className="flex border-b border-[#E8ECF4] bg-[#F7F8FC] px-6 overflow-x-auto">
          <button
            onClick={() => setActiveTab('clinical')}
            className={`py-4 px-4 text-sm font-bold border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'clinical' ? 'border-teal-600 text-teal-700 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Stethoscope className="w-4 h-4" />
            <span>Clinical Examination &amp; Diagnosis</span>
          </button>
          <button
            onClick={() => setActiveTab('soap')}
            className={`py-4 px-4 text-sm font-bold border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'soap' ? 'border-teal-600 text-teal-700 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileCheck2 className="w-4 h-4" />
            <span>SOAP Notes &amp; Vitals ({pastSoapNotes.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('bodymap')}
            className={`py-4 px-4 text-sm font-bold border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'bodymap' ? 'border-teal-600 text-teal-700 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <MapPin className="w-4 h-4" />
            <span>Interactive Body Map ({bodyPins.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('prescription')}
            className={`py-4 px-4 text-sm font-bold border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'prescription' ? 'border-teal-600 text-teal-700 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Pill className="w-4 h-4" />
            <span>Prescription &amp; Advice ({medicines.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('photos')}
            className={`py-4 px-4 text-sm font-bold border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'photos' ? 'border-teal-600 text-teal-700 bg-white' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Camera className="w-4 h-4" />
            <span>Clinical Photos ({patientPhotos.length})</span>
          </button>
        </div>

        {/* Tab 1: Clinical Examination */}
        {activeTab === 'clinical' && (
          <div className="p-6 sm:p-8 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider">
                  Chief Complaint
                </label>
                <textarea
                  rows={3}
                  value={chiefComplaint}
                  onChange={(e) => setChiefComplaint(e.target.value)}
                  placeholder="Enter patient's presenting skin / hair / nail complaint..."
                  className="w-full p-3.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-2xl text-sm font-medium focus:bg-white focus:ring-2 focus:ring-teal-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider">
                  History of Presenting Illness
                </label>
                <textarea
                  rows={3}
                  value={historyOfIllness}
                  onChange={(e) => setHistoryOfIllness(e.target.value)}
                  placeholder="Onset, duration, progression, prior treatments..."
                  className="w-full p-3.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-2xl text-sm font-medium focus:bg-white focus:ring-2 focus:ring-teal-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider">
                  Physical &amp; Dermatological Exam Findings
                </label>
                <textarea
                  rows={3}
                  value={examFindings}
                  onChange={(e) => setExamFindings(e.target.value)}
                  placeholder="Lesion morphology, distribution, dermoscopy findings..."
                  className="w-full p-3.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-2xl text-sm font-medium focus:bg-white focus:ring-2 focus:ring-teal-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider">
                  Provisional &amp; Confirmed Diagnosis *
                </label>
                <input
                  type="text"
                  required
                  value={provisionalDiagnosis}
                  onChange={(e) => setProvisionalDiagnosis(e.target.value)}
                  placeholder="e.g. Acne Vulgaris (Grade II - Papulopustular)"
                  className="w-full p-3.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-2xl text-base font-bold text-teal-900 focus:bg-white focus:ring-2 focus:ring-teal-500 focus:outline-none"
                />
                <p className="text-xs text-slate-400 mt-1.5 font-medium">
                  Required to finalize encounter and sign the prescription.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Tab 1B: Structured SOAP Notes & Vitals */}
        {activeTab === 'soap' && (
          <div className="p-6 sm:p-8 space-y-6">
            {patient && (
              <AiClinicalScribePanel
                patientId={patient.id}
                patientName={patient.name}
                appointmentId={activeApptId}
                doctorId={activeDoctorId}
                vitalsSummary={[
                  vitals.bp ? `BP ${vitals.bp}` : '',
                  vitals.pulse ? `Pulse ${vitals.pulse}` : '',
                  vitals.temp ? `Temp ${vitals.temp}F` : '',
                  vitals.spo2 ? `SpO2 ${vitals.spo2}%` : '',
                  vitals.weight ? `Wt ${vitals.weight}kg` : '',
                ]
                  .filter(Boolean)
                  .join(', ')}
                onApplyToSoap={(draft) => {
                  if (draft.subjective) setChiefComplaint(draft.subjective);
                  if (draft.objective) setExamFindings(draft.objective);
                  if (
                    draft.assessment &&
                    !draft.assessment.toLowerCase().includes('awaiting clinician') &&
                    !draft.assessment.toLowerCase().includes('clinician assessment required')
                  ) {
                    setProvisionalDiagnosis(draft.assessment);
                  }
                  if (draft.plan) setSoapPlan(draft.plan);
                }}
              />
            )}

            <div className="p-4 rounded-2xl bg-[#F7F8FC] border border-[#E8ECF4] grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">BP (mmHg)</label>
                <input
                  type="text"
                  placeholder="120/80"
                  value={vitals.bp}
                  onChange={(e) => setVitals((v) => ({ ...v, bp: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Pulse (bpm)</label>
                <input
                  type="text"
                  placeholder="72"
                  value={vitals.pulse}
                  onChange={(e) => setVitals((v) => ({ ...v, pulse: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Temp (°F)</label>
                <input
                  type="text"
                  placeholder="98.6"
                  value={vitals.temp}
                  onChange={(e) => setVitals((v) => ({ ...v, temp: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">SpO2 (%)</label>
                <input
                  type="text"
                  placeholder="99"
                  value={vitals.spo2}
                  onChange={(e) => setVitals((v) => ({ ...v, spo2: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Weight (kg)</label>
                <input
                  type="text"
                  placeholder="65"
                  value={vitals.weight}
                  onChange={(e) => setVitals((v) => ({ ...v, weight: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="p-4 rounded-2xl border border-blue-200/70 bg-blue-50/20 space-y-2">
                <span className="inline-block px-2.5 py-0.5 rounded-lg bg-blue-100 text-blue-800 text-[11px] font-extrabold uppercase">
                  S — Subjective (Symptoms &amp; HPI)
                </span>
                <textarea
                  rows={3}
                  value={chiefComplaint}
                  onChange={(e) => setChiefComplaint(e.target.value)}
                  placeholder="Chief complaint & symptom progression..."
                  className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs font-medium"
                />
                <textarea
                  rows={2}
                  value={historyOfIllness}
                  onChange={(e) => setHistoryOfIllness(e.target.value)}
                  placeholder="Detailed History of Presenting Illness..."
                  className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs font-medium"
                />
              </div>

              <div className="p-4 rounded-2xl border border-teal-200/70 bg-teal-50/20 space-y-2">
                <span className="inline-block px-2.5 py-0.5 rounded-lg bg-teal-100 text-teal-800 text-[11px] font-extrabold uppercase">
                  O — Objective (Clinical Exam)
                </span>
                <textarea
                  rows={5}
                  value={examFindings}
                  onChange={(e) => setExamFindings(e.target.value)}
                  placeholder="Objective findings, morphology, distribution, vitals interpretation..."
                  className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs font-medium"
                />
              </div>

              <div className="p-4 rounded-2xl border border-indigo-200/70 bg-indigo-50/20 space-y-2">
                <span className="inline-block px-2.5 py-0.5 rounded-lg bg-indigo-100 text-indigo-800 text-[11px] font-extrabold uppercase">
                  A — Assessment (Clinical Impression / Diagnosis)
                </span>
                <textarea
                  rows={3}
                  value={provisionalDiagnosis}
                  onChange={(e) => setProvisionalDiagnosis(e.target.value)}
                  placeholder="Primary / differential diagnosis..."
                  className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-indigo-950"
                />
              </div>

              <div className="p-4 rounded-2xl border border-emerald-200/70 bg-emerald-50/20 space-y-2">
                <span className="inline-block px-2.5 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-extrabold uppercase">
                  P — Plan (Treatment, Labs &amp; Counselling)
                </span>
                <textarea
                  rows={3}
                  value={soapPlan}
                  onChange={(e) => setSoapPlan(e.target.value)}
                  placeholder="Treatment strategy, tests ordered, counseling points..."
                  className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs font-medium"
                />
                <input
                  type="text"
                  value={investigationsAdvised}
                  onChange={(e) => setInvestigationsAdvised(e.target.value)}
                  placeholder="Lab investigations advised (e.g. CBC, Ferritin, TSH)"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium"
                />
              </div>
            </div>

            {pastSoapNotes.length > 0 && (
              <div className="pt-4 border-t border-slate-100 space-y-2.5">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Prior SOAP Consultation Notes
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {pastSoapNotes.slice(0, 4).map((sn) => (
                    <div key={sn.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                      <div className="flex justify-between font-bold text-slate-700">
                        <span>{sn.note_date}</span>
                        <span className="text-teal-700">{sn.doctor_name}</span>
                      </div>
                      <p><strong>S:</strong> {sn.subjective || '—'}</p>
                      <p><strong>O:</strong> {sn.objective || '—'}</p>
                      <p><strong>A:</strong> {sn.assessment || '—'}</p>
                      <p><strong>P:</strong> {sn.plan || '—'}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Body Map */}
        {activeTab === 'bodymap' && (
          <div className="p-6 sm:p-8">
            <div className="mb-4">
              <h3 className="text-base font-bold text-[#20243A]">Interactive Lesion Pinning</h3>
              <p className="text-xs text-slate-500">
                Click anywhere on the anatomical SVG to record inflammatory lesions, moles, or biopsies.
              </p>
            </div>
            <BodyMap
              pins={bodyPins}
              onAddPin={(pin) => setBodyPins([...bodyPins, pin])}
              onRemovePin={(idx) => setBodyPins(bodyPins.filter((_, i) => i !== idx))}
            />
          </div>
        )}

        {/* Tab 3: Smart Prescription Builder */}
        {activeTab === 'prescription' && (
          <div className="p-6 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#20243A]">Prescribed Medications</h3>
                <p className="text-xs text-slate-500">Add from clinic formulary or enter custom items below.</p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={selectedQuickMed}
                  onChange={(e) => setSelectedQuickMed(e.target.value)}
                  className="px-3 py-2 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-xs font-semibold max-w-xs"
                >
                  <option value="">-- Pick Formulary Medicine or Blank --</option>
                  {quickMedicines.map((qm, i) => (
                    <option key={i} value={qm.name}>
                      {qm.name} ({qm.form})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddQuickMedicine}
                  className="px-4 py-2 bg-teal-600 text-white hover:bg-teal-700 font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Medication</span>
                </button>
              </div>
            </div>

            {medicines.length === 0 ? (
              <div className="p-6 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-500 font-medium">
                No medications added yet. Choose a 1-Click Template above or click &quot;+ Add Medication&quot;.
              </div>
            ) : (
              <div className="space-y-3">
                {medicines.map((med, idx) => (
                  <div
                    key={med.id}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2.5 py-0.5 rounded-lg bg-teal-100 text-teal-800 text-xs font-extrabold">
                        Rx #{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => setMedicines(medicines.filter((m) => m.id !== med.id))}
                        className="text-slate-400 hover:text-red-600 p-1 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-6 gap-2.5">
                      <input
                        type="text"
                        placeholder="Medicine Name *"
                        value={med.name}
                        onChange={(e) => updateMedicineField(med.id, 'name', e.target.value)}
                        className="md:col-span-2 px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold"
                      />
                      <input
                        type="text"
                        placeholder="Form (Gel/Tab)"
                        value={med.form}
                        onChange={(e) => updateMedicineField(med.id, 'form', e.target.value)}
                        className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                      />
                      <input
                        type="text"
                        placeholder="Strength/Dose"
                        value={med.dosage}
                        onChange={(e) => updateMedicineField(med.id, 'dosage', e.target.value)}
                        className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                      />
                      <input
                        type="text"
                        placeholder="Frequency (OD/BD)"
                        value={med.frequency}
                        onChange={(e) => updateMedicineField(med.id, 'frequency', e.target.value)}
                        className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                      />
                      <input
                        type="text"
                        placeholder="Duration"
                        value={med.duration}
                        onChange={(e) => updateMedicineField(med.id, 'duration', e.target.value)}
                        className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                      />
                    </div>
                    <input
                      type="text"
                      placeholder="Special instructions (e.g. Apply pea-sized amount at night)"
                      value={med.instructions}
                      onChange={(e) => updateMedicineField(med.id, 'instructions', e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-teal-900"
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-4 border-t border-slate-100">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Prescription Print Language</label>
                <select
                  value={rxLanguage}
                  onChange={(e) => setRxLanguage(normalizeRxLanguage(e.target.value))}
                  className="w-full px-3.5 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-xs font-bold text-slate-800"
                >
                  {Object.entries(PRESCRIPTION_LANGUAGE_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>{lbl}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Paper Format</label>
                <select
                  value={rxPaperFormat}
                  onChange={(e) => setRxPaperFormat(e.target.value === 'A5' ? 'A5' : 'A4')}
                  className="w-full px-3.5 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-xs font-bold text-slate-800"
                >
                  <option value="A4">A4 Standard (210×297mm)</option>
                  <option value="A5">A5 Half-Sheet (148×210mm)</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">General Skin Care Advice</label>
                <input
                  type="text"
                  value={generalAdvice}
                  onChange={(e) => setGeneralAdvice(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-xs font-semibold focus:bg-white focus:outline-none"
                />
              </div>
              <div className="md:col-span-4">
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Follow-Up Review Schedule (Clinician Selected)</label>
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { id: 'none' as const, label: 'No Follow-up', days: 0 },
                    { id: '3' as const, label: '3 Days', days: 3 },
                    { id: '7' as const, label: '7 Days', days: 7 },
                    { id: '15' as const, label: '15 Days', days: 15 },
                    { id: '30' as const, label: '30 Days', days: 30 },
                    { id: 'custom' as const, label: 'Custom Date', days: followupDays },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setFollowupMode(opt.id);
                        if (opt.id !== 'custom') setFollowupDays(opt.days);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                        followupMode === opt.id
                          ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                          : 'bg-[#F7F8FC] text-slate-700 border-[#E8ECF4] hover:border-teal-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                  {followupMode === 'custom' && (
                    <input
                      type="date"
                      min={getLocalTodayIso()}
                      value={customFollowupDate}
                      onChange={(e) => setCustomFollowupDate(e.target.value)}
                      className="px-3 py-1.5 bg-white border border-teal-300 rounded-xl text-xs font-bold text-slate-800"
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 4: Clinical Photography & Before/After Upload */}
        {activeTab === 'photos' && (
          <div className="p-6 sm:p-8 space-y-6">
            <form onSubmit={handleUploadPhoto} className="p-5 rounded-2xl bg-[#F7F8FC] border border-[#E8ECF4] grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Photo File *</label>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
                  className="w-full text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Type</label>
                <select
                  value={photoType}
                  onChange={(e) => setPhotoType(e.target.value as any)}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                >
                  <option value="BEFORE">BEFORE</option>
                  <option value="AFTER">AFTER</option>
                  <option value="PROGRESS">PROGRESS</option>
                  <option value="DERMOSCOPY">DERMOSCOPY</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Body Area</label>
                <input
                  type="text"
                  value={photoBodyArea}
                  onChange={(e) => setPhotoBodyArea(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Clinical Notes</label>
                <input
                  type="text"
                  value={photoNotes}
                  onChange={(e) => setPhotoNotes(e.target.value)}
                  placeholder="Optional note"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold"
                />
              </div>
              <button
                type="submit"
                disabled={!photoFile || isUploadingPhoto}
                className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isUploadingPhoto ? 'Uploading...' : 'Save Photo'}</span>
              </button>
            </form>

            {patientPhotos.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400 font-medium">
                No clinical photographs uploaded for {patient.name} yet.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {patientPhotos.map((ph) => (
                  <div key={ph.id} className="rounded-2xl border border-[#E8ECF4] overflow-hidden bg-white">
                    <AuthenticatedPhoto photoId={ph.id} alt={ph.body_area} className="w-full h-36 object-cover" />
                    <div className="p-2.5 text-xs">
                      <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-700 font-bold text-[10px]">{ph.photo_type}</span>
                      <p className="font-bold text-[#20243A] mt-1 truncate">{ph.body_area}</p>
                      <p className="text-[11px] text-slate-400">{new Date(ph.created_at).toLocaleDateString()}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Action Footer: Prominent 1-Click Finish Consultation */}
        <div className="p-6 bg-slate-50 border-t border-[#E8ECF4] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <label className="flex items-center gap-2 text-xs text-slate-600 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={sendWhatsappRx}
              onChange={(e) => setSendWhatsappRx(e.target.checked)}
              className="w-4 h-4 text-teal-600 rounded"
            />
            <span>Automatically queue digital Rx PDF to WhatsApp when finalized</span>
          </label>

          <div className="flex flex-wrap items-center gap-3">
            {draftSavedAt && (
              <span className="text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-xl">
                Draft saved at {draftSavedAt}
              </span>
            )}
            <button
              type="button"
              onClick={handleSaveDraft}
              className="px-4 py-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 font-bold text-sm hover:bg-blue-100 transition-colors"
            >
              Save Draft
            </button>
            <button
              type="button"
              onClick={handleHoldEncounter}
              className="px-5 py-3 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-100 transition-colors"
            >
              Hold Encounter
            </button>
            <button
              type="button"
              onClick={handleFinishConsultation}
              disabled={isFinishing || isCompleted}
              className="px-8 py-3.5 rounded-2xl bg-gradient-to-r from-teal-600 via-[#0F9D91] to-blue-600 hover:opacity-95 text-white font-extrabold text-base shadow-lg shadow-teal-500/25 flex items-center justify-center gap-2 transition-all disabled:opacity-50"
            >
              {isFinishing ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <FileCheck2 className="w-5 h-5" />
                  <span>FINISH CONSULTATION &amp; SIGN RX →</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Completion Modal Prompt */}
      {isCompleted && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-md w-full p-8 border border-[#E8ECF4] shadow-2xl text-center space-y-5">
            <div className="w-16 h-16 rounded-3xl bg-green-100 text-green-700 flex items-center justify-center mx-auto shadow-md shadow-green-500/20">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-green-100 text-green-800">
                Encounter Saved &amp; Completed
              </span>
              <h3 className="text-2xl font-extrabold text-[#20243A] mt-2">
                Consultation Finalized!
              </h3>
              <p className="text-xs text-slate-500 font-medium mt-1">
                Prescription <strong>{generatedRxNumber}</strong> saved for {patient.name}.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 text-left space-y-1.5 text-xs text-slate-600">
              <p className="flex items-center gap-1.5 font-bold text-slate-800">
                <CheckCircle2 className="w-3.5 h-3.5 text-green-600" />
                <span>EMR &amp; A4 Prescription PDF Generated</span>
              </p>
              {whatsappDispatchStatus && (
                <p className="flex items-center gap-1.5 font-bold text-slate-800">
                  <Send className="w-3.5 h-3.5 text-green-600" />
                  <span>{whatsappDispatchStatus}</span>
                </p>
              )}
              <p className="flex items-center gap-1.5 font-bold text-slate-800">
                <Clock className="w-3.5 h-3.5 text-green-600" />
                <span>
                  {followupMode === 'none'
                    ? 'No follow-up visit scheduled'
                    : followupMode === 'custom' && customFollowupDate
                    ? `Follow-up auto-booked for ${customFollowupDate} (WhatsApp confirmation & reminders queued automatically)`
                    : `Follow-up auto-booked for ${followupDays} days from today (WhatsApp confirmation & reminders queued)`}
                </span>
              </p>
              <p className="flex items-center gap-1.5 font-bold text-slate-800">
                <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                <span>15-min post-consultation Thank You WhatsApp queued automatically</span>
              </p>
            </div>

            {noNextPatientNotice && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
                All waiting patients in today&apos;s queue have been seen!
              </div>
            )}

            <div className="pt-2 flex flex-col gap-2">
              {generatedRxUuid && (
                <>
                  <button
                    onClick={() => openAuthenticatedFile(`/prescriptions/${generatedRxUuid}/pdf`, `${generatedRxNumber}.pdf`).catch((e) => setActionError(e.message))}
                    className="w-full py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Open / Print Prescription PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        setWhatsappDispatchStatus('Sending Rx PDF on WhatsApp...');
                        const res = await apiRequest<any>(`/whatsapp-ai/notifications/send-prescription/${generatedRxUuid}`, { method: 'POST' });
                        setWhatsappDispatchStatus(res?.ok || res?.success ? 'Sent via WhatsApp' : 'Queued for WhatsApp delivery');
                      } catch (e: any) {
                        setWhatsappDispatchStatus(`WhatsApp send failed: ${e?.message || 'Check consent/window'}`);
                      }
                    }}
                    className="w-full py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send / Retry Rx PDF on WhatsApp</span>
                  </button>
                </>
              )}
              <button
                onClick={handleCallNextPatient}
                className="w-full py-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-extrabold text-sm shadow-md shadow-teal-500/20 flex items-center justify-center gap-2 transition-all"
              >
                <span>Call Next Waiting Patient →</span>
              </button>
              <button
                onClick={() => navigate('/doctor/dashboard')}
                className="w-full py-2.5 rounded-xl text-slate-500 hover:text-slate-800 font-bold text-xs"
              >
                Return to Doctor Desk
              </button>
            </div>
          </div>
        </div>
      )}

      <PrescriptionTemplatesModal
        isOpen={isTemplatesModalOpen}
        onClose={() => {
          setIsTemplatesModalOpen(false);
          setSaveAsTemplateDraft(null);
        }}
        initialDraftFromConsult={saveAsTemplateDraft}
        onApplyTemplate={applyDbTemplate}
        onSaved={() => {
          apiRequest<RxTemplateRecord[]>('/prescriptions/templates')
            .then((rows) => Array.isArray(rows) && setDbTemplates(rows))
            .catch(() => {});
        }}
      />
    </div>
  );
};
