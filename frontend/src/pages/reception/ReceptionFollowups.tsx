import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BellRing,
  Calendar,
  CheckCircle2,
  Phone,
  Send,
  AlertCircle,
  RefreshCw
} from 'lucide-react';
import { apiRequest } from '../../lib/api';

interface FollowUpItem {
  id: string;
  patient_id: string;
  patient_code: string;
  patient_name: string;
  phone: string;
  diagnosis: string;
  original_visit_date: string;
  due_date: string;
  days_overdue: number;
  status: 'DUE' | 'NOTIFIED' | 'BOOKED';
}

export const ReceptionFollowups: React.FC = () => {
  const navigate = useNavigate();
  const [followups, setFollowups] = useState<FollowUpItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [sentNotice, setSentNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadFollowups = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const data = await apiRequest<FollowUpItem[]>('/consultations/follow-ups');
      setFollowups(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load clinical follow-up queue.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadFollowups();
  }, []);

  const handleSendReminder = async (item: FollowUpItem) => {
    setErrorMsg(null);
    try {
      await apiRequest('/notifications/whatsapp/direct', {
        method: 'POST',
        body: JSON.stringify({
          recipient_phone: item.phone,
          message_text: `Hello ${item.patient_name}, you are due for your dermatology follow-up review (${item.diagnosis}) on ${item.due_date} at Ponytail Dermatology Clinic. Reply BOOK to schedule your slot.`,
        }),
      });
      setFollowups((prev) => prev.map((f) => (f.id === item.id ? { ...f, status: 'NOTIFIED' } : f)));
      setSentNotice(`WhatsApp follow-up reminder queued for ${item.patient_name} (${item.phone})`);
      setTimeout(() => setSentNotice(null), 4000);
    } catch (err: any) {
      setErrorMsg(err?.message || `Unable to send reminder to ${item.patient_name}`);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="bg-white p-6 rounded-3xl border border-[#E8ECF4] shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#20243A]">Patient Follow-Up Tracker</h1>
          <p className="text-sm text-slate-500 font-medium">
            Review clinical follow-ups set during doctor consultations and dispatch WhatsApp reminders.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-orange-50 border border-orange-200 text-orange-700 text-xs font-bold">
            <BellRing className="w-4 h-4 text-orange-600" />
            <span>{followups.filter((f) => f.status === 'DUE').length} Pending Follow-Ups</span>
          </div>
          <button
            onClick={loadFollowups}
            className="p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700"
            title="Refresh Follow-Ups"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {sentNotice && (
        <div className="p-4 rounded-2xl bg-green-50 border border-green-200 flex items-center gap-3 text-green-800 text-sm font-semibold animate-fadeIn">
          <CheckCircle2 className="w-5 h-5 text-green-600" />
          <span>{sentNotice}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-center gap-3 text-rose-800 text-sm font-semibold">
          <AlertCircle className="w-5 h-5 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="bg-white rounded-3xl border border-[#E8ECF4] shadow-xs overflow-hidden">
        {followups.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 font-medium">
            No clinical follow-up dates recorded from consultations yet. Finalize a consultation with follow-up days to see it here!
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F7F8FC] text-slate-500 font-semibold text-xs border-b border-[#E8ECF4]">
              <tr>
                <th className="py-3 px-5">Patient Name</th>
                <th className="py-3 px-5">Clinical Condition</th>
                <th className="py-3 px-5">Last Visit</th>
                <th className="py-3 px-5">Due Date</th>
                <th className="py-3 px-5">Follow-Up Status</th>
                <th className="py-3 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8ECF4]">
              {followups.map((f) => (
                <tr key={f.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-4 px-5">
                    <p className="font-bold text-[#20243A] text-base">
                      {f.patient_name} <span className="text-xs font-mono text-slate-400">({f.patient_code})</span>
                    </p>
                    <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                      <Phone className="w-3 h-3" />
                      {f.phone}
                    </p>
                  </td>
                  <td className="py-4 px-5 font-medium text-slate-700">{f.diagnosis}</td>
                  <td className="py-4 px-5 text-slate-600 font-medium">{f.original_visit_date}</td>
                  <td className="py-4 px-5">
                    <p className="font-bold text-[#20243A]">{f.due_date}</p>
                    {f.days_overdue > 0 && (
                      <span className="text-[11px] font-bold text-red-600">
                        {f.days_overdue} days overdue
                      </span>
                    )}
                  </td>
                  <td className="py-4 px-5">
                    {f.status === 'DUE' && (
                      <span className="px-3 py-1 rounded-full text-xs font-bold bg-orange-100 text-orange-700">
                        Due for Review
                      </span>
                    )}
                    {f.status === 'NOTIFIED' && (
                      <span className="px-3 py-1 rounded-full text-xs font-bold bg-green-100 text-green-700">
                        WhatsApp Sent
                      </span>
                    )}
                    {f.status === 'BOOKED' && (
                      <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-700">
                        Follow-Up Booked
                      </span>
                    )}
                  </td>
                  <td className="py-4 px-5 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => handleSendReminder(f)}
                        className="px-3.5 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition-all"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Remind</span>
                      </button>
                      <button
                        onClick={() => navigate(`/reception/appointments?action=book&patient=${f.patient_id}`)}
                        className="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs flex items-center gap-1.5 transition-all"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        <span>Book</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
