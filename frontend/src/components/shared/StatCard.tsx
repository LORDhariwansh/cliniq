import React from 'react';

export interface StatCardProps {
  label: string;
  value: string | number;
  subtitle?: string;
  icon?: React.ReactNode;
  tone?: 'blue' | 'green' | 'amber' | 'red' | 'teal' | 'slate';
  active?: boolean;
  onClick?: () => void;
}

const ACCENT_ICON: Record<NonNullable<StatCardProps['tone']>, string> = {
  blue: 'bg-blue-50 text-blue-600 border-blue-100',
  green: 'bg-emerald-50 text-emerald-600 border-emerald-100',
  amber: 'bg-amber-50 text-amber-600 border-amber-100',
  red: 'bg-red-50 text-red-600 border-red-100',
  teal: 'bg-teal-50 text-teal-600 border-teal-100',
  slate: 'bg-slate-100 text-slate-600 border-slate-200',
};

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  subtitle,
  icon,
  tone = 'blue',
  active = false,
  onClick,
}) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left w-full bg-white p-5 rounded-2xl border transition-all shadow-xs ${
        active
          ? 'border-blue-500 ring-2 ring-blue-500/20'
          : onClick
          ? 'border-slate-200/80 hover:border-blue-300 hover:shadow-sm'
          : 'border-slate-200/80'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 truncate">{label}</p>
          <p className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1.5 tabular-nums">{value}</p>
          {subtitle && <p className="text-xs text-slate-500 mt-1 truncate">{subtitle}</p>}
        </div>
        {icon && (
          <div className={`w-10 h-10 rounded-xl border flex items-center justify-center flex-shrink-0 ${ACCENT_ICON[tone]}`}>
            {icon}
          </div>
        )}
      </div>
    </Tag>
  );
};
