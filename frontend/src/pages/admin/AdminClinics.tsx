import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Layers,
  Building2,
  ArrowRight,
  AlertTriangle
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { ClinicInstallation } from '../../types';

export const AdminClinicsPage: React.FC = () => {
  const [installations, setInstallations] = useState<ClinicInstallation[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const fetchClinics = async () => {
      try {
        setIsLoading(true);
        setErrorMsg(null);
        const res = await apiRequest<ClinicInstallation[]>('/admin/clinics');
        setInstallations(res || []);
      } catch (err: any) {
        setInstallations([]);
        setErrorMsg(err?.message || 'Unable to fetch registered clinics from central SaaS registry.');
      } finally {
        setIsLoading(false);
      }
    };

    fetchClinics();
  }, []);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="bg-slate-900 p-6 sm:p-8 rounded-3xl border border-slate-800 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-950/80 border border-blue-700/50 text-blue-300 text-xs font-bold mb-3">
            <Layers className="w-3.5 h-3.5 text-blue-400" />
            <span>Central Multi-Clinic Registry</span>
          </div>
          <h1 className="text-3xl font-extrabold text-white tracking-tight">Registered Clinics</h1>
          <p className="text-sm font-medium text-slate-400 mt-1">
            Isolated tenant Supabase projects, schema versions, and WhatsApp Cloud connections. Zero patient PHI stored centrally.
          </p>
        </div>
        <Link
          to="/onboarding"
          className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold inline-flex items-center gap-2 w-max"
        >
          <span>Onboard / Switch Clinic</span>
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-950/60 border border-rose-800 text-rose-200 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!isLoading && installations.length === 0 && !errorMsg && (
        <div className="p-8 rounded-3xl bg-slate-900 border border-slate-800 text-center text-slate-400 text-sm">
          No registered clinic tenants found yet. Use the Onboarding Wizard to register your first clinic Supabase project.
        </div>
      )}

      <div className="space-y-4">
        {installations.map((inst) => (
          <div
            key={inst.id}
            className="bg-slate-900 p-6 rounded-3xl border border-slate-800 shadow-xl space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white font-extrabold shadow-md">
                  <Building2 className="w-6 h-6 text-white" />
                </div>
                <div>
                  <div className="flex items-center gap-3">
                    <h2 className="text-xl font-bold text-white">{inst.clinic_name}</h2>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-950 text-emerald-400 border border-emerald-800">
                      {inst.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 font-mono mt-0.5">
                    Installation ID: {inst.installation_id} • Host: {inst.machine_name}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 text-slate-300 border border-slate-700">
                  Licence: {inst.license_type}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-4 rounded-2xl bg-slate-950 border border-slate-800/80 text-xs">
              <div>
                <p className="text-slate-500 font-semibold">OS Environment</p>
                <p className="font-bold text-slate-200 mt-0.5">{inst.os_version}</p>
              </div>
              <div>
                <p className="text-slate-500 font-semibold">Database Engine</p>
                <p className="font-bold text-emerald-400 mt-0.5">{inst.database_engine}</p>
              </div>
              <div>
                <p className="text-slate-500 font-semibold">App Version</p>
                <p className="font-bold text-indigo-300 mt-0.5">v{inst.app_version}</p>
              </div>
              <div>
                <p className="text-slate-500 font-semibold">Heartbeat Status</p>
                <p className="font-bold text-emerald-400 mt-0.5">Active (Healthy)</p>
              </div>
            </div>

            {inst.notes && (
              <p className="text-xs text-slate-400 italic bg-slate-950/50 p-3 rounded-xl border border-slate-800/50">
                "{inst.notes}"
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
