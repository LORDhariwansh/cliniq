import React from 'react';

export interface FilterPanelProps {
  children: React.ReactNode;
  rightSlot?: React.ReactNode;
  className?: string;
}

export const FilterPanel: React.FC<FilterPanelProps> = ({
  children,
  rightSlot,
  className = '',
}) => {
  return (
    <div
      className={`bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">{children}</div>
      {rightSlot && <div className="flex items-center gap-2 flex-shrink-0">{rightSlot}</div>}
    </div>
  );
};
