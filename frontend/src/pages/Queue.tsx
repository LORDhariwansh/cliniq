import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  UserCheck,
  Stethoscope,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  RefreshCw,
  UserPlus,
  Play,
  Volume2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

interface QueueItem {
  id: string;
  token_number: number;
  appointment_number: string;
  patient_name: string;
  patient_code: string;
  patient_phone: string;
  doctor_name: string;
  room_name?: string;
  appointment_type: string;
  status: string;
  start_time: string;
}

export const QueuePage: React.FC = () => {
  const navigate = useNavigate();
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeCallout, setActiveCallout] = useState<string | null>(null);

  const fetchQueue = async () => {
    try {
      const data = await apiRequest<QueueItem[]>('/appointments/queue');
      setQueue(data);
    } catch {
      // Ignore
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    fetchQueue();
    const interval = setInterval(fetchQueue, 6000); // 6s live queue refresh
    const handleSync = () => fetchQueue();
    window.addEventListener('cliniq:realtime-sync', handleSync);
    return () => {
      clearInterval(interval);
      window.removeEventListener('cliniq:realtime-sync', handleSync);
    };
  }, []);

  const handleStatusChange = async (appointmentId: string, newStatus: string, token: number, patientName: string) => {
    try {
      await apiRequest(`/appointments/${appointmentId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus }),
      });
      if (newStatus === 'IN_CONSULTATION') {
        setActiveCallout(`Token #${String(token).padStart(3, '0')} (${patientName}) called into Consultation Suite.`);
        setTimeout(() => setActiveCallout(null), 5000);
      }
      fetchQueue();
    } catch (err: any) {
      alert(err.message || 'Failed to update queue');
    }
  };

  return (
    <div className="space-y-6 max-w-6xl pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sky-600 text-xs font-semibold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Front Desk Operations</span>
          </div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Live Waiting Queue</h2>
          <p className="text-slate-500 text-xs mt-0.5">
            Sequential token management, waiting duration tracking, and consultation room call-in.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate('/patients?action=new')}
            className="flex items-center gap-2 px-3.5 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold shadow-sm transition-all"
          >
            <UserPlus className="w-4 h-4" />
            <span>Quick Walk-In Registration</span>
          </button>
          <button
            onClick={() => {
              setIsRefreshing(true);
              fetchQueue();
            }}
            className="p-2 bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 rounded-lg text-xs transition-colors"
            title="Refresh Queue"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-sky-600' : ''}`} />
          </button>
        </div>
      </div>

      {/* Audio / Visual Callout Banner */}
      {activeCallout && (
        <div className="p-4 bg-sky-600 text-white rounded-xl shadow-lg shadow-sky-600/30 flex items-center justify-between animate-fadeIn">
          <div className="flex items-center gap-3">
            <Volume2 className="w-5 h-5 text-sky-200 animate-bounce" />
            <span className="font-bold text-sm tracking-wide">{activeCallout}</span>
          </div>
          <span className="text-xs font-mono text-sky-200">Patient Calling...</span>
        </div>
      )}

      {/* Queue Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Waiting List Column (2 cols) */}
        <div className="md:col-span-2 space-y-3">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-sm font-bold text-slate-800">
              Active Patient Queue ({queue.length})
            </h3>
            <span className="text-xs text-slate-500">Auto-refreshing every 6s</span>
          </div>

          {isLoading ? (
            <div className="p-12 text-center text-slate-400 bg-white rounded-xl border border-slate-200">
              <div className="w-6 h-6 border-2 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
              <span className="text-xs font-mono">Loading live tokens...</span>
            </div>
          ) : queue.length > 0 ? (
            <div className="space-y-2.5">
              {queue.map((item) => (
                <div
                  key={item.id}
                  className={`p-4 rounded-xl border transition-all flex items-center justify-between ${
                    item.status === 'IN_CONSULTATION'
                      ? 'bg-purple-50/80 border-purple-200 shadow-sm'
                      : 'bg-white border-slate-200/80 shadow-sm hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-4">
                    {/* Big Token Number */}
                    <div
                      className={`w-12 h-12 rounded-xl flex items-center justify-center font-mono font-bold text-base flex-shrink-0 ${
                        item.status === 'IN_CONSULTATION'
                          ? 'bg-purple-600 text-white shadow-md shadow-purple-600/30'
                          : 'bg-sky-100 text-sky-800 border border-sky-200'
                      }`}
                    >
                      #{String(item.token_number || 0).padStart(3, '0')}
                    </div>

                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-bold text-slate-900 text-sm">{item.patient_name}</h4>
                        <span className="text-[10px] font-mono text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                          {item.patient_code}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {item.doctor_name} &bull; <span className="font-medium text-slate-700">{item.appointment_type}</span>
                      </p>
                      <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                        Slot: {item.start_time.slice(0, 5)} {item.room_name ? `&bull; Room: ${item.room_name}` : ''}
                      </p>
                    </div>
                  </div>

                  {/* Action Controls */}
                  <div className="flex items-center gap-2">
                    {item.status === 'WAITING' || item.status === 'ARRIVED' ? (
                      <button
                        onClick={() => handleStatusChange(item.id, 'IN_CONSULTATION', item.token_number, item.patient_name)}
                        className="flex items-center gap-1.5 px-3.5 py-2 bg-sky-600 hover:bg-sky-500 active:bg-sky-700 text-white rounded-lg text-xs font-semibold shadow-sm transition-all"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Call In</span>
                      </button>
                    ) : (
                      <button
                        onClick={() => handleStatusChange(item.id, 'COMPLETED', item.token_number, item.patient_name)}
                        className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-sm transition-all"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Complete</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-12 text-center text-slate-400 bg-white rounded-xl border border-slate-200">
              <Clock className="w-10 h-10 mx-auto text-slate-300 mb-2" />
              <p className="text-xs font-bold text-slate-700">Waiting Area is Empty</p>
              <p className="text-[11px] text-slate-400 mt-1">
                Patients marked as "Arrived" or "Waiting" in the appointment schedule will populate this live queue.
              </p>
            </div>
          )}
        </div>

        {/* Queue Summary & Quick Instructions (1 col) */}
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-sm">
            <h3 className="text-sm font-bold text-slate-800 mb-3">Queue Workflow Guide</h3>
            <div className="space-y-3 text-xs text-slate-600">
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center font-bold text-[10px] flex-shrink-0 mt-0.5">
                  1
                </span>
                <p>
                  <strong className="text-slate-800">Check-in at Front Desk:</strong> When a patient arrives, mark them as
                  <strong> Arrived</strong> or <strong>Waiting</strong>.
                </p>
              </div>

              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center font-bold text-[10px] flex-shrink-0 mt-0.5">
                  2
                </span>
                <p>
                  <strong className="text-slate-800">Consultation Call-In:</strong> Click <strong>Call In</strong> when Dr. Sarah
                  Jenkins is ready. Token will announce on clinic display.
                </p>
              </div>

              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-[10px] flex-shrink-0 mt-0.5">
                  3
                </span>
                <p>
                  <strong className="text-slate-800">Encounter Complete:</strong> Click <strong>Complete</strong> when the doctor
                  finalizes notes and prescription.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
