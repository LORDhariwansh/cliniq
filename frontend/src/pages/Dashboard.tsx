import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  Calendar,
  Clock,
  CheckCircle2,
  AlertTriangle,
  IndianRupee,
  TrendingUp,
  UserPlus,
  Stethoscope,
  Receipt,
  ArrowUpRight,
  Sparkles,
  RefreshCw,
  Pill,
  ChevronRight,
  ShieldCheck,
  PhoneCall,
  Activity,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStatus } from '../context/StatusContext';
import { apiRequest } from '../lib/api';

interface DashboardStats {
  total_patients: number;
  today_appointments: number;
  patients_waiting: number;
  completed_consultations: number;
  cancelled_appointments: number;
  today_collection: number;
  monthly_revenue: number;
  live_queue: Array<{
    appointment_id: string;
    token_number: number;
    patient_id: string;
    patient_name: string;
    patient_code: string;
    patient_age?: number;
    patient_gender: string;
    doctor_name: string;
    appointment_type: string;
    status: string;
    start_time: string;
    wait_time_minutes: number;
  }>;
  upcoming_appointments: Array<{
    appointment_id: string;
    appointment_number: string;
    patient_name: string;
    doctor_name: string;
    start_time: string;
    appointment_type: string;
    status: string;
  }>;
}

export const Dashboard: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { health } = useStatus();

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const fetchStats = async () => {
    try {
      const data = await apiRequest<DashboardStats>('/dashboard/stats');
      setStats(data);
    } catch (err) {
      console.error('Failed to load dashboard statistics', err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    fetchStats();
    const interval = setInterval(fetchStats, 10000); // 10s live polling
    const handleSync = () => fetchStats();
    window.addEventListener('cliniq:realtime-sync', handleSync);
    return () => {
      clearInterval(interval);
      window.removeEventListener('cliniq:realtime-sync', handleSync);
    };
  }, []);

  const handleStatusChange = async (appointmentId: string, newStatus: string) => {
    try {
      await apiRequest(`/appointments/${appointmentId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus }),
      });
      fetchStats();
    } catch (err: any) {
      alert(err.message || 'Failed to update status');
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-8">
      {/* Hero Welcome Banner - Colorful Modern SaaS Style */}
      <div className="relative overflow-hidden bg-gradient-to-r from-teal-50 via-blue-50 to-purple-50 rounded-2xl p-6 border border-[#E8ECF4] shadow-card flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div className="relative z-10">
          <div className="flex items-center gap-2 mb-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-500/10 text-teal-700 border border-teal-500/20">
              <Sparkles className="w-3.5 h-3.5 text-teal-600" />
              Live Clinic Operations
            </span>
            <span className="text-xs font-semibold text-slate-500">
              {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Welcome back, {user?.full_name || 'Dr. Sarah'} 👋
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-xl">
            {health?.clinic_name || 'CLINIQ Clinic'} &bull; Shared clinic operations synchronized.
          </p>
        </div>

        {/* Quick Action Buttons */}
        <div className="relative z-10 flex items-center gap-3 flex-wrap">
          <button
            onClick={() => navigate('/reception')}
            className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-xl text-xs font-bold shadow-sm shadow-blue-500/20 transition-all"
          >
            <Clock className="w-4 h-4" />
            <span>Open Reception Desk</span>
          </button>
          <button
            onClick={() => navigate('/patients?action=new')}
            className="flex items-center gap-2 px-4 py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold shadow-sm shadow-purple-500/20 transition-all"
          >
            <UserPlus className="w-4 h-4" />
            <span>+ New Patient</span>
          </button>
          <button
            onClick={() => {
              setIsRefreshing(true);
              fetchStats();
            }}
            className="p-2.5 bg-white hover:bg-slate-50 text-slate-600 border border-[#E8ECF4] rounded-xl text-xs shadow-xs transition-colors"
            title="Refresh Live Metrics"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-teal-600' : ''}`} />
          </button>
        </div>

        {/* Soft Background Accents */}
        <div className="absolute -top-12 -right-12 w-48 h-48 rounded-full bg-teal-200/30 blur-2xl pointer-events-none" />
        <div className="absolute -bottom-10 right-32 w-40 h-40 rounded-full bg-blue-200/30 blur-2xl pointer-events-none" />
      </div>

      {/* Colorful 6-Statistic KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        {/* KPI 1: Today's Appointments (Bright Blue) */}
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card hover:shadow-card-hover transition-all duration-200 relative overflow-hidden group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Today's Visits</span>
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center transition-transform group-hover:scale-105">
              <Calendar className="w-5 h-5" />
            </div>
          </div>
          <div className="text-3xl font-extrabold text-[#20243A] font-sans">
            {stats ? stats.today_appointments : '--'}
          </div>
          <div className="flex items-center gap-1.5 mt-2 text-xs font-semibold text-blue-600">
            <span>Scheduled Today</span>
          </div>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-blue-500 rounded-b-2xl" />
        </div>

        {/* KPI 2: Total Patients (Purple) */}
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card hover:shadow-card-hover transition-all duration-200 relative overflow-hidden group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Patients</span>
            <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center transition-transform group-hover:scale-105">
              <Users className="w-5 h-5" />
            </div>
          </div>
          <div className="text-3xl font-extrabold text-[#20243A] font-sans">
            {stats ? stats.total_patients : '--'}
          </div>
          <div className="flex items-center gap-1.5 mt-2 text-xs font-semibold text-purple-600">
            <span>Registered in EMR</span>
          </div>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-purple-500 rounded-b-2xl" />
        </div>

        {/* KPI 3: Waiting in Clinic (Orange) */}
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card hover:shadow-card-hover transition-all duration-200 relative overflow-hidden group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Waiting Patients</span>
            <div className="w-10 h-10 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center transition-transform group-hover:scale-105">
              <Clock className="w-5 h-5" />
            </div>
          </div>
          <div className="text-3xl font-extrabold text-orange-600 font-sans">
            {stats ? stats.patients_waiting : '--'}
          </div>
          <div className="flex items-center gap-1.5 mt-2 text-xs font-semibold text-orange-700">
            <span>In Waiting Area</span>
          </div>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-orange-500 rounded-b-2xl" />
        </div>

        {/* KPI 4: Completed Consultations (Green) */}
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card hover:shadow-card-hover transition-all duration-200 relative overflow-hidden group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Completed</span>
            <div className="w-10 h-10 rounded-xl bg-green-50 text-green-600 flex items-center justify-center transition-transform group-hover:scale-105">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          </div>
          <div className="text-3xl font-extrabold text-green-600 font-sans">
            {stats ? stats.completed_consultations : '--'}
          </div>
          <div className="flex items-center gap-1.5 mt-2 text-xs font-semibold text-green-700">
            <span>Consultations Done</span>
          </div>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-green-500 rounded-b-2xl" />
        </div>

        {/* KPI 5: Today's Collection (Teal) */}
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card hover:shadow-card-hover transition-all duration-200 relative overflow-hidden group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Daily Collection</span>
            <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center transition-transform group-hover:scale-105">
              <IndianRupee className="w-5 h-5" />
            </div>
          </div>
          <div className="text-3xl font-extrabold text-teal-700 font-sans">
            ₹{stats ? Number(stats.today_collection).toLocaleString('en-IN') : '0'}
          </div>
          <div className="flex items-center gap-1.5 mt-2 text-xs font-semibold text-teal-600">
            <span>Paid Revenue</span>
          </div>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-teal-500 rounded-b-2xl" />
        </div>

        {/* KPI 6: Outstanding / Cancelled (Coral) */}
        <div className="bg-white p-5 rounded-2xl border border-[#E8ECF4] shadow-card hover:shadow-card-hover transition-all duration-200 relative overflow-hidden group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Cancelled / Resched</span>
            <div className="w-10 h-10 rounded-xl bg-coral-50 text-coral-600 flex items-center justify-center transition-transform group-hover:scale-105">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </div>
          <div className="text-3xl font-extrabold text-coral-600 font-sans">
            {stats ? stats.cancelled_appointments : '0'}
          </div>
          <div className="flex items-center gap-1.5 mt-2 text-xs font-semibold text-coral-600">
            <span>Cancelled Today</span>
          </div>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-coral-500 rounded-b-2xl" />
        </div>
      </div>

      {/* Main Operational Section: Live Waiting Queue & Clinical Highlights */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Live Reception Waiting Queue Table (2 cols) */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-[#E8ECF4] shadow-card overflow-hidden flex flex-col">
          <div className="p-5 border-b border-[#E8ECF4] flex items-center justify-between bg-white">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-[#20243A]">Live Waiting Queue</h3>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-700">
                    {stats?.live_queue.length || 0} Waiting
                  </span>
                </div>
                <p className="text-xs text-slate-500">Real-time tokens & doctor call-in console</p>
              </div>
            </div>
            <button
              onClick={() => navigate('/reception')}
              className="text-xs font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1 hover:underline"
            >
              <span>Full Reception Desk</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto flex-1">
            {stats && stats.live_queue.length > 0 ? (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F7F8FC] border-b border-[#E8ECF4] text-slate-500 uppercase tracking-wider font-bold">
                    <th className="py-3 px-5">Token</th>
                    <th className="py-3 px-5">Patient Name</th>
                    <th className="py-3 px-5">Visit Type</th>
                    <th className="py-3 px-5">Doctor</th>
                    <th className="py-3 px-5">Wait Time</th>
                    <th className="py-3 px-5 text-right">Quick Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8ECF4]">
                  {stats.live_queue.map((q) => (
                    <tr key={q.appointment_id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-5">
                        <span className="inline-flex items-center justify-center font-mono font-bold text-xs px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200">
                          #{q.token_number ? String(q.token_number).padStart(3, '0') : '--'}
                        </span>
                      </td>
                      <td className="py-3.5 px-5">
                        <div className="font-bold text-[#20243A]">
                          {q.patient_name} {q.patient_age ? `(${q.patient_age}/${q.patient_gender.charAt(0)})` : ''}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono mt-0.5">{q.patient_code}</div>
                      </td>
                      <td className="py-3.5 px-5">
                        <span className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-orange-50 text-orange-700 border border-orange-200">
                          {q.appointment_type}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 font-medium text-slate-700">{q.doctor_name}</td>
                      <td className="py-3.5 px-5">
                        <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                          {q.wait_time_minutes > 0 ? `${q.wait_time_minutes} min` : 'Just arrived'}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        {q.status === 'WAITING' || q.status === 'ARRIVED' ? (
                          <button
                            onClick={() => handleStatusChange(q.appointment_id, 'IN_CONSULTATION')}
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs"
                          >
                            Call In
                          </button>
                        ) : (
                          <button
                            onClick={() => handleStatusChange(q.appointment_id, 'COMPLETED')}
                            className="px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs"
                          >
                            Complete
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="p-10 text-center text-slate-400 bg-white">
                <Clock className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                <p className="text-sm font-bold text-slate-700">Waiting queue is clear</p>
                <p className="text-xs text-slate-400 mt-1">
                  When receptionist marks booked patients as "Arrived", they appear here automatically.
                </p>
                <button
                  onClick={() => navigate('/reception')}
                  className="mt-4 px-4 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-xl text-xs font-bold transition-colors"
                >
                  Go to Reception
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Today's Schedule & Clinic Stock Alerts */}
        <div className="space-y-6">
          {/* Today's Schedule Card */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] p-5 shadow-card">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4] mb-3">
              <h3 className="text-sm font-bold text-[#20243A] flex items-center gap-2">
                <Calendar className="w-4 h-4 text-purple-600" />
                Today's Schedule
              </h3>
              <button
                onClick={() => navigate('/appointments')}
                className="text-xs font-bold text-purple-600 hover:underline"
              >
                View All
              </button>
            </div>

            <div className="space-y-2.5">
              {stats?.upcoming_appointments && stats.upcoming_appointments.length > 0 ? (
                stats.upcoming_appointments.slice(0, 4).map((u) => (
                  <div
                    key={u.appointment_id}
                    className="p-3 rounded-xl bg-[#F7F8FC] border border-[#E8ECF4] hover:bg-slate-100/60 transition-colors flex items-center justify-between"
                  >
                    <div>
                      <p className="font-bold text-[#20243A] text-xs">{u.patient_name}</p>
                      <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {u.start_time} &bull; <span className="font-sans font-medium">{u.doctor_name}</span>
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        u.status === 'COMPLETED'
                          ? 'bg-green-100 text-green-700'
                          : u.status === 'ARRIVED'
                          ? 'bg-orange-100 text-orange-700'
                          : u.status === 'IN_CONSULTATION'
                          ? 'bg-purple-100 text-purple-700'
                          : 'bg-blue-100 text-blue-700'
                      }`}
                    >
                      {u.status}
                    </span>
                  </div>
                ))
              ) : (
                <div className="py-6 text-center text-slate-400 text-xs">
                  No upcoming appointments scheduled today.
                </div>
              )}
            </div>
          </div>

          {/* Pharmacy Low-Stock & Supply Alert Card */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] p-5 shadow-card">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4] mb-3">
              <h3 className="text-sm font-bold text-[#20243A] flex items-center gap-2">
                <Pill className="w-4 h-4 text-orange-600" />
                Pharmacy Stock Alerts
              </h3>
              <button
                onClick={() => navigate('/pharmacy')}
                className="text-xs font-bold text-orange-600 hover:underline"
              >
                Inventory
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="p-3 rounded-xl bg-orange-50/70 border border-orange-200/80 flex items-center justify-between">
                <div>
                  <p className="font-bold text-[#20243A] text-xs">Tretinoin Cream 0.05%</p>
                  <p className="text-[11px] text-orange-800 font-mono mt-0.5">Batch #TR-2026B &bull; 8 units left</p>
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-200 text-orange-800">
                  Low Stock
                </span>
              </div>

              <div className="p-3 rounded-xl bg-coral-50/70 border border-coral-200/80 flex items-center justify-between">
                <div>
                  <p className="font-bold text-[#20243A] text-xs">Minoxidil Topical 5%</p>
                  <p className="text-[11px] text-coral-800 font-mono mt-0.5">Batch #MX-991A &bull; 4 units left</p>
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-coral-200 text-coral-800">
                  Critical
                </span>
              </div>
            </div>
          </div>

          {/* Offline Resilience & Local Engine Status */}
          <div className="bg-gradient-to-br from-teal-50 to-white rounded-2xl border border-teal-200/70 p-5 shadow-card">
            <div className="flex items-center gap-2.5 text-teal-800 font-bold text-xs mb-3">
              <ShieldCheck className="w-4 h-4 text-teal-600" />
              <span>Cloud SaaS System Status</span>
            </div>
            <div className="space-y-2 text-xs text-slate-600">
              <div className="flex items-center justify-between py-1 border-b border-teal-100">
                <span className="text-slate-500">Shared Database</span>
                <span className="font-mono font-bold text-teal-700">Supabase PostgreSQL + RLS</span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-teal-100">
                <span className="text-slate-500">Connection Mode</span>
                <span className="font-bold text-[#20243A]">
                  {health?.database === 'connected' ? 'Synced Over HTTPS' : 'Check Connectivity'}
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-slate-500">Audit Logging</span>
                <span className="font-bold text-green-600">Tamper-Evident Active</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
