import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BarChart3,
  Bot,
  CalendarCheck2,
  FileText,
  Inbox,
  RefreshCw,
  Wifi,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { getFunctionUrl } from '../../lib/supabase';
import { PageHeader, StatCard } from '../../components/shared';
import {
  Button,
  ErrorState,
  LoadingSkeleton,
  StatusBadge,
  Tabs,
  TabItem,
  useToast,
} from '../../components/ui';
import { useDebounce } from '../../hooks/useDebounce';
import {
  AIConfigData,
  ClinicSettingsData,
  ConversationItem,
  DoctorSummaryItem,
  FAQItem,
  MessageItem,
  MetaDiagnosticResponse,
  NotificationJobItem,
  OverviewData,
  TemplateItem,
  WhatsAppAnalyticsData,
  WhatsAppAppointmentsData,
  WhatsAppTabId,
} from './types';
import { WhatsAppInboxTab } from './inbox/WhatsAppInboxTab';
import { WhatsAppAssistantTab } from './assistant/WhatsAppAssistantTab';
import { WhatsAppAppointmentsTab } from './appointments/WhatsAppAppointmentsTab';
import { WhatsAppTemplatesTab } from './templates/WhatsAppTemplatesTab';
import { WhatsAppIntegrationTab } from './integration/WhatsAppIntegrationTab';
import { WhatsAppAnalyticsTab } from './analytics/WhatsAppAnalyticsTab';

const VALID_TABS: WhatsAppTabId[] = [
  'inbox',
  'assistant',
  'appointments',
  'templates',
  'integration',
  'analytics',
];

export const WhatsAppOperationsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useToast();

  const initialTab = searchParams.get('tab') as WhatsAppTabId | null;
  const [activeTab, setActiveTab] = useState<WhatsAppTabId>(
    initialTab && VALID_TABS.includes(initialTab) ? initialTab : 'inbox',
  );

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [analytics, setAnalytics] = useState<WhatsAppAnalyticsData | null>(null);
  const [appointmentsData, setAppointmentsData] = useState<WhatsAppAppointmentsData | null>(null);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [staffList, setStaffList] = useState<Array<{ id: string; full_name: string }>>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [inboxFilter, setInboxFilter] = useState<
    'ALL' | 'UNREAD' | 'UNASSIGNED' | 'ACTIVE' | 'HUMAN_REQUIRED' | 'RESOLVED'
  >('ALL');
  const [inboxSearch, setInboxSearch] = useState('');
  const debouncedInboxSearch = useDebounce(inboxSearch, 200);

  const [config, setConfig] = useState<AIConfigData | null>(null);
  const [clinicSettings, setClinicSettings] = useState<ClinicSettingsData | null>(null);
  const [doctors, setDoctors] = useState<DoctorSummaryItem[]>([]);
  const [faqs, setFaqs] = useState<FAQItem[]>([]);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [notificationJobs, setNotificationJobs] = useState<NotificationJobItem[]>([]);

  // Write-only credentials ALWAYS initialize empty and are never hydrated from server state
  const [waTokenInput, setWaTokenInput] = useState('');
  const [waSecretInput, setWaSecretInput] = useState('');
  const [geminiKeyInput, setGeminiKeyInput] = useState('');

  const [staffReply, setStaffReply] = useState('');
  const [simPhone, setSimPhone] = useState('+919820111221');
  const [simName, setSimName] = useState('Ananya Sharma');
  const [simMessage, setSimMessage] = useState('Hi');

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [isTestingConn, setIsTestingConn] = useState(false);
  const [connTestResult, setConnTestResult] = useState<MetaDiagnosticResponse | null>(null);

  const webhookUrl = getFunctionUrl('whatsapp-webhook');

  const handleTabChange = (next: WhatsAppTabId) => {
    setActiveTab(next);
    setSearchParams(next === 'inbox' ? {} : { tab: next });
  };

  const loadMessages = useCallback(async (convId: string) => {
    try {
      const data = await apiRequest<MessageItem[]>(`/whatsapp-ai/conversations/${convId}/messages`);
      setMessages(Array.isArray(data) ? data : []);
    } catch {
      setMessages([]);
    }
  }, []);

  const loadNotificationJobs = useCallback(async () => {
    try {
      const jobs = await apiRequest<NotificationJobItem[]>('/notifications/jobs?limit=30');
      setNotificationJobs(Array.isArray(jobs) ? jobs : []);
    } catch {
      // Leave existing jobs visible on transient failure
    }
  }, []);

  const loadAll = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [ov, convs, cfg, fqs, tmpls, settings, waAppts, waAnalytics, jobs, docs, staffRows] =
        await Promise.all([
          apiRequest<OverviewData>('/whatsapp-ai/overview').catch(() => null),
          apiRequest<ConversationItem[]>('/whatsapp-ai/conversations').catch(() => []),
          apiRequest<AIConfigData>('/whatsapp-ai/config').catch(() => null),
          apiRequest<FAQItem[]>('/whatsapp-ai/faqs').catch(() => []),
          apiRequest<TemplateItem[]>('/whatsapp-ai/templates').catch(() => []),
          apiRequest<ClinicSettingsData>('/clinic/settings').catch(() => null),
          apiRequest<WhatsAppAppointmentsData>('/whatsapp-ai/appointments').catch(() => null),
          apiRequest<WhatsAppAnalyticsData>('/whatsapp-ai/analytics').catch(() => null),
          apiRequest<NotificationJobItem[]>('/notifications/jobs?limit=30').catch(() => []),
          apiRequest<DoctorSummaryItem[]>('/clinic/doctors').catch(() => []),
          apiRequest<Array<{ id: string; full_name: string }>>('/clinic/staff').catch(() => []),
        ]);

      setOverview(ov);
      const convList = Array.isArray(convs) ? convs : [];
      setConversations(convList);
      setConfig(cfg);
      setFaqs(Array.isArray(fqs) ? fqs : []);
      setTemplates(Array.isArray(tmpls) ? tmpls : []);
      setClinicSettings(settings);
      setDoctors(Array.isArray(docs) ? docs : []);
      setStaffList(Array.isArray(staffRows) ? staffRows : []);
      setAppointmentsData(waAppts);
      setAnalytics(waAnalytics);
      setNotificationJobs(Array.isArray(jobs) ? jobs : []);

      setSelectedConvId((prev) => prev || convList[0]?.id || null);
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load WhatsApp Operations Centre');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (selectedConvId) {
      loadMessages(selectedConvId);
    }
  }, [selectedConvId, loadMessages]);

  const handleSimulatePatient = async (
    overridePhone?: string,
    buttonId?: string,
    overrideText?: string,
  ) => {
    const text = (overrideText ?? simMessage).trim();
    const phone = (overridePhone || simPhone).trim();
    if (!text && !buttonId) return;

    setIsSimulating(true);
    try {
      const res = await apiRequest<any>('/whatsapp-ai/simulate', {
        method: 'POST',
        body: JSON.stringify({
          phone_number: phone,
          whatsapp_name: simName.trim(),
          message_text: text,
          button_id: buttonId || undefined,
        }),
      });
      setSimMessage('');
      await loadAll();
      if (res?.conversation_id) {
        setSelectedConvId(res.conversation_id);
        await loadMessages(res.conversation_id);
        handleTabChange('inbox');
      }
      notify(`Simulated patient message (${res?.intent || 'PROCESSED'}).`, 'success');
    } catch (err: any) {
      notify(err?.message || 'Simulation failed', 'error');
    } finally {
      setIsSimulating(false);
    }
  };

  const handleSendStaffReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConvId || !staffReply.trim()) return;
    try {
      await apiRequest(`/whatsapp-ai/conversations/${selectedConvId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message_text: staffReply.trim() }),
      });
      setStaffReply('');
      await loadMessages(selectedConvId);
      await loadAll();
      notify('Staff reply dispatched cleanly (AI paused on this thread).', 'success');
    } catch (err: any) {
      notify(err?.message || 'Failed to send reply', 'error');
    }
  };

  const handleTakeover = async (convId: string) => {
    await apiRequest(`/whatsapp-ai/conversations/${convId}/takeover`, { method: 'POST' });
    await loadAll();
    notify('Conversation handed over to receptionist.', 'info');
  };

  const handleResumeAI = async (convId: string) => {
    await apiRequest(`/whatsapp-ai/conversations/${convId}/resume-ai`, { method: 'POST' });
    await loadAll();
    notify('AI auto-reply resumed for this patient thread.', 'success');
  };

  const handleResolve = async (convId: string) => {
    await apiRequest(`/whatsapp-ai/conversations/${convId}/resolve`, { method: 'POST' });
    await loadAll();
    notify('Conversation marked resolved.', 'success');
  };

  const handleAssignStaff = async (convId: string, staffUserId: string | null) => {
    await apiRequest(`/whatsapp-ai/conversations/${convId}/assign`, {
      method: 'POST',
      body: JSON.stringify({ user_id: staffUserId }),
    });
    await loadAll();
    notify(staffUserId ? 'Conversation assigned to staff member.' : 'Conversation unassigned.', 'success');
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setIsSavingConfig(true);
    try {
      const payload: Record<string, any> = {
        ai_enabled: config.ai_enabled,
        gemini_model: config.gemini_model,
        system_instructions: config.system_instructions,
        greeting_message: config.greeting_message,
        booking_behavior: config.booking_behavior,
        supported_languages: config.supported_languages,
        temperature: config.temperature,
        max_history_turns: config.max_history_turns,
        auto_handover_on_unknown: config.auto_handover_on_unknown,
        unknown_threshold: config.unknown_threshold,
        require_otp_for_cancel_reschedule: config.require_otp_for_cancel_reschedule,
        reminder_24h_enabled: config.reminder_24h_enabled,
        reminder_2h_enabled: config.reminder_2h_enabled,
        followup_reminder_enabled: config.followup_reminder_enabled,
        advance_booking_days: config.advance_booking_days,
        cancellation_cutoff_hours: config.cancellation_cutoff_hours,
        whatsapp_enabled: config.whatsapp_enabled,
        whatsapp_phone_number_id: config.whatsapp_phone_number_id,
        whatsapp_business_account_id: config.whatsapp_business_account_id,
        whatsapp_verify_token: config.whatsapp_verify_token,
      };
      if (waTokenInput.trim()) payload.whatsapp_access_token = waTokenInput.trim();
      if (waSecretInput.trim()) payload.whatsapp_app_secret = waSecretInput.trim();
      if (geminiKeyInput.trim()) payload.gemini_api_key = geminiKeyInput.trim();

      const updated = await apiRequest<AIConfigData>('/whatsapp-ai/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setConfig(updated);
      setWaTokenInput('');
      setWaSecretInput('');
      setGeminiKeyInput('');
      notify(
        'Configuration encrypted and stored securely inside Supabase Vault.',
        'success',
      );
    } catch (err: any) {
      notify(err?.message || 'Failed to save WhatsApp / AI configuration', 'error');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTestingConn(true);
    try {
      const res = await apiRequest<MetaDiagnosticResponse>('/whatsapp-ai/config/test-connection', {
        method: 'POST',
      });
      setConnTestResult(res);
      if (res?.whatsapp?.status === 'CONNECTED') {
        notify(res?.whatsapp?.message || 'Meta WhatsApp Cloud API connected!', 'success');
      } else {
        notify(res?.whatsapp?.message || 'Meta API diagnostic returned an error.', 'warning');
      }
    } catch (err: any) {
      notify(err?.message || 'Meta Cloud API test failed', 'error');
    } finally {
      setIsTestingConn(false);
    }
  };

  const handleSaveClinicFacts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clinicSettings) return;
    try {
      await apiRequest('/clinic/settings', {
        method: 'PUT',
        body: JSON.stringify(clinicSettings),
      });
      notify('Clinic operational facts synchronized with AI Receptionist.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Failed to save clinic facts', 'error');
    }
  };

  const handleToggleGlobalAi = async () => {
    if (!config) return;
    const nextAi = !config.ai_enabled;
    try {
      const updated = await apiRequest<AIConfigData>('/whatsapp-ai/config', {
        method: 'PUT',
        body: JSON.stringify({ ai_enabled: nextAi }),
      });
      setConfig(updated);
      notify(nextAi ? 'AI Receptionist enabled.' : 'AI Receptionist paused clinic-wide.', 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to update AI state', 'error');
    }
  };

  const handleToggleDoctorActive = async (doc: DoctorSummaryItem) => {
    try {
      await apiRequest(`/clinic/doctors/${doc.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !doc.is_active }),
      });
      await loadAll();
      notify(`${doc.full_name} marked ${!doc.is_active ? 'Available' : 'Unavailable'} for bookings.`, 'success');
    } catch (err: any) {
      notify(err?.message || 'Unable to update doctor availability', 'error');
    }
  };

  const handleSaveFaq = async (payload: {
    id?: string;
    question: string;
    answer: string;
    category: string;
    keywords: string[];
    language: string;
    is_active: boolean;
  }) => {
    try {
      if (payload.id) {
        await apiRequest(`/whatsapp-ai/faqs/${payload.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('FAQ updated.', 'success');
      } else {
        await apiRequest('/whatsapp-ai/faqs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('FAQ added.', 'success');
      }
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Failed to save FAQ', 'error');
    }
  };

  const handleToggleFaq = async (f: FAQItem) => {
    await apiRequest(`/whatsapp-ai/faqs/${f.id}`, {
      method: 'PUT',
      body: JSON.stringify({ is_active: !f.is_active }),
    });
    await loadAll();
  };

  const handleDeleteFaq = async (id: string) => {
    await apiRequest(`/whatsapp-ai/faqs/${id}`, { method: 'DELETE' });
    await loadAll();
    notify('FAQ deleted.', 'info');
  };

  const handleSaveTemplate = async (id: string, template_content: string) => {
    await apiRequest(`/whatsapp-ai/templates/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ template_content }),
    });
    await loadAll();
    notify('Template updated.', 'success');
  };

  const handleProcessReminders = async () => {
    const res = await apiRequest<any>('/whatsapp-ai/notifications/process-reminders', {
      method: 'POST',
    });
    await loadNotificationJobs();
    notify(`Reminder worker completed (${res?.processed ?? 0} processed).`, 'success');
  };

  const handleSendAnnouncement = async (message: string) => {
    const res = await apiRequest<any>('/whatsapp-ai/notifications/announcement', {
      method: 'POST',
      body: JSON.stringify({ message }),
    });
    await loadNotificationJobs();
    notify(`Announcement dispatched to ${res?.queued ?? 0} opted-in patients.`, 'success');
  };

  const handleDirectSend = async (payload: {
    recipient_phone: string;
    patient_name: string;
    template_name: string;
    message_text: string;
  }) => {
    try {
      const res = await apiRequest<any>('/notifications/whatsapp/direct', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await loadNotificationJobs();
      notify(
        res?.queued
          ? 'Queued offline in notification outbox for retry.'
          : 'WhatsApp message delivered via Meta Cloud API!',
        'success',
      );
    } catch (err: any) {
      await loadNotificationJobs();
      notify(err?.message || 'Direct WhatsApp dispatch failed', 'error');
    }
  };

  const tabItems: TabItem<WhatsAppTabId>[] = [
    {
      id: 'inbox',
      label: 'Inbox',
      count: overview?.human_assistance_required || undefined,
      icon: <Inbox className="w-4 h-4" />,
    },
    { id: 'assistant', label: 'AI Assistant', icon: <Bot className="w-4 h-4" /> },
    {
      id: 'appointments',
      label: 'Appointments',
      count: overview?.appointments_booked_via_whatsapp || undefined,
      icon: <CalendarCheck2 className="w-4 h-4" />,
    },
    { id: 'templates', label: 'Templates & Outbox', icon: <FileText className="w-4 h-4" /> },
    { id: 'integration', label: 'Integration', icon: <Wifi className="w-4 h-4" /> },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" /> },
  ];

  if (isLoading && !config) {
    return <LoadingSkeleton variant="page" />;
  }

  if (loadError) {
    return <ErrorState title="WhatsApp Operations Unavailable" message={loadError} onRetry={loadAll} />;
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: 'Reception', to: '/reception/dashboard' },
          { label: 'WhatsApp Operations' },
        ]}
        title="WhatsApp Operations Centre"
        description="Unified conversational inbox, non-PHI Gemini receptionist, Meta Cloud API integration, and latency analytics."
        badge={
          <StatusBadge
            domain="whatsapp"
            status={config?.whatsapp_access_token_configured ? 'CONNECTED' : 'NOT_CONFIGURED'}
            labelOverride={
              config?.ai_enabled ? 'AI Bot Active' : 'AI Bot Paused'
            }
            dot
          />
        }
        secondaryActions={
          <div className="flex items-center gap-2">
            {config && (
              <Button
                variant={config.ai_enabled ? 'outline' : 'primary'}
                size="sm"
                leftIcon={<Bot className="w-4 h-4" />}
                onClick={handleToggleGlobalAi}
              >
                {config.ai_enabled ? 'Pause AI Receptionist' : 'Enable AI Receptionist'}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              leftIcon={<RefreshCw className="w-4 h-4" />}
              onClick={loadAll}
            >
              Refresh
            </Button>
          </div>
        }
      />

      {/* Quick Operations Summary Strip (Module 10 Metrics) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard
          label="Total Conversations"
          value={overview?.total_conversations ?? 0}
          tone="blue"
          subtitle={`${overview?.new_enquiries ?? 0} new / active enquiries`}
          onClick={() => handleTabChange('inbox')}
        />
        <StatCard
          label="WA Bookings Created"
          value={overview?.appointments_booked_via_whatsapp ?? 0}
          tone="green"
          subtitle={`${overview?.pending_appointment_requests ?? appointmentsData?.requests?.length ?? 0} pending requests`}
          onClick={() => handleTabChange('appointments')}
        />
        <StatCard
          label="Cancelled Bookings"
          value={overview?.appointments_cancelled_via_whatsapp ?? 0}
          tone="slate"
          subtitle="Verified self-service cancellations"
          onClick={() => handleTabChange('appointments')}
        />
        <StatCard
          label="AI Responses"
          value={overview?.ai_responses ?? analytics?.ai_responses ?? 0}
          tone="teal"
          subtitle={`p95 ${analytics?.p95_response_latency_ms ?? 0} ms response`}
          onClick={() => handleTabChange('analytics')}
        />
        <StatCard
          label="Human Handovers"
          value={overview?.human_assistance_required ?? analytics?.human_handoffs ?? 0}
          tone="amber"
          subtitle="Waiting for receptionist"
          onClick={() => {
            setInboxFilter('HUMAN_REQUIRED');
            handleTabChange('inbox');
          }}
        />
        <StatCard
          label="Failed Messages"
          value={overview?.failed_messages ?? analytics?.failed_messages ?? 0}
          tone="red"
          subtitle={`${analytics?.jobs_pending ?? 0} AI jobs pending`}
          onClick={() => handleTabChange('analytics')}
        />
        <StatCard
          label="Unread Threads"
          value={overview?.unread_conversations ?? 0}
          tone="amber"
          subtitle="Unseen patient replies"
          onClick={() => {
            setInboxFilter('UNREAD');
            handleTabChange('inbox');
          }}
        />
        <StatCard
          label="p95 Webhook ACK"
          value={`${analytics?.p95_ack_latency_ms ?? 0} ms`}
          tone="blue"
          subtitle={`${analytics?.jobs_completed ?? 0} completed AI jobs`}
          onClick={() => handleTabChange('analytics')}
        />
      </div>

      <div className="bg-white px-4 pt-2 rounded-2xl border border-slate-200/80 shadow-xs">
        <Tabs
          variant="underline"
          items={tabItems}
          activeId={activeTab}
          onChange={handleTabChange}
        />
      </div>

      {activeTab === 'inbox' && (
        <WhatsAppInboxTab
          conversations={conversations}
          messages={messages}
          selectedConvId={selectedConvId}
          onSelectConv={setSelectedConvId}
          inboxFilter={inboxFilter}
          onInboxFilterChange={setInboxFilter}
          searchQuery={debouncedInboxSearch !== undefined ? inboxSearch : ''}
          onSearchChange={setInboxSearch}
          staffReply={staffReply}
          onStaffReplyChange={setStaffReply}
          onSendStaffReply={handleSendStaffReply}
          onTakeover={handleTakeover}
          onResumeAI={handleResumeAI}
          onResolve={handleResolve}
          staffList={staffList}
          onAssignStaff={handleAssignStaff}
          simMessage={simMessage}
          onSimMessageChange={setSimMessage}
          onSimulatePatient={handleSimulatePatient}
          isSimulating={isSimulating}
        />
      )}

      {activeTab === 'assistant' && (
        <WhatsAppAssistantTab
          config={config}
          onConfigChange={setConfig}
          geminiKeyInput={geminiKeyInput}
          onGeminiKeyInputChange={setGeminiKeyInput}
          onSaveConfig={handleSaveConfig}
          isSavingConfig={isSavingConfig}
          simPhone={simPhone}
          onSimPhoneChange={setSimPhone}
          simName={simName}
          onSimNameChange={setSimName}
          simMessage={simMessage}
          onSimMessageChange={setSimMessage}
          onSimulatePatient={handleSimulatePatient}
          isSimulating={isSimulating}
          clinicSettings={clinicSettings}
          onClinicSettingsChange={setClinicSettings}
          onSaveClinicFacts={handleSaveClinicFacts}
          doctors={doctors}
          onToggleDoctorActive={handleToggleDoctorActive}
          faqs={faqs}
          onSaveFaq={handleSaveFaq}
          onToggleFaq={handleToggleFaq}
          onDeleteFaq={handleDeleteFaq}
        />
      )}

      {activeTab === 'appointments' && (
        <WhatsAppAppointmentsTab
          data={appointmentsData}
          loading={isLoading}
          onOpenThread={(convId) => {
            setSelectedConvId(convId);
            handleTabChange('inbox');
          }}
        />
      )}

      {activeTab === 'templates' && (
        <WhatsAppTemplatesTab
          config={config}
          onConfigChange={setConfig}
          onSaveConfig={handleSaveConfig}
          isSavingConfig={isSavingConfig}
          templates={templates}
          onSaveTemplate={handleSaveTemplate}
          onProcessReminders={handleProcessReminders}
          onSendAnnouncement={handleSendAnnouncement}
          notificationJobs={notificationJobs}
          onRefreshJobs={loadNotificationJobs}
          onDirectSend={handleDirectSend}
        />
      )}

      {activeTab === 'integration' && (
        <WhatsAppIntegrationTab
          config={config}
          onConfigChange={setConfig}
          webhookUrl={webhookUrl}
          waTokenInput={waTokenInput}
          onWaTokenInputChange={setWaTokenInput}
          waSecretInput={waSecretInput}
          onWaSecretInputChange={setWaSecretInput}
          onSaveConfig={handleSaveConfig}
          isSavingConfig={isSavingConfig}
          onTestConnection={handleTestConnection}
          isTestingConn={isTestingConn}
          connTestResult={connTestResult}
        />
      )}

      {activeTab === 'analytics' && (
        <WhatsAppAnalyticsTab analytics={analytics} loading={isLoading} />
      )}
    </div>
  );
};
