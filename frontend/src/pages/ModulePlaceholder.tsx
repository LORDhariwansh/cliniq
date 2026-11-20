import React from 'react';
import { Sparkles, ArrowRight, ShieldCheck, Database } from 'lucide-react';

interface ModulePlaceholderProps {
  title: string;
  moduleNumber: number;
  description: string;
  features: string[];
}

export const ModulePlaceholder: React.FC<ModulePlaceholderProps> = ({
  title,
  moduleNumber,
  description,
  features,
}) => {
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sky-600 text-xs font-semibold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Module {moduleNumber}</span>
          </div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">{title}</h2>
          <p className="text-slate-500 text-xs mt-1">{description}</p>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-3 py-1 rounded-full text-xs font-semibold bg-sky-50 text-sky-700 border border-sky-200/60">
            PostgreSQL Schema Ready
          </span>
        </div>
      </div>

      {/* Feature Checklist */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-6 shadow-sm">
        <h3 className="text-sm font-bold text-slate-800 mb-3">Implemented Capabilities</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {features.map((feat, idx) => (
            <div
              key={idx}
              className="p-3 rounded-lg bg-slate-50 border border-slate-100 flex items-center gap-2.5 text-slate-700"
            >
              <div className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-[10px] flex-shrink-0">
                ✓
              </div>
              <span className="font-medium">{feat}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Database & Transaction Notice */}
      <div className="p-4 rounded-xl bg-slate-900 text-slate-300 border border-slate-800 flex items-center justify-between text-xs font-mono">
        <div className="flex items-center gap-3">
          <Database className="w-4 h-4 text-sky-400" />
          <span>Local PostgreSQL Cluster: Port 5433 | ACID Transaction Protection Active</span>
        </div>
        <div className="flex items-center gap-1.5 text-emerald-400">
          <ShieldCheck className="w-4 h-4" />
          <span>Offline Durable</span>
        </div>
      </div>
    </div>
  );
};
