import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Database,
  ShieldCheck,
  Radio,
  Bot,
  ArrowRight,
  Copy,
  RefreshCw,
  KeyRound,
  RotateCcw,
  Layers,
  Terminal,
} from 'lucide-react';
import {
  getActiveWorkspace,
  setActiveWorkspace,
  resetToDefaultWorkspace,
  resolveClinicBySlug,
  isValidSupabaseHttpsUrl,
  isPublishableKeySafe,
  getSupabaseClient,
  hydrateRuntimeSupabaseConfig,
  getFunctionUrl,
} from '../lib/supabase';
import { CliniqLogo } from '../components/common/CliniqLogo';

interface ControlPlaneHealth {
  status: string;
  central_registry_configured: boolean;
  meta_embedded_signup_ready: boolean;
  central_webhook_router_ready: boolean;
}

interface ClinicReadinessReport {
  schema_version: string;
  clinic_name: string;
  clinic_code: string;
  total_tables: number;
  rls_enabled_tables: number;
  rls_ok: boolean;
  storage_bucket_private: boolean;
  storage_policies: number;
  realtime_tables: number;
  cron_scheduled: boolean;
  active_doctors: number;
  provisioned_auth_staff: number;
  whatsapp_configured: boolean;
  whatsapp_enabled: boolean;
  ai_enabled: boolean;
}

const ORDERED_MIGRATIONS = [
  '202612160001_cliniq_core_schema.sql',
  '202612160002_cliniq_rls_and_storage.sql',
  '202612160003_cliniq_atomic_rpcs.sql',
  '202612160004_cliniq_seed_and_realtime.sql',
  '202612160005_cliniq_helpers_and_catalog.sql',
  '202612160006_cliniq_doctor_settings_and_rx_rpc.sql',
  '202612160007_cliniq_lock_secret_columns.sql',
  '202612160008_cliniq_idempotency_and_scheduler.sql',
  '202612160009_cliniq_central_saas_registry.sql',
  '202612160010_cliniq_harden_rpc_execute_grants.sql',
  '202612160011_cliniq_initial_staff_bootstrap.sql',
  '202612160012_cliniq_vault_whatsapp_secrets.sql',
  '202612160013_cliniq_fix_notification_jobs_template_default.sql',
  '202612160014_cliniq_wa_asset_permission_diagnostics.sql',
  '202612160015_cliniq_full_meta_diagnostics.sql',
  '202612170016_cliniq_whatsapp_engine_and_analytics.sql',
  '202612170017_cliniq_whatsapp_atomic_booking_and_dedup.sql',
  '202612180018_cliniq_whatsapp_coexistence_and_dashboard_stats.sql',
  '202612180019_cliniq_fix_whatsapp_contacts_defaults.sql',
];

const EDGE_FUNCTIONS = [
  'whatsapp-webhook',
  'whatsapp-send',
  'reminder-worker',
  'ai-assistant',
  'staff-admin',
];

export const OnboardingWizard: React.FC = () => {
  const currentWs = getActiveWorkspace();

  const [lookupSlug, setLookupSlug] = useState(currentWs.clinicSlug || 'cliniq-pilot');
  const [clinicName, setClinicName] = useState(currentWs.clinicName);
  const [projectUrl, setProjectUrl] = useState(currentWs.supabaseUrl);
  const [publishableKey, setPublishableKey] = useState(currentWs.supabaseAnonKey);

  const [lookupBusy, setLookupBusy] = useState(false);
  const [probeBusy, setProbeBusy] = useState(false);
  const [probeResult, setProbeResult] = useState<{
    status: 'CONNECTED' | 'NEEDS_ATTENTION' | 'ERROR' | 'UNCHECKED';
    message: string;
  }>({ status: 'UNCHECKED', message: 'Run Test Connection to verify live Supabase connectivity.' });

  const [dbReadiness, setDbReadiness] = useState<ClinicReadinessReport | null>(null);
  const [dbReadinessNotice, setDbReadinessNotice] = useState<string | null>(null);
  const [controlPlane, setControlPlane] = useState<ControlPlaneHealth | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json) setControlPlane(json);
      })
      .catch(() => {
        // Local Vite dev without Vercel serverless runtime
      });

    void hydrateRuntimeSupabaseConfig().then(async () => {
      const ws = getActiveWorkspace();
      if (ws.supabaseUrl && !projectUrl) setProjectUrl(ws.supabaseUrl);
      if (ws.supabaseAnonKey && !publishableKey) setPublishableKey(ws.supabaseAnonKey);

      const sbClient = getSupabaseClient();
      if (!sbClient) {
        setDbReadinessNotice('Configure Supabase URL & publishable key above or sign in after binding a workspace.');
        return;
      }
      const { data } = await sbClient.auth.getSession();
      if (!data.session) {
        setDbReadinessNotice('Sign in as clinic staff to run live RLS / storage / cron checks via get_clinic_readiness().');
        return;
      }
      const { data: rpcData, error } = await sbClient.rpc('get_clinic_readiness');
      if (error) {
        setDbReadinessNotice(error.message);
      } else if (rpcData) {
        setDbReadiness(rpcData as ClinicReadinessReport);
      }
    });
  }, []);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    setTimeout(() => setNotice(null), 5000);
  };

  const handleLookupByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupBusy(true);
    try {
      const found = await resolveClinicBySlug(lookupSlug);
      if (!found) {
        showToast('err', `Clinic code "${lookupSlug}" was not found or is suspended.`);
        return;
      }
      setClinicName(found.clinic_name);
      setProjectUrl(found.supabase_project_url);
      setPublishableKey(found.supabase_publishable_key);
      showToast('ok', `Resolved "${found.clinic_name}" (${found.supabase_project_ref}). Test connection before activating.`);
    } catch (err: any) {
      showToast('err', err?.message || 'Unable to query central clinic registry.');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleProbeConnection = async () => {
    setProbeBusy(true);
    try {
      if (!isValidSupabaseHttpsUrl(projectUrl)) {
        setProbeResult({
          status: 'ERROR',
          message: 'Project URL must use https://<project-ref>.supabase.co',
        });
        return;
      }
      if (!isPublishableKeySafe(publishableKey)) {
        setProbeResult({
          status: 'ERROR',
          message: 'Blocked: service_role or sb_secret_ keys cannot be used in browser code.',
        });
        return;
      }

      const cleanUrl = projectUrl.trim().replace(/\/+$/, '');
      const resp = await fetch(`${cleanUrl}/auth/v1/health`, {
        headers: { apikey: publishableKey.trim() },
      });
      if (!resp.ok) {
        setProbeResult({
          status: 'NEEDS_ATTENTION',
          message: `Auth endpoint responded HTTP ${resp.status}. Verify publishable key and project status.`,
        });
        return;
      }
      const restResp = await fetch(`${cleanUrl}/rest/v1/`, {
        headers: { apikey: publishableKey.trim() },
      });
      setProbeResult({
        status: restResp.ok ? 'CONNECTED' : 'NEEDS_ATTENTION',
        message: restResp.ok
          ? 'Supabase Auth & PostgREST APIs responded healthy over HTTPS.'
          : `Auth is reachable, but REST schema check returned HTTP ${restResp.status}.`,
      });
    } catch (err: any) {
      setProbeResult({
        status: 'ERROR',
        message: err?.message || 'Network failure connecting to Supabase project.',
      });
    } finally {
      setProbeBusy(false);
    }
  };

  const handleBindWorkstation = () => {
    try {
      setActiveWorkspace({
        clinicSlug: lookupSlug || 'custom-clinic',
        clinicName: clinicName || 'Connected Clinic',
        supabaseUrl: projectUrl,
        supabaseAnonKey: publishableKey,
      });
    } catch (err: any) {
      showToast('err', err?.message || 'Failed to save clinic workspace.');
    }
  };

  const projectRef = (() => {
    try {
      return new URL(projectUrl.trim()).hostname.split('.')[0] || '<your-project-ref>';
    } catch {
      return '<your-project-ref>';
    }
  })();

  const cliSetupScript = [
    `# 1. Authenticate Supabase CLI (never store token in Git)`,
    `supabase login`,
    `# 2. Link & push idempotent schema migrations (0001 -> 0015)`,
    `supabase link --project-ref ${projectRef}`,
    `supabase db push`,
    `# 3. Deploy all 5 Edge Functions`,
    ...EDGE_FUNCTIONS.map((fn) => `supabase functions deploy ${fn} --project-ref ${projectRef}`),
    `# 4. Configure Edge Function secrets on Supabase Vault / Secrets`,
    `supabase secrets set --project-ref ${projectRef} WHATSAPP_ACCESS_TOKEN=... WHATSAPP_APP_SECRET=... WHATSAPP_VERIFY_TOKEN=... WHATSAPP_PHONE_NUMBER_ID=... GEMINI_API_KEY=... REMINDER_CRON_SECRET=...`,
  ].join('\n');

  const statusPill = (ok: boolean | null, labelOk: string, labelFail: string) => {
    if (ok === true) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <CheckCircle2 className="w-3.5 h-3.5" /> {labelOk}
        </span>
      );
    }
    if (ok === null) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200">
          <AlertTriangle className="w-3.5 h-3.5" /> {labelFail}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
        <XCircle className="w-3.5 h-3.5" /> {labelFail}
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-[#F7F8FC] text-[#20243A] py-8 px-4 sm:px-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="bg-white rounded-3xl border border-[#E8ECF4] p-6 sm:p-8 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <CliniqLogo size="lg" variant="doctor" />
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-[#20243A]">
                CLINIQ SaaS Onboarding &amp; Readiness Wizard
              </h1>
              <p className="text-sm text-slate-600 mt-0.5">
                Bind your workstation to your clinic&apos;s own Supabase project and verify security, database &amp; WhatsApp readiness.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/reception/login"
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5"
            >
              Reception Login <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <Link
              to="/doctor/login"
              className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5"
            >
              Doctor Login <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        {notice && (
          <div
            className={`p-4 rounded-2xl border text-sm font-semibold ${
              notice.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* Active Workstation Banner */}
        <div className="bg-white rounded-2xl border border-[#E8ECF4] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs space-y-0.5">
            <p className="font-bold text-slate-700">
              Current Workstation Target:{' '}
              <span className="text-teal-700">{currentWs.clinicName}</span> ({currentWs.clinicSlug})
            </p>
            <p className="font-mono text-slate-500">{currentWs.supabaseUrl || 'Not Configured'}</p>
          </div>
          {currentWs.isCustomWorkspace && (
            <button
              type="button"
              onClick={resetToDefaultWorkspace}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset to Default Pilot
            </button>
          )}
        </div>

        {/* Step 1: Connect Clinic Supabase Workspace */}
        <section className="bg-white rounded-3xl border border-[#E8ECF4] p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <Building2 className="w-5 h-5 text-blue-600" />
            <h2 className="text-lg font-extrabold">1. Connect Clinic Supabase Workspace (BYOS)</h2>
          </div>

          <form onSubmit={handleLookupByCode} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={lookupSlug}
              onChange={(e) => setLookupSlug(e.target.value)}
              placeholder="Enter clinic code or slug (e.g. cliniq-pilot)"
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] text-sm font-medium"
            />
            <button
              type="submit"
              disabled={lookupBusy}
              className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Layers className="w-4 h-4" />
              {lookupBusy ? 'Looking up...' : 'Resolve Clinic Code'}
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Clinic Display Name</label>
              <input
                type="text"
                value={clinicName}
                onChange={(e) => setClinicName(e.target.value)}
                className="w-full p-2.5 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] font-medium"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Clinic Supabase Project URL (HTTPS)</label>
              <input
                type="url"
                value={projectUrl}
                onChange={(e) => setProjectUrl(e.target.value)}
                placeholder="https://your-project-ref.supabase.co"
                className="w-full p-2.5 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] font-mono"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-bold text-slate-700 mb-1">
                Supabase Publishable / Anon Key (Never enter service_role secrets here)
              </label>
              <input
                type="text"
                value={publishableKey}
                onChange={(e) => setPublishableKey(e.target.value)}
                placeholder="sb_publishable_..."
                className="w-full p-2.5 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="text-xs font-semibold flex items-center gap-2">
              {probeResult.status === 'CONNECTED' && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
              {probeResult.status === 'NEEDS_ATTENTION' && <AlertTriangle className="w-4 h-4 text-amber-600" />}
              {probeResult.status === 'ERROR' && <XCircle className="w-4 h-4 text-rose-600" />}
              <span className="text-slate-700">{probeResult.message}</span>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleProbeConnection}
                disabled={probeBusy}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${probeBusy ? 'animate-spin' : ''}`} />
                Test Connection
              </button>
              <button
                type="button"
                onClick={handleBindWorkstation}
                className="px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Save &amp; Switch Workstation
              </button>
            </div>
          </div>
        </section>

        {/* Step 2: Versioned Idempotent Migrations & Live Clinic Verification */}
        <section className="bg-white rounded-3xl border border-[#E8ECF4] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <Database className="w-5 h-5 text-purple-600" />
              <h2 className="text-lg font-extrabold">2. Clinic Schema, RLS, Storage &amp; Edge Deployment</h2>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(cliSetupScript);
                showToast('ok', 'Idempotent Supabase provisioning commands copied');
              }}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" /> Copy Provisioning CLI Script
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-2xl bg-[#F7F8FC] border border-[#E8ECF4] space-y-2">
              <p className="font-bold text-slate-800">Versioned Idempotent Migrations (0001–0015)</p>
              <ul className="space-y-1 font-mono text-[11px] text-slate-600">
                {ORDERED_MIGRATIONS.map((m) => (
                  <li key={m}>• {m}</li>
                ))}
              </ul>
            </div>

            <div className="p-4 rounded-2xl bg-slate-950 text-slate-200 space-y-2">
              <p className="font-bold text-teal-300 flex items-center gap-1.5">
                <Terminal className="w-4 h-4" /> Clinic Edge Functions &amp; Endpoints
              </p>
              <ul className="space-y-1 font-mono text-[11px] text-slate-300">
                {EDGE_FUNCTIONS.map((fn) => (
                  <li key={fn} className="truncate">
                    • {fn}: {getFunctionUrl(fn)}
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-slate-400 pt-1">
                Required secrets on Supabase project vault: WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN, WHATSAPP_PHONE_NUMBER_ID, GEMINI_API_KEY, REMINDER_CRON_SECRET.
              </p>
            </div>
          </div>
        </section>

        {/* Step 3: Live Production Readiness Checks */}
        <section className="bg-white rounded-3xl border border-[#E8ECF4] p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <ShieldCheck className="w-5 h-5 text-emerald-600" />
            <h2 className="text-lg font-extrabold">3. Live Production Readiness Matrix</h2>
          </div>

          {dbReadinessNotice && !dbReadiness && (
            <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 p-3 rounded-xl">
              {dbReadinessNotice}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div className="p-4 rounded-2xl border border-[#E8ECF4] space-y-2">
              <p className="font-bold text-slate-700 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-teal-600" /> Row Level Security
              </p>
              {statusPill(
                dbReadiness ? dbReadiness.rls_ok : null,
                `${dbReadiness?.rls_enabled_tables}/${dbReadiness?.total_tables} RLS`,
                'Sign in to inspect',
              )}
            </div>

            <div className="p-4 rounded-2xl border border-[#E8ECF4] space-y-2">
              <p className="font-bold text-slate-700 flex items-center gap-1.5">
                <Database className="w-4 h-4 text-blue-600" /> Private Storage &amp; Realtime
              </p>
              {statusPill(
                dbReadiness ? dbReadiness.storage_bucket_private && dbReadiness.realtime_tables >= 5 : null,
                `Private + ${dbReadiness?.realtime_tables} Realtime`,
                'Sign in to inspect',
              )}
            </div>

            <div className="p-4 rounded-2xl border border-[#E8ECF4] space-y-2">
              <p className="font-bold text-slate-700 flex items-center gap-1.5">
                <Radio className="w-4 h-4 text-purple-600" /> Central Webhook Router
              </p>
              {statusPill(
                controlPlane ? controlPlane.central_webhook_router_ready : null,
                'Configured',
                controlPlane ? 'Needs META_APP_SECRET' : 'Host check pending',
              )}
            </div>

            <div className="p-4 rounded-2xl border border-[#E8ECF4] space-y-2">
              <p className="font-bold text-slate-700 flex items-center gap-1.5">
                <Bot className="w-4 h-4 text-amber-600" /> Meta Embedded Signup
              </p>
              {statusPill(
                controlPlane ? controlPlane.meta_embedded_signup_ready : null,
                'Ready',
                'Needs META_APP_ID / CONFIG_ID',
              )}
            </div>

            <div className="p-4 rounded-2xl border border-[#E8ECF4] space-y-2">
              <p className="font-bold text-slate-700">Provisioned Staff Users</p>
              {statusPill(
                dbReadiness ? dbReadiness.provisioned_auth_staff > 0 : null,
                `${dbReadiness?.provisioned_auth_staff ?? 0} Active Staff`,
                'Needs staff provisioning',
              )}
            </div>

            <div className="p-4 rounded-2xl border border-[#E8ECF4] space-y-2">
              <p className="font-bold text-slate-700">15m Reminder Cron Job</p>
              {statusPill(
                dbReadiness ? dbReadiness.cron_scheduled : null,
                'pg_cron Active',
                'Sign in to inspect',
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
