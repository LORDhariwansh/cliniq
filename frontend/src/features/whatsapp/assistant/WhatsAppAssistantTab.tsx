import React, { useState } from 'react';
import {
  Bot,
  Edit3,
  HelpCircle,
  MapPin,
  Play,
  Plus,
  Save,
  Send,
  Trash2,
} from 'lucide-react';
import {
  Button,
  ConfirmationDialog,
  EmptyState,
  Modal,
  StatusBadge,
} from '../../../components/ui';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms';
import {
  AIConfigData,
  ClinicSettingsData,
  DoctorSummaryItem,
  FAQItem,
} from '../types';

interface WhatsAppAssistantTabProps {
  config: AIConfigData | null;
  onConfigChange: (next: AIConfigData) => void;
  geminiKeyInput: string;
  onGeminiKeyInputChange: (val: string) => void;
  onSaveConfig: (e: React.FormEvent) => Promise<void>;
  isSavingConfig: boolean;
  simPhone: string;
  onSimPhoneChange: (val: string) => void;
  simName: string;
  onSimNameChange: (val: string) => void;
  simMessage: string;
  onSimMessageChange: (val: string) => void;
  onSimulatePatient: (phone?: string, buttonId?: string, text?: string) => Promise<void>;
  isSimulating: boolean;
  clinicSettings: ClinicSettingsData | null;
  onClinicSettingsChange: (next: ClinicSettingsData) => void;
  onSaveClinicFacts: (e: React.FormEvent) => Promise<void>;
  doctors?: DoctorSummaryItem[];
  onToggleDoctorActive?: (doc: DoctorSummaryItem) => Promise<void>;
  faqs: FAQItem[];
  onSaveFaq: (payload: {
    id?: string;
    question: string;
    answer: string;
    category: string;
    keywords: string[];
    language: string;
    is_active: boolean;
  }) => Promise<void>;
  onToggleFaq: (faq: FAQItem) => Promise<void>;
  onDeleteFaq: (faqId: string) => Promise<void>;
}

const PRESET_MESSAGES = [
  'Hi',
  'Book an appointment',
  'Kal doctor available hai?',
  'Consultation fees kitni hai?',
  'Clinic timings & address',
  'Talk to receptionist',
];

export const WhatsAppAssistantTab: React.FC<WhatsAppAssistantTabProps> = ({
  config,
  onConfigChange,
  geminiKeyInput,
  onGeminiKeyInputChange,
  onSaveConfig,
  isSavingConfig,
  simPhone,
  onSimPhoneChange,
  simName,
  onSimNameChange,
  simMessage,
  onSimMessageChange,
  onSimulatePatient,
  isSimulating,
  clinicSettings,
  onClinicSettingsChange,
  onSaveClinicFacts,
  doctors = [],
  onToggleDoctorActive,
  faqs,
  onSaveFaq,
  onToggleFaq,
  onDeleteFaq,
}) => {
  const [faqModalOpen, setFaqModalOpen] = useState(false);
  const [editingFaq, setEditingFaq] = useState<FAQItem | null>(null);
  const [faqToDelete, setFaqToDelete] = useState<FAQItem | null>(null);
  const [faqSaving, setFaqSaving] = useState(false);
  const [faqDeleting, setFaqDeleting] = useState(false);
  const [faqForm, setFaqForm] = useState({
    question: '',
    answer: '',
    category: 'GENERAL',
    keywords: '',
    language: 'en',
    is_active: true,
  });

  const openAddFaq = () => {
    setEditingFaq(null);
    setFaqForm({
      question: '',
      answer: '',
      category: 'GENERAL',
      keywords: '',
      language: 'en',
      is_active: true,
    });
    setFaqModalOpen(true);
  };

  const openEditFaq = (f: FAQItem) => {
    setEditingFaq(f);
    setFaqForm({
      question: f.question,
      answer: f.answer,
      category: f.category,
      keywords: (f.keywords || []).join(', '),
      language: f.language || 'en',
      is_active: f.is_active,
    });
    setFaqModalOpen(true);
  };

  const handleFaqSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFaqSaving(true);
    try {
      await onSaveFaq({
        id: editingFaq?.id,
        question: faqForm.question,
        answer: faqForm.answer,
        category: faqForm.category,
        keywords: faqForm.keywords
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
        language: faqForm.language,
        is_active: faqForm.is_active,
      });
      setFaqModalOpen(false);
    } finally {
      setFaqSaving(false);
    }
  };

  const handleConfirmDeleteFaq = async () => {
    if (!faqToDelete) return;
    setFaqDeleting(true);
    try {
      await onDeleteFaq(faqToDelete.id);
      setFaqToDelete(null);
    } finally {
      setFaqDeleting(false);
    }
  };

  const bookingBehavior = config?.booking_behavior || {
    confirm_before_booking: true,
    offer_slot_buttons: true,
    allow_walkin_fallback: true,
    max_slots_per_message: 6,
  };

  return (
    <div className="space-y-6">
      {/* AI Configuration & Behaviour */}
      {config && (
        <form
          onSubmit={onSaveConfig}
          className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">AI Receptionist & Booking Behaviour</h3>
                <p className="text-xs text-slate-500">
                  Strictly non-PHI clinic FAQ, scheduling & English/Hindi/Hinglish routing via Gemini.
                </p>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-bold text-blue-800 bg-blue-50 px-3.5 py-2 rounded-xl border border-blue-200 cursor-pointer">
              <input
                type="checkbox"
                checked={config.ai_enabled}
                onChange={(e) => onConfigChange({ ...config, ai_enabled: e.target.checked })}
                className="rounded text-blue-600"
              />
              <span>AI Auto-Reply Enabled</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormField label="Gemini Model">
              <select
                value={config.gemini_model}
                onChange={(e) => onConfigChange({ ...config, gemini_model: e.target.value })}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="gemini-2.5-flash">gemini-2.5-flash (Recommended Fast Production)</option>
                <option value="gemini-2.5-pro">gemini-2.5-pro (High Accuracy Multilingual)</option>
                <option value="gemini-2.0-flash">gemini-2.0-flash (Efficient Fallback)</option>
              </select>
            </FormField>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700">Gemini API Key (Write-Only)</label>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    config.gemini_api_key_configured
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  {config.gemini_api_key_configured ? 'Configured' : 'Not configured'}
                </span>
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={geminiKeyInput}
                onChange={(e) => onGeminiKeyInputChange(e.target.value)}
                placeholder={
                  config.gemini_api_key_configured
                    ? '•••••••••••••••• (Configured — leave blank to keep existing)'
                    : 'Enter GEMINI_API_KEY (stored encrypted server-side)'
                }
                className={INPUT_CONTROL_CLASS}
              />
            </div>

            <FormField
              label="Welcome Greeting Message"
              hint="Sent when a patient starts a new WhatsApp chat or says Hi / Namaste."
              className="md:col-span-2"
            >
              <textarea
                rows={2}
                value={config.greeting_message || ''}
                onChange={(e) => onConfigChange({ ...config, greeting_message: e.target.value })}
                placeholder="Hello! Welcome to CLINIQ Clinic. How can I help you today? You can book, reschedule, cancel an appointment, or ask clinic timings & fees."
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>

            <FormField label="Additional Receptionist Instructions" className="md:col-span-2">
              <textarea
                rows={2}
                value={config.system_instructions || ''}
                onChange={(e) => onConfigChange({ ...config, system_instructions: e.target.value })}
                placeholder="e.g. Always reply warmly in the patient's language and remind first-time dermatology visits to arrive 10 minutes early."
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>

            <FormField label="Supported Languages">
              <div className="flex flex-wrap gap-4 p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs">
                {['English', 'Hindi', 'Hinglish'].map((lang) => (
                  <label key={lang} className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.supported_languages.includes(lang)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...config.supported_languages, lang]
                          : config.supported_languages.filter((l) => l !== lang);
                        onConfigChange({ ...config, supported_languages: next });
                      }}
                      className="rounded text-blue-600"
                    />
                    <span>{lang}</span>
                  </label>
                ))}
              </div>
            </FormField>

            <FormField label="Human Handover Escalation">
              <div className="flex flex-wrap items-center gap-2.5 p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs">
                <input
                  type="checkbox"
                  checked={config.auto_handover_on_unknown}
                  onChange={(e) =>
                    onConfigChange({ ...config, auto_handover_on_unknown: e.target.checked })
                  }
                  className="rounded text-blue-600"
                />
                <span className="font-medium text-slate-700">Escalate to receptionist after</span>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={config.unknown_threshold}
                  onChange={(e) =>
                    onConfigChange({ ...config, unknown_threshold: Number(e.target.value) || 2 })
                  }
                  className="w-14 px-2 py-1 bg-white border border-slate-200 rounded-lg text-center font-bold"
                />
                <span className="font-medium text-slate-700">unresolved turns</span>
              </div>
            </FormField>
          </div>

          <div className="pt-2 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-700 mb-2">Booking Flow Controls</p>
            <div className="flex flex-wrap gap-5 text-xs">
              <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bookingBehavior.confirm_before_booking !== false}
                  onChange={(e) =>
                    onConfigChange({
                      ...config,
                      booking_behavior: { ...bookingBehavior, confirm_before_booking: e.target.checked },
                    })
                  }
                  className="rounded text-blue-600"
                />
                <span>Explicit confirmation before booking</span>
              </label>
              <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bookingBehavior.offer_slot_buttons !== false}
                  onChange={(e) =>
                    onConfigChange({
                      ...config,
                      booking_behavior: { ...bookingBehavior, offer_slot_buttons: e.target.checked },
                    })
                  }
                  className="rounded text-blue-600"
                />
                <span>Send interactive WhatsApp slot list/buttons</span>
              </label>
              <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bookingBehavior.allow_walkin_fallback !== false}
                  onChange={(e) =>
                    onConfigChange({
                      ...config,
                      booking_behavior: { ...bookingBehavior, allow_walkin_fallback: e.target.checked },
                    })
                  }
                  className="rounded text-blue-600"
                />
                <span>Offer reception callback when day is full</span>
              </label>
              <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bookingBehavior.collect_age)}
                  onChange={(e) =>
                    onConfigChange({
                      ...config,
                      booking_behavior: { ...bookingBehavior, collect_age: e.target.checked },
                    })
                  }
                  className="rounded text-blue-600"
                />
                <span>Collect patient age for new registrations</span>
              </label>
              <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(bookingBehavior.collect_visit_reason)}
                  onChange={(e) =>
                    onConfigChange({
                      ...config,
                      booking_behavior: { ...bookingBehavior, collect_visit_reason: e.target.checked },
                    })
                  }
                  className="rounded text-blue-600"
                />
                <span>Collect brief reason for visit (optional)</span>
              </label>
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-100">
            <Button
              type="submit"
              variant="primary"
              loading={isSavingConfig}
              leftIcon={<Save className="w-4 h-4" />}
            >
              Save AI Assistant Settings
            </Button>
          </div>
        </form>
      )}

      {/* Interactive Simulator + Clinic Operational Facts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
          <div className="flex items-center gap-2">
            <Play className="w-4 h-4 text-blue-600" />
            <h3 className="text-base font-bold text-slate-900">AI Receptionist Simulator</h3>
          </div>
          <p className="text-xs text-slate-500">
            Test English, Hindi, or Hinglish patient queries directly against your CMS clinic data & non-PHI guardrails.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSimulatePatient(undefined, undefined, simMessage);
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Test Patient Mobile">
                <input
                  type="text"
                  value={simPhone}
                  onChange={(e) => onSimPhoneChange(e.target.value)}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="WhatsApp Name">
                <input
                  type="text"
                  value={simName}
                  onChange={(e) => onSimNameChange(e.target.value)}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>

            <FormField label="Message">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={simMessage}
                  onChange={(e) => onSimMessageChange(e.target.value)}
                  placeholder="e.g. Kal doctor available hai?"
                  className={INPUT_CONTROL_CLASS}
                />
                <Button
                  type="submit"
                  variant="primary"
                  loading={isSimulating}
                  leftIcon={<Send className="w-3.5 h-3.5" />}
                >
                  Run
                </Button>
              </div>
            </FormField>

            <div className="flex flex-wrap gap-1.5 pt-1">
              {PRESET_MESSAGES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onSimulatePatient(undefined, undefined, preset)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-600 text-xs font-medium transition-colors"
                >
                  {preset}
                </button>
              ))}
            </div>
          </form>
        </div>

        {clinicSettings && (
          <form
            onSubmit={onSaveClinicFacts}
            className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4"
          >
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-blue-600" />
              <h3 className="text-base font-bold text-slate-900">CMS Clinic Info Sync</h3>
            </div>
            <p className="text-xs text-slate-500">
              Source of truth used automatically by the AI Receptionist so location, fees & emergency hours are never hallucinated.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Google Maps Link">
                <input
                  type="text"
                  value={clinicSettings.google_maps_url || ''}
                  onChange={(e) =>
                    onClinicSettingsChange({ ...clinicSettings, google_maps_url: e.target.value })
                  }
                  placeholder="https://maps.google.com/?q=..."
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Emergency Contact">
                <input
                  type="text"
                  value={clinicSettings.emergency_contact || ''}
                  onChange={(e) =>
                    onClinicSettingsChange({ ...clinicSettings, emergency_contact: e.target.value })
                  }
                  placeholder="+91 98765 00000"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Parking Info">
                <input
                  type="text"
                  value={clinicSettings.parking_info || ''}
                  onChange={(e) =>
                    onClinicSettingsChange({ ...clinicSettings, parking_info: e.target.value })
                  }
                  placeholder="Basement & street parking available"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Lab / Diagnostics Info">
                <input
                  type="text"
                  value={clinicSettings.lab_test_info || ''}
                  onChange={(e) =>
                    onClinicSettingsChange({ ...clinicSettings, lab_test_info: e.target.value })
                  }
                  placeholder="Patch testing, skin biopsy & blood panels"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Business Hours Summary" className="sm:col-span-2">
                <input
                  type="text"
                  value={
                    typeof clinicSettings.working_hours === 'string'
                      ? clinicSettings.working_hours
                      : clinicSettings.working_hours
                      ? Object.entries(clinicSettings.working_hours)
                          .map(([d, v]: [string, any]) =>
                            typeof v === 'string'
                              ? `${d}: ${v}`
                              : `${d}: ${v?.start || v?.open || '09:00'}-${v?.end || v?.close || '19:00'}`,
                          )
                          .join(', ')
                      : ''
                  }
                  onChange={(e) =>
                    onClinicSettingsChange({ ...clinicSettings, working_hours: e.target.value })
                  }
                  placeholder="Mon-Sat, 9:00 AM - 7:00 PM (Sunday Closed)"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="What Patients Should Bring" className="sm:col-span-2">
                <input
                  type="text"
                  value={clinicSettings.what_to_bring || ''}
                  onChange={(e) =>
                    onClinicSettingsChange({ ...clinicSettings, what_to_bring: e.target.value })
                  }
                  placeholder="Carry prior prescriptions, current skincare products, or lab reports"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Cancellation & Rescheduling Policy" className="sm:col-span-2">
                <input
                  type="text"
                  value={clinicSettings.cancellation_policy_text || ''}
                  onChange={(e) =>
                    onClinicSettingsChange({ ...clinicSettings, cancellation_policy_text: e.target.value })
                  }
                  placeholder="Free reschedule/cancellation up to 2 hours before appointment"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(clinicSettings.home_consultation_available)}
                    onChange={(e) =>
                      onClinicSettingsChange({
                        ...clinicSettings,
                        home_consultation_available: e.target.checked,
                      })
                    }
                    className="rounded text-blue-600"
                  />
                  <span>Home Consultations</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clinicSettings.walkin_accepted !== false}
                    onChange={(e) =>
                      onClinicSettingsChange({
                        ...clinicSettings,
                        walkin_accepted: e.target.checked,
                      })
                    }
                    className="rounded text-blue-600"
                  />
                  <span>Accepts Walk-ins</span>
                </label>
              </div>
              <Button type="submit" size="sm" variant="primary" leftIcon={<Save className="w-3.5 h-3.5" />}>
                Sync Clinic Facts
              </Button>
            </div>
          </form>
        )}
      </div>

      {/* Live Doctor Availability Controls */}
      {doctors.length > 0 && (
        <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900">Doctor Availability & WhatsApp Roster</h3>
              <p className="text-xs text-slate-500">
                Active doctors appear immediately in automated WhatsApp slot lookup & fee responses.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {doctors.map((doc) => (
              <div
                key={doc.id}
                className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/70 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{doc.full_name}</p>
                  <p className="text-xs text-slate-500 truncate">
                    {doc.qualification} • {doc.specialization}
                  </p>
                  <p className="text-xs font-semibold text-slate-700 mt-1">
                    Fee: ₹{doc.consultation_fee} • {doc.appointment_duration}m slots
                  </p>
                </div>
                {onToggleDoctorActive && (
                  <Button
                    size="sm"
                    variant={doc.is_active ? 'outline' : 'primary'}
                    onClick={() => onToggleDoctorActive(doc)}
                  >
                    {doc.is_active ? 'Active' : 'Paused'}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Custom FAQs */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-blue-600" />
            <div>
              <h3 className="text-base font-bold text-slate-900">Automated Clinic FAQs ({faqs.length})</h3>
              <p className="text-xs text-slate-500">Matched cleanly before invoking Gemini to lower latency and cost.</p>
            </div>
          </div>
          <Button size="sm" variant="primary" leftIcon={<Plus className="w-4 h-4" />} onClick={openAddFaq}>
            Add FAQ
          </Button>
        </div>

        <div className="divide-y divide-slate-100">
          {faqs.length === 0 ? (
            <div className="p-6">
              <EmptyState
                compact
                title="No custom FAQs added yet"
                description="Add answers for fees, parking, procedures, or timings for instant responses."
              />
            </div>
          ) : (
            faqs.map((f) => (
              <div
                key={f.id}
                className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 text-xs"
              >
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-bold text-[10px]">
                      {f.category}
                    </span>
                    <StatusBadge
                      domain="general"
                      status={f.is_active ? 'CONNECTED' : 'CANCELLED'}
                      labelOverride={f.is_active ? 'Active' : 'Disabled'}
                    />
                  </div>
                  <p className="font-bold text-sm text-slate-900">{f.question}</p>
                  <p className="text-slate-600 leading-relaxed">{f.answer}</p>
                  {f.keywords?.length > 0 && (
                    <p className="text-[11px] text-slate-400 font-mono">
                      Keywords: {f.keywords.join(', ')}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <Button size="sm" variant="outline" onClick={() => onToggleFaq(f)}>
                    {f.is_active ? 'Disable' : 'Enable'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openEditFaq(f)}
                    aria-label="Edit FAQ"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setFaqToDelete(f)}
                    aria-label="Delete FAQ"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Add/Edit FAQ Modal */}
      <Modal
        isOpen={faqModalOpen}
        onClose={() => setFaqModalOpen(false)}
        title={editingFaq ? 'Edit Automated FAQ' : 'Add Automated FAQ'}
        size="md"
      >
        <form onSubmit={handleFaqSubmit} className="space-y-4">
          <FormField label="Question" required>
            <input
              type="text"
              required
              value={faqForm.question}
              onChange={(e) => setFaqForm({ ...faqForm, question: e.target.value })}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Answer" required>
            <textarea
              rows={3}
              required
              value={faqForm.answer}
              onChange={(e) => setFaqForm({ ...faqForm, answer: e.target.value })}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Category">
              <select
                value={faqForm.category}
                onChange={(e) => setFaqForm({ ...faqForm, category: e.target.value })}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="GENERAL">GENERAL</option>
                <option value="DERMATOLOGY_SERVICES">DERMATOLOGY_SERVICES</option>
                <option value="PRACTICAL">PRACTICAL</option>
                <option value="LOCATION">LOCATION</option>
                <option value="TIMINGS">TIMINGS</option>
                <option value="FEES">FEES</option>
                <option value="DOCTORS">DOCTORS</option>
                <option value="PARKING">PARKING</option>
                <option value="LAB">LAB</option>
                <option value="HOME_VISIT">HOME_VISIT</option>
              </select>
            </FormField>
            <FormField label="Keywords (comma separated)">
              <input
                type="text"
                value={faqForm.keywords}
                onChange={(e) => setFaqForm({ ...faqForm, keywords: e.target.value })}
                placeholder="parking, car, fees"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setFaqModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={faqSaving}>
              Save FAQ
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmationDialog
        isOpen={Boolean(faqToDelete)}
        onClose={() => setFaqToDelete(null)}
        onConfirm={handleConfirmDeleteFaq}
        title="Delete FAQ"
        message={`Remove FAQ "${faqToDelete?.question || ''}" from automated WhatsApp replies?`}
        confirmLabel="Delete FAQ"
        tone="danger"
        loading={faqDeleting}
      />
    </div>
  );
};
