import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Pill,
  User,
  Stethoscope,
  Plus,
  Trash2,
  Printer,
  Download,
  CheckCircle2,
  AlertCircle,
  FileText,
  Clock,
  Sparkles,
  Calendar,
  Share2,
  ChevronDown,
  RotateCcw,
  Search,
  ExternalLink,
  Send,
  AlertTriangle,
} from 'lucide-react';
import { apiRequest, openAuthenticatedFile } from '../lib/api';
import {
  AllergyRecordInput,
  PRESCRIPTION_LANGUAGE_LABELS,
  PrescriptionLanguage,
  detectAllergyConflicts,
  normalizeRxLanguage,
} from '../lib/prescriptionTranslations';
import {
  PrescriptionTemplatesModal,
  RxTemplateRecord,
} from '../components/emr/PrescriptionTemplatesModal';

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
  registration: string;
  specialty: string;
}

interface QuickMedicine {
  name: string;
  brand: string;
  form: string;
  strength: string;
  frequency: string;
  instructions: string;
}

interface PrescriptionItemDraft {
  medicine_name: string;
  brand_name: string;
  dosage_form: string;
  strength: string;
  frequency: string;
  timing: string;
  duration: string;
  quantity: string;
  instructions: string;
}

interface PrescriptionRecord {
  id: string;
  prescription_number: string;
  prescription_date: string;
  doctor_name: string;
  diagnosis_summary?: string;
  follow_up_days: number;
  pdf_path?: string;
  whatsapp_delivery_status?: string | null;
  whatsapp_last_error?: string | null;
  items: any[];
}

export const PrescriptionsPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const urlPatientId = searchParams.get('patientId') || searchParams.get('patient_id');
  const urlEncounterId = searchParams.get('encounterId') || searchParams.get('encounter_id');
  const urlDiagnosis = searchParams.get('diagnosis');

  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>(urlPatientId || '');
  const [selectedPatient, setSelectedPatient] = useState<PatientOption | null>(null);

  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');

  const [quickMedicines, setQuickMedicines] = useState<QuickMedicine[]>([]);
  const [pastPrescriptions, setPastPrescriptions] = useState<PrescriptionRecord[]>([]);
  const [patientKnownAllergies, setPatientKnownAllergies] = useState<string>('');
  const [patientStructuredAllergies, setPatientStructuredAllergies] = useState<AllergyRecordInput[]>([]);
  const [rxLanguage, setRxLanguage] = useState<PrescriptionLanguage>('en');
  const [rxPaperFormat, setRxPaperFormat] = useState<'A4' | 'A5'>('A4');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [customHeader, setCustomHeader] = useState('');
  const [customFooter, setCustomFooter] = useState('');
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [templateDraft, setTemplateDraft] = useState<Partial<RxTemplateRecord> | null>(null);

  // Prescription Form
  const [prescriptionDate, setPrescriptionDate] = useState<string>(
    new Date().toISOString().split('T')[0]
  );
  const [diagnosisSummary, setDiagnosisSummary] = useState(urlDiagnosis || 'Acne Vulgaris (Grade II)');
  const [generalAdvice, setGeneralAdvice] = useState(
    'Wash face twice daily with gentle salicylic acid cleanser. Strictly avoid picking lesions. Apply broad-spectrum mineral sunscreen every 3 hours.'
  );
  const [investigationsAdvised, setInvestigationsAdvised] = useState('');
  const [followUpDays, setFollowUpDays] = useState('14');

  // Items List
  const [items, setItems] = useState<PrescriptionItemDraft[]>([
    {
      medicine_name: 'Adapalene + Benzoyl Peroxide Gel',
      brand_name: 'Epiduo Gel',
      dosage_form: 'Gel',
      strength: '0.1% + 2.5%',
      frequency: 'Once Daily (Night)',
      timing: 'Bedtime',
      duration: '30 days',
      quantity: '1 tube (15g)',
      instructions: 'Apply pea-sized amount over affected face at night. Wash off in morning.',
    },
    {
      medicine_name: 'Doxycycline Hyclate',
      brand_name: 'Doxylin 100',
      dosage_form: 'Capsule',
      strength: '100mg',
      frequency: 'Once Daily',
      timing: 'After lunch with full glass of water',
      duration: '21 days',
      quantity: '21 capsules',
      instructions: 'Do not lie down immediately after taking. Avoid direct sun exposure.',
    },
  ]);

  // Medication Item Draft Inputs
  const [draftName, setDraftName] = useState('');
  const [draftBrand, setDraftBrand] = useState('');
  const [draftForm, setDraftForm] = useState('Cream');
  const [draftStrength, setDraftStrength] = useState('');
  const [draftFrequency, setDraftFrequency] = useState('Twice Daily (Morning & Night)');
  const [draftTiming, setDraftTiming] = useState('After food / Cleansing');
  const [draftDuration, setDraftDuration] = useState('14 days');
  const [draftQuantity, setDraftQuantity] = useState('1 tube / unit');
  const [draftInstructions, setDraftInstructions] = useState('');

  // Status & Feedback
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sendingWaId, setSendingWaId] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [createdPrescriptionId, setCreatedPrescriptionId] = useState<string | null>(null);

  useEffect(() => {
    loadPrerequisites();
  }, []);

  useEffect(() => {
    if (selectedPatientId) {
      const match = patients.find((p) => p.id === selectedPatientId);
      if (match) setSelectedPatient(match);
      fetchPastPrescriptions(selectedPatientId);
      apiRequest<any>(`/patients/${selectedPatientId}`)
        .then((pt) => {
          setPatientKnownAllergies(pt?.medical_history?.known_allergies || '');
          setPatientStructuredAllergies(Array.isArray(pt?.allergies_list) ? pt.allergies_list : []);
        })
        .catch(() => {
          setPatientKnownAllergies('');
          setPatientStructuredAllergies([]);
        });
    }
  }, [selectedPatientId, patients]);

  const loadPrerequisites = async () => {
    try {
      const [ptsData, docsData, qm, clinicCfg] = await Promise.all([
        apiRequest<any[]>('/patients'),
        apiRequest<any[]>('/clinic/doctors'),
        apiRequest<QuickMedicine[]>('/prescriptions/quick-medicines'),
        apiRequest<any>('/clinic/settings').catch(() => ({})),
      ]);
      if (clinicCfg?.default_prescription_language) {
        setRxLanguage(normalizeRxLanguage(clinicCfg.default_prescription_language));
      }
      if (clinicCfg?.print_format) {
        setRxPaperFormat(String(clinicCfg.print_format).toUpperCase() === 'A5' ? 'A5' : 'A4');
      }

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

      const mappedDocs = docsData.map((d: any) => ({
        id: d.id,
        name: d.full_name || `Dr. ${d.user?.full_name || 'Physician'}`,
        registration: d.medical_license_number || 'MCI-88219-D',
        specialty: d.specialization || 'Dermatology & Cosmetology',
      }));
      setDoctors(mappedDocs);
      if (mappedDocs.length > 0) setSelectedDoctorId(mappedDocs[0].id);

      setQuickMedicines(qm);
    } catch (err) {
      console.error('Failed to load prescription prerequisites:', err);
    }
  };

  const fetchPastPrescriptions = async (pId: string) => {
    try {
      const data = await apiRequest<PrescriptionRecord[]>(`/prescriptions/patient/${pId}`);
      setPastPrescriptions(data);
    } catch {
      setPastPrescriptions([]);
    }
  };

  const handleAddDraftItem = () => {
    if (!draftName.trim()) {
      setErrorMessage('Please enter medication generic or brand name');
      return;
    }
    const newItem: PrescriptionItemDraft = {
      medicine_name: draftName.trim(),
      brand_name: draftBrand.trim() || draftName.trim(),
      dosage_form: draftForm,
      strength: draftStrength.trim() || 'Standard',
      frequency: draftFrequency,
      timing: draftTiming,
      duration: draftDuration,
      quantity: draftQuantity,
      instructions: draftInstructions.trim(),
    };
    setItems([...items, newItem]);
    setDraftName('');
    setDraftBrand('');
    setDraftStrength('');
    setDraftInstructions('');
    setErrorMessage(null);
  };

  const handleApplyQuickMedicine = (m: QuickMedicine) => {
    setDraftName(m.name);
    setDraftBrand(m.brand);
    setDraftForm(m.form);
    setDraftStrength(m.strength);
    setDraftFrequency(m.frequency);
    setDraftInstructions(m.instructions);
  };

  const handleRemoveItem = (index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSavePrescription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatientId) {
      setErrorMessage('Please select a patient');
      return;
    }
    if (!selectedDoctorId) {
      setErrorMessage('Please select an authorized doctor');
      return;
    }
    if (items.length === 0) {
      setErrorMessage('Prescription must have at least one prescribed medication');
      return;
    }

    const conflicts = detectAllergyConflicts(items, patientKnownAllergies, patientStructuredAllergies);
    if (conflicts.length > 0) {
      const ok = window.confirm(
        `ALLERGY ALERT: ${conflicts.map((c) => `${c.medicineName} matches ${c.matchedAllergen} (${c.severity})`).join('; ')}.\n\nContinue saving prescription?`,
      );
      if (!ok) return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const payload = {
      patient_id: selectedPatientId,
      doctor_id: selectedDoctorId,
      encounter_id: urlEncounterId || null,
      prescription_date: prescriptionDate,
      diagnosis_summary: diagnosisSummary,
      general_advice: generalAdvice,
      investigations_advised: investigationsAdvised || null,
      follow_up_days: parseInt(followUpDays || '14'),
      language: rxLanguage,
      paper_format: rxPaperFormat,
      template_id: selectedTemplateId,
      custom_header: customHeader.trim() || null,
      custom_footer: customFooter.trim() || null,
      items: items,
    };

    try {
      const createdData = await apiRequest<any>('/prescriptions', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setCreatedPrescriptionId(createdData.id);
      setSuccessMessage(`Prescription ${createdData.prescription_number} generated and PDF rendered successfully!`);
      fetchPastPrescriptions(selectedPatientId);
    } catch (err: any) {
      setErrorMessage(err.message || 'Error generating prescription');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenPdf = (rxId: string) => {
    openAuthenticatedFile(`/prescriptions/${rxId}/pdf`, `prescription-${rxId}.pdf`).catch((err: any) =>
      setErrorMessage(err?.message || 'Unable to load prescription PDF')
    );
  };

  const handleSendWhatsAppRx = async (rxId: string) => {
    setSendingWaId(rxId);
    setErrorMessage(null);
    try {
      await apiRequest(`/whatsapp-ai/notifications/send-prescription/${rxId}`, { method: 'POST' });
      setSuccessMessage('Prescription PDF queued & delivered via WhatsApp!');
      if (selectedPatientId) void fetchPastPrescriptions(selectedPatientId);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to send prescription via WhatsApp');
    } finally {
      setSendingWaId(null);
    }
  };

  const allergyConflicts = detectAllergyConflicts(items, patientKnownAllergies, patientStructuredAllergies);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {allergyConflicts.length > 0 && (
        <div className="p-4 bg-rose-50 border-2 border-rose-300 text-rose-900 rounded-2xl text-xs font-bold flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-600 flex-shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="uppercase tracking-wider text-[11px] font-extrabold text-rose-700">
              Allergy Warning for {selectedPatient?.first_name || 'Selected Patient'} ({allergyConflicts.length})
            </p>
            {allergyConflicts.map((c, idx) => (
              <p key={idx}>
                • <strong>{c.medicineName}</strong> conflicts with allergen <strong>{c.matchedAllergen}</strong> [{c.severity}] — {c.reason}
              </p>
            ))}
          </div>
        </div>
      )}
      {/* Notifications */}
      {successMessage && (
        <div className="p-4 bg-green-50 border border-green-200 text-green-800 rounded-2xl flex items-center justify-between text-xs font-semibold shadow-xs animate-fadeIn">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-green-600" />
            <span>{successMessage}</span>
          </div>
          {createdPrescriptionId && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleOpenPdf(createdPrescriptionId)}
                className="px-3.5 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-xs"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Rx PDF</span>
              </button>
              <button
                type="button"
                disabled={sendingWaId === createdPrescriptionId}
                onClick={() => handleSendWhatsAppRx(createdPrescriptionId)}
                className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-xs"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sendingWaId === createdPrescriptionId ? 'Sending...' : 'Send on WhatsApp'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {errorMessage && (
        <div className="p-4 bg-coral-50 border border-coral-200 text-coral-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <AlertCircle className="w-4 h-4 text-coral-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Top Header Card */}
      <div className="bg-white p-6 rounded-2xl border border-[#E8ECF4] shadow-card flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-orange-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Clinical Pharmacology Engine</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Digital Prescriptions & Formulary
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Standardized dermatological dosing, bilingual directions, PDF generation, and pharmacy integration.
          </p>
        </div>

        {/* Selected Patient Banner */}
        {selectedPatient ? (
          <div className="flex items-center gap-3 p-3 bg-orange-50/70 border border-orange-200 rounded-xl">
            <div className="w-10 h-10 rounded-xl bg-orange-500 text-white flex items-center justify-center font-bold text-sm shadow-xs">
              {selectedPatient.first_name.charAt(0)}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-[#20243A] text-sm leading-tight">
                  {selectedPatient.first_name} {selectedPatient.last_name}
                </h3>
                <span className="font-mono text-[10px] text-orange-700 bg-white px-1.5 py-0.2 rounded border border-orange-200">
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
            Select patient below to write prescription
          </div>
        )}
      </div>

      {/* Quick Formulary Chips & Custom Templates Strip */}
      <div className="bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-card space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Pill className="w-4 h-4 text-orange-600" />
            <span className="text-xs font-bold text-[#20243A] uppercase tracking-wider">
              Quick Dermatology Formulary
            </span>
            <span className="text-[11px] text-slate-400">(Click to populate medication builder)</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTemplateDraft({
                  name: diagnosisSummary ? `${diagnosisSummary} Protocol` : '',
                  specialty: 'Dermatology',
                  diagnosis: diagnosisSummary,
                  advice: generalAdvice,
                  investigations_advised: investigationsAdvised,
                  default_language: rxLanguage,
                  paper_format: rxPaperFormat,
                  follow_up_days: parseInt(followUpDays || '14', 10),
                  items,
                });
                setTemplatesModalOpen(true);
              }}
              className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
            >
              Save Current as Template
            </button>
            <button
              type="button"
              onClick={() => {
                setTemplateDraft(null);
                setTemplatesModalOpen(true);
              }}
              className="px-3 py-1 rounded-lg bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 text-xs font-bold"
            >
              Load / Manage Templates
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
          {quickMedicines.map((qm, i) => (
            <button
              key={i}
              type="button"
              onClick={() => handleApplyQuickMedicine(qm)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#F7F8FC] hover:bg-orange-50 hover:text-orange-700 hover:border-orange-300 text-slate-700 border border-[#E8ECF4] transition-all flex items-center gap-1.5 flex-shrink-0"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
              <span>{qm.brand} ({qm.form})</span>
            </button>
          ))}
        </div>
      </div>

      {/* Main Prescription Drafting Form */}
      <form onSubmit={handleSavePrescription} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Form: Items & Clinical Advice (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          {/* Medication Builder Card */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-[#20243A] flex items-center gap-2 pb-3 border-b border-[#E8ECF4]">
              <Plus className="w-4 h-4 text-orange-600" />
              Add Medication to Prescription
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Generic / Molecule *</label>
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder="e.g. Clindamycin Phosphate"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-medium focus:bg-white focus:outline-none focus:border-orange-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Brand Name</label>
                <input
                  type="text"
                  value={draftBrand}
                  onChange={(e) => setDraftBrand(e.target.value)}
                  placeholder="e.g. Clindac-A Gel"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-bold focus:bg-white focus:outline-none focus:border-orange-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Dosage Form</label>
                <select
                  value={draftForm}
                  onChange={(e) => setDraftForm(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                >
                  <option value="Gel">Gel</option>
                  <option value="Cream">Cream</option>
                  <option value="Lotion">Lotion</option>
                  <option value="Ointment">Ointment</option>
                  <option value="Tablet">Tablet</option>
                  <option value="Capsule">Capsule</option>
                  <option value="Shampoo">Shampoo</option>
                  <option value="Serum">Serum</option>
                  <option value="Soap / Cleanser">Soap / Cleanser</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Strength</label>
                <input
                  type="text"
                  value={draftStrength}
                  onChange={(e) => setDraftStrength(e.target.value)}
                  placeholder="e.g. 1% w/w"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Frequency</label>
                <select
                  value={draftFrequency}
                  onChange={(e) => setDraftFrequency(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A] font-semibold"
                >
                  <option value="Once Daily (Night)">Once Daily (Night / OD)</option>
                  <option value="Once Daily (Morning)">Once Daily (Morning / OD)</option>
                  <option value="Twice Daily (Morning & Night)">Twice Daily (BD)</option>
                  <option value="Thrice Daily">Thrice Daily (TDS)</option>
                  <option value="Twice Weekly">Twice Weekly</option>
                  <option value="As Needed (SOS)">As Needed (SOS)</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Duration</label>
                <input
                  type="text"
                  value={draftDuration}
                  onChange={(e) => setDraftDuration(e.target.value)}
                  placeholder="e.g. 30 days"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Quantity</label>
                <input
                  type="text"
                  value={draftQuantity}
                  onChange={(e) => setDraftQuantity(e.target.value)}
                  placeholder="e.g. 1 tube (20g)"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Usage Directions / Instructions</label>
              <input
                type="text"
                value={draftInstructions}
                onChange={(e) => setDraftInstructions(e.target.value)}
                placeholder="e.g. Apply dot on active pimples after face wash. Do not rub vigorously."
                className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
              />
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={handleAddDraftItem}
                className="px-4 py-2 bg-orange-500 hover:bg-orange-600 active:bg-orange-700 text-white rounded-xl font-bold text-xs shadow-xs transition-colors flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>+ Add Item to Rx</span>
              </button>
            </div>
          </div>

          {/* Prescribed Items Table */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card overflow-hidden">
            <div className="p-4 border-b border-[#E8ECF4] flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#20243A] flex items-center gap-2">
                <FileText className="w-4 h-4 text-orange-600" />
                <span>Prescription Items ({items.length})</span>
              </h3>
            </div>

            {items.length > 0 ? (
              <div className="divide-y divide-[#E8ECF4] text-xs">
                {items.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex items-start justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[#20243A] text-sm">{item.brand_name}</span>
                        <span className="text-[11px] text-slate-500 font-mono">({item.medicine_name})</span>
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-orange-50 text-orange-700 border border-orange-200">
                          {item.dosage_form} &bull; {item.strength}
                        </span>
                      </div>
                      <p className="text-slate-700 font-semibold">
                        {item.frequency} &bull; {item.timing} &bull; For {item.duration}
                      </p>
                      {item.instructions && (
                        <p className="text-slate-500 text-[11px]">Note: {item.instructions}</p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveItem(idx)}
                      className="p-1.5 text-slate-400 hover:text-coral-600 hover:bg-coral-50 rounded-lg transition-colors"
                      title="Remove Item"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-8 text-center text-slate-400 text-xs">
                No items added yet. Use the form above to add medicines.
              </div>
            )}
          </div>

          {/* Advice & Follow-Up Card */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-[#20243A] pb-3 border-b border-[#E8ECF4]">
              Clinical Advice & Follow-up
            </h3>

            <div>
              <label className="block font-bold text-slate-700 mb-1">General Lifestyle & Skin Care Advice</label>
              <textarea
                rows={2}
                value={generalAdvice}
                onChange={(e) => setGeneralAdvice(e.target.value)}
                className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-orange-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Prescription Print Language</label>
                <select
                  value={rxLanguage}
                  onChange={(e) => setRxLanguage(normalizeRxLanguage(e.target.value))}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                >
                  {Object.entries(PRESCRIPTION_LANGUAGE_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>{lbl}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Paper Format</label>
                <select
                  value={rxPaperFormat}
                  onChange={(e) => setRxPaperFormat(e.target.value === 'A5' ? 'A5' : 'A4')}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                >
                  <option value="A4">A4 Standard</option>
                  <option value="A5">A5 Half-Sheet</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Follow-up Timeline</label>
                <select
                  value={followUpDays}
                  onChange={(e) => setFollowUpDays(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                >
                  <option value="7">1 Week</option>
                  <option value="14">2 Weeks</option>
                  <option value="21">3 Weeks</option>
                  <option value="30">1 Month</option>
                  <option value="60">2 Months</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Required Lab Investigations (if any)</label>
                <input
                  type="text"
                  value={investigationsAdvised}
                  onChange={(e) => setInvestigationsAdvised(e.target.value)}
                  placeholder="e.g. Serum Ferritin, Thyroid Profile, Liver Function"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A]"
                />
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-[#E8ECF4]">
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-6 py-2.5 bg-orange-500 hover:bg-orange-600 active:bg-orange-700 text-white rounded-xl font-bold text-sm shadow-md shadow-orange-500/20 transition-all flex items-center gap-2 disabled:opacity-50"
              >
                <Printer className="w-4 h-4" />
                <span>{isSubmitting ? 'Generating Rx...' : 'Generate & Save Prescription'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Sidebar: Doctor Info & Past Prescriptions (4 cols) */}
        <div className="lg:col-span-4 space-y-6">
          {/* Patient Selection Card */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-5 space-y-3">
            <h3 className="font-bold text-[#20243A] text-xs uppercase tracking-wider flex items-center gap-2">
              <User className="w-4 h-4 text-orange-600" />
              Patient Selection
            </h3>
            <div className="space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar">
              {patients.map((p) => {
                const isSelected = p.id === selectedPatientId;
                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedPatientId(p.id)}
                    className={`p-2.5 rounded-xl cursor-pointer transition-all text-xs flex items-center justify-between ${
                      isSelected
                        ? 'bg-orange-500 text-white shadow-xs'
                        : 'bg-[#F7F8FC] hover:bg-slate-100 text-[#20243A]'
                    }`}
                  >
                    <div>
                      <p className="font-bold">{p.first_name} {p.last_name}</p>
                      <p className={`text-[10px] font-mono ${isSelected ? 'text-orange-100' : 'text-slate-400'}`}>
                        {p.patient_id} &bull; {p.phone}
                      </p>
                    </div>
                    {isSelected && <CheckCircle2 className="w-4 h-4 text-white" />}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Past Prescriptions History */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-5 space-y-3">
            <h3 className="font-bold text-[#20243A] text-xs uppercase tracking-wider flex items-center gap-2">
              <Clock className="w-4 h-4 text-teal-600" />
              Past Prescriptions
            </h3>

            <div className="space-y-2.5 max-h-96 overflow-y-auto custom-scrollbar">
              {pastPrescriptions.length > 0 ? (
                pastPrescriptions.map((rx) => (
                  <div
                    key={rx.id}
                    className="p-3 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-orange-700 bg-white px-2 py-0.5 rounded border border-orange-200">
                          {rx.prescription_number}
                        </span>
                        {rx.whatsapp_delivery_status && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              rx.whatsapp_delivery_status === 'FAILED'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-emerald-100 text-emerald-700'
                            }`}
                          >
                            WA: {rx.whatsapp_delivery_status}
                          </span>
                        )}
                      </div>
                      <p className="font-bold text-[#20243A] mt-1">{rx.prescription_date}</p>
                      <p className="text-[10px] text-slate-500 truncate">{rx.diagnosis_summary}</p>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <button
                        type="button"
                        disabled={sendingWaId === rx.id}
                        onClick={() => handleSendWhatsAppRx(rx.id)}
                        className="p-2 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl transition-colors shadow-xs disabled:opacity-50"
                        title={rx.whatsapp_delivery_status === 'FAILED' ? 'Retry WhatsApp PDF' : 'Send PDF via WhatsApp'}
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenPdf(rx.id)}
                        className="p-2 bg-white hover:bg-orange-50 text-orange-600 border border-orange-200 rounded-xl transition-colors shadow-xs"
                        title="Open & Print PDF"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <div className="p-6 text-center text-slate-400 text-xs">
                  No past prescriptions on file for this patient.
                </div>
              )}
            </div>
          </div>
        </div>
      </form>

      <PrescriptionTemplatesModal
        isOpen={templatesModalOpen}
        onClose={() => {
          setTemplatesModalOpen(false);
          setTemplateDraft(null);
        }}
        initialDraftFromConsult={templateDraft}
        onApplyTemplate={(tpl) => {
          if (tpl.diagnosis) setDiagnosisSummary(tpl.diagnosis);
          if (tpl.advice) setGeneralAdvice(tpl.advice);
          if (tpl.investigations_advised) setInvestigationsAdvised(tpl.investigations_advised);
          if (tpl.default_language) setRxLanguage(normalizeRxLanguage(tpl.default_language));
          if (tpl.paper_format) setRxPaperFormat(String(tpl.paper_format).toUpperCase() === 'A5' ? 'A5' : 'A4');
          if (tpl.follow_up_days !== undefined) setFollowUpDays(String(tpl.follow_up_days || 14));
          setCustomHeader(tpl.custom_header || '');
          setCustomFooter(tpl.custom_footer || '');
          setSelectedTemplateId(tpl.is_builtin_fallback ? null : tpl.id);
          setItems(
            (tpl.items || []).map((m) => ({
              medicine_name: m.medicine_name || '',
              brand_name: m.medicine_name || '',
              dosage_form: m.dosage_form || 'Gel',
              strength: m.strength || 'Standard',
              frequency: m.frequency || 'Once Daily',
              timing: m.timing || 'After meals',
              duration: m.duration || '14 Days',
              quantity: m.quantity || '1 Unit',
              instructions: m.instructions || '',
            })),
          );
        }}
      />
    </div>
  );
};
