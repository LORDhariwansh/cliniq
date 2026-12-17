import React from 'react';
import { Phone, Calendar, ShieldAlert } from 'lucide-react';
import { StatusBadge } from '../ui/StatusBadge';

export interface PatientSummary {
  id: string;
  patient_id?: string;
  full_name: string;
  phone?: string;
  age?: number | null;
  gender?: string | null;
  last_visit_date?: string | null;
  follow_up_status?: string | null;
  allergies?: string | null;
}

export interface PatientCardProps {
  patient: PatientSummary;
  /** Strictly separates non-clinical Reception view from clinical Doctor EMR view */
  mode?: 'administrative' | 'clinical';
  actions?: React.ReactNode;
  onClick?: () => void;
}

export const PatientCard: React.FC<PatientCardProps> = ({
  patient,
  mode = 'administrative',
  actions,
  onClick,
}) => {
  const initials = patient.full_name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'PT';

  return (
    <div
      onClick={onClick}
      className={`bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
        onClick ? 'cursor-pointer hover:border-blue-300 transition-colors' : ''
      }`}
    >
      <div className="flex items-start gap-3.5 min-w-0">
        <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 text-blue-700 font-bold text-xs flex items-center justify-center flex-shrink-0">
          {initials}
        </div>
        <div className="min-w-0 space-y-1">
          <div className="flex items-center flex-wrap gap-2">
            <h3 className="text-sm font-bold text-slate-900 truncate">{patient.full_name}</h3>
            {patient.patient_id && (
              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[11px] font-semibold">
                {patient.patient_id}
              </span>
            )}
            {patient.follow_up_status && (
              <StatusBadge status={patient.follow_up_status} domain="general" />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            {patient.phone && (
              <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                <Phone className="w-3.5 h-3.5 text-slate-400" />
                {patient.phone}
              </span>
            )}
            {(patient.age || patient.gender) && (
              <span>
                {[patient.age ? `${patient.age}y` : null, patient.gender].filter(Boolean).join(' • ')}
              </span>
            )}
            {patient.last_visit_date && (
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                Last visit: {patient.last_visit_date}
              </span>
            )}
          </div>
          {mode === 'clinical' && patient.allergies && (
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold mt-1">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Allergy note: {patient.allergies}</span>
            </div>
          )}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2 flex-shrink-0">{actions}</div>}
    </div>
  );
};
