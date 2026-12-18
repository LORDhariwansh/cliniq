import React, { useEffect, useState } from 'react';
import { Edit2, Plus, Save, Sparkles, Trash2 } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { PRESCRIPTION_LANGUAGE_LABELS, PrescriptionLanguage } from '../../lib/prescriptionTranslations';
import { FormField, INPUT_CONTROL_CLASS } from '../forms/FormField';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/ToastNotification';

export interface RxTemplateItem {
  medicine_name: string;
  dosage_form?: string;
  strength?: string;
  frequency?: string;
  timing?: string;
  duration?: string;
  quantity?: string;
  instructions?: string;
}

export interface RxTemplateRecord {
  id: string;
  name: string;
  specialty: string;
  diagnosis?: string;
  chief_complaint?: string;
  exam_findings?: string;
  advice?: string;
  investigations_advised?: string;
  default_language: PrescriptionLanguage | string;
  paper_format: 'A4' | 'A5' | string;
  custom_header?: string;
  custom_footer?: string;
  follow_up_days: number;
  items: RxTemplateItem[];
  is_builtin_fallback?: boolean;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
  onApplyTemplate?: (tpl: RxTemplateRecord) => void;
  initialDraftFromConsult?: Partial<RxTemplateRecord> | null;
}

const SPECIALTIES = [
  'Dermatology',
  'Trichology',
  'Cosmetology',
  'General Practice',
  'Pediatrics',
  'ENT',
];

const EMPTY_FORM = {
  id: '',
  name: '',
  specialty: 'Dermatology',
  diagnosis: '',
  chief_complaint: '',
  exam_findings: '',
  advice: '',
  investigations_advised: '',
  default_language: 'en' as PrescriptionLanguage,
  paper_format: 'A4' as 'A4' | 'A5',
  custom_header: '',
  custom_footer: '',
  follow_up_days: 14,
  items: [
    {
      medicine_name: '',
      dosage_form: 'Cream',
      strength: '',
      frequency: 'Once Daily (Night)',
      timing: 'Bedtime',
      duration: '14 Days',
      quantity: '1 Tube',
      instructions: '',
    },
  ] as RxTemplateItem[],
};

export const PrescriptionTemplatesModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onSaved,
  onApplyTemplate,
  initialDraftFromConsult,
}) => {
  const { notify } = useToast();
  const [templates, setTemplates] = useState<RxTemplateRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [specialtyFilter, setSpecialtyFilter] = useState('ALL');
  const [mode, setMode] = useState<'list' | 'form'>('list');
  const [form, setForm] = useState({ ...EMPTY_FORM });

  const loadTemplates = async () => {
    setLoading(true);
    try {
      const data = await apiRequest<RxTemplateRecord[]>('/prescriptions/templates');
      setTemplates(Array.isArray(data) ? data : []);
    } catch (err: any) {
      notify(err?.message || 'Unable to load prescription templates', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void loadTemplates();
    if (initialDraftFromConsult) {
      setForm({
        ...EMPTY_FORM,
        name: initialDraftFromConsult.name || '',
        specialty: initialDraftFromConsult.specialty || 'Dermatology',
        diagnosis: initialDraftFromConsult.diagnosis || '',
        chief_complaint: initialDraftFromConsult.chief_complaint || '',
        exam_findings: initialDraftFromConsult.exam_findings || '',
        advice: initialDraftFromConsult.advice || '',
        investigations_advised: initialDraftFromConsult.investigations_advised || '',
        default_language: (initialDraftFromConsult.default_language as PrescriptionLanguage) || 'en',
        paper_format: (String(initialDraftFromConsult.paper_format || 'A4').toUpperCase() as 'A4' | 'A5'),
        follow_up_days: Number(initialDraftFromConsult.follow_up_days ?? 14),
        items:
          Array.isArray(initialDraftFromConsult.items) && initialDraftFromConsult.items.length > 0
            ? initialDraftFromConsult.items
            : EMPTY_FORM.items,
      });
      setMode('form');
    } else {
      setMode('list');
    }
  }, [isOpen, initialDraftFromConsult]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      notify('Enter a template name', 'warning');
      return;
    }
    const cleanItems = form.items.filter((i) => i.medicine_name.trim().length > 0);
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        specialty: form.specialty,
        diagnosis: form.diagnosis.trim() || null,
        chief_complaint: form.chief_complaint.trim() || null,
        exam_findings: form.exam_findings.trim() || null,
        advice: form.advice.trim() || null,
        investigations_advised: form.investigations_advised.trim() || null,
        default_language: form.default_language,
        paper_format: form.paper_format,
        custom_header: form.custom_header.trim() || null,
        custom_footer: form.custom_footer.trim() || null,
        follow_up_days: Number(form.follow_up_days || 14),
        items: cleanItems,
      };
      if (form.id) {
        await apiRequest(`/prescriptions/templates/${form.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('Prescription template updated', 'success');
      } else {
        await apiRequest('/prescriptions/templates', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Custom prescription template created', 'success');
      }
      setMode('list');
      setForm({ ...EMPTY_FORM });
      await loadTemplates();
      onSaved?.();
    } catch (err: any) {
      notify(err?.message || 'Unable to save prescription template', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (tpl: RxTemplateRecord) => {
    if (tpl.is_builtin_fallback) {
      notify('Apply migration 0023 to customize built-in templates in database.', 'warning');
      return;
    }
    try {
      await apiRequest(`/prescriptions/templates/${tpl.id}`, { method: 'DELETE' });
      notify(`Deleted template "${tpl.name}"`, 'success');
      await loadTemplates();
      onSaved?.();
    } catch (err: any) {
      notify(err?.message || 'Unable to delete template', 'error');
    }
  };

  const filtered = templates.filter(
    (t) => specialtyFilter === 'ALL' || t.specialty.toLowerCase() === specialtyFilter.toLowerCase(),
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title={mode === 'list' ? 'Custom Prescription Templates' : form.id ? 'Edit Rx Template' : 'New Custom Rx Template'}
      subtitle="Save reusable medication combinations, specialty protocols, A4/A5 layouts, and multilingual defaults."
      footer={
        mode === 'list' ? (
          <>
            <Button variant="outline" onClick={onClose}>Close</Button>
            <Button
              leftIcon={<Plus className="w-4 h-4" />}
              onClick={() => {
                setForm({ ...EMPTY_FORM });
                setMode('form');
              }}
            >
              Create Template
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={() => setMode('list')}>Back to Templates</Button>
            <Button type="submit" form="rx-template-form" loading={saving} leftIcon={<Save className="w-4 h-4" />}>
              Save Template
            </Button>
          </>
        )
      }
    >
      {mode === 'list' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {['ALL', ...SPECIALTIES].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setSpecialtyFilter(sp)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                    specialtyFilter === sp
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {sp}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-500 font-semibold">{filtered.length} templates</span>
          </div>

          {loading ? (
            <p className="text-xs text-slate-400 py-6 text-center">Loading templates...</p>
          ) : filtered.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center border border-dashed border-slate-200 rounded-xl">
              No templates found for this specialty. Click &quot;Create Template&quot; to add one.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-[55vh] overflow-y-auto pr-1">
              {filtered.map((tpl) => (
                <div key={tpl.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900">{tpl.name}</span>
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[10px] font-bold border border-blue-200">
                        {tpl.specialty}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white text-slate-600 text-[10px] font-bold border border-slate-200">
                        {tpl.paper_format || 'A4'} • {String(tpl.default_language || 'en').toUpperCase()}
                      </span>
                    </div>
                    {tpl.diagnosis && <p className="text-xs text-slate-700 font-medium mt-1">Diagnosis: {tpl.diagnosis}</p>}
                    <p className="text-[11px] text-slate-500 mt-1">
                      {(tpl.items || []).length} medicine(s): {(tpl.items || []).map((m) => m.medicine_name).join(', ') || 'None'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onApplyTemplate && (
                      <Button
                        size="sm"
                        onClick={() => {
                          onApplyTemplate(tpl);
                          onClose();
                        }}
                        leftIcon={<Sparkles className="w-3.5 h-3.5" />}
                      >
                        Apply
                      </Button>
                    )}
                    {!tpl.is_builtin_fallback && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setForm({
                              id: tpl.id,
                              name: tpl.name,
                              specialty: tpl.specialty || 'Dermatology',
                              diagnosis: tpl.diagnosis || '',
                              chief_complaint: tpl.chief_complaint || '',
                              exam_findings: tpl.exam_findings || '',
                              advice: tpl.advice || '',
                              investigations_advised: tpl.investigations_advised || '',
                              default_language: (tpl.default_language as PrescriptionLanguage) || 'en',
                              paper_format: (String(tpl.paper_format || 'A4').toUpperCase() as 'A4' | 'A5'),
                              custom_header: tpl.custom_header || '',
                              custom_footer: tpl.custom_footer || '',
                              follow_up_days: Number(tpl.follow_up_days ?? 14),
                              items: Array.isArray(tpl.items) && tpl.items.length > 0 ? tpl.items : EMPTY_FORM.items,
                            });
                            setMode('form');
                          }}
                          className="p-2 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-blue-700"
                          title="Edit Template"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(tpl)}
                          className="p-2 rounded-lg bg-white border border-slate-200 text-slate-400 hover:text-rose-600"
                          title="Delete Template"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <form id="rx-template-form" onSubmit={handleSave} className="space-y-4 max-h-[62vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Template Name" required className="sm:col-span-2">
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="e.g. Pediatric Eczema Protocol"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Specialty">
              <select
                value={form.specialty}
                onChange={(e) => setForm((p) => ({ ...p, specialty: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                {SPECIALTIES.map((sp) => (
                  <option key={sp} value={sp}>{sp}</option>
                ))}
              </select>
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Default Language">
              <select
                value={form.default_language}
                onChange={(e) => setForm((p) => ({ ...p, default_language: e.target.value as PrescriptionLanguage }))}
                className={INPUT_CONTROL_CLASS}
              >
                {Object.entries(PRESCRIPTION_LANGUAGE_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>{lbl}</option>
                ))}
              </select>
            </FormField>
            <FormField label="Paper Format">
              <select
                value={form.paper_format}
                onChange={(e) => setForm((p) => ({ ...p, paper_format: e.target.value as 'A4' | 'A5' }))}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="A4">A4 (Full Page)</option>
                <option value="A5">A5 (Compact Half-Sheet)</option>
              </select>
            </FormField>
            <FormField label="Default Follow-up (Days)">
              <input
                type="number"
                min={0}
                value={form.follow_up_days}
                onChange={(e) => setForm((p) => ({ ...p, follow_up_days: Number(e.target.value || 0) }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Diagnosis / Protocol Summary">
              <input
                type="text"
                value={form.diagnosis}
                onChange={(e) => setForm((p) => ({ ...p, diagnosis: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Chief Complaint Snippet">
              <input
                type="text"
                value={form.chief_complaint}
                onChange={(e) => setForm((p) => ({ ...p, chief_complaint: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Exam Findings Snippet">
              <input
                type="text"
                value={form.exam_findings}
                onChange={(e) => setForm((p) => ({ ...p, exam_findings: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Investigations Advised">
              <input
                type="text"
                value={form.investigations_advised}
                onChange={(e) => setForm((p) => ({ ...p, investigations_advised: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>

          <FormField label="Standard Care Advice">
            <textarea
              rows={2}
              value={form.advice}
              onChange={(e) => setForm((p) => ({ ...p, advice: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Custom Header Line (Optional)">
              <input
                type="text"
                value={form.custom_header}
                onChange={(e) => setForm((p) => ({ ...p, custom_header: e.target.value }))}
                placeholder="e.g. Specialty Laser & Hair Transplant Wing"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Custom Footer Override (Optional)">
              <input
                type="text"
                value={form.custom_footer}
                onChange={(e) => setForm((p) => ({ ...p, custom_footer: e.target.value }))}
                placeholder="Emergency Helpline: +91..."
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>

          {/* Reusable Medicine Combination List */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Reusable Medication Bundle ({form.items.length})
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    items: [
                      ...p.items,
                      {
                        medicine_name: '',
                        dosage_form: 'Tablet',
                        strength: '',
                        frequency: 'Once Daily',
                        timing: 'After meals',
                        duration: '14 Days',
                        quantity: '14 Tabs',
                        instructions: '',
                      },
                    ],
                  }))
                }
              >
                Add Medicine Row
              </Button>
            </div>
            {form.items.map((item, idx) => (
              <div key={idx} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
                  <input
                    type="text"
                    placeholder="Medicine Name *"
                    value={item.medicine_name}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        items: p.items.map((m, i) => (i === idx ? { ...m, medicine_name: e.target.value } : m)),
                      }))
                    }
                    className={`${INPUT_CONTROL_CLASS} sm:col-span-2`}
                  />
                  <input
                    type="text"
                    placeholder="Form"
                    value={item.dosage_form || ''}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        items: p.items.map((m, i) => (i === idx ? { ...m, dosage_form: e.target.value } : m)),
                      }))
                    }
                    className={INPUT_CONTROL_CLASS}
                  />
                  <input
                    type="text"
                    placeholder="Strength"
                    value={item.strength || ''}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        items: p.items.map((m, i) => (i === idx ? { ...m, strength: e.target.value } : m)),
                      }))
                    }
                    className={INPUT_CONTROL_CLASS}
                  />
                  <input
                    type="text"
                    placeholder="Frequency"
                    value={item.frequency || ''}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        items: p.items.map((m, i) => (i === idx ? { ...m, frequency: e.target.value } : m)),
                      }))
                    }
                    className={INPUT_CONTROL_CLASS}
                  />
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      placeholder="Duration"
                      value={item.duration || ''}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          items: p.items.map((m, i) => (i === idx ? { ...m, duration: e.target.value } : m)),
                        }))
                      }
                      className={INPUT_CONTROL_CLASS}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          items: p.items.filter((_, i) => i !== idx),
                        }))
                      }
                      className="p-2 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  placeholder="Instructions"
                  value={item.instructions || ''}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      items: p.items.map((m, i) => (i === idx ? { ...m, instructions: e.target.value } : m)),
                    }))
                  }
                  className={INPUT_CONTROL_CLASS}
                />
              </div>
            ))}
          </div>
        </form>
      )}
    </Modal>
  );
};
