import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { validateGstin } from '../../../lib/gstCalculator';
import { Bell, Bot, Building2, CalendarClock, Clock, Lock, Receipt, Save, User } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { apiRequest } from '../../../lib/api';
import { ClinicInfo, ClinicSettings } from '../../../types';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { PageHeader } from '../../../components/shared/PageHeader';
import { Button } from '../../../components/ui/Button';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { Tabs } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/ToastNotification';
import { AutomationCentrePanel } from '../../automation/AutomationCentrePanel';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const ReceptionSettingsPage: React.FC = () => {
  const { user, hasRole } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useToast();
  const isAdmin = hasRole('ADMIN');

  const initialTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'clinic' | 'profile' | 'notifications' | 'hours' | 'appointments' | 'automation'>(
    initialTab === 'automation' || initialTab === 'notifications' || initialTab === 'hours' || initialTab === 'appointments' || initialTab === 'profile'
      ? initialTab
      : 'clinic',
  );
  const [clinic, setClinic] = useState<ClinicInfo | null>(null);
  const [settings, setSettings] = useState<ClinicSettings | null>(null);
  const [waConfig, setWaConfig] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [profileForm, setProfileForm] = useState({
    full_name: user?.full_name || '',
    phone: (user as any)?.phone || '',
  });

  const loadSettings = async () => {
    setLoading(true);
    setError(null);
    try {
      const [clinicData, waData] = await Promise.all([
        apiRequest<ClinicInfo>('/clinic'),
        apiRequest<any>('/whatsapp-ai/config').catch(() => null),
      ]);
      setClinic(clinicData);
      setSettings(clinicData.settings || null);
      setWaConfig(waData);
    } catch (err: any) {
      setError(err?.message || 'Unable to load reception settings');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSettings();
  }, []);

  const saveClinic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clinic || !isAdmin) return;
    if (!validateGstin(clinic.tax_id)) {
      notify('Invalid GSTIN format (expected 15 alphanumeric characters like 27ABCDE1234F1Z5).', 'warning');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/clinic', {
        method: 'PUT',
        body: JSON.stringify({
          name: clinic.name,
          phone: clinic.phone,
          email: clinic.email,
          address: clinic.address,
          city: clinic.city,
          state: clinic.state,
          postal_code: clinic.postal_code,
          tax_id: clinic.tax_id ? clinic.tax_id.trim().toUpperCase() : null,
        }),
      });
      notify('Clinic profile & GSTIN saved', 'success');
    } catch (err: any) {
      notify(err?.message || 'Admin privileges required to save clinic profile', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/auth/me', {
        method: 'PUT',
        body: JSON.stringify(profileForm),
      });
      notify('Reception profile updated', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to update reception profile', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveClinicSettings = async (successMsg: string) => {
    if (!settings || !isAdmin) return;
    setSaving(true);
    try {
      await apiRequest('/clinic/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      notify(successMsg, 'success');
    } catch (err: any) {
      notify(err?.message || 'Admin access required to update clinic settings', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveNotificationPrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waConfig || !isAdmin) return;
    setSaving(true);
    try {
      await apiRequest('/whatsapp-ai/config', {
        method: 'PUT',
        body: JSON.stringify({
          reminder_24h_enabled: waConfig.reminder_24h_enabled,
          reminder_2h_enabled: waConfig.reminder_2h_enabled,
          followup_reminder_enabled: waConfig.followup_reminder_enabled,
          advance_booking_days: waConfig.advance_booking_days,
          cancellation_cutoff_hours: waConfig.cancellation_cutoff_hours,
        }),
      });
      notify('Notification preferences saved', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to save notification preferences', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto">
        <LoadingSkeleton variant="page" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-5xl mx-auto">
        <ErrorState message={error} onRetry={loadSettings} />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Reception', to: '/reception/dashboard' }, { label: 'Settings' }]}
        title="Reception Settings"
        description="Manage clinic contact details, your front-desk profile, automated notification preferences, working hours, and booking defaults."
      />

      {!isAdmin && (
        <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 flex items-center gap-2.5 text-xs font-medium text-blue-900">
          <Lock className="w-4 h-4 text-blue-600 flex-shrink-0" />
          <span>Clinic-wide configuration fields are read-only for Reception accounts. You can update your personal Reception Profile directly.</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-4 pt-3 bg-slate-50/70">
          <Tabs
            variant="underline"
            activeId={activeTab}
            onChange={(next) => {
              setActiveTab(next);
              setSearchParams(next === 'clinic' ? {} : { tab: next });
            }}
            items={[
              { id: 'clinic', label: 'Clinic Profile', icon: <Building2 className="w-3.5 h-3.5" /> },
              { id: 'profile', label: 'Reception Profile', icon: <User className="w-3.5 h-3.5" /> },
              { id: 'notifications', label: 'Notifications', icon: <Bell className="w-3.5 h-3.5" /> },
              { id: 'hours', label: 'Working Hours', icon: <Clock className="w-3.5 h-3.5" /> },
              { id: 'appointments', label: 'Appointment Settings', icon: <CalendarClock className="w-3.5 h-3.5" /> },
              { id: 'automation', label: 'Automation Centre', icon: <Bot className="w-3.5 h-3.5" /> },
            ]}
          />
        </div>

        <div className="p-6">
          {activeTab === 'automation' && <AutomationCentrePanel isAdmin={isAdmin} />}

          {activeTab === 'clinic' && clinic && (
            <div className="space-y-8">
              <form onSubmit={saveClinic} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField label="Clinic Name">
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={clinic.name || ''}
                      onChange={(e) => setClinic({ ...clinic, name: e.target.value })}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="Desk Phone">
                    <input
                      type="tel"
                      disabled={!isAdmin}
                      value={clinic.phone || ''}
                      onChange={(e) => setClinic({ ...clinic, phone: e.target.value })}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="Clinic Email">
                    <input
                      type="email"
                      disabled={!isAdmin}
                      value={clinic.email || ''}
                      onChange={(e) => setClinic({ ...clinic, email: e.target.value })}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="Clinic GSTIN (15-Char India)">
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={clinic.tax_id || ''}
                      onChange={(e) => setClinic({ ...clinic, tax_id: e.target.value.toUpperCase() })}
                      placeholder="27ABCDE1234F1Z5"
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="City">
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={clinic.city || ''}
                      onChange={(e) => setClinic({ ...clinic, city: e.target.value })}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="State / Place of Supply">
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={clinic.state || ''}
                      onChange={(e) => setClinic({ ...clinic, state: e.target.value })}
                      placeholder="e.g. Maharashtra"
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                </div>
                <FormField label="Address">
                  <input
                    type="text"
                    disabled={!isAdmin}
                    value={clinic.address || ''}
                    onChange={(e) => setClinic({ ...clinic, address: e.target.value })}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                {isAdmin && (
                  <div className="flex justify-end">
                    <Button type="submit" loading={saving} leftIcon={<Save className="w-4 h-4" />}>
                      Save Clinic Profile &amp; GSTIN
                    </Button>
                  </div>
                )}
              </form>

              {settings && (
                <div className="pt-6 border-t border-slate-200 space-y-4">
                  <div className="flex items-center gap-2">
                    <Receipt className="w-4 h-4 text-blue-600" />
                    <h3 className="text-sm font-bold text-slate-900">GST &amp; Tax Invoicing Defaults</h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                    <FormField label="Default GST Rate (%)">
                      <select
                        disabled={!isAdmin}
                        value={String(settings.default_tax_rate ?? 0)}
                        onChange={(e) => setSettings({ ...settings, default_tax_rate: Number(e.target.value) })}
                        className={INPUT_CONTROL_CLASS}
                      >
                        {['0', '5', '12', '18', '28'].map((r) => (
                          <option key={r} value={r}>{r}% GST</option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="Default Supply Mode">
                      <select
                        disabled={!isAdmin}
                        value={(settings as any).gst_mode || 'INTRA_STATE'}
                        onChange={(e) => setSettings({ ...(settings as any), gst_mode: e.target.value })}
                        className={INPUT_CONTROL_CLASS}
                      >
                        <option value="INTRA_STATE">Intra-State (CGST + SGST)</option>
                        <option value="INTER_STATE">Inter-State (IGST)</option>
                      </select>
                    </FormField>
                    <FormField label="Default SAC Code">
                      <input
                        type="text"
                        disabled={!isAdmin}
                        value={(settings as any).default_sac_code || '999312'}
                        onChange={(e) => setSettings({ ...(settings as any), default_sac_code: e.target.value })}
                        className={INPUT_CONTROL_CLASS}
                      />
                    </FormField>
                    <FormField label="Invoice Prefix">
                      <input
                        type="text"
                        disabled={!isAdmin}
                        value={settings.invoice_prefix || 'INV'}
                        onChange={(e) => setSettings({ ...settings, invoice_prefix: e.target.value })}
                        className={INPUT_CONTROL_CLASS}
                      />
                    </FormField>
                  </div>
                  {isAdmin && (
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="outline"
                        loading={saving}
                        onClick={() => saveClinicSettings('GST & invoicing defaults saved')}
                        leftIcon={<Save className="w-4 h-4" />}
                      >
                        Save Tax &amp; GST Defaults
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'profile' && (
            <form onSubmit={saveProfile} className="space-y-4 max-w-lg">
              <FormField label="Full Name" required>
                <input
                  type="text"
                  required
                  value={profileForm.full_name}
                  onChange={(e) => setProfileForm((p) => ({ ...p, full_name: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Contact Phone">
                <input
                  type="tel"
                  value={profileForm.phone}
                  onChange={(e) => setProfileForm((p) => ({ ...p, phone: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <Button type="submit" loading={saving} leftIcon={<Save className="w-4 h-4" />}>
                Update My Profile
              </Button>
            </form>
          )}

          {activeTab === 'notifications' && (
            <form onSubmit={saveNotificationPrefs} className="space-y-4 max-w-xl">
              {!waConfig ? (
                <p className="text-xs text-slate-500">WhatsApp notification preferences have not been initialized yet.</p>
              ) : (
                <>
                  {[
                    { key: 'reminder_24h_enabled', label: 'Send 24-hour WhatsApp appointment reminders' },
                    { key: 'reminder_2h_enabled', label: 'Send 2-hour same-day WhatsApp reminders' },
                    { key: 'followup_reminder_enabled', label: 'Enable automated follow-up recall reminders' },
                  ].map((item) => (
                    <label key={item.key} className="flex items-center gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 text-sm font-medium text-slate-800">
                      <input
                        type="checkbox"
                        disabled={!isAdmin}
                        checked={Boolean(waConfig[item.key])}
                        onChange={(e) => setWaConfig({ ...waConfig, [item.key]: e.target.checked })}
                        className="w-4 h-4 rounded border-slate-300 text-blue-600"
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                  {isAdmin && (
                    <div className="flex justify-end">
                      <Button type="submit" loading={saving} leftIcon={<Save className="w-4 h-4" />}>
                        Save Notification Preferences
                      </Button>
                    </div>
                  )}
                </>
              )}
            </form>
          )}

          {activeTab === 'hours' && settings && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {WEEKDAYS.map((day) => {
                  const slot = settings.working_hours?.[day] || { start: '10:00', end: '19:00' };
                  const isClosed = (settings.weekly_holidays || []).includes(day);
                  return (
                    <div key={day} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-slate-900">{day}</p>
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 mt-1">
                          <input
                            type="checkbox"
                            disabled={!isAdmin}
                            checked={isClosed}
                            onChange={(e) => {
                              const current = settings.weekly_holidays || [];
                              const next = e.target.checked ? [...current, day] : current.filter((d) => d !== day);
                              setSettings({ ...settings, weekly_holidays: next });
                            }}
                          />
                          Weekly holiday
                        </label>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs">
                        <input
                          type="time"
                          disabled={!isAdmin || isClosed}
                          value={slot.start}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              working_hours: { ...(settings.working_hours || {}), [day]: { ...slot, start: e.target.value } },
                            })
                          }
                          className="px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                        />
                        <span>–</span>
                        <input
                          type="time"
                          disabled={!isAdmin || isClosed}
                          value={slot.end}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              working_hours: { ...(settings.working_hours || {}), [day]: { ...slot, end: e.target.value } },
                            })
                          }
                          className="px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              {isAdmin && (
                <div className="flex justify-end">
                  <Button loading={saving} onClick={() => saveClinicSettings('Working hours saved')} leftIcon={<Save className="w-4 h-4" />}>
                    Save Working Hours
                  </Button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'appointments' && settings && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="Default Consultation Slot (Minutes)">
                  <input
                    type="number"
                    min={5}
                    max={120}
                    disabled={!isAdmin}
                    value={settings.default_appointment_duration ?? 15}
                    onChange={(e) =>
                      setSettings({ ...settings, default_appointment_duration: Number(e.target.value) })
                    }
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Standard Consultation Fee">
                  <input
                    type="number"
                    min={0}
                    disabled={!isAdmin}
                    value={settings.default_consultation_fee ?? 600}
                    onChange={(e) =>
                      setSettings({ ...settings, default_consultation_fee: Number(e.target.value) })
                    }
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Standard Follow-up Fee">
                  <input
                    type="number"
                    min={0}
                    disabled={!isAdmin}
                    value={settings.default_follow_up_fee ?? 300}
                    onChange={(e) =>
                      setSettings({ ...settings, default_follow_up_fee: Number(e.target.value) })
                    }
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Advance Booking Window (Days)">
                  <input
                    type="number"
                    min={1}
                    max={180}
                    disabled={!isAdmin || !waConfig}
                    value={waConfig?.advance_booking_days ?? 30}
                    onChange={(e) => waConfig && setWaConfig({ ...waConfig, advance_booking_days: Number(e.target.value) })}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
              </div>
              {isAdmin && (
                <div className="flex justify-end">
                  <Button loading={saving} onClick={() => saveClinicSettings('Appointment settings saved')} leftIcon={<Save className="w-4 h-4" />}>
                    Save Appointment Settings
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
