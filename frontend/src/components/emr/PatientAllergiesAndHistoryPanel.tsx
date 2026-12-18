import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Save, ShieldAlert, Trash2 } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { FormField, INPUT_CONTROL_CLASS } from '../forms/FormField';
import { Button } from '../ui/Button';
import { useToast } from '../ui/ToastNotification';

interface Props {
  patientId: string;
  readOnly?: boolean;
  onUpdated?: () => void;
}

const COMMON_CONDITIONS = [
  'Diabetes',
  'Hypertension',
  'Thyroid Disorder',
  'Asthma / Atopy',
  'PCOS / Hormonal',
  'Liver / Kidney Disease',
  'Autoimmune',
  'Keloid Tendency',
];

const SEVERITY_BADGE: Record<string, string> = {
  LIFE_THREATENING: 'bg-rose-100 text-rose-800 border-rose-300',
  SEVERE: 'bg-red-100 text-red-800 border-red-200',
  MODERATE: 'bg-amber-100 text-amber-800 border-amber-200',
  MILD: 'bg-slate-100 text-slate-700 border-slate-200',
};

export const PatientAllergiesAndHistoryPanel: React.FC<Props> = ({
  patientId,
  readOnly = false,
  onUpdated,
}) => {
  const { notify } = useToast();
  const [loading, setLoading] = useState(true);
  const [savingHistory, setSavingHistory] = useState(false);
  const [addingAllergy, setAddingAllergy] = useState(false);
  const [allergies, setAllergies] = useState<any[]>([]);

  const [newAllergen, setNewAllergen] = useState('');
  const [newAllergyType, setNewAllergyType] = useState('DRUG');
  const [newSeverity, setNewSeverity] = useState('MODERATE');
  const [newReaction, setNewReaction] = useState('');

  const [form, setForm] = useState({
    fitzpatrick_type: 'Type III',
    skin_type: 'Combination',
    known_allergies: '',
    current_medications: '',
    previous_diseases: '',
    personal_family_history: '',
    past_dermatology_treatments: '',
    known_triggers: '',
    surgical_history: '',
    blood_pressure: '',
    diabetes_status: 'No',
    pregnancy_lactation_status: 'Not Applicable',
    smoking_alcohol_history: 'None',
    medical_conditions: [] as string[],
  });

  const loadData = async () => {
    if (!patientId) return;
    setLoading(true);
    try {
      const [patData, algList] = await Promise.all([
        apiRequest<any>(`/patients/${patientId}`),
        apiRequest<any[]>(`/patients/${patientId}/allergies`).catch(() => []),
      ]);
      const mh = patData?.medical_history || {};
      const conds = Array.isArray(mh.medical_conditions) ? mh.medical_conditions : [];
      setForm({
        fitzpatrick_type: mh.fitzpatrick_type || 'Type III',
        skin_type: mh.skin_type || 'Combination',
        known_allergies: mh.known_allergies || '',
        current_medications: mh.current_medications || '',
        previous_diseases: mh.previous_diseases || '',
        personal_family_history: mh.personal_family_history || '',
        past_dermatology_treatments: mh.past_dermatology_treatments || '',
        known_triggers: mh.known_triggers || '',
        surgical_history: mh.surgical_history || '',
        blood_pressure: mh.blood_pressure || '',
        diabetes_status: mh.diabetes_status || 'No',
        pregnancy_lactation_status: mh.pregnancy_lactation_status || 'Not Applicable',
        smoking_alcohol_history: mh.smoking_alcohol_history || 'None',
        medical_conditions: conds,
      });
      setAllergies(Array.isArray(algList) ? algList : patData?.allergies_list || []);
    } catch (err: any) {
      notify(err?.message || 'Unable to load medical history', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [patientId]);

  const toggleCondition = (cond: string) => {
    if (readOnly) return;
    setForm((prev) => ({
      ...prev,
      medical_conditions: prev.medical_conditions.includes(cond)
        ? prev.medical_conditions.filter((c) => c !== cond)
        : [...prev.medical_conditions, cond],
    }));
  };

  const handleAddAllergy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAllergen.trim()) {
      notify('Enter an allergen or medicine name', 'warning');
      return;
    }
    setAddingAllergy(true);
    try {
      await apiRequest(`/patients/${patientId}/allergies`, {
        method: 'POST',
        body: JSON.stringify({
          allergen: newAllergen.trim(),
          allergy_type: newAllergyType,
          severity: newSeverity,
          reaction: newReaction.trim() || null,
          status: 'ACTIVE',
        }),
      });
      setNewAllergen('');
      setNewReaction('');
      notify('Allergy recorded cleanly', 'success');
      await loadData();
      onUpdated?.();
    } catch (err: any) {
      notify(err?.message || 'Unable to add allergy', 'error');
    } finally {
      setAddingAllergy(false);
    }
  };

  const handleToggleAllergyStatus = async (alg: any) => {
    const nextStatus = alg.status === 'ACTIVE' ? 'RESOLVED' : 'ACTIVE';
    try {
      await apiRequest(`/patients/${patientId}/allergies/${alg.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify(`Allergy marked ${nextStatus}`, 'success');
      await loadData();
      onUpdated?.();
    } catch (err: any) {
      notify(err?.message || 'Failed to update allergy status', 'error');
    }
  };

  const handleDeleteAllergy = async (algId: string) => {
    try {
      await apiRequest(`/patients/${patientId}/allergies/${algId}`, { method: 'DELETE' });
      notify('Allergy removed', 'success');
      await loadData();
      onUpdated?.();
    } catch (err: any) {
      notify(err?.message || 'Failed to delete allergy', 'error');
    }
  };

  const handleSaveHistory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingHistory(true);
    try {
      await apiRequest(`/patients/${patientId}/medical-history`, {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      notify('Medical history & conditions saved', 'success');
      await loadData();
      onUpdated?.();
    } catch (err: any) {
      notify(err?.message || 'Failed to save medical history', 'error');
    } finally {
      setSavingHistory(false);
    }
  };

  if (loading) {
    return <div className="p-6 text-xs font-semibold text-slate-400">Loading patient medical history & allergies...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Structured Allergies Card */}
      <div className="rounded-2xl border border-amber-200/80 bg-amber-50/40 p-4 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700" />
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-amber-900">
              Recorded Patient Allergies ({allergies.filter((a) => a.status === 'ACTIVE').length} Active)
            </h4>
          </div>
          {form.known_allergies && (
            <span className="text-[11px] font-semibold text-amber-800 bg-white px-2.5 py-1 rounded-lg border border-amber-200">
              Summary: {form.known_allergies}
            </span>
          )}
        </div>

        {allergies.length === 0 ? (
          <p className="text-xs text-slate-600 bg-white/80 rounded-xl px-3.5 py-2.5 border border-amber-200/60">
            No structured allergy records logged yet. Add drug, topical, or food allergies below.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {allergies.map((alg) => (
              <div
                key={alg.id}
                className={`p-3 rounded-xl bg-white border flex items-start justify-between gap-2 ${
                  alg.status === 'RESOLVED' ? 'border-slate-200 opacity-65' : 'border-amber-200'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-extrabold text-slate-900">{alg.allergen}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${SEVERITY_BADGE[alg.severity] || SEVERITY_BADGE.MODERATE}`}>
                      {alg.severity}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                      {alg.allergy_type}
                    </span>
                  </div>
                  {alg.reaction && <p className="text-[11px] text-slate-600 mt-1">Reaction: {alg.reaction}</p>}
                  <p className="text-[10px] text-slate-400 mt-0.5">Status: {alg.status}</p>
                </div>
                {!readOnly && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleAllergyStatus(alg)}
                      title={alg.status === 'ACTIVE' ? 'Mark Resolved' : 'Re-activate'}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-emerald-700"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAllergy(alg.id)}
                      title="Delete Allergy"
                      className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {!readOnly && (
          <form onSubmit={handleAddAllergy} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-amber-200/70">
            <input
              type="text"
              placeholder="Allergen (e.g. Penicillin, Sulfa, Benzoyl Peroxide)"
              value={newAllergen}
              onChange={(e) => setNewAllergen(e.target.value)}
              className={`${INPUT_CONTROL_CLASS} sm:col-span-4`}
            />
            <select
              value={newAllergyType}
              onChange={(e) => setNewAllergyType(e.target.value)}
              className={`${INPUT_CONTROL_CLASS} sm:col-span-2`}
            >
              <option value="DRUG">Drug</option>
              <option value="TOPICAL">Topical</option>
              <option value="FOOD">Food</option>
              <option value="CONTACT">Contact</option>
              <option value="ENVIRONMENTAL">Environmental</option>
            </select>
            <select
              value={newSeverity}
              onChange={(e) => setNewSeverity(e.target.value)}
              className={`${INPUT_CONTROL_CLASS} sm:col-span-2`}
            >
              <option value="MILD">Mild</option>
              <option value="MODERATE">Moderate</option>
              <option value="SEVERE">Severe</option>
              <option value="LIFE_THREATENING">Life-Threatening</option>
            </select>
            <input
              type="text"
              placeholder="Reaction (Rash, Urticaria...)"
              value={newReaction}
              onChange={(e) => setNewReaction(e.target.value)}
              className={`${INPUT_CONTROL_CLASS} sm:col-span-2`}
            />
            <div className="sm:col-span-2">
              <Button type="submit" size="sm" loading={addingAllergy} leftIcon={<Plus className="w-3.5 h-3.5" />} className="w-full">
                Add Allergy
              </Button>
            </div>
          </form>
        )}
      </div>

      {/* Medical History & Chronic Conditions Form */}
      <form onSubmit={handleSaveHistory} className="space-y-4">
        <div>
          <span className="block text-xs font-bold text-slate-700 mb-2">Medical Conditions</span>
          <div className="flex flex-wrap gap-2">
            {COMMON_CONDITIONS.map((cond) => {
              const active = form.medical_conditions.includes(cond);
              return (
                <button
                  key={cond}
                  type="button"
                  disabled={readOnly}
                  onClick={() => toggleCondition(cond)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-blue-300'
                  }`}
                >
                  {cond}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <FormField label="Fitzpatrick Skin Type">
            <select
              disabled={readOnly}
              value={form.fitzpatrick_type}
              onChange={(e) => setForm((p) => ({ ...p, fitzpatrick_type: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="Type I">Type I</option>
              <option value="Type II">Type II</option>
              <option value="Type III">Type III</option>
              <option value="Type IV">Type IV</option>
              <option value="Type V">Type V</option>
              <option value="Type VI">Type VI</option>
            </select>
          </FormField>
          <FormField label="Skin Type">
            <select
              disabled={readOnly}
              value={form.skin_type}
              onChange={(e) => setForm((p) => ({ ...p, skin_type: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="Normal">Normal</option>
              <option value="Dry">Dry</option>
              <option value="Oily">Oily</option>
              <option value="Combination">Combination</option>
              <option value="Sensitive">Sensitive</option>
            </select>
          </FormField>
          <FormField label="Diabetes Status">
            <select
              disabled={readOnly}
              value={form.diabetes_status}
              onChange={(e) => setForm((p) => ({ ...p, diabetes_status: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="No">No</option>
              <option value="Pre-diabetic">Pre-diabetic</option>
              <option value="Type 2 Controlled">Type 2 Controlled</option>
              <option value="Uncontrolled / Insulin">Uncontrolled / Insulin</option>
            </select>
          </FormField>
          <FormField label="Pregnancy / Lactation">
            <select
              disabled={readOnly}
              value={form.pregnancy_lactation_status}
              onChange={(e) => setForm((p) => ({ ...p, pregnancy_lactation_status: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="Not Applicable">Not Applicable</option>
              <option value="Pregnant">Pregnant</option>
              <option value="Lactating">Lactating</option>
              <option value="Planning Conception">Planning Conception</option>
            </select>
          </FormField>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Existing Medications">
            <textarea
              rows={2}
              disabled={readOnly}
              value={form.current_medications}
              onChange={(e) => setForm((p) => ({ ...p, current_medications: e.target.value }))}
              placeholder="List ongoing oral or topical medicines..."
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Previous Diseases / Medical History">
            <textarea
              rows={2}
              disabled={readOnly}
              value={form.previous_diseases}
              onChange={(e) => setForm((p) => ({ ...p, previous_diseases: e.target.value }))}
              placeholder="Past illnesses, asthma, tuberculosis, hepatitis, etc."
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Family History">
            <textarea
              rows={2}
              disabled={readOnly}
              value={form.personal_family_history}
              onChange={(e) => setForm((p) => ({ ...p, personal_family_history: e.target.value }))}
              placeholder="Psoriasis, eczema, diabetes, hair loss in family..."
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Past Dermatology Treatments & Triggers">
            <textarea
              rows={2}
              disabled={readOnly}
              value={form.past_dermatology_treatments}
              onChange={(e) => setForm((p) => ({ ...p, past_dermatology_treatments: e.target.value }))}
              placeholder="Prior lasers, peels, isotretinoin, steroid use..."
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <FormField label="Allergy Summary Note">
            <input
              type="text"
              disabled={readOnly}
              value={form.known_allergies}
              onChange={(e) => setForm((p) => ({ ...p, known_allergies: e.target.value }))}
              placeholder="None known (NKDA) or comma list"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Surgical History">
            <input
              type="text"
              disabled={readOnly}
              value={form.surgical_history}
              onChange={(e) => setForm((p) => ({ ...p, surgical_history: e.target.value }))}
              placeholder="Any prior surgeries or implants"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Baseline BP / Habits">
            <input
              type="text"
              disabled={readOnly}
              value={form.blood_pressure}
              onChange={(e) => setForm((p) => ({ ...p, blood_pressure: e.target.value }))}
              placeholder="e.g. 120/80 mmHg"
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </div>

        {!readOnly && (
          <div className="flex items-center justify-between pt-2">
            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
              Active allergies automatically trigger warnings during doctor consultation &amp; prescribing.
            </p>
            <Button type="submit" loading={savingHistory} leftIcon={<Save className="w-4 h-4" />}>
              Save Medical History
            </Button>
          </div>
        )}
      </form>
    </div>
  );
};
