import React from 'react';
import { Clock, Phone, User } from 'lucide-react';
import { StatusBadge } from '../ui/StatusBadge';

export interface AppointmentCardData {
  id: string;
  token_number?: string | number | null;
  patient_name: string;
  patient_phone?: string | null;
  doctor_name?: string | null;
  appointment_time?: string | null;
  visit_reason?: string | null;
  status: string;
  waiting_minutes?: number | null;
  estimated_wait_minutes?: number | null;
  queue_position?: number | null;
  checkin_method?: string | null;
  is_walk_in?: boolean;
  appointment_type?: string | null;
  noshow_risk?: {
    risk_score: number;
    risk_level: string;
    risk_factors?: string[];
  } | null;
}

export interface AppointmentCardProps {
  appointment: AppointmentCardData;
  actions?: React.ReactNode;
  onClick?: () => void;
}

export const AppointmentCard: React.FC<AppointmentCardProps> = ({
  appointment,
  actions,
  onClick,
}) => {
  return (
    <div
      onClick={onClick}
      className={`bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4 ${
        onClick ? 'cursor-pointer hover:border-blue-300 transition-colors' : ''
      }`}
    >
      <div className="flex items-start gap-3.5 min-w-0">
        {appointment.token_number ? (
          <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 font-extrabold text-xs flex flex-col items-center justify-center flex-shrink-0">
            <span className="text-[9px] uppercase tracking-wider text-blue-500">Token</span>
            <span>#{appointment.token_number}</span>
          </div>
        ) : (
          <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-600 font-bold text-xs flex items-center justify-center flex-shrink-0">
            <Clock className="w-4 h-4" />
          </div>
        )}

        <div className="min-w-0 space-y-1">
          <div className="flex items-center flex-wrap gap-2">
            <h4 className="text-sm font-bold text-slate-900 truncate">{appointment.patient_name}</h4>
            <StatusBadge status={appointment.status} domain="appointment" dot />
            {appointment.is_walk_in && (
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold border border-slate-200">
                Walk-in
              </span>
            )}
            {appointment.checkin_method === 'DIGITAL_SELF_CHECKIN' && (
              <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 text-[10px] font-bold border border-teal-200">
                Digital Check-In
              </span>
            )}
            {String(appointment.appointment_type || '').toUpperCase() === 'TELEMEDICINE' && (
              <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold border border-indigo-200">
                Telemedicine
              </span>
            )}
            {appointment.noshow_risk && (
              <span
                title={(appointment.noshow_risk.risk_factors || []).join(' • ')}
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  appointment.noshow_risk.risk_level === 'HIGH'
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : appointment.noshow_risk.risk_level === 'MEDIUM'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                No-Show Risk: {appointment.noshow_risk.risk_level} ({appointment.noshow_risk.risk_score}%)
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            {appointment.appointment_time && (
              <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                {appointment.appointment_time}
              </span>
            )}
            {appointment.patient_phone && (
              <span className="inline-flex items-center gap-1">
                <Phone className="w-3.5 h-3.5 text-slate-400" />
                {appointment.patient_phone}
              </span>
            )}
            {appointment.doctor_name && (
              <span className="inline-flex items-center gap-1">
                <User className="w-3.5 h-3.5 text-slate-400" />
                {appointment.doctor_name}
              </span>
            )}
            {typeof appointment.waiting_minutes === 'number' && appointment.waiting_minutes >= 0 && (
              <span className="text-amber-700 font-semibold">Waiting {appointment.waiting_minutes}m</span>
            )}
            {typeof appointment.estimated_wait_minutes === 'number' && appointment.estimated_wait_minutes > 0 && (
              <span className="text-blue-700 font-semibold">
                Est. ~{appointment.estimated_wait_minutes}m{appointment.queue_position ? ` (Pos #${appointment.queue_position})` : ''}
              </span>
            )}
          </div>
          {appointment.visit_reason && (
            <p className="text-xs text-slate-600 truncate">Reason: {appointment.visit_reason}</p>
          )}
        </div>
      </div>

      {actions && <div className="flex items-center flex-wrap gap-2 flex-shrink-0">{actions}</div>}
    </div>
  );
};
