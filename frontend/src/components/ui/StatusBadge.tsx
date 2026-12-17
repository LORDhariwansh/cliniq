import React from 'react';
import { getStatusMeta, TONE_CLASSES } from '../../lib/status';

export interface StatusBadgeProps {
  status?: string | null;
  domain?: 'appointment' | 'whatsapp' | 'payment' | 'general';
  labelOverride?: string;
  size?: 'sm' | 'md';
  dot?: boolean;
  className?: string;
}

const DOT_TONES: Record<string, string> = {
  blue: 'bg-blue-600',
  indigo: 'bg-indigo-600',
  amber: 'bg-amber-500',
  orange: 'bg-amber-600',
  green: 'bg-emerald-600',
  teal: 'bg-teal-600',
  red: 'bg-red-600',
  rose: 'bg-rose-600',
  slate: 'bg-slate-400',
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  domain = 'general',
  labelOverride,
  size = 'sm',
  dot = false,
  className = '',
}) => {
  const meta = getStatusMeta(status, domain);
  const toneClass = TONE_CLASSES[meta.tone] || TONE_CLASSES.slate;
  const sizeClass = size === 'md' ? 'px-2.5 py-1 text-xs' : 'px-2 py-0.5 text-[11px]';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-semibold whitespace-nowrap ${toneClass} ${sizeClass} ${className}`}
    >
      {dot && <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${DOT_TONES[meta.tone] || 'bg-slate-400'}`} />}
      <span>{labelOverride || meta.label}</span>
    </span>
  );
};
