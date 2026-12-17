import React, { useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCheck,
  Edit3,
  FileText,
  Megaphone,
  Play,
  RefreshCw,
  Save,
  Send,
} from 'lucide-react';
import { Button, EmptyState, Modal, StatusBadge } from '../../../components/ui';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms';
import { AIConfigData, NotificationJobItem, TemplateItem } from '../types';

const TEMPLATE_PRESETS: Record<string, (name: string) => string> = {
  appointment_reminder: (name) =>
    `Hello ${name || 'Patient'}, reminder for your appointment at CLINIQ Clinic today. Reply STOP to opt out.`,
  booking_confirmation: (name) =>
    `Hello ${name || 'Patient'}, your consultation booking at CLINIQ Clinic is confirmed. Please arrive 10 minutes early.`,
  followup_reminder: (name) =>
    `Hello ${name || 'Patient'}, you are due for your follow-up review at CLINIQ Clinic. Reply here to book a slot.`,
  rx_ready: (name) =>
    `Hello ${name || 'Patient'}, your digital prescription from CLINIQ Clinic is ready. Please contact reception for any questions.`,
};

interface WhatsAppTemplatesTabProps {
  config: AIConfigData | null;
  onConfigChange: (next: AIConfigData) => void;
  onSaveConfig: (e: React.FormEvent) => Promise<void>;
  isSavingConfig: boolean;
  templates: TemplateItem[];
  onSaveTemplate: (templateId: string, content: string) => Promise<void>;
  onProcessReminders: () => Promise<void>;
  onSendAnnouncement: (message: string) => Promise<void>;
  notificationJobs: NotificationJobItem[];
  onRefreshJobs: () => Promise<void>;
  onDirectSend: (payload: {
    recipient_phone: string;
    patient_name: string;
    template_name: string;
    message_text: string;
  }) => Promise<void>;
}

export const WhatsAppTemplatesTab: React.FC<WhatsAppTemplatesTabProps> = ({
  config,
  onConfigChange,
  onSaveConfig,
  isSavingConfig,
  templates,
  onSaveTemplate,
  onProcessReminders,
  onSendAnnouncement,
  notificationJobs,
  onRefreshJobs,
  onDirectSend,
}) => {
  const [editingTemplate, setEditingTemplate] = useState<TemplateItem | null>(null);
  const [templateDraft, setTemplateDraft] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);

  const [announcementText, setAnnouncementText] = useState('');
  const [sendingAnnouncement, setSendingAnnouncement] = useState(false);
  const [runningWorker, setRunningWorker] = useState(false);

  // Direct Patient Send form
  const [patientName, setPatientName] = useState('Ananya Sharma');
  const [recipientPhone, setRecipientPhone] = useState('+919820111221');
  const [templateType, setTemplateType] = useState('appointment_reminder');
  const [customMessage, setCustomMessage] = useState(
    TEMPLATE_PRESETS.appointment_reminder('Ananya Sharma'),
  );
  const [sendingDirect, setSendingDirect] = useState(false);

  const handlePresetChange = (next: string) => {
    setTemplateType(next);
    const builder = TEMPLATE_PRESETS[next];
    if (builder) setCustomMessage(builder(patientName));
  };

  const handleDirectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingDirect(true);
    try {
      await onDirectSend({
        recipient_phone: recipientPhone.trim(),
        patient_name: patientName.trim(),
        template_name: templateType || 'direct_message',
        message_text: customMessage.trim(),
      });
    } finally {
      setSendingDirect(false);
    }
  };

  const handleAnnouncementSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!announcementText.trim()) return;
    setSendingAnnouncement(true);
    try {
      await onSendAnnouncement(announcementText.trim());
      setAnnouncementText('');
    } finally {
      setSendingAnnouncement(false);
    }
  };

  const handleSaveTemplateModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTemplate) return;
    setSavingTemplate(true);
    try {
      await onSaveTemplate(editingTemplate.id, templateDraft);
      setEditingTemplate(null);
    } finally {
      setSavingTemplate(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Reminder Rules + Announcement */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {config && (
          <form
            onSubmit={onSaveConfig}
            className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-blue-600" />
                <h3 className="text-base font-bold text-slate-900">Automated Reminders & OTP Rules</h3>
              </div>
              <Button
                size="sm"
                variant="outline"
                loading={runningWorker}
                leftIcon={<Play className="w-3.5 h-3.5" />}
                onClick={async () => {
                  setRunningWorker(true);
                  try {
                    await onProcessReminders();
                  } finally {
                    setRunningWorker(false);
                  }
                }}
              >
                Run Worker Now
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Advance Booking Window (Days)">
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={config.advance_booking_days}
                  onChange={(e) =>
                    onConfigChange({
                      ...config,
                      advance_booking_days: Number(e.target.value) || 30,
                    })
                  }
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Cancellation Cutoff (Hours Before)">
                <input
                  type="number"
                  min={0}
                  max={48}
                  value={config.cancellation_cutoff_hours}
                  onChange={(e) =>
                    onConfigChange({
                      ...config,
                      cancellation_cutoff_hours: Number(e.target.value) || 2,
                    })
                  }
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
              <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.require_otp_for_cancel_reschedule}
                  onChange={(e) =>
                    onConfigChange({
                      ...config,
                      require_otp_for_cancel_reschedule: e.target.checked,
                    })
                  }
                  className="rounded text-blue-600"
                />
                <span>Require OTP for Cancel / Reschedule</span>
              </label>
              <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.reminder_24h_enabled}
                  onChange={(e) =>
                    onConfigChange({ ...config, reminder_24h_enabled: e.target.checked })
                  }
                  className="rounded text-blue-600"
                />
                <span>24-Hour Prior Reminder</span>
              </label>
              <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.reminder_2h_enabled}
                  onChange={(e) =>
                    onConfigChange({ ...config, reminder_2h_enabled: e.target.checked })
                  }
                  className="rounded text-blue-600"
                />
                <span>2-Hour Prior Reminder</span>
              </label>
              <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.followup_reminder_enabled}
                  onChange={(e) =>
                    onConfigChange({ ...config, followup_reminder_enabled: e.target.checked })
                  }
                  className="rounded text-blue-600"
                />
                <span>Automated Follow-Up Reminders</span>
              </label>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button
                type="submit"
                size="sm"
                variant="primary"
                loading={isSavingConfig}
                leftIcon={<Save className="w-3.5 h-3.5" />}
              >
                Save Rules
              </Button>
            </div>
          </form>
        )}

        <form
          onSubmit={handleAnnouncementSubmit}
          className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Megaphone className="w-4 h-4 text-blue-600" />
            <div>
              <h3 className="text-base font-bold text-slate-900">Clinic Broadcast Announcement</h3>
              <p className="text-xs text-slate-500">Sent strictly to opted-in patients; STOP requests respected.</p>
            </div>
          </div>

          <FormField label="Announcement Message">
            <textarea
              rows={4}
              value={announcementText}
              onChange={(e) => setAnnouncementText(e.target.value)}
              placeholder="e.g. Clinic will remain open till 8:30 PM this Saturday for special consultations."
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>

          <div className="flex justify-end">
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              loading={sendingAnnouncement}
              leftIcon={<Megaphone className="w-3.5 h-3.5" />}
            >
              Broadcast to Opted-In Patients
            </Button>
          </div>
        </form>
      </div>

      {/* Direct Patient WhatsApp Dispatch + Activity Outbox Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleDirectSubmit}
          className="lg:col-span-5 bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4"
        >
          <h3 className="text-base font-bold text-slate-900">Send Patient WhatsApp (Direct Dispatch)</h3>
          <FormField label="Patient Name" required>
            <input
              type="text"
              required
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="WhatsApp Phone Number" required>
            <input
              type="tel"
              required
              value={recipientPhone}
              onChange={(e) => setRecipientPhone(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Preset Message">
            <select
              value={templateType}
              onChange={(e) => handlePresetChange(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="appointment_reminder">Today&apos;s Appointment Reminder</option>
              <option value="booking_confirmation">New Booking Confirmation</option>
              <option value="followup_reminder">Clinical Follow-Up Due</option>
              <option value="rx_ready">Digital Prescription Copy Ready</option>
            </select>
          </FormField>
          <FormField label="Message Text" required>
            <textarea
              required
              rows={4}
              value={customMessage}
              onChange={(e) => setCustomMessage(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <Button
            type="submit"
            variant="success"
            className="w-full"
            loading={sendingDirect}
            leftIcon={<Send className="w-4 h-4" />}
          >
            Dispatch WhatsApp Now
          </Button>
        </form>

        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200/80 bg-slate-50/70 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Notification Queue & Activity Log ({notificationJobs.length})
            </h3>
            <Button
              size="sm"
              variant="ghost"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={onRefreshJobs}
            >
              Refresh
            </Button>
          </div>
          <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
            {notificationJobs.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  compact
                  title="No dispatched notifications yet"
                  description="Booking confirmations, 24h/2h reminders, and direct messages appear here."
                />
              </div>
            ) : (
              notificationJobs.map((msg) => {
                const payload = (msg.payload_json || {}) as Record<string, any>;
                const bodyText =
                  msg.rendered_message ||
                  payload.message_text ||
                  payload.body ||
                  msg.last_error ||
                  msg.error_message ||
                  `Template ${msg.template_name || 'direct_message'}`;
                const st = String(msg.status || 'PENDING').toUpperCase();
                return (
                  <div key={msg.id} className="p-4 hover:bg-slate-50/80 transition-colors space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-slate-900">{msg.recipient_phone}</span>
                        <span className="text-xs text-slate-400">• {msg.channel}</span>
                      </div>
                      <StatusBadge domain="whatsapp" status={st} dot />
                    </div>
                    <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-100 whitespace-pre-wrap">
                      {bodyText}
                    </p>
                    {msg.last_error && (
                      <p className="text-[11px] text-red-600 font-semibold flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5" />
                        <span>Error: {msg.last_error}</span>
                      </p>
                    )}
                    <p className="text-[11px] text-slate-400 flex items-center gap-1">
                      <CheckCheck className="w-3 h-3" />
                      <span>
                        {msg.created_at ? new Date(msg.created_at).toLocaleString() : ''} • Template:{' '}
                        {msg.template_name || 'direct_message'}
                      </span>
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Message Templates */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200/80 flex items-center gap-2">
          <FileText className="w-4 h-4 text-blue-600" />
          <div>
            <h3 className="text-base font-bold text-slate-900">WhatsApp System Message Templates</h3>
            <p className="text-xs text-slate-500">
              Used for confirmations, reminders, cancellations, reschedules, and follow-up nudges.
            </p>
          </div>
        </div>
        <div className="divide-y divide-slate-100">
          {templates.map((t) => (
            <div
              key={t.id}
              className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs"
            >
              <div className="space-y-1.5 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm text-slate-900">{t.template_name}</span>
                  <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-bold text-[10px]">
                    {t.template_type}
                  </span>
                </div>
                <p className="text-slate-600 whitespace-pre-wrap bg-slate-50 p-3 rounded-xl border border-slate-100">
                  {t.template_content}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                leftIcon={<Edit3 className="w-3.5 h-3.5" />}
                onClick={() => {
                  setEditingTemplate(t);
                  setTemplateDraft(t.template_content);
                }}
              >
                Edit
              </Button>
            </div>
          ))}
        </div>
      </div>

      {/* Edit Template Modal */}
      <Modal
        isOpen={Boolean(editingTemplate)}
        onClose={() => setEditingTemplate(null)}
        title={`Edit Template: ${editingTemplate?.template_name || ''}`}
        size="md"
      >
        <form onSubmit={handleSaveTemplateModal} className="space-y-4">
          {editingTemplate?.variables && editingTemplate.variables.length > 0 && (
            <p className="text-xs text-slate-500">
              Available placeholders:{' '}
              <span className="font-mono text-slate-700">
                {editingTemplate.variables.map((v) => `{{${v}}}`).join(', ')}
              </span>
            </p>
          )}
          <FormField label="Template Body" required>
            <textarea
              rows={6}
              required
              value={templateDraft}
              onChange={(e) => setTemplateDraft(e.target.value)}
              className={`${INPUT_CONTROL_CLASS} font-mono text-xs`}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditingTemplate(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={savingTemplate}>
              Save Template
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
