import React from 'react';
import { Cloud, ShieldCheck, Activity } from 'lucide-react';
import { useStatus } from '../../context/StatusContext';

export const StatusBar: React.FC = () => {
  const { health, isServerReachable, isOnline, realtimeStatus, connectionLabel, modeLabel } = useStatus();

  return (
    <footer className="h-7 bg-white border-t border-[#E8ECF4] px-4 text-[11px] text-slate-500 flex items-center justify-between select-none flex-shrink-0 z-10 font-mono">
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <span
            className={`w-2 h-2 rounded-full ${
              isOnline && isServerReachable ? 'bg-green-500 shadow-xs' : 'bg-rose-500'
            }`}
          />
          <span className="text-[#20243A] font-semibold">{connectionLabel}</span>
        </div>

        <span className="text-slate-300">|</span>

        <div className="flex items-center gap-1.5">
          <Activity className="w-3 h-3 text-blue-600" />
          <span>DB: {health?.database || (isServerReachable ? 'connected' : 'disconnected')}</span>
        </div>

        <span className="text-slate-300">|</span>

        <div className="flex items-center gap-1.5">
          <Cloud className="w-3 h-3 text-teal-600" />
          <span>Sync: {realtimeStatus} ({modeLabel})</span>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
          <span className="text-teal-700 font-semibold">RBAC &amp; Audit Protected</span>
        </div>

        <span className="text-slate-300">|</span>

        <span className="text-slate-400 font-semibold">CLINIQ – Clinic Management System v1.0.0</span>
      </div>
    </footer>
  );
};
