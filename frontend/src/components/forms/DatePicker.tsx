import React from 'react';
import { Calendar } from 'lucide-react';
import { INPUT_CONTROL_CLASS } from './FormField';

export interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  className?: string;
  quickToday?: boolean;
}

export const DatePicker: React.FC<DatePickerProps> = ({
  value,
  onChange,
  label,
  min,
  max,
  disabled = false,
  className = '',
  quickToday = false,
}) => {
  const todayIso = new Date().toLocaleDateString('en-CA');

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      {label && <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">{label}</span>}
      <div className="relative flex-1 min-w-[145px]">
        <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="date"
          value={value}
          min={min}
          max={max}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className={`${INPUT_CONTROL_CLASS} pl-9 font-mono text-xs`}
        />
      </div>
      {quickToday && value !== todayIso && (
        <button
          type="button"
          onClick={() => onChange(todayIso)}
          className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-blue-700"
        >
          Today
        </button>
      )}
    </div>
  );
};
