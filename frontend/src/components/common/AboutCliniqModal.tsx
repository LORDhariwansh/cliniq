import React from 'react';
import { X, ShieldCheck, Cloud, Monitor, Info } from 'lucide-react';
import { CliniqLogo } from './CliniqLogo';
import { useStatus } from '../../context/StatusContext';
import { useAuth } from '../../context/AuthContext';

interface AboutCliniqModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AboutCliniqModal: React.FC<AboutCliniqModalProps> = ({ isOpen, onClose }) => {
  const { isOnline, isServerReachable, isDbConnected, realtimeStatus, modeLabel } = useStatus();
  const { user } = useAuth();

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-md rounded-3xl border border-[#E8ECF4] shadow-2xl overflow-hidden animate-fadeIn">
        <div className="px-6 py-5 border-b border-[#E8ECF4] flex items-center justify-between bg-[#F7F8FC]">
          <div className="flex items-center gap-3">
            <CliniqLogo size="md" />
            <div>
              <h2 className="text-base font-extrabold text-[#20243A]">CLINIQ – Clinic Management System</h2>
              <p className="text-xs font-semibold text-teal-700">Version 1.0.0 • Cloud Web Platform</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
            aria-label="Close About dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 text-xs text-slate-600">
          <div className="p-3.5 rounded-2xl bg-[#F7F8FC] border border-[#E8ECF4] space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-500 flex items-center gap-1.5">
                <Cloud className="w-3.5 h-3.5 text-blue-600" /> Data Connection
              </span>
              <span className="font-bold text-[#20243A]">{modeLabel}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-500 flex items-center gap-1.5">
                <Monitor className="w-3.5 h-3.5 text-teal-600" /> Network & Realtime
              </span>
              <span className="font-bold text-[#20243A]">
                {isOnline && isServerReachable && isDbConnected
                  ? `Connected (${realtimeStatus})`
                  : 'Disconnected / Waiting'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-500 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Active Session
              </span>
              <span className="font-bold text-[#20243A] truncate max-w-[200px]">
                {user?.full_name || 'Not signed in'}
              </span>
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50/70 border border-blue-100 text-blue-900">
            <Info className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Shared Reception & Doctor workstations synchronize over encrypted TLS connections with strict Role-Based Access Control and private clinic document storage. Internet connectivity is required for shared clinical operations.
            </p>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-[#20243A] text-white font-bold hover:opacity-90 transition-opacity"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
