import React from 'react';
import { HardDrive, ShieldCheck, Activity } from 'lucide-react';
import { useStatus } from '../../context/StatusContext';

export const StatusBar: React.FC = () => {
  const { health, isOnline, isServerReachable } = useStatus();

  return (
    <footer className="h-7 bg-slate-900 border-t border-slate-800 px-4 text-[11px] text-slate-400 flex items-center justify-between select-none flex-shrink-0 z-10 font-mono">
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <span
            className={`w-2 h-2 rounded-full ${
              isServerReachable ? 'bg-emerald-500 shadow-sm shadow-emerald-500/50' : 'bg-rose-500'
            }`}
          />
          <span className="text-slate-300">FastAPI: 127.0.0.1:8000</span>
        </div>

        <span className="text-slate-700">|</span>

        <div className="flex items-center gap-1.5">
          <Activity className="w-3 h-3 text-sky-400" />
          <span>PostgreSQL: {health?.database || 'Standby'} (Port 5433)</span>
        </div>

        <span className="text-slate-700">|</span>

        <div className="flex items-center gap-1.5">
          <HardDrive className="w-3 h-3 text-slate-400" />
          <span>Drive: {health?.free_disk_space_gb ? `${health.free_disk_space_gb} GB Free` : 'Checking...'}</span>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="w-3 h-3 text-emerald-400" />
          <span>Tamper-Evident Audit Logging Active</span>
        </div>

        <span className="text-slate-700">|</span>

        <span className="text-slate-400">Ponytail CMS v1.0.0</span>
      </div>
    </footer>
  );
};
