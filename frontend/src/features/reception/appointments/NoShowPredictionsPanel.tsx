import React from 'react';
import { AlertTriangle, BellPlus, CheckCircle2, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '../../../components/ui/Button';

interface NoShowPredictionsPanelProps {
  summary: {
    predictions: any[];
    accuracy_metrics: {
      evaluated_count: number;
      correct_count: number;
      accuracy_pct: number | null;
      pending_high_risk: number;
    };
  } | null;
  recalculating: boolean;
  sendingApptId: string | null;
  onRecalculate: () => void;
  onScheduleExtraReminder: (appointmentId: string) => void;
}

export const NoShowPredictionsPanel: React.FC<NoShowPredictionsPanelProps> = ({
  summary,
  recalculating,
  sendingApptId,
  onRecalculate,
  onScheduleExtraReminder,
}) => {
  const preds = summary?.predictions || [];
  const metrics = summary?.accuracy_metrics;
  const highOrMedium = preds.filter(
    (p) =>
      p.actual_outcome === 'PENDING' &&
      (p.risk_level === 'HIGH' || p.risk_level === 'MEDIUM'),
  );

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">AI No-Show Prediction &amp; Attendance Safeguard</h3>
            <p className="text-[11px] text-slate-500">
              Evaluated purely on historical attendance, lead-time &amp; confirmation signals (zero demographic profiling).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="px-3 py-1 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            <span className="text-slate-500">Model Accuracy: </span>
            <strong className="text-slate-900">
              {metrics?.accuracy_pct !== null && metrics?.accuracy_pct !== undefined
                ? `${metrics.accuracy_pct}% (${metrics.correct_count}/${metrics.evaluated_count})`
                : 'Building baseline'}
            </strong>
          </div>
          <div className="px-3 py-1 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-bold">
            {metrics?.pending_high_risk ?? 0} High-Risk Pending
          </div>
          <Button
            size="sm"
            variant="outline"
            loading={recalculating}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={onRecalculate}
          >
            Recalculate Risk
          </Button>
        </div>
      </div>

      {highOrMedium.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {highOrMedium.slice(0, 6).map((p) => (
            <div
              key={p.appointment_id}
              className={`p-3 rounded-xl border text-xs flex flex-col justify-between gap-2 ${
                p.risk_level === 'HIGH'
                  ? 'bg-rose-50/70 border-rose-200'
                  : 'bg-amber-50/70 border-amber-200'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 truncate">{p.patient_name}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                      p.risk_level === 'HIGH'
                        ? 'bg-rose-600 text-white'
                        : 'bg-amber-500 text-white'
                    }`}
                  >
                    {p.risk_level} ({p.risk_score}%)
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 font-mono">
                  {p.appointment_date} • {String(p.start_time || '').slice(0, 5)} • {p.doctor_name}
                </p>
                {Array.isArray(p.risk_factors) && p.risk_factors[0] && (
                  <p className="text-[11px] text-slate-700 flex items-start gap-1">
                    <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0 mt-0.5" />
                    <span>{p.risk_factors[0]}</span>
                  </p>
                )}
              </div>

              <div className="flex justify-end">
                {p.extra_reminder_scheduled ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Extra Reminder Queued
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={sendingApptId === p.appointment_id}
                    leftIcon={<BellPlus className="w-3.5 h-3.5 text-blue-600" />}
                    onClick={() => onScheduleExtraReminder(p.appointment_id)}
                  >
                    Queue Extra Reminder
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
