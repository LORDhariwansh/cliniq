import React, { useEffect, useState } from 'react';
import { Bot, Calendar, Clock, FileCheck, Pill, Save, Sparkles, Stethoscope, User } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { apiRequest } from '../../../lib/api';
import { PRESCRIPTION_LANGUAGE_LABELS, normalizeRxLanguage } from '../../../lib/prescriptionTranslations';
import { PrescriptionTemplatesModal } from '../../../components/emr/PrescriptionTemplatesModal';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { PageHeader } from '../../../components/shared/PageHeader';
import { Button } from '../../../components/ui/Button';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { Tabs } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/ToastNotification';
import { AutomationCentrePanel } from '../../automation/AutomationCentrePanel';

export const DoctorSettingsPage: React.FC = () => {
  const { user, hasRole } = useAuth();
  const { notify } = useToast();
  const isDoctorOrAdmin = hasRole('DOCTOR') || hasRole('ADMIN');
  const isAdmin = hasRole('ADMIN');

  const [tab, setTab] = useState<'profile' | 'consultation' | 'signature' | 'rx' | 'availability' | 'automation'>('profile');
  const [doctor, setDoctor] = useState<any>(null);
  const [settings, setSettings] = useState<any>(null);
  const [schedules, setSchedules] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);

  const [consultPrefs, setConsultPrefs] = useState(() => {
    try {
      const saved = localStorage.getItem('cliniq_doctor_consult_prefs');
      if (saved) return JSON.parse(saved);
    } catch {
      // Ignore
    }
    return {
      defaultAdvice: 'Gentle cleanser twice daily. Broad-spectrum SPF 50 sunscreen in the morning.',
      defaultFollowupDays: 14,
      printLanguage: 'en',
    };
  });

  const loadDoctorSettings = async () => {
    setLoading(true);
    setError(null);
    try {
      const [docs, clinicData, schedRes] = await Promise.all([
        apiRequest<any[]>('/clinic/doctors'),
        apiRequest<any>('/clinic'),
        apiRequest<{ schedules: any[] }>('/clinic/schedules').catch(() => ({ schedules: [] })),
      ]);
      const matchedDoc =
        (docs || []).find((d) => d.email && user?.email && d.email.toLowerCase() === user.email.toLowerCase()) ||
        (docs || [])[0] ||
        null;
      setDoctor(matchedDoc);
      setSettings(clinicData?.settings || {});
      setSchedules((schedRes?.schedules || []).filter((s: any) => !matchedDoc || s.doctor_id === matchedDoc.id));
    } catch (err: any) {
      setError(err?.message || 'Unable to load doctor preferences');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDoctorSettings();
  }, []);

  const saveDoctorProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doctor?.id || !isDoctorOrAdmin) return;
    setSaving(true);
    try {
      const updated = await apiRequest(`/clinic/doctors/${doctor.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          full_name: doctor.full_name,
          qualification: doctor.qualification,
          specialization: doctor.specialization,
          registration_number: doctor.registration_number,
          consultation_fee: Number(doctor.consultation_fee || 600),
          appointment_duration: Number(doctor.appointment_duration || 15),
          signature_image_url: doctor.signature_image_url,
          phone: doctor.phone,
          email: doctor.email,
        }),
      });
      setDoctor(updated);
      notify('Doctor profile saved', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save doctor profile', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveLocalConsultPrefs = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem('cliniq_doctor_consult_prefs', JSON.stringify(consultPrefs));
    notify('Consultation & prescription preferences saved', 'success');
  };

  const savePrescriptionDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      const langCode = normalizeRxLanguage(settings.default_prescription_language || consultPrefs.printLanguage);
      await apiRequest('/clinic/settings', {
        method: 'PUT',
        body: JSON.stringify({
          prescription_prefix: settings.prescription_prefix,
          prescription_footer: settings.prescription_footer,
          print_format: settings.print_format,
          default_prescription_language: langCode,
        }),
      });
      localStorage.setItem('cliniq_doctor_consult_prefs', JSON.stringify({ ...consultPrefs, printLanguage: langCode }));
      notify('Prescription defaults saved', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save prescription defaults', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto">
        <LoadingSkeleton variant="page" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-5xl mx-auto">
        <ErrorState message={error} onRetry={loadDoctorSettings} />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Doctor', to: '/doctor/dashboard' }, { label: 'Settings' }]}
        title="Doctor Settings & Preferences"
        description="Configure your clinical profile, consultation defaults, digital signature block, prescription formatting, and availability."
      />

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-4 pt-3 bg-slate-50/70">
          <Tabs
            variant="underline"
            activeId={tab}
            onChange={setTab}
            items={[
              { id: 'profile', label: 'Doctor Profile', icon: <User className="w-3.5 h-3.5" /> },
              { id: 'consultation', label: 'Consultation Prefs', icon: <Stethoscope className="w-3.5 h-3.5" /> },
              { id: 'signature', label: 'Signature', icon: <FileCheck className="w-3.5 h-3.5" /> },
              { id: 'rx', label: 'Prescription Defaults', icon: <Pill className="w-3.5 h-3.5" /> },
              { id: 'availability', label: 'Availability', icon: <Calendar className="w-3.5 h-3.5" /> },
              { id: 'automation', label: 'Automation Centre', icon: <Bot className="w-3.5 h-3.5" /> },
            ]}
          />
        </div>

        <div className="p-6">
          {tab === 'automation' && <AutomationCentrePanel isAdmin={isAdmin} />}

          {tab === 'profile' && doctor && (
            <form onSubmit={saveDoctorProfile} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="Full Name">
                  <input
                    type="text"
                    value={doctor.full_name || ''}
                    onChange={(e) => setDoctor({ ...doctor, full_name: e.target.value })}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Qualification">
                  <input
                    type="text"
                    value={doctor.qualification || ''}
                    onChange={(e) => setDoctor({ ...doctor, qualification: e.target.value })}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Specialization">
                  <input
                    type="text"
                    value={doctor.specialization || ''}
                    onChange={(e) => setDoctor({ ...doctor, specialization: e.target.value })}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Medical Registration #">
                  <input
                    type="text"
                    value={doctor.registration_number || ''}
                    onChange={(e) => setDoctor({ ...doctor, registration_number: e.target.value })}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Consultation Fee (₹)">
                  <input
                    type="number"
                    value={doctor.consultation_fee ?? 600}
                    onChange={(e) => setDoctor({ ...doctor, consultation_fee: Number(e.target.value) })}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Default Slot Duration (Min)">
                  <input
                    type="number"
                    value={doctor.appointment_duration ?? 15}
                    onChange={(e) => setDoctor({ ...doctor, appointment_duration: Number(e.target.value) })}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
              </div>
              <div className="flex justify-end">
                <Button type="submit" loading={saving} leftIcon={<Save className="w-4 h-4" />}>
                  Save Doctor Profile
                </Button>
              </div>
            </form>
          )}

          {tab === 'consultation' && (
            <form onSubmit={saveLocalConsultPrefs} className="space-y-4 max-w-xl">
              <FormField label="Default Patient Skincare Advice">
                <textarea
                  rows={3}
                  value={consultPrefs.defaultAdvice}
                  onChange={(e) => setConsultPrefs((p: any) => ({ ...p, defaultAdvice: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Default Follow-up Review Window (Days)">
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={consultPrefs.defaultFollowupDays}
                  onChange={(e) => setConsultPrefs((p: any) => ({ ...p, defaultFollowupDays: Number(e.target.value) }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <Button type="submit" leftIcon={<Save className="w-4 h-4" />}>
                Save Preferences
              </Button>
            </form>
          )}

          {tab === 'signature' && doctor && (
            <form onSubmit={saveDoctorProfile} className="space-y-4 max-w-xl">
              <FormField label="Authorized Signature Display / Stamp URL" hint="Appears on digitally signed prescriptions.">
                <input
                  type="text"
                  value={doctor.signature_image_url || ''}
                  onChange={(e) => setDoctor({ ...doctor, signature_image_url: e.target.value })}
                  placeholder="https://... or Dr. Signature Label"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 text-xs space-y-1">
                <p className="text-slate-500 uppercase font-bold">Prescription Sign-Off Preview</p>
                <p className="text-base font-bold text-slate-900">{doctor.full_name}</p>
                <p className="text-slate-600">{doctor.qualification} • Reg: {doctor.registration_number}</p>
              </div>
              <Button type="submit" loading={saving} leftIcon={<Save className="w-4 h-4" />}>
                Save Signature Settings
              </Button>
            </form>
          )}

          {tab === 'rx' && settings && (
            <form onSubmit={savePrescriptionDefaults} className="space-y-4 max-w-xl">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="Prescription Prefix">
                  <input
                    type="text"
                    value={settings.prescription_prefix || 'RX'}
                    onChange={(e) => setSettings({ ...settings, prescription_prefix: e.target.value })}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Default Print Format">
                  <select
                    value={settings.print_format || 'A4'}
                    onChange={(e) => setSettings({ ...settings, print_format: e.target.value })}
                    className={INPUT_CONTROL_CLASS}
                  >
                    <option value="A4">A4 Standard</option>
                    <option value="A5">A5 Half-Sheet</option>
                  </select>
                </FormField>
              </div>
              <FormField label="Default Print Language (English, Hindi, Marathi)">
                <select
                  value={normalizeRxLanguage(settings.default_prescription_language || consultPrefs.printLanguage)}
                  onChange={(e) => {
                    const langVal = e.target.value;
                    setSettings({ ...settings, default_prescription_language: langVal });
                    setConsultPrefs((p: any) => ({ ...p, printLanguage: langVal }));
                  }}
                  className={INPUT_CONTROL_CLASS}
                >
                  {Object.entries(PRESCRIPTION_LANGUAGE_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>{lbl}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Prescription Footer Note">
                <input
                  type="text"
                  value={settings.prescription_footer || ''}
                  onChange={(e) => setSettings({ ...settings, prescription_footer: e.target.value })}
                  placeholder="Emergency helpline or follow-up reminder text..."
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" loading={saving} leftIcon={<Save className="w-4 h-4" />}>
                  Save Prescription Defaults
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  leftIcon={<Sparkles className="w-4 h-4" />}
                  onClick={() => setTemplatesModalOpen(true)}
                >
                  Manage Custom Rx Templates
                </Button>
              </div>
            </form>
          )}

          <PrescriptionTemplatesModal
            isOpen={templatesModalOpen}
            onClose={() => setTemplatesModalOpen(false)}
          />

          {tab === 'availability' && (
            <div className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Configured Consultation Windows</h3>
              {schedules.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-600 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-blue-600" />
                  <span>Standard clinic working hours apply. Custom day-by-day clinic hours are managed under Working Hours.</span>
                </div>
              ) : (
                schedules.map((s) => (
                  <div key={s.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-900">{s.day_of_week}</span>
                    <span className="font-mono font-semibold text-blue-700">
                      {String(s.start_time).slice(0, 5)} – {String(s.end_time).slice(0, 5)} ({s.slot_duration} min/slot)
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
