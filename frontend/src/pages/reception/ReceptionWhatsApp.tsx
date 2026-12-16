import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCheck,
  Send,
  Sparkles,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';
import { apiRequest } from '../../lib/api';

const TEMPLATE_PRESETS: Record<string, (name: string) => string> = {
  appointment_reminder: (name) =>
    `Hello ${name || 'Patient'}, reminder for your appointment at Ponytail Dermatology Clinic today. Reply STOP to opt out.`,
  booking_confirmation: (name) =>
    `Hello ${name || 'Patient'}, your consultation booking at Ponytail Dermatology Clinic is confirmed. Please arrive 10 minutes early.`,
  followup_reminder: (name) =>
    `Hello ${name || 'Patient'}, you are due for your dermatology follow-up review at Ponytail Dermatology Clinic. Reply here to book a slot.`,
  rx_ready: (name) =>
    `Hello ${name || 'Patient'}, your digital prescription from Ponytail Dermatology Clinic is ready. Please contact reception for any questions.`,
};

export const ReceptionWhatsApp: React.FC = () => {
  const navigate = useNavigate();
  const [recipient, setRecipient] = useState('+919820111221');
  const [patientName, setPatientName] = useState('Ananya Sharma');
  const [templateType, setTemplateType] = useState('appointment_reminder');
  const [customMsg, setCustomMsg] = useState(TEMPLATE_PRESETS.appointment_reminder('Ananya Sharma'));
  const [isSending, setIsSending] = useState(false);
  const [sentSuccess, setSentSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [recentMessages, setRecentMessages] = useState<any[]>([]);

  const loadJobs = async () => {
    try {
      const jobs = await apiRequest<any[]>('/notifications/jobs?limit=25');
      setRecentMessages(Array.isArray(jobs) ? jobs : []);
    } catch {
      setRecentMessages([]);
    }
  };

  useEffect(() => {
    loadJobs();
  }, []);

  const handleTemplateChange = (nextTemplate: string) => {
    setTemplateType(nextTemplate);
    const builder = TEMPLATE_PRESETS[nextTemplate];
    if (builder) {
      setCustomMsg(builder(patientName));
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSending(true);
    setErrorMsg(null);
    setSentSuccess(false);
    try {
      await apiRequest('/notifications/whatsapp/direct', {
        method: 'POST',
        body: JSON.stringify({
          recipient_phone: recipient.trim(),
          message_text: customMsg.trim(),
        }),
      });
      setSentSuccess(true);
      setTimeout(() => setSentSuccess(false), 4000);
      await loadJobs();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to dispatch WhatsApp message');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#20243A]">WhatsApp Notification Center</h1>
          <p className="text-sm text-slate-500 font-medium">
            Meta Cloud API verified integration for automated appointment reminders & direct patient messaging.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/reception/whatsapp-ai')}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold shadow-xs transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            <span>Open AI Receptionist Console</span>
          </button>
          <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-green-50 border border-green-200 text-green-700 text-xs font-bold">
            <CheckCheck className="w-4 h-4 text-green-600" />
            <span>Meta Cloud API Queue Active</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Dispatch Quick Notification */}
        <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs space-y-5">
          <h2 className="text-sm font-bold text-[#20243A] uppercase tracking-wider">Send Patient WhatsApp</h2>

          {sentSuccess && (
            <div className="p-3.5 rounded-xl bg-green-50 border border-green-200 text-green-800 text-xs font-bold flex items-center gap-2 animate-fadeIn">
              <CheckCircle2 className="w-4 h-4 text-green-600 flex-shrink-0" />
              <span>WhatsApp message queued for delivery!</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSend} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Patient Name</label>
              <input
                type="text"
                required
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-semibold focus:bg-white focus:ring-2 focus:ring-green-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">WhatsApp Phone Number</label>
              <input
                type="tel"
                required
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-semibold focus:bg-white focus:ring-2 focus:ring-green-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Preset Message</label>
              <select
                value={templateType}
                onChange={(e) => handleTemplateChange(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-semibold focus:bg-white focus:ring-2 focus:ring-green-500 focus:outline-none"
              >
                <option value="appointment_reminder">Today's Appointment Reminder</option>
                <option value="booking_confirmation">New Booking Confirmation</option>
                <option value="followup_reminder">Clinical Follow-Up Due</option>
                <option value="rx_ready">Digital Prescription Copy Ready</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Message Text</label>
              <textarea
                required
                rows={4}
                value={customMsg}
                onChange={(e) => setCustomMsg(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-xs font-medium focus:bg-white focus:ring-2 focus:ring-green-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={isSending}
              className="w-full py-3.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:opacity-95 text-white font-bold text-sm shadow-md shadow-emerald-500/20 flex items-center justify-center gap-2 transition-all disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              <span>{isSending ? 'Sending...' : 'Dispatch WhatsApp Now'}</span>
            </button>
          </form>
        </div>

        {/* Right: Live Outbox Log */}
        <div className="lg:col-span-2 bg-white rounded-3xl border border-[#E8ECF4] shadow-xs overflow-hidden">
          <div className="p-5 border-b border-[#E8ECF4] bg-[#F7F8FC] flex items-center justify-between">
            <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Recent WhatsApp Activity Log</h2>
            <button
              type="button"
              onClick={loadJobs}
              className="text-xs font-bold text-teal-600 hover:underline"
            >
              Refresh
            </button>
          </div>
          <div className="divide-y divide-[#E8ECF4]">
            {recentMessages.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-400 font-medium">
                No queued or sent notification jobs yet. Dispatch a message to test!
              </div>
            ) : (
              recentMessages.map((msg) => {
                const payload = msg.payload_json || {};
                const bodyText =
                  payload.message_text ||
                  payload.body ||
                  msg.error_message ||
                  `Template ${msg.template_name || 'direct'}`;
                const createdStr = msg.created_at
                  ? new Date(msg.created_at).toLocaleString()
                  : '';
                return (
                  <div key={msg.id} className="p-5 hover:bg-slate-50/80 transition-colors">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-[#20243A]">
                          {msg.recipient_phone}
                        </span>
                        <span className="text-xs text-slate-400">• {msg.channel}</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200/80">
                        <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{msg.status}</span>
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-100 font-medium">
                      {bodyText}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-2 font-medium">
                      {createdStr} • Template: {msg.template_name || 'direct'}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
