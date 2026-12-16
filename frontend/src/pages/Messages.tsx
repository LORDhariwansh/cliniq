import React, { useState, useEffect } from 'react';
import {
  MessageSquare,
  Send,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Clock,
  Check,
  CheckCheck,
  Phone,
  User,
  Sparkles,
  Zap,
  Globe,
  Smartphone,
  ShieldCheck,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

interface NotificationJob {
  id: string;
  channel: string;
  event_type: string;
  recipient_phone: string;
  template_name: string;
  rendered_message?: string;
  status: string;
  retry_count: number;
  max_retries: number;
  last_error?: string;
  provider_message_id?: string;
  sent_at?: string;
  delivered_at?: string;
  created_at: string;
  patient_name?: string;
}

interface WhatsAppTemplate {
  id: string;
  template_name: string;
  category: string;
  language: string;
  body_text: string;
}

interface PatientOption {
  id: string;
  patient_id: string;
  first_name: string;
  last_name: string;
  phone: string;
}

export const MessagesPage: React.FC = () => {
  const [jobs, setJobs] = useState<NotificationJob[]>([]);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [apiStatus, setApiStatus] = useState<any>({
    enabled: true,
    phone_number_id: '109848123019',
    token_configured: true,
  });

  const [isLoading, setIsLoading] = useState(false);
  const [isProcessingQueue, setIsProcessingQueue] = useState(false);

  // Direct Message Composer Form
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('+91');
  const [messageText, setMessageText] = useState(
    'Hello, this is a message from Ponytail Dermatology Clinic regarding your consultation appointment.'
  );

  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  useEffect(() => {
    fetchInitialData();
  }, []);

  const fetchInitialData = async () => {
    setIsLoading(true);
    try {
      const [stData, tmplData, jobsData, pData] = await Promise.all([
        apiRequest<any>('/notifications/status'),
        apiRequest<WhatsAppTemplate[]>('/notifications/templates'),
        apiRequest<NotificationJob[]>('/notifications/jobs'),
        apiRequest<any[]>('/patients'),
      ]);

      setApiStatus(stData);
      setTemplates(tmplData);
      setJobs(jobsData);
      setPatients(
        pData.map((p) => ({
          id: p.id,
          patient_id: p.patient_id,
          first_name: p.first_name,
          last_name: p.last_name,
          phone: p.phone,
        }))
      );
      if (pData.length > 0) {
        setSelectedPatientId(pData[0].id);
        setRecipientPhone(pData[0].phone?.startsWith('+') ? pData[0].phone : `+91${pData[0].phone}`);
      }
    } catch (err) {
      console.error('Failed to load messaging data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handlePatientSelect = (pId: string) => {
    setSelectedPatientId(pId);
    const p = patients.find((pt) => pt.id === pId);
    if (p && p.phone) {
      setRecipientPhone(p.phone.startsWith('+') ? p.phone : `+91${p.phone}`);
    }
  };

  const handleApplyTemplate = (tmpl: WhatsAppTemplate) => {
    setMessageText(tmpl.body_text);
    setSuccessMessage(`Loaded template "${tmpl.template_name}"`);
    setTimeout(() => setSuccessMessage(null), 3000);
  };

  const handleSendDirect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipientPhone.trim() || !messageText.trim()) {
      setErrorMessage('Please enter recipient phone number and message content');
      return;
    }

    setIsSending(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const payload = {
      recipient_phone: recipientPhone.trim(),
      message_text: messageText.trim(),
      patient_id: selectedPatientId || null,
    };

    try {
      await apiRequest('/notifications/direct', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setSuccessMessage('Message dispatched to WhatsApp Cloud queue!');
      fetchInitialData();
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to send WhatsApp message');
    } finally {
      setIsSending(false);
    }
  };

  const handleTriggerQueueWorker = async () => {
    setIsProcessingQueue(true);
    try {
      await apiRequest('/notifications/worker/trigger', { method: 'POST' });
      setSuccessMessage('Outbound durable queue worker executed successfully!');
      fetchInitialData();
    } catch (err: any) {
      setErrorMessage(err.message || 'Worker execution failed');
    } finally {
      setIsProcessingQueue(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Notifications */}
      {successMessage && (
        <div className="p-4 bg-green-50 border border-green-200 text-green-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-green-600" />
          <span>{successMessage}</span>
        </div>
      )}
      {errorMessage && (
        <div className="p-4 bg-coral-50 border border-coral-200 text-coral-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <AlertCircle className="w-4 h-4 text-coral-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Header Card */}
      <div className="bg-white p-6 rounded-2xl border border-[#E8ECF4] shadow-card flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-green-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Official Meta Cloud API</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            WhatsApp Clinic Inbox & Notifications
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Appointment confirmations, reminder triggers, digital prescription dispatches, and durable offline queue.
          </p>
        </div>

        <button
          onClick={handleTriggerQueueWorker}
          disabled={isProcessingQueue}
          className="flex items-center gap-2 px-4 py-2.5 bg-green-600 hover:bg-green-700 text-white rounded-xl text-xs font-bold shadow-md shadow-green-500/25 transition-all disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${isProcessingQueue ? 'animate-spin' : ''}`} />
          <span>Process Pending Queue</span>
        </button>
      </div>

      {/* 2-Column: Composer & WhatsApp Bubble Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Direct Message Composer & Templates (7 cols) */}
        <div className="lg:col-span-7 space-y-6">
          {/* Templates Strip */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-5 space-y-3">
            <h3 className="font-bold text-[#20243A] text-xs uppercase tracking-wider flex items-center gap-2">
              <Zap className="w-4 h-4 text-green-600" />
              Standardized WhatsApp Templates
            </h3>
            <div className="flex flex-wrap gap-2">
              {templates.map((tpl) => (
                <button
                  key={tpl.id}
                  onClick={() => handleApplyTemplate(tpl)}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#F7F8FC] hover:bg-green-50 hover:text-green-700 hover:border-green-300 text-slate-700 border border-[#E8ECF4] transition-all flex items-center gap-1.5"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
                  <span>{tpl.template_name}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Composer Form */}
          <form onSubmit={handleSendDirect} className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-[#20243A] flex items-center gap-2 pb-3 border-b border-[#E8ECF4]">
              <MessageSquare className="w-4 h-4 text-green-600" />
              Direct Message Composer
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Select Patient</label>
                <select
                  value={selectedPatientId}
                  onChange={(e) => handlePatientSelect(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                >
                  <option value="">Custom Recipient</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.first_name} {p.last_name} ({p.phone})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">WhatsApp Mobile *</label>
                <input
                  type="text"
                  required
                  value={recipientPhone}
                  onChange={(e) => setRecipientPhone(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 font-mono text-[#20243A] font-bold"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Message Body</label>
              <textarea
                rows={4}
                required
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] focus:bg-white focus:outline-none focus:border-green-500"
              />
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={isSending}
                className="px-6 py-2.5 bg-green-600 hover:bg-green-700 active:bg-green-800 text-white rounded-xl font-bold text-xs shadow-md shadow-green-500/20 transition-all flex items-center gap-2 disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span>{isSending ? 'Sending...' : 'Send WhatsApp Message'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* Right Column: WhatsApp Smartphone Live Preview (5 cols) */}
        <div className="lg:col-span-5">
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 flex flex-col items-center">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3 flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-green-600" />
              Patient Smartphone Preview
            </span>

            {/* Mock Smartphone Frame */}
            <div className="w-full max-w-xs rounded-3xl border-4 border-slate-800 overflow-hidden shadow-2xl bg-[#ECE5DD] flex flex-col">
              {/* WhatsApp App Bar */}
              <div className="bg-[#075E54] text-white p-3 flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center font-bold text-xs">
                  P
                </div>
                <div>
                  <h4 className="font-bold text-xs leading-tight">Ponytail Dermatology Clinic</h4>
                  <p className="text-[10px] text-green-200">Official Business Account</p>
                </div>
              </div>

              {/* Chat Bubble Canvas */}
              <div className="p-4 space-y-3 min-h-[260px] flex flex-col justify-end">
                <div className="self-end max-w-[85%] bg-[#DCF8C6] p-3 rounded-2xl rounded-tr-none shadow-xs text-xs text-slate-800 space-y-1">
                  <p className="leading-relaxed whitespace-pre-wrap">{messageText}</p>
                  <div className="flex items-center justify-end gap-1 text-[10px] text-slate-500">
                    <span>10:42 AM</span>
                    <CheckCheck className="w-3.5 h-3.5 text-blue-500" />
                  </div>
                </div>
              </div>

              {/* Chat Input Placeholder */}
              <div className="bg-[#F0F0F0] p-2 flex items-center gap-2 border-t border-slate-300">
                <div className="flex-1 bg-white rounded-full px-3 py-1.5 text-[11px] text-slate-400">
                  Message
                </div>
                <div className="w-7 h-7 rounded-full bg-[#128C7E] flex items-center justify-center text-white">
                  <Send className="w-3 h-3" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Outbound Durable Jobs Queue Table */}
      <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card overflow-hidden">
        <div className="p-4 border-b border-[#E8ECF4] flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#20243A]">
            Outbound Notification Queue ({jobs.length})
          </h3>
          <span className="text-xs text-slate-400">Auto-queues locally when offline</span>
        </div>

        <div className="overflow-x-auto">
          {jobs.length > 0 ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F8FC] border-b border-[#E8ECF4] text-slate-500 uppercase tracking-wider font-bold">
                  <th className="py-3 px-5">Recipient Phone</th>
                  <th className="py-3 px-5">Template / Event</th>
                  <th className="py-3 px-5">Message Preview</th>
                  <th className="py-3 px-5">Queue Status</th>
                  <th className="py-3 px-5 text-right">Created At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8ECF4]">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3.5 px-5 font-mono font-bold text-[#20243A]">
                      {job.recipient_phone}
                    </td>
                    <td className="py-3.5 px-5 font-semibold text-slate-700">
                      {job.template_name || job.event_type}
                    </td>
                    <td className="py-3.5 px-5 text-slate-500 max-w-xs truncate">
                      {job.rendered_message || 'Template payload'}
                    </td>
                    <td className="py-3.5 px-5">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          job.status === 'DELIVERED' || job.status === 'SENT'
                            ? 'bg-green-100 text-green-800'
                            : job.status === 'FAILED'
                            ? 'bg-coral-100 text-coral-800'
                            : 'bg-orange-100 text-orange-800'
                        }`}
                      >
                        {job.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 font-mono text-slate-400 text-right">
                      {job.created_at.slice(0, 16).replace('T', ' ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-8 text-center text-slate-400 text-xs">
              No pending jobs in the notification queue.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
