import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  RefreshCw,
  Save,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { Button, StatusBadge } from '../../../components/ui';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms';
import { useToast } from '../../../components/ui/ToastNotification';
import { AIConfigData, MetaDiagnosticResponse } from '../types';

interface WhatsAppIntegrationTabProps {
  config: AIConfigData | null;
  onConfigChange: (next: AIConfigData) => void;
  webhookUrl: string;
  waTokenInput: string;
  onWaTokenInputChange: (val: string) => void;
  waSecretInput: string;
  onWaSecretInputChange: (val: string) => void;
  onSaveConfig: (e: React.FormEvent) => Promise<void>;
  isSavingConfig: boolean;
  onTestConnection: () => Promise<void>;
  isTestingConn: boolean;
  connTestResult: MetaDiagnosticResponse | null;
}

const CHECK_LABELS: Array<{
  key: keyof NonNullable<NonNullable<MetaDiagnosticResponse['whatsapp']>['checks']>;
  title: string;
  hint: string;
}> = [
  { key: 'token_debug', title: 'Check A: Token Validity & App Identity', hint: 'Verifies token type (SYSTEM_USER vs USER) & WA app ownership' },
  { key: 'granted_permissions', title: 'Check B: Granted Scopes', hint: 'whatsapp_business_messaging & whatsapp_business_management' },
  { key: 'phone_lookup', title: 'Check C: Phone Number Lookup', hint: 'Resolves Meta Phone Number ID metadata & display number' },
  { key: 'waba_phone_numbers', title: 'Check D: WABA Phone Binding', hint: 'Confirms Phone Number belongs to configured WABA ID' },
  { key: 'waba_subscribed_apps', title: 'Check E: WABA App Subscription', hint: 'Verifies webhook delivery subscription on WABA' },
  { key: 'messaging_authorization', title: 'Check F: Messaging Authorization', hint: 'Verifies actual asset permissions beyond read-only lookups' },
];

export const WhatsAppIntegrationTab: React.FC<WhatsAppIntegrationTabProps> = ({
  config,
  onConfigChange,
  webhookUrl,
  waTokenInput,
  onWaTokenInputChange,
  waSecretInput,
  onWaSecretInputChange,
  onSaveConfig,
  isSavingConfig,
  onTestConnection,
  isTestingConn,
  connTestResult,
}) => {
  const { notify } = useToast();

  if (!config) return null;

  const waDiag = connTestResult?.whatsapp;
  const waStatus = waDiag?.status || (config.whatsapp_access_token_configured ? 'CONNECTED' : 'NOT_CONFIGURED');

  return (
    <form
      onSubmit={onSaveConfig}
      className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Wifi className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">Meta WhatsApp Business Cloud API</h3>
              <StatusBadge domain="whatsapp" status={waStatus} dot />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Secrets are encrypted inside Supabase Vault on the server and never exposed to the browser.
            </p>
          </div>
        </div>

        <Button
          variant="success"
          size="sm"
          loading={isTestingConn}
          leftIcon={<RefreshCw className="w-4 h-4" />}
          onClick={onTestConnection}
        >
          Test Cloud API Connection
        </Button>
      </div>

      {/* Diagnostic Banner */}
      {waDiag && (
        <div
          className={`p-4 rounded-xl border text-xs space-y-3 ${
            waDiag.status === 'CONNECTED'
              ? 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
              : waDiag.diagnosis_code === 'TEMP_USER_TOKEN'
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-red-50/80 border-red-200 text-red-950'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {waDiag.status === 'CONNECTED' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            )}
            <div className="space-y-1 flex-1">
              <p className="font-bold text-sm">Meta API Status: {waDiag.status}</p>
              {waDiag.message && <p className="font-medium">{waDiag.message}</p>}
              {waDiag.remediation && (
                <p className="text-slate-700 bg-white/80 p-2.5 rounded-lg border border-black/5">
                  <strong>Recommended Action:</strong> {waDiag.remediation}
                </p>
              )}
              {waDiag.error && (
                <div className="text-[11px] font-mono bg-white/80 p-2.5 rounded-lg border border-black/10 space-y-0.5">
                  <p>
                    HTTP {waDiag.error.http_status} • Meta Code: {waDiag.error.code ?? 'n/a'} • Subcode:{' '}
                    {waDiag.error.error_subcode ?? 'n/a'}
                  </p>
                  {waDiag.error.fbtrace_id && <p>fbtrace_id: {waDiag.error.fbtrace_id}</p>}
                  {waDiag.error.error_user_msg && <p>{waDiag.error.error_user_msg}</p>}
                </div>
              )}
            </div>
          </div>

          {waDiag.checks && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-black/10">
              {CHECK_LABELS.map((item) => {
                const chk = waDiag.checks?.[item.key];
                if (!chk) return null;
                return (
                  <div
                    key={item.key}
                    className="bg-white/90 rounded-lg p-2.5 border border-black/5 space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[11px] text-slate-900">{item.title}</span>
                      <StatusBadge
                        domain="general"
                        status={chk.ok ? 'CONNECTED' : 'ERROR'}
                        labelOverride={chk.ok ? 'PASS' : 'FAIL'}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500">{item.hint}</p>
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-[11px] text-slate-700 pt-1">
            Webhook HMAC App Secret:{' '}
            <strong>{waDiag.app_secret_configured ? 'Configured' : 'Not configured'}</strong> • Gemini
            Model: <strong>{connTestResult?.gemini?.model || config.gemini_model}</strong> (API Key:{' '}
            <strong>{connTestResult?.gemini?.api_key_configured ? 'Configured' : 'Not configured'}</strong>)
          </p>
        </div>
      )}

      {/* Webhook Callback URLs */}
      <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-blue-600" />
          <span className="text-xs font-bold text-slate-900">
            Verified Meta Webhook Endpoints
          </span>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <FormField label="Direct Clinic Supabase Edge Webhook (Recommended for Pilot)">
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={webhookUrl}
                className={`${INPUT_CONTROL_CLASS} font-mono text-xs bg-white`}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  navigator.clipboard.writeText(webhookUrl);
                  notify('Webhook URL copied to clipboard.', 'success');
                }}
              >
                <Copy className="w-3.5 h-3.5" />
              </Button>
            </div>
          </FormField>

          <FormField label="Central SaaS Partner Router URL (/api/meta-webhook)">
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={`${typeof window !== 'undefined' ? window.location.origin : ''}/api/meta-webhook`}
                className={`${INPUT_CONTROL_CLASS} font-mono text-xs bg-white`}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  navigator.clipboard.writeText(`${window.location.origin}/api/meta-webhook`);
                  notify('Central Meta router URL copied.', 'success');
                }}
              >
                <Copy className="w-3.5 h-3.5" />
              </Button>
            </div>
          </FormField>
        </div>

        <div className="pt-2 border-t border-blue-200/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700">
          <span>
            <strong>Meta Coexistence Sync Enabled:</strong> Subscribed webhook fields:{' '}
            <code className="px-1.5 py-0.5 rounded bg-white border border-blue-200 font-mono">messages</code>,{' '}
            <code className="px-1.5 py-0.5 rounded bg-white border border-blue-200 font-mono">smb_message_echoes</code>,{' '}
            <code className="px-1.5 py-0.5 rounded bg-white border border-blue-200 font-mono">smb_app_state_sync</code>,{' '}
            <code className="px-1.5 py-0.5 rounded bg-white border border-blue-200 font-mono">history</code>
          </span>
          <span className="font-semibold text-blue-800">Mobile app replies auto-pause AI</span>
        </div>
      </div>

      {/* Meta Credentials Form */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <FormField label="WhatsApp Phone Number ID">
          <input
            type="text"
            value={config.whatsapp_phone_number_id || ''}
            onChange={(e) =>
              onConfigChange({ ...config, whatsapp_phone_number_id: e.target.value })
            }
            className={`${INPUT_CONTROL_CLASS} font-mono`}
          />
        </FormField>

        <FormField label="WhatsApp Business Account ID (WABA)">
          <input
            type="text"
            value={config.whatsapp_business_account_id || ''}
            onChange={(e) =>
              onConfigChange({ ...config, whatsapp_business_account_id: e.target.value })
            }
            className={`${INPUT_CONTROL_CLASS} font-mono`}
          />
        </FormField>

        <FormField label="Webhook Verify Token" className="md:col-span-2">
          <input
            type="text"
            value={config.whatsapp_verify_token || ''}
            onChange={(e) =>
              onConfigChange({ ...config, whatsapp_verify_token: e.target.value })
            }
            className={`${INPUT_CONTROL_CLASS} font-mono`}
          />
        </FormField>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-slate-700">
              Meta Access Token (Write-Only)
            </label>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                config.whatsapp_access_token_configured
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              {config.whatsapp_access_token_configured ? 'Configured' : 'Not configured'}
            </span>
          </div>
          <input
            type="password"
            autoComplete="new-password"
            value={waTokenInput}
            onChange={(e) => onWaTokenInputChange(e.target.value)}
            placeholder={
              config.whatsapp_access_token_configured
                ? '•••••••••••••••• (Configured — leave blank to keep existing)'
                : 'Enter Meta System User Access Token (stored encrypted server-side)'
            }
            className={`${INPUT_CONTROL_CLASS} font-mono`}
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-slate-700">
              Meta App Secret for HMAC Signature (Write-Only)
            </label>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                config.whatsapp_app_secret_configured
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              {config.whatsapp_app_secret_configured ? 'Configured' : 'Not configured'}
            </span>
          </div>
          <input
            type="password"
            autoComplete="new-password"
            value={waSecretInput}
            onChange={(e) => onWaSecretInputChange(e.target.value)}
            placeholder={
              config.whatsapp_app_secret_configured
                ? '•••••••••••••••• (Configured — leave blank to keep existing)'
                : 'Enter Meta App Secret (stored encrypted server-side)'
            }
            className={`${INPUT_CONTROL_CLASS} font-mono`}
          />
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
        <input
          type="checkbox"
          checked={config.whatsapp_enabled}
          onChange={(e) =>
            onConfigChange({ ...config, whatsapp_enabled: e.target.checked })
          }
          className="rounded text-blue-600"
        />
        <span>Enable Outbound WhatsApp Cloud API Delivery</span>
      </label>

      <div className="flex justify-end pt-3 border-t border-slate-100">
        <Button
          type="submit"
          variant="primary"
          loading={isSavingConfig}
          leftIcon={<Save className="w-4 h-4" />}
        >
          {isSavingConfig ? 'Saving & Encrypting...' : 'Save WhatsApp Configuration'}
        </Button>
      </div>
    </form>
  );
};
