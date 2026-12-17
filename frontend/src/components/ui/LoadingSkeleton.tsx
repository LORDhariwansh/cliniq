import React from 'react';

export interface LoadingSkeletonProps {
  rows?: number;
  variant?: 'table' | 'cards' | 'page';
}

export const LoadingSkeleton: React.FC<LoadingSkeletonProps> = ({
  rows = 5,
  variant = 'table',
}) => {
  if (variant === 'cards') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
        {Array.from({ length: Math.min(rows, 8) }).map((_, i) => (
          <div key={i} className="bg-white p-5 rounded-2xl border border-slate-200/80 space-y-3">
            <div className="h-3 w-24 bg-slate-200 rounded" />
            <div className="h-7 w-16 bg-slate-200 rounded" />
            <div className="h-2.5 w-32 bg-slate-100 rounded" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'page') {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="h-24 bg-white rounded-2xl border border-slate-200/80" />
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-white rounded-2xl border border-slate-200/80" />
          ))}
        </div>
        <div className="h-64 bg-white rounded-2xl border border-slate-200/80" />
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 last:border-none">
          <div className="flex items-center gap-3 flex-1">
            <div className="w-9 h-9 rounded-xl bg-slate-200 flex-shrink-0" />
            <div className="space-y-1.5 flex-1 max-w-xs">
              <div className="h-3.5 w-36 bg-slate-200 rounded" />
              <div className="h-2.5 w-24 bg-slate-100 rounded" />
            </div>
          </div>
          <div className="h-5 w-20 bg-slate-200 rounded-full" />
        </div>
      ))}
    </div>
  );
};
