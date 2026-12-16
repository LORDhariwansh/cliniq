import React, { useState, useEffect, useRef } from 'react';
import {
  Bot,
  MessageSquare,
  Send,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Settings,
  HelpCircle,
  CalendarClock,
  Phone,
  UserCheck,
  Play,
  Plus,
  Trash2,
  Edit3,
  ShieldAlert,
  Radio,
  Megaphone,
  Clock,
  CheckCheck,
  Wifi,
  MapPin,
  X,
  Save,
  Copy,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { getFunctionUrl } from '../lib/supabase';
import { ClinicInfo, ClinicSettings } from '../types';

type SubTab = 'overview' | 'inbox' | 'whatsapp-config' | 'ai-config' | 'appointment-config' | 'faqs';

interface OverviewStats {
  total_conversations: number;
  new_enquiries: number;
  appointments_booked_via_whatsapp: number;
  appointments_cancelled_via_whatsapp: number;
  ai_resolved_conversations: number;
  human_assistance_required: number;
  unread_conversations: number;
}

interface ConversationItem {
  id: string;
  contact_id: string;
  phone_number: string;
  whatsapp_name?: string;
  patient_id?: string;
  patient_name?: string;
  consent_status: string;
  preferred_language: string;
  status: string;
  assigned_to_name?: string;
  ai_enabled: boolean;
  handover_reason?: string;
  current_intent?: string;
  unread_count: number;
  last_message_at?: string;
  last_message_preview?: string;
}

interface MessageItem {
  id: string;
  conversation_id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  sender_type: 'PATIENT' | 'AI_BOT' | 'STAFF' | 'SYSTEM';
  message_type: string;
  message_content: string;
  structured_payload?: any;
  delivery_status: string;
  error_message?: string;
  created_at: string;
}

interface FAQItem {
  id: string;
  question: string;
  answer: string;
  category: string;
  keywords: string[];
  language: string;
  is_active: boolean;
}

interface TemplateItem {
  id: string;
  template_name: string;
  template_type: string;
  language: string;
  template_content: string;
  variables: string[];
  is_active: boolean;
}

interface AIConfigData {
  ai_enabled: boolean;
  gemini_model: string;
  gemini_api_key_configured: boolean;
  system_instructions?: string;
  supported_languages: string[];
  temperature: number;
  max_history_turns: number;
  auto_handover_on_unknown: boolean;
  unknown_threshold: number;
  require_otp_for_cancel_reschedule: boolean;
  reminder_24h_enabled: boolean;
  reminder_2h_enabled: boolean;
  followup_reminder_enabled: boolean;
  advance_booking_days: number;
  cancellation_cutoff_hours: number;
  whatsapp_enabled: boolean;
  whatsapp_phone_number_id?: string;
  whatsapp_business_account_id?: string;
  whatsapp_verify_token?: string;
  whatsapp_access_token_configured: boolean;
  whatsapp_app_secret_configured: boolean;
}

export const WhatsAppAIAssistantPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<SubTab>('overview');
  const [overview, setOverview] = useState<OverviewStats | null>(null);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [config, setConfig] = useState<AIConfigData | null>(null);
  const [clinicSettings, setClinicSettings] = useState<ClinicSettings | null>(null);
  const [faqs, setFaqs] = useState<FAQItem[]>([]);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);

  // Write-only secrets (never echoed back by backend)
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [waTokenInput, setWaTokenInput] = useState('');
  const [waSecretInput, setWaSecretInput] = useState('');

  // Chat & Simulator Controls
  const [staffReply, setStaffReply] = useState('');
  const [simPhone, setSimPhone] = useState('+91 98201 11221');
  const [simName, setSimName] = useState('Amit Kumar');
  const [simMessage, setSimMessage] = useState('Hi');
  const [isSimulating, setIsSimulating] = useState(false);

  // Announcements & Connection Test
  const [announcementText, setAnnouncementText] = useState('');
  const [connTestResult, setConnTestResult] = useState<any>(null);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [isTestingConn, setIsTestingConn] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // FAQ Modal
  const [faqModalOpen, setFaqModalOpen] = useState(false);
  const [editingFaq, setEditingFaq] = useState<FAQItem | null>(null);
  const [faqForm, setFaqForm] = useState({
    question: '',
    answer: '',
    category: 'GENERAL',
    keywords: '',
    language: 'en',
    is_active: true,
  });

  // Template edit modal
  const [editingTemplate, setEditingTemplate] = useState<TemplateItem | null>(null);
  const [templateDraft, setTemplateDraft] = useState('');

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const showToast = (type: 'ok' | 'err', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 4500);
  };

  const loadAll = async () => {
    try {
      const [ovData, convData, cfgData, faqData, tmplData, clinicData] = await Promise.all([
        apiRequest<OverviewStats>('/whatsapp-ai/overview'),
        apiRequest<ConversationItem[]>(`/whatsapp-ai/conversations?status=${statusFilter}`),
        apiRequest<AIConfigData>('/whatsapp-ai/config'),
        apiRequest<FAQItem[]>('/whatsapp-ai/faqs'),
        apiRequest<TemplateItem[]>('/whatsapp-ai/templates'),
        apiRequest<ClinicInfo>('/clinic'),
      ]);
      setOverview(ovData);
      setConversations(convData);
      setConfig(cfgData);
      setFaqs(faqData);
      setTemplates(tmplData);
      setClinicSettings(clinicData.settings || null);

      if (!selectedConvId && convData.length > 0) {
        setSelectedConvId(convData[0].id);
      }
    } catch (err: any) {
      showToast('err', err.message || 'Failed to load WhatsApp AI module data');
    }
  };

  const loadMessages = async (convId: string) => {
    try {
      const data = await apiRequest<MessageItem[]>(`/whatsapp-ai/conversations/${convId}/messages`);
      setMessages(data);
      setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 80);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAll();
    const handleSync = (e: Event) => {
      const tbl = (e as CustomEvent)?.detail?.table;
      if (!tbl || tbl === '*' || tbl === 'whatsapp_conversations' || tbl === 'whatsapp_messages') {
        loadAll();
      }
    };
    window.addEventListener('cliniq:realtime-sync', handleSync);
    return () => window.removeEventListener('cliniq:realtime-sync', handleSync);
  }, [statusFilter]);

  useEffect(() => {
    if (selectedConvId) {
      loadMessages(selectedConvId);
    }
  }, [selectedConvId]);

  const selectedConv = conversations.find((c) => c.id === selectedConvId) || null;

  const handleSimulatePatient = async (e?: React.FormEvent, overrideInteractiveId?: string, overrideText?: string) => {
    if (e) e.preventDefault();
    const txt = overrideText || simMessage;
    if (!txt.trim()) return;
    setIsSimulating(true);
    try {
      const res = await apiRequest<any>('/whatsapp-ai/simulate', {
        method: 'POST',
        body: JSON.stringify({
          phone_number: simPhone,
          whatsapp_name: simName,
          message_text: txt,
          interactive_id: overrideInteractiveId || undefined,
        }),
      });
      setSimMessage('');
      await loadAll();
      if (res.conversation_id) {
        setSelectedConvId(res.conversation_id);
        await loadMessages(res.conversation_id);
      }
      if (activeTab === 'overview') {
        setActiveTab('inbox');
      }
    } catch (err: any) {
      showToast('err', err.message || 'Simulation failed');
    } finally {
      setIsSimulating(false);
    }
  };

  const handleSendStaffReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConv || !staffReply.trim()) return;
    try {
      await apiRequest(`/whatsapp-ai/conversations/${selectedConv.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message_text: staffReply.trim() }),
      });
      setStaffReply('');
      await loadMessages(selectedConv.id);
      await loadAll();
      showToast('ok', 'Staff reply dispatched via WhatsApp');
    } catch (err: any) {
      showToast('err', err.message || 'Failed to send reply');
    }
  };

  const handleTakeover = async (convId: string) => {
    try {
      await apiRequest(`/whatsapp-ai/conversations/${convId}/takeover`, { method: 'POST' });
      await loadAll();
      await loadMessages(convId);
      showToast('ok', 'Human staff takeover active — AI paused for this chat');
    } catch (err: any) {
      showToast('err', err.message || 'Takeover failed');
    }
  };

  const handleResumeAI = async (convId: string) => {
    try {
      await apiRequest(`/whatsapp-ai/conversations/${convId}/resume-ai`, { method: 'POST' });
      await loadAll();
      await loadMessages(convId);
      showToast('ok', 'AI Receptionist resumed for this conversation');
    } catch (err: any) {
      showToast('err', err.message || 'Failed to resume AI');
    }
  };

  const handleResolve = async (convId: string) => {
    try {
      await apiRequest(`/whatsapp-ai/conversations/${convId}/resolve`, { method: 'POST' });
      await loadAll();
      showToast('ok', 'Conversation marked resolved');
    } catch (err: any) {
      showToast('err', err.message || 'Failed to resolve conversation');
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setIsSavingConfig(true);
    try {
      const payload: any = {
        ai_enabled: config.ai_enabled,
        gemini_model: config.gemini_model,
        system_instructions: config.system_instructions,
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
      const rotatedSecrets = Boolean(
        geminiKeyInput.trim() || waTokenInput.trim() || waSecretInput.trim()
      );
      if (geminiKeyInput.trim()) payload.gemini_api_key = geminiKeyInput.trim();
      if (waTokenInput.trim()) payload.whatsapp_access_token = waTokenInput.trim();
      if (waSecretInput.trim()) payload.whatsapp_app_secret = waSecretInput.trim();

      const updated = await apiRequest<AIConfigData>('/whatsapp-ai/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setConfig(updated);
      setGeminiKeyInput('');
      setWaTokenInput('');
      setWaSecretInput('');
      showToast(
        'ok',
        rotatedSecrets
          ? 'Encrypted secrets stored securely in server Vault. Existing write-only status updated.'
          : 'Configuration updated cleanly. Previously saved server secrets preserved.'
      );
    } catch (err: any) {
      showToast('err', err.message || 'Only Clinic Admin can update configuration');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTestingConn(true);
    try {
      const res = await apiRequest('/whatsapp-ai/config/test-connection', { method: 'POST' });
      setConnTestResult(res);
      if (res?.whatsapp?.status === 'CONNECTED') {
        showToast('ok', res.whatsapp.message || 'Meta Cloud API System User connection verified');
      } else if (res?.whatsapp?.status === 'TEMP_USER_TOKEN') {
        showToast('err', res.whatsapp.message || 'Temporary User Token active — replace with permanent System User token');
      } else {
        showToast('err', res?.whatsapp?.message || 'Meta connection check reported an issue');
      }
    } catch (err: any) {
      showToast('err', err.message || 'Connection test failed');
    } finally {
      setIsTestingConn(false);
    }
  };

  const handleSaveClinicOperationalFAQ = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clinicSettings) return;
    try {
      await apiRequest('/clinic/settings', {
        method: 'PUT',
        body: JSON.stringify(clinicSettings),
      });
      showToast('ok', 'Clinic operational facts updated — AI & FAQs synced immediately');
    } catch (err: any) {
      showToast('err', err.message || 'Admin access required to update clinic settings');
    }
  };

  const handleSaveFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      question: faqForm.question,
      answer: faqForm.answer,
      category: faqForm.category,
      keywords: faqForm.keywords
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
      language: faqForm.language,
      is_active: faqForm.is_active,
    };
    try {
      if (editingFaq) {
        await apiRequest(`/whatsapp-ai/faqs/${editingFaq.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast('ok', 'FAQ updated');
      } else {
        await apiRequest('/whatsapp-ai/faqs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('ok', 'FAQ created');
      }
      setFaqModalOpen(false);
      setEditingFaq(null);
      loadAll();
    } catch (err: any) {
      showToast('err', err.message || 'Failed to save FAQ');
    }
  };

  const handleToggleFaq = async (faq: FAQItem) => {
    try {
      await apiRequest(`/whatsapp-ai/faqs/${faq.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !faq.is_active }),
      });
      loadAll();
    } catch (err: any) {
      showToast('err', err.message || 'Failed to update FAQ');
    }
  };

  const handleDeleteFaq = async (id: string) => {
    try {
      await apiRequest(`/whatsapp-ai/faqs/${id}`, { method: 'DELETE' });
      showToast('ok', 'FAQ deleted');
      loadAll();
    } catch (err: any) {
      showToast('err', err.message || 'Failed to delete FAQ');
    }
  };

  const handleProcessReminders = async () => {
    try {
      const res = await apiRequest<any>('/whatsapp-ai/notifications/process-reminders', { method: 'POST' });
      showToast('ok', `Processed ${res.processed} notification job(s) (${res.sent} sent)`);
    } catch (err: any) {
      showToast('err', err.message || 'Failed to run reminder worker');
    }
  };

  const handleSendAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!announcementText.trim()) return;
    try {
      const res = await apiRequest<any>('/whatsapp-ai/notifications/announcement', {
        method: 'POST',
        body: JSON.stringify({ message: announcementText.trim() }),
      });
      setAnnouncementText('');
      showToast('ok', `Announcement dispatched to ${res.recipients_targeted} opted-in contact(s)`);
    } catch (err: any) {
      showToast('err', err.message || 'Announcement failed');
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTemplate) return;
    try {
      await apiRequest(`/whatsapp-ai/templates/${editingTemplate.id}`, {
        method: 'PUT',
        body: JSON.stringify({ template_content: templateDraft }),
      });
      setEditingTemplate(null);
      loadAll();
      showToast('ok', 'WhatsApp template updated');
    } catch (err: any) {
      showToast('err', err.message || 'Failed to save template');
    }
  };

  const webhookUrl = getFunctionUrl('whatsapp-webhook');

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      {/* Toast Alert */}
      {toast && (
        <div
          className={`p-4 rounded-2xl border text-xs font-bold flex items-center gap-2.5 shadow-sm animate-fadeIn ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <AlertTriangle className="w-4 h-4 text-rose-600" />}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Module Header */}
      <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-teal-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Bot className="w-4 h-4" />
            <span>Automated WhatsApp Receptionist • Meta Cloud API + Gemini AI</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            WhatsApp AI Assistant
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Multilingual (English / Hindi / Hinglish) patient chat, real-time CMS booking, OTP appointment management, FAQs & human handover.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div
            className={`px-3.5 py-2 rounded-xl text-xs font-bold border flex items-center gap-2 ${
              config?.ai_enabled
                ? 'bg-teal-50 border-teal-200 text-teal-800'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${config?.ai_enabled ? 'bg-teal-500 animate-pulse' : 'bg-amber-500'}`} />
            <span>AI Bot: {config?.ai_enabled ? 'Active' : 'Paused'}</span>
          </div>

          <button
            onClick={loadAll}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs (A through F) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
        {[
          { id: 'overview', label: 'Overview', icon: Sparkles },
          {
            id: 'inbox',
            label: `Conversations${overview?.human_assistance_required ? ` (${overview.human_assistance_required} Alert)` : ''}`,
            icon: MessageSquare,
          },
          { id: 'whatsapp-config', label: 'WhatsApp Config', icon: Wifi },
          { id: 'ai-config', label: 'AI Configuration', icon: Bot },
          { id: 'appointment-config', label: 'Appointments & Reminders', icon: CalendarClock },
          { id: 'faqs', label: 'FAQ Management', icon: HelpCircle },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id as SubTab)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all ${
                activeTab === t.id
                  ? 'bg-[#20243A] text-white shadow-sm'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-[#E8ECF4]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* ========================================== */}
      {/* TAB A: OVERVIEW                            */}
      {/* ========================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              { label: 'Total Chats', value: overview?.total_conversations ?? 0, color: 'text-blue-600', bg: 'bg-blue-50' },
              { label: 'New Enquiries', value: overview?.new_enquiries ?? 0, color: 'text-purple-600', bg: 'bg-purple-50' },
              { label: 'WA Bookings', value: overview?.appointments_booked_via_whatsapp ?? 0, color: 'text-teal-600', bg: 'bg-teal-50' },
              { label: 'WA Cancelled', value: overview?.appointments_cancelled_via_whatsapp ?? 0, color: 'text-slate-600', bg: 'bg-slate-100' },
              { label: 'AI-Resolved', value: overview?.ai_resolved_conversations ?? 0, color: 'text-green-600', bg: 'bg-green-50' },
              { label: 'Needs Human', value: overview?.human_assistance_required ?? 0, color: 'text-rose-600', bg: 'bg-rose-50' },
              { label: 'Unread', value: overview?.unread_conversations ?? 0, color: 'text-orange-600', bg: 'bg-orange-50' },
            ].map((kpi) => (
              <div key={kpi.label} className="bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-xs">
                <span className={`inline-block px-2 py-0.5 rounded-lg text-[10px] font-extrabold ${kpi.bg} ${kpi.color}`}>
                  {kpi.label}
                </span>
                <p className="text-2xl font-extrabold text-[#20243A] mt-2">{kpi.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Live WhatsApp AI Receptionist Simulator */}
            <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-[#20243A] flex items-center gap-2">
                    <Play className="w-4 h-4 text-teal-600" />
                    <span>Live Receptionist Test Console</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Simulate an incoming WhatsApp message from any patient (EN / Hindi / Hinglish) directly against CMS DB.
                  </p>
                </div>
              </div>

              <form onSubmit={(e) => handleSimulatePatient(e)} className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Patient Mobile</label>
                    <input
                      type="text"
                      value={simPhone}
                      onChange={(e) => setSimPhone(e.target.value)}
                      className="w-full px-3 py-2 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-mono font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">WhatsApp Profile Name</label>
                    <input
                      type="text"
                      value={simName}
                      onChange={(e) => setSimName(e.target.value)}
                      className="w-full px-3 py-2 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-semibold"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Patient Message</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={simMessage}
                      onChange={(e) => setSimMessage(e.target.value)}
                      placeholder="e.g. Kal doctor available hai? or Book appointment"
                      className="flex-1 px-3 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-medium"
                    />
                    <button
                      type="submit"
                      disabled={isSimulating}
                      className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Simulate</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {[
                    'Hi',
                    'Book an appointment',
                    'Kal doctor available hai?',
                    'Consultation fees kitni hai?',
                    'Clinic timings & address',
                    'Talk to receptionist',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleSimulatePatient(undefined, undefined, preset)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-teal-50 hover:text-teal-700 text-slate-600 font-semibold transition-colors"
                    >
                      "{preset}"
                    </button>
                  ))}
                </div>
              </form>
            </div>

            {/* Automated Reminders & Clinic Announcement */}
            <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-[#20243A] flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-purple-600" />
                    <span>Notifications, Reminders & Announcements</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    24h/2h appointment reminders and follow-ups run automatically; opt-outs respected.
                  </p>
                </div>
                <button
                  onClick={handleProcessReminders}
                  className="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold transition-colors"
                >
                  Run Reminder Worker Now
                </button>
              </div>

              <form onSubmit={handleSendAnnouncement} className="space-y-3 text-xs pt-2 border-t border-slate-100">
                <label className="block font-bold text-slate-700">
                  Broadcast Clinic Announcement (Opted-in Patients Only)
                </label>
                <textarea
                  rows={3}
                  value={announcementText}
                  onChange={(e) => setAnnouncementText(e.target.value)}
                  placeholder="e.g. Clinic will remain open till 8:30 PM this Saturday for special laser consultations."
                  className="w-full p-3 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-medium"
                />
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold flex items-center gap-1.5"
                >
                  <Megaphone className="w-3.5 h-3.5" />
                  <span>Send Clinic Announcement</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* TAB B: CONVERSATION MANAGEMENT             */}
      {/* ========================================== */}
      {activeTab === 'inbox' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 h-[660px]">
          {/* Left: Conversations Queue */}
          <div className="lg:col-span-4 bg-white rounded-3xl border border-[#E8ECF4] shadow-xs flex flex-col overflow-hidden">
            <div className="p-4 border-b border-[#E8ECF4] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-[#20243A]">WhatsApp Threads ({conversations.length})</h3>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {['ALL', 'HUMAN_REQUIRED', 'HUMAN_ACTIVE', 'OPEN', 'RESOLVED'].map((st) => (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors ${
                      statusFilter === st
                        ? 'bg-[#20243A] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#E8ECF4] custom-scrollbar">
              {conversations.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  No conversations match this filter yet. Use the Test Console in Overview to simulate a patient chat.
                </div>
              ) : (
                conversations.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setSelectedConvId(c.id)}
                    className={`w-full text-left p-4 hover:bg-slate-50 transition-colors ${
                      selectedConvId === c.id ? 'bg-teal-50/60 border-l-4 border-teal-600' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold text-sm text-[#20243A] truncate">
                        {c.patient_name || c.whatsapp_name || `+${c.phone_number}`}
                      </span>
                      {c.unread_count > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-500 text-white">
                          {c.unread_count}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 font-mono">+{c.phone_number}</p>
                    <p className="text-xs text-slate-600 truncate mt-1">{c.last_message_preview || 'No messages'}</p>
                    <div className="flex items-center gap-1.5 mt-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          c.status === 'HUMAN_REQUIRED'
                            ? 'bg-rose-100 text-rose-700'
                            : c.ai_enabled
                            ? 'bg-teal-100 text-teal-800'
                            : 'bg-blue-100 text-blue-700'
                        }`}
                      >
                        {c.status === 'HUMAN_REQUIRED' ? 'NEEDS HUMAN' : c.ai_enabled ? 'AI ACTIVE' : 'STAFF CHAT'}
                      </span>
                      {c.current_intent && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600">
                          {c.current_intent}
                        </span>
                      )}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Right: Active Chat Window */}
          <div className="lg:col-span-8 bg-white rounded-3xl border border-[#E8ECF4] shadow-xs flex flex-col overflow-hidden">
            {selectedConv ? (
              <>
                {/* Conversation Header + Handover Controls */}
                <div className="p-4 border-b border-[#E8ECF4] bg-[#F7F8FC] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-extrabold text-base text-[#20243A]">
                        {selectedConv.patient_name || selectedConv.whatsapp_name || 'WhatsApp Contact'}
                      </h3>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-slate-200 text-slate-600">
                        Lang: {selectedConv.preferred_language.toUpperCase()}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-mono">
                      +{selectedConv.phone_number} • Consent: {selectedConv.consent_status}
                      {selectedConv.handover_reason ? ` • Handover: ${selectedConv.handover_reason}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {selectedConv.ai_enabled ? (
                      <button
                        onClick={() => handleTakeover(selectedConv.id)}
                        className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Take Over (Pause AI)</span>
                      </button>
                    ) : (
                      <button
                        onClick={() => handleResumeAI(selectedConv.id)}
                        className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <Bot className="w-3.5 h-3.5" />
                        <span>Resume AI Automation</span>
                      </button>
                    )}

                    <button
                      onClick={() => handleResolve(selectedConv.id)}
                      className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold"
                    >
                      Resolve
                    </button>
                  </div>
                </div>

                {/* Chat Timeline */}
                <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#ECE5DD]/40 custom-scrollbar">
                  {messages.map((m) => {
                    if (m.sender_type === 'SYSTEM') {
                      return (
                        <div key={m.id} className="text-center">
                          <span className="inline-block px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-800">
                            {m.message_content}
                          </span>
                        </div>
                      );
                    }
                    const isInbound = m.direction === 'INBOUND';
                    return (
                      <div key={m.id} className={`flex ${isInbound ? 'justify-start' : 'justify-end'}`}>
                        <div
                          className={`max-w-[78%] p-3.5 rounded-2xl shadow-xs text-xs space-y-1.5 ${
                            isInbound
                              ? 'bg-white border border-slate-200 text-slate-800 rounded-tl-none'
                              : m.sender_type === 'AI_BOT'
                              ? 'bg-[#DCF8C6] border border-emerald-200 text-slate-900 rounded-tr-none'
                              : 'bg-blue-600 text-white rounded-tr-none'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3 text-[10px] opacity-75 font-bold">
                            <span>
                              {isInbound
                                ? selectedConv.whatsapp_name || 'Patient'
                                : m.sender_type === 'AI_BOT'
                                ? '🤖 AI Receptionist'
                                : '👩‍💼 Clinic Staff'}
                            </span>
                            <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          </div>
                          <p className="whitespace-pre-wrap leading-relaxed text-[13px]">{m.message_content}</p>

                          {/* Interactive clickable simulation buttons if message had structured actions */}
                          {m.structured_payload?.buttons && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {m.structured_payload.buttons.map((b: any) => (
                                <button
                                  key={b.id}
                                  onClick={() =>
                                    handleSimulatePatient(undefined, b.id, b.title)
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-white border border-teal-300 text-teal-800 text-[11px] font-bold hover:bg-teal-50"
                                >
                                  {b.title}
                                </button>
                              ))}
                            </div>
                          )}

                          {!isInbound && (
                            <div className="flex justify-end items-center gap-1 text-[10px] opacity-75">
                              <span>{m.delivery_status}</span>
                              <CheckCheck className="w-3 h-3" />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  <div ref={chatEndRef} />
                </div>

                {/* Staff Reply Bar + Quick Simulate Patient Reply */}
                <div className="p-4 border-t border-[#E8ECF4] bg-white space-y-2.5">
                  <form onSubmit={handleSendStaffReply} className="flex gap-2">
                    <input
                      type="text"
                      value={staffReply}
                      onChange={(e) => setStaffReply(e.target.value)}
                      placeholder="Reply directly to patient as clinic receptionist (pauses AI)..."
                      className="flex-1 px-4 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-xs font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="submit"
                      className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Send Staff Reply</span>
                    </button>
                  </form>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setSimPhone(selectedConv.phone_number);
                      handleSimulatePatient(e);
                    }}
                    className="flex gap-2 items-center"
                  >
                    <span className="text-[10px] font-bold text-slate-400 uppercase whitespace-nowrap">
                      Simulate Patient Reply:
                    </span>
                    <input
                      type="text"
                      value={simMessage}
                      onChange={(e) => setSimMessage(e.target.value)}
                      placeholder="Type next message as patient..."
                      className="flex-1 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                    />
                    <button
                      type="submit"
                      disabled={isSimulating}
                      className="px-3 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-bold"
                    >
                      Test Bot Reply
                    </button>
                  </form>
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-slate-400 text-xs p-8">
                <MessageSquare className="w-10 h-10 mb-2 text-slate-300" />
                <p className="font-bold text-slate-600">Select a conversation to view chat history</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* TAB C: WHATSAPP CONFIGURATION              */}
      {/* ========================================== */}
      {activeTab === 'whatsapp-config' && config && (
        <form onSubmit={handleSaveConfig} className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-5 text-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-base font-bold text-[#20243A]">Meta WhatsApp Business Cloud API</h3>
              <p className="text-slate-500 mt-0.5">Secrets are encrypted/stored server-side and never exposed to the browser.</p>
            </div>
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={isTestingConn}
              className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Radio className={`w-4 h-4 ${isTestingConn ? 'animate-pulse' : ''}`} />
              <span>{isTestingConn ? 'Verifying with Meta...' : 'Test Cloud API Connection'}</span>
            </button>
          </div>

          {connTestResult && (
            <div className={`p-4 rounded-2xl border space-y-2 ${
              connTestResult.whatsapp?.status === 'CONNECTED'
                ? 'bg-emerald-50 border-emerald-200'
                : connTestResult.whatsapp?.status === 'TEMP_USER_TOKEN'
                ? 'bg-amber-50 border-amber-300'
                : 'bg-rose-50 border-rose-200'
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-[#20243A]">
                  Meta API Status:{' '}
                  <span className={
                    connTestResult.whatsapp?.status === 'CONNECTED'
                      ? 'text-emerald-700'
                      : connTestResult.whatsapp?.status === 'TEMP_USER_TOKEN'
                      ? 'text-amber-800'
                      : 'text-rose-700'
                  }>
                    {connTestResult.whatsapp?.status}
                  </span>{' '}
                  — {connTestResult.whatsapp?.message}
                </p>
              </div>
              {connTestResult.whatsapp?.token_type && (
                <p className="text-slate-700">
                  Token Type: <strong>{connTestResult.whatsapp.token_type}</strong>
                  {connTestResult.whatsapp.token_app_name ? ` • App: ${connTestResult.whatsapp.token_app_name} (${connTestResult.whatsapp.token_app_id})` : ''}
                  {connTestResult.whatsapp.token_user_id ? ` • User ID: ${connTestResult.whatsapp.token_user_id}` : ''}
                  {connTestResult.whatsapp.owner_business_id ? ` • Owner Business: ${connTestResult.whatsapp.owner_business_name || ''} (${connTestResult.whatsapp.owner_business_id})` : ''}
                </p>
              )}
              {connTestResult.whatsapp?.verified_name && (
                <p className="text-slate-700">
                  Verified Number: <strong>{connTestResult.whatsapp.display_phone_number}</strong> • Name:{' '}
                  <strong>{connTestResult.whatsapp.verified_name}</strong>
                  {connTestResult.whatsapp.account_mode ? ` • Mode: ${connTestResult.whatsapp.account_mode}` : ''}
                  {connTestResult.whatsapp.quality_rating ? ` • Quality: ${connTestResult.whatsapp.quality_rating}` : ''}
                </p>
              )}
              {connTestResult.whatsapp?.checks && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 pt-1 text-[11px]">
                  {([
                    ['A. Token & App Identity', connTestResult.whatsapp.checks.token_identity],
                    ['B. Granted Scopes', connTestResult.whatsapp.checks.permissions],
                    ['C. Phone ID Lookup', connTestResult.whatsapp.checks.phone_lookup],
                    ['D. WABA Phone Link', connTestResult.whatsapp.checks.waba_phone_numbers],
                    ['E. WABA App Subscription', connTestResult.whatsapp.checks.waba_subscribed_apps],
                    ['F. Messaging Profile Auth', connTestResult.whatsapp.checks.messaging_asset],
                  ] as Array<[string, any]>).map(([label, chk]) => chk && (
                    <div key={label} className={`px-2.5 py-1.5 rounded-lg border ${chk.ok ? 'bg-white/80 border-emerald-200 text-emerald-800' : 'bg-white/90 border-rose-200 text-rose-800'}`}>
                      <span className="font-bold">{chk.ok ? 'PASS' : 'FAIL'}</span> — {label} (HTTP {chk.http_status ?? 'N/A'})
                      {chk.error?.code ? ` [code ${chk.error.code}${chk.error.error_subcode ? `/${chk.error.error_subcode}` : ''}]` : ''}
                      {chk.error?.fbtrace_id ? ` • trace: ${chk.error.fbtrace_id}` : ''}
                    </div>
                  ))}
                </div>
              )}
              {connTestResult.whatsapp?.error_detail?.message && (
                <p className="text-[11px] font-mono text-rose-800 bg-white/80 p-2 rounded-lg border border-rose-200">
                  Meta Error (HTTP {connTestResult.whatsapp.error_detail.http_status ?? 'N/A'}, code {connTestResult.whatsapp.error_detail.code ?? 'N/A'}
                  {connTestResult.whatsapp.error_detail.error_subcode ? `/${connTestResult.whatsapp.error_detail.error_subcode}` : ''}):{' '}
                  {connTestResult.whatsapp.error_detail.error_user_msg || connTestResult.whatsapp.error_detail.details || connTestResult.whatsapp.error_detail.message}
                  {connTestResult.whatsapp.error_detail.fbtrace_id ? ` [fbtrace_id: ${connTestResult.whatsapp.error_detail.fbtrace_id}]` : ''}
                </p>
              )}
              {Array.isArray(connTestResult.whatsapp?.permissions_granted) && (
                <p className="text-slate-700">
                  Granted Permissions:{' '}
                  <strong>
                    {connTestResult.whatsapp.permissions_granted.length > 0
                      ? connTestResult.whatsapp.permissions_granted.join(', ')
                      : 'None returned'}
                  </strong>
                </p>
              )}
              <p className="text-slate-600">
                Webhook HMAC App Secret:{' '}
                <strong>{connTestResult.whatsapp?.app_secret_configured ? 'Configured' : 'Not configured'}</strong> •{' '}
                Gemini AI Model: <strong>{connTestResult.gemini?.model || config.gemini_model}</strong> (API Key:{' '}
                <strong>{connTestResult.gemini?.api_key_configured ? 'Configured' : 'Not configured — Deterministic Fallback'}</strong>)
              </p>
            </div>
          )}

          <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-blue-950">Central Meta Webhook Router &amp; Embedded Signup</p>
                <p className="text-slate-600">
                  Route all clinics through your central Meta Partner webhook endpoint, or point Meta directly to this clinic&apos;s Supabase Edge Function URL below.
                </p>
              </div>
              <a
                href="/api/meta-embedded-signup"
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold"
              >
                Check Embedded Signup Status
              </a>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={`${typeof window !== 'undefined' ? window.location.origin : ''}/api/meta-webhook`}
                className="flex-1 p-2 bg-white border border-blue-200 rounded-xl font-mono text-slate-700"
              />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(`${window.location.origin}/api/meta-webhook`);
                  showToast('ok', 'Central Meta Webhook Router URL copied');
                }}
                className="px-3 bg-white hover:bg-blue-100 border border-blue-200 rounded-xl font-bold text-blue-800"
              >
                <Copy className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Clinic Edge Webhook Callback URL (HTTPS)</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  value={webhookUrl}
                  className="flex-1 p-2.5 bg-slate-100 border border-slate-200 rounded-xl font-mono text-slate-600"
                />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(webhookUrl);
                    showToast('ok', 'Webhook URL copied');
                  }}
                  className="px-3 bg-slate-100 hover:bg-slate-200 rounded-xl font-bold text-slate-700"
                >
                  <Copy className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Webhook Verify Token</label>
              <input
                type="text"
                value={config.whatsapp_verify_token || ''}
                onChange={(e) => setConfig({ ...config, whatsapp_verify_token: e.target.value })}
                className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-mono font-bold"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">WhatsApp Phone Number ID</label>
              <input
                type="text"
                value={config.whatsapp_phone_number_id || ''}
                onChange={(e) => setConfig({ ...config, whatsapp_phone_number_id: e.target.value })}
                className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-mono"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">WhatsApp Business Account ID (WABA)</label>
              <input
                type="text"
                value={config.whatsapp_business_account_id || ''}
                onChange={(e) => setConfig({ ...config, whatsapp_business_account_id: e.target.value })}
                className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-mono"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold text-slate-700">Meta Access Token (Write-Only)</label>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                    config.whatsapp_access_token_configured
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      : 'bg-amber-100 text-amber-800 border border-amber-200'
                  }`}
                >
                  {config.whatsapp_access_token_configured ? 'Configured' : 'Not configured'}
                </span>
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={waTokenInput}
                onChange={(e) => setWaTokenInput(e.target.value)}
                placeholder={
                  config.whatsapp_access_token_configured
                    ? '•••••••••••••••• (Configured — leave blank to keep existing)'
                    : 'Enter Meta Access Token (stored encrypted server-side)'
                }
                className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-mono"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold text-slate-700">Meta App Secret for HMAC Signature (Write-Only)</label>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                    config.whatsapp_app_secret_configured
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      : 'bg-amber-100 text-amber-800 border border-amber-200'
                  }`}
                >
                  {config.whatsapp_app_secret_configured ? 'Configured' : 'Not configured'}
                </span>
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={waSecretInput}
                onChange={(e) => setWaSecretInput(e.target.value)}
                placeholder={
                  config.whatsapp_app_secret_configured
                    ? '•••••••••••••••• (Configured — leave blank to keep existing)'
                    : 'Enter Meta App Secret (stored encrypted server-side)'
                }
                className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-mono"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer pt-2">
            <input
              type="checkbox"
              checked={config.whatsapp_enabled}
              onChange={(e) => setConfig({ ...config, whatsapp_enabled: e.target.checked })}
              className="rounded text-teal-600"
            />
            <span>Enable Outbound WhatsApp Cloud API Delivery</span>
          </label>

          <div className="flex justify-end pt-3 border-t border-slate-100">
            <button
              type="submit"
              disabled={isSavingConfig}
              className="px-6 py-2.5 rounded-xl bg-[#20243A] text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{isSavingConfig ? 'Saving & Encrypting...' : 'Save WhatsApp Configuration'}</span>
            </button>
          </div>
        </form>
      )}

      {/* ========================================== */}
      {/* TAB D: AI CONFIGURATION                    */}
      {/* ========================================== */}
      {activeTab === 'ai-config' && config && (
        <form onSubmit={handleSaveConfig} className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-5 text-xs">
          <div className="border-b border-slate-100 pb-4 flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-[#20243A]">Google Gemini AI Receptionist Settings</h3>
              <p className="text-slate-500 mt-0.5">Uses official `google-genai` Interactions API with strict backend tool calling.</p>
            </div>
            <label className="flex items-center gap-2 font-bold text-teal-800 bg-teal-50 px-3 py-1.5 rounded-xl border border-teal-200 cursor-pointer">
              <input
                type="checkbox"
                checked={config.ai_enabled}
                onChange={(e) => setConfig({ ...config, ai_enabled: e.target.checked })}
                className="rounded text-teal-600"
              />
              <span>AI Auto-Reply Enabled</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Gemini Model</label>
              <select
                value={config.gemini_model}
                onChange={(e) => setConfig({ ...config, gemini_model: e.target.value })}
                className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-bold"
              >
                <option value="gemini-2.5-flash">gemini-2.5-flash (Recommended Fast Production)</option>
                <option value="gemini-2.5-pro">gemini-2.5-pro (High Accuracy Multilingual)</option>
                <option value="gemini-2.0-flash">gemini-2.0-flash (Fallback Efficient)</option>
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold text-slate-700">Gemini API Key (Write-Only)</label>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                    config.gemini_api_key_configured
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      : 'bg-amber-100 text-amber-800 border border-amber-200'
                  }`}
                >
                  {config.gemini_api_key_configured ? 'Configured' : 'Not configured'}
                </span>
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={geminiKeyInput}
                onChange={(e) => setGeminiKeyInput(e.target.value)}
                placeholder={
                  config.gemini_api_key_configured
                    ? '•••••••••••••••• (Configured — leave blank to keep existing)'
                    : 'Enter GEMINI_API_KEY (stored encrypted server-side)'
                }
                className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-mono"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-bold text-slate-700 mb-1">Additional Receptionist Instructions</label>
              <textarea
                rows={3}
                value={config.system_instructions || ''}
                onChange={(e) => setConfig({ ...config, system_instructions: e.target.value })}
                placeholder="e.g. Always greet warmly and remind acne patients to bring previous creams if visiting for the first time."
                className="w-full p-3 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Auto-Handover on Unknown Queries</label>
              <div className="flex items-center gap-3 p-2.5 bg-[#F7F8FC] rounded-xl border border-[#E8ECF4]">
                <input
                  type="checkbox"
                  checked={config.auto_handover_on_unknown}
                  onChange={(e) => setConfig({ ...config, auto_handover_on_unknown: e.target.checked })}
                  className="rounded text-teal-600"
                />
                <span>Escalate to human after</span>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={config.unknown_threshold}
                  onChange={(e) => setConfig({ ...config, unknown_threshold: Number(e.target.value) || 2 })}
                  className="w-14 p-1 bg-white border border-slate-200 rounded text-center font-bold"
                />
                <span>unresolved turns</span>
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Supported Languages</label>
              <div className="flex gap-3 p-2.5 bg-[#F7F8FC] rounded-xl border border-[#E8ECF4]">
                {['English', 'Hindi', 'Hinglish'].map((lang) => (
                  <label key={lang} className="flex items-center gap-1.5 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.supported_languages.includes(lang)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...config.supported_languages, lang]
                          : config.supported_languages.filter((l) => l !== lang);
                        setConfig({ ...config, supported_languages: next });
                      }}
                      className="rounded text-teal-600"
                    />
                    <span>{lang}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-slate-100">
            <button type="submit" className="px-6 py-2.5 rounded-xl bg-[#20243A] text-white font-bold flex items-center gap-1.5">
              <Save className="w-4 h-4" />
              <span>Save AI Settings</span>
            </button>
          </div>
        </form>
      )}

      {/* ========================================== */}
      {/* TAB E: APPOINTMENT & TEMPLATE CONFIG       */}
      {/* ========================================== */}
      {activeTab === 'appointment-config' && config && (
        <div className="space-y-6">
          <form onSubmit={handleSaveConfig} className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-4 text-xs">
            <h3 className="text-base font-bold text-[#20243A]">Booking, OTP & Reminder Rules</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Advance Booking Window (Days)</label>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={config.advance_booking_days}
                  onChange={(e) => setConfig({ ...config, advance_booking_days: Number(e.target.value) || 30 })}
                  className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Cancellation Cutoff (Hours Before)</label>
                <input
                  type="number"
                  min={0}
                  max={48}
                  value={config.cancellation_cutoff_hours}
                  onChange={(e) => setConfig({ ...config, cancellation_cutoff_hours: Number(e.target.value) || 2 })}
                  className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-bold"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.require_otp_for_cancel_reschedule}
                    onChange={(e) => setConfig({ ...config, require_otp_for_cancel_reschedule: e.target.checked })}
                    className="rounded text-teal-600"
                  />
                  <span>Require OTP for Cancel / Reschedule</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap gap-6 pt-2">
              <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.reminder_24h_enabled}
                  onChange={(e) => setConfig({ ...config, reminder_24h_enabled: e.target.checked })}
                  className="rounded text-teal-600"
                />
                <span>24-Hour Prior Reminder</span>
              </label>
              <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.reminder_2h_enabled}
                  onChange={(e) => setConfig({ ...config, reminder_2h_enabled: e.target.checked })}
                  className="rounded text-teal-600"
                />
                <span>2-Hour Prior Reminder</span>
              </label>
              <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.followup_reminder_enabled}
                  onChange={(e) => setConfig({ ...config, followup_reminder_enabled: e.target.checked })}
                  className="rounded text-teal-600"
                />
                <span>Automated Follow-Up Reminders</span>
              </label>
            </div>

            <div className="flex justify-end pt-2">
              <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#20243A] text-white font-bold flex items-center gap-1.5">
                <Save className="w-4 h-4" />
                <span>Save Rules</span>
              </button>
            </div>
          </form>

          {/* Editable Confirmation & Notification Templates */}
          <div className="bg-white rounded-3xl border border-[#E8ECF4] shadow-xs overflow-hidden">
            <div className="p-5 border-b border-[#E8ECF4]">
              <h3 className="text-base font-bold text-[#20243A]">WhatsApp Message Templates</h3>
              <p className="text-xs text-slate-500">Used for automated confirmations, 24h/2h reminders, reschedules, cancellations & follow-ups.</p>
            </div>
            <div className="divide-y divide-[#E8ECF4]">
              {templates.map((t) => (
                <div key={t.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
                  <div className="space-y-1 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[#20243A] text-sm">{t.template_name}</span>
                      <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 font-bold text-[10px]">{t.template_type}</span>
                    </div>
                    <p className="text-slate-600 whitespace-pre-wrap bg-slate-50 p-3 rounded-xl border border-slate-100 mt-1">
                      {t.template_content}
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      setEditingTemplate(t);
                      setTemplateDraft(t.template_content);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold flex items-center gap-1.5 self-start"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* TAB F: FAQ & OPERATIONAL INFO MANAGEMENT   */}
      {/* ========================================== */}
      {activeTab === 'faqs' && (
        <div className="space-y-6">
          {/* CMS Ground-Truth Operations Form */}
          {clinicSettings && (
            <form onSubmit={handleSaveClinicOperationalFAQ} className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-4 text-xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-base font-bold text-[#20243A] flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-teal-600" />
                    <span>Live Clinic Operations & Emergency Facts (CMS Source of Truth)</span>
                  </h3>
                  <p className="text-slate-500">Directly referenced by the AI Receptionist for location, parking, labs, home visits & emergencies.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Google Maps Link</label>
                  <input
                    type="text"
                    value={clinicSettings.google_maps_url || ''}
                    onChange={(e) => setClinicSettings({ ...clinicSettings, google_maps_url: e.target.value })}
                    placeholder="https://maps.google.com/?q=..."
                    className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Emergency Contact Phone</label>
                  <input
                    type="text"
                    value={clinicSettings.emergency_contact || ''}
                    onChange={(e) => setClinicSettings({ ...clinicSettings, emergency_contact: e.target.value })}
                    placeholder="+91 98765 00000"
                    className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Parking Availability</label>
                  <input
                    type="text"
                    value={clinicSettings.parking_info || ''}
                    onChange={(e) => setClinicSettings({ ...clinicSettings, parking_info: e.target.value })}
                    placeholder="Free basement & street parking available"
                    className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Lab Test Information</label>
                  <input
                    type="text"
                    value={clinicSettings.lab_test_info || ''}
                    onChange={(e) => setClinicSettings({ ...clinicSettings, lab_test_info: e.target.value })}
                    placeholder="Skin biopsy, patch testing, and blood panels available in-house"
                    className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">Emergency Instructions</label>
                  <textarea
                    rows={2}
                    value={clinicSettings.emergency_instructions || ''}
                    onChange={(e) => setClinicSettings({ ...clinicSettings, emergency_instructions: e.target.value })}
                    className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(clinicSettings.home_consultation_available)}
                    onChange={(e) => setClinicSettings({ ...clinicSettings, home_consultation_available: e.target.checked })}
                    className="rounded text-teal-600"
                  />
                  <span>Home Consultations Available</span>
                </label>

                <button type="submit" className="px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold flex items-center gap-1.5">
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Clinic Facts</span>
                </button>
              </div>
            </form>
          )}

          {/* Custom Editable FAQs Table */}
          <div className="bg-white rounded-3xl border border-[#E8ECF4] shadow-xs overflow-hidden">
            <div className="p-5 border-b border-[#E8ECF4] flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#20243A]">Custom Automated FAQs ({faqs.length})</h3>
                <p className="text-xs text-slate-500">Add, edit, enable/disable, or delete clinic FAQs dynamically.</p>
              </div>
              <button
                onClick={() => {
                  setEditingFaq(null);
                  setFaqForm({ question: '', answer: '', category: 'GENERAL', keywords: '', language: 'en', is_active: true });
                  setFaqModalOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-[#20243A] text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Add FAQ</span>
              </button>
            </div>

            <div className="divide-y divide-[#E8ECF4]">
              {faqs.map((f) => (
                <div key={f.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 text-xs">
                  <div className="space-y-1 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold text-[10px]">{f.category}</span>
                      <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${f.is_active ? 'bg-green-50 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                        {f.is_active ? 'Active' : 'Disabled'}
                      </span>
                    </div>
                    <p className="font-bold text-sm text-[#20243A]">{f.question}</p>
                    <p className="text-slate-600">{f.answer}</p>
                    {f.keywords?.length > 0 && (
                      <p className="text-[11px] text-slate-400 font-mono">Keywords: {f.keywords.join(', ')}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleToggleFaq(f)}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-bold text-slate-700"
                    >
                      {f.is_active ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      onClick={() => {
                        setEditingFaq(f);
                        setFaqForm({
                          question: f.question,
                          answer: f.answer,
                          category: f.category,
                          keywords: (f.keywords || []).join(', '),
                          language: f.language,
                          is_active: f.is_active,
                        });
                        setFaqModalOpen(true);
                      }}
                      className="p-2 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDeleteFaq(f.id)}
                      className="p-2 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* FAQ Add/Edit Modal */}
      {faqModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 border border-[#E8ECF4] shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#20243A]">{editingFaq ? 'Edit FAQ' : 'Add New FAQ'}</h3>
              <button onClick={() => setFaqModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveFaq} className="space-y-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Question *</label>
                <input
                  type="text"
                  required
                  value={faqForm.question}
                  onChange={(e) => setFaqForm({ ...faqForm, question: e.target.value })}
                  className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-semibold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Answer *</label>
                <textarea
                  rows={3}
                  required
                  value={faqForm.answer}
                  onChange={(e) => setFaqForm({ ...faqForm, answer: e.target.value })}
                  className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Category</label>
                  <select
                    value={faqForm.category}
                    onChange={(e) => setFaqForm({ ...faqForm, category: e.target.value })}
                    className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-semibold"
                  >
                    <option value="GENERAL">GENERAL</option>
                    <option value="LOCATION">LOCATION</option>
                    <option value="TIMINGS">TIMINGS</option>
                    <option value="FEES">FEES</option>
                    <option value="DOCTORS">DOCTORS</option>
                    <option value="PARKING">PARKING</option>
                    <option value="LAB">LAB</option>
                    <option value="HOME_VISIT">HOME_VISIT</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Keywords (comma separated)</label>
                  <input
                    type="text"
                    value={faqForm.keywords}
                    onChange={(e) => setFaqForm({ ...faqForm, keywords: e.target.value })}
                    placeholder="parking, car, bike"
                    className="w-full p-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setFaqModalOpen(false)} className="px-4 py-2 rounded-xl bg-slate-100 font-bold">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-teal-600 text-white font-bold">
                  Save FAQ
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Template Edit Modal */}
      {editingTemplate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 border border-[#E8ECF4] shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#20243A]">Edit Template: {editingTemplate.template_name}</h3>
              <button onClick={() => setEditingTemplate(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-slate-500">Available variables: {editingTemplate.variables.map((v) => `{{${v}}}`).join(', ')}</p>
            <form onSubmit={handleSaveTemplate} className="space-y-3">
              <textarea
                rows={6}
                value={templateDraft}
                onChange={(e) => setTemplateDraft(e.target.value)}
                className="w-full p-3 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl font-mono text-xs"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditingTemplate(null)} className="px-4 py-2 rounded-xl bg-slate-100 font-bold">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-teal-600 text-white font-bold">
                  Save Template
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
