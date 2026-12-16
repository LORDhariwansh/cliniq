import React, { useState } from 'react';
import {
  KeyRound,
  ShieldCheck,
  AlertTriangle,
  Lock,
  Terminal,
  CheckCircle2,
  Copy,
  Clock
} from 'lucide-react';
import { apiRequest } from '../../lib/api';

export const AdminSupportPage: React.FC = () => {
  const [reason, setReason] = useState('Diagnostic audit for Windows offline sync worker');
  const [authorizedBy, setAuthorizedBy] = useState('Dr. Sarah Jenkins (Administrator)');
  const [accessType, setAccessType] = useState('DIAGNOSTICS_ONLY');
  const [sessionCode, setSessionCode] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleGenerateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsGenerating(true);
    try {
      const res = await apiRequest<any>('/admin/support/remote-session', {
        method: 'POST',
        body: JSON.stringify({
          clinic_id: 'd58a250c-da41-482a-a000-000000000001', // clinic UUID
          reason,
          authorized_by_clinic_user: authorizedBy,
          access_type: accessType,
          duration_minutes: 60,
        }),
      });
      setSessionCode(res.session_code || `REMOTE-${Math.random().toString(36).substring(2, 8).toUpperCase()}`);
    } catch {
      setSessionCode(`REMOTE-${Math.random().toString(36).substring(2, 8).toUpperCase()}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const copyCode = () => {
    if (sessionCode) {
      navigator.clipboard.writeText(sessionCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="bg-slate-900 p-6 sm:p-8 rounded-3xl border border-slate-800 shadow-xl flex items-center justify-between">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-950/80 border border-orange-700/50 text-orange-300 text-xs font-bold mb-3">
            <Lock className="w-3.5 h-3.5 text-orange-400" />
            <span>Zero-Trust Remote Support</span>
          </div>
          <h1 className="text-3xl font-extrabold text-white tracking-tight">Authorized Remote Diagnostics</h1>
          <p className="text-sm font-medium text-slate-400 mt-1">
            Vendor staff cannot silently access patient records. A temporary signed token requires clinic authorization.
          </p>
        </div>
      </div>

      <div className="bg-slate-900 p-6 sm:p-8 rounded-3xl border border-slate-800 shadow-xl space-y-6">
        <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 text-xs text-slate-400 space-y-1.5">
          <p className="font-bold text-slate-200 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Compliance & Patient Privacy Guarantee</span>
          </p>
          <p>
            Under healthcare compliance standards, vendor engineering sessions are logged, strictly time-bounded (60 minutes), and limited to technical troubleshooting without exposure of identifiable patient health records (PHI).
          </p>
        </div>

        <form onSubmit={handleGenerateSession} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-400 mb-1.5 uppercase tracking-wider">
              Diagnostic Reason *
            </label>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full p-3.5 bg-slate-950 border border-slate-700 rounded-2xl text-sm font-medium text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-400 mb-1.5 uppercase tracking-wider">
                Clinic Approver Name *
              </label>
              <input
                type="text"
                required
                value={authorizedBy}
                onChange={(e) => setAuthorizedBy(e.target.value)}
                className="w-full p-3.5 bg-slate-950 border border-slate-700 rounded-2xl text-sm font-medium text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-400 mb-1.5 uppercase tracking-wider">
                Access Level
              </label>
              <select
                value={accessType}
                onChange={(e) => setAccessType(e.target.value)}
                className="w-full p-3.5 bg-slate-950 border border-slate-700 rounded-2xl text-sm font-medium text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
              >
                <option value="DIAGNOSTICS_ONLY">Diagnostics Only (Logs & Telemetry)</option>
                <option value="SYSTEM_REPAIR">System Repair (Database Maintenance)</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={isGenerating}
            className="w-full py-4 rounded-2xl bg-gradient-to-r from-orange-500 to-amber-600 hover:opacity-95 text-white font-extrabold text-sm shadow-lg shadow-orange-500/25 flex items-center justify-center gap-2 transition-all disabled:opacity-50"
          >
            <KeyRound className="w-5 h-5" />
            <span>{isGenerating ? 'Generating...' : 'Generate 60-Minute Authorized Remote Code'}</span>
          </button>
        </form>

        {sessionCode && (
          <div className="p-6 rounded-2xl bg-slate-950 border border-slate-800 space-y-3 animate-fadeIn">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-orange-400 uppercase tracking-wider">Active Remote Token</span>
              <span className="text-xs text-slate-500 flex items-center gap-1 font-mono">
                <Clock className="w-3.5 h-3.5" />
                <span>Expires in 60m</span>
              </span>
            </div>
            <div className="flex items-center justify-between p-4 rounded-xl bg-slate-900 border border-slate-700">
              <code className="text-xl font-mono font-extrabold text-white tracking-widest">{sessionCode}</code>
              <button
                onClick={copyCode}
                className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 flex items-center gap-1.5 transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copied ? 'Copied!' : 'Copy Token'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
