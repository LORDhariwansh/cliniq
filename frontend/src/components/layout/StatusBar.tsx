import React from 'react';
import { HardDrive, ShieldCheck, Activity, Terminal } from 'lucide-react';
import { useStatus } from '../../context/StatusContext';

export const StatusBar: React.FC = () => {
  const { health, isServerReachable } = useStatus();

  return (
    <footer className="h-7 bg-white border-t border-[#E8ECF4] px-4 text-[11px] text-slate-500 flex items-center justify-between select-none flex-shrink-0 z-10 font-mono">
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <span
            className={`w-2 h-2 rounded-full ${
              isServerReachable ? 'bg-green-500 shadow-xs' : 'bg-coral-500'
            }`}
          />
          <span className="text-[#20243A] font-semibold">FastAPI: 127.0.0.1:8000</span>
        </div>

        <span className="text-slate-300">|</span>

        <div className="flex items-center gap-1.5">
          <Activity className="w-3 h-3 text-blue-600" />
          <span>PostgreSQL: {health?.database || 'Standby'} (Port 5433)</span>
        </div>

        <span className="text-slate-300">|</span>

        <div className="flex items-center gap-1.5">
          <HardDrive className="w-3 h-3 text-slate-400" />
          <span>Storage: {health?.free_disk_space_gb ? `${health.free_disk_space_gb} GB Free` : 'Checking...'}</span>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
          <span className="text-teal-700 font-semibold">Tamper-Evident Audit Logging Active</span>
        </div>

        <span className="text-slate-300">|</span>

        <span className="text-slate-400 font-semibold">Ponytail CMS v1.0.0 (Offline-First)</span>
      </div>
    </footer>
  );
};
