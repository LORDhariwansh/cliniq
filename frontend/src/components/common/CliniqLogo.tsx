import React from 'react';

interface CliniqLogoProps {
  size?: 'sm' | 'md' | 'lg';
  variant?: 'default' | 'reception' | 'doctor' | 'admin';
  showWordmark?: boolean;
  subtitle?: string;
}

export const CliniqLogo: React.FC<CliniqLogoProps> = ({
  size = 'md',
  variant = 'default',
  showWordmark = false,
  subtitle,
}) => {
  const sizeClass =
    size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-12 h-12 rounded-2xl' : 'w-10 h-10 rounded-xl';
  const svgClass = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-7 h-7' : 'w-5 h-5';

  const gradientClass =
    variant === 'reception'
      ? 'from-[#4776E6] to-[#0F9D91] shadow-blue-500/20'
      : variant === 'doctor'
      ? 'from-[#0F9D91] to-[#8B5CF6] shadow-teal-500/20'
      : variant === 'admin'
      ? 'from-indigo-500 to-purple-600 shadow-indigo-500/20'
      : 'from-[#0F9D91] via-[#4776E6] to-[#8B5CF6] shadow-teal-500/20';

  return (
    <div className="flex items-center gap-3">
      <div
        className={`${sizeClass} bg-gradient-to-br ${gradientClass} flex items-center justify-center text-white shadow-md flex-shrink-0`}
      >
        <svg viewBox="0 0 36 36" fill="none" className={svgClass} aria-hidden="true">
          <circle cx="17" cy="17" r="10.5" stroke="white" strokeWidth="3.6" />
          <path d="M17 12.2v9.6M12.2 17h9.6" stroke="white" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M23.5 23.5L29.5 29.5" stroke="white" strokeWidth="3.8" strokeLinecap="round" />
        </svg>
      </div>
      {showWordmark && (
        <div className="overflow-hidden">
          <h1 className="text-base font-extrabold tracking-tight leading-tight">CLINIQ</h1>
          {subtitle && <p className="text-[11px] font-semibold uppercase tracking-wider opacity-80">{subtitle}</p>}
        </div>
      )}
    </div>
  );
};
