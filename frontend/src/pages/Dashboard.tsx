import React from 'react';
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
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStatus } from '../context/StatusContext';

export const Dashboard: React.FC = () => {
  const { user } = useAuth();
  const { health } = useStatus();

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 rounded-2xl p-6 text-white shadow-md border border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sky-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Clinic Operational Console</span>
          </div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            Welcome back, {user?.full_name || 'Doctor'}
          </h2>
          <p className="text-slate-300 text-xs mt-1">
            {health?.clinic_name || 'Ponytail Dermatology & Hair Clinic'} &bull; Today's Clinic Schedule & Insights
          </p>
        </div>

        {/* Fast Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          <button className="flex items-center gap-2 bg-sky-600 hover:bg-sky-500 active:bg-sky-700 text-white px-3.5 py-2 rounded-lg text-xs font-semibold shadow-sm transition-all">
            <UserPlus className="w-4 h-4" />
            <span>New Patient</span>
          </button>
          <button className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 active:bg-slate-850 text-white px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-700 transition-all">
            <Calendar className="w-4 h-4" />
            <span>Book Appointment</span>
          </button>
          <button className="flex items-center gap-2 bg-teal-600 hover:bg-teal-500 active:bg-teal-700 text-white px-3.5 py-2 rounded-lg text-xs font-semibold shadow-sm transition-all">
            <Receipt className="w-4 h-4" />
            <span>Quick Invoice</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI 1 */}
        <div className="bg-white p-5 rounded-xl border border-slate-200/80 shadow-sm hover:shadow transition-shadow">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Today's Visits</span>
            <div className="w-8 h-8 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center">
              <Calendar className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-2">18</p>
          <div className="flex items-center gap-1.5 mt-2 text-xs text-emerald-600 font-medium">
            <TrendingUp className="w-3.5 h-3.5" />
            <span>+12% vs last week</span>
          </div>
        </div>

        {/* KPI 2 */}
        <div className="bg-white p-5 rounded-xl border border-slate-200/80 shadow-sm hover:shadow transition-shadow">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Waiting in Clinic</span>
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-amber-600 mt-2">3</p>
          <div className="flex items-center gap-1.5 mt-2 text-xs text-slate-500">
            <span>Avg wait: 11 mins</span>
          </div>
        </div>

        {/* KPI 3 */}
        <div className="bg-white p-5 rounded-xl border border-slate-200/80 shadow-sm hover:shadow transition-shadow">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Completed</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-2">11</p>
          <div className="flex items-center gap-1.5 mt-2 text-xs text-slate-500">
            <span>4 consultations, 7 procedures</span>
          </div>
        </div>

        {/* KPI 4 */}
        <div className="bg-white p-5 rounded-xl border border-slate-200/80 shadow-sm hover:shadow transition-shadow">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Today's Collection</span>
            <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-600 flex items-center justify-center">
              <IndianRupee className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-2">₹ 24,800</p>
          <div className="flex items-center gap-1.5 mt-2 text-xs text-emerald-600 font-medium">
            <span>UPI: ₹18.5k &bull; Cash: ₹6.3k</span>
          </div>
        </div>
      </div>

      {/* Main Sections: Waiting Queue & Today's Schedule */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Waiting Queue Table (2 cols) */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200/80 shadow-sm overflow-hidden flex flex-col">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-bold text-slate-800">Live Waiting Queue</h3>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 text-sky-700">
                3 Patients
              </span>
            </div>
            <button className="text-xs font-semibold text-sky-600 hover:text-sky-700 flex items-center gap-1">
              <span>View Full Queue</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 uppercase tracking-wider font-semibold">
                  <th className="py-2.5 px-4">Token</th>
                  <th className="py-2.5 px-4">Patient Name</th>
                  <th className="py-2.5 px-4">Visit Type</th>
                  <th className="py-2.5 px-4">Doctor</th>
                  <th className="py-2.5 px-4">Wait Time</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-3 px-4 font-mono font-bold text-sky-600">#014</td>
                  <td className="py-3 px-4 font-medium text-slate-800">
                    Aarav Patel (28/M)
                    <p className="text-[10px] text-slate-400 font-mono">PT-2026-0042</p>
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200/60">
                      Acne Follow-up
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-600">Dr. Sarah Jenkins</td>
                  <td className="py-3 px-4 text-slate-500 font-mono">8 mins</td>
                  <td className="py-3 px-4 text-right">
                    <button className="px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded text-[11px] font-semibold transition-colors">
                      Call In
                    </button>
                  </td>
                </tr>

                <tr className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-3 px-4 font-mono font-bold text-sky-600">#015</td>
                  <td className="py-3 px-4 font-medium text-slate-800">
                    Meera Sen (34/F)
                    <p className="text-[10px] text-slate-400 font-mono">PT-2026-0043</p>
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-purple-50 text-purple-700 border border-purple-200/60">
                      Laser Session 3/6
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-600">Dr. Sarah Jenkins</td>
                  <td className="py-3 px-4 text-slate-500 font-mono">14 mins</td>
                  <td className="py-3 px-4 text-right">
                    <button className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-semibold transition-colors">
                      Prep Room
                    </button>
                  </td>
                </tr>

                <tr className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-3 px-4 font-mono font-bold text-sky-600">#016</td>
                  <td className="py-3 px-4 font-medium text-slate-800">
                    Kavita Verma (45/F)
                    <p className="text-[10px] text-slate-400 font-mono">PT-2026-0044</p>
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/60">
                      New Consultation
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-600">Dr. Sarah Jenkins</td>
                  <td className="py-3 px-4 text-slate-500 font-mono">3 mins</td>
                  <td className="py-3 px-4 text-right">
                    <button className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-semibold transition-colors">
                      Waiting
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Clinical & Stock Alerts Sidebar (1 col) */}
        <div className="space-y-4">
          {/* Pharmacy Alerts */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              <h3 className="text-sm font-bold text-slate-800">Pharmacy & Stock Alerts</h3>
            </div>
            <div className="space-y-2.5 text-xs">
              <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200/60 flex items-start justify-between">
                <div>
                  <p className="font-semibold text-amber-900">Isotretinoin 20mg</p>
                  <p className="text-[11px] text-amber-700">Stock: 12 strips (Reorder level: 20)</p>
                </div>
                <span className="text-[10px] font-semibold bg-amber-200 text-amber-900 px-1.5 py-0.5 rounded">
                  Low Stock
                </span>
              </div>

              <div className="p-2.5 rounded-lg bg-rose-50/70 border border-rose-200/60 flex items-start justify-between">
                <div>
                  <p className="font-semibold text-rose-900">Hydroquinone 4% Cream</p>
                  <p className="text-[11px] text-rose-700">Batch HQ-2024 expires in 18 days</p>
                </div>
                <span className="text-[10px] font-semibold bg-rose-200 text-rose-900 px-1.5 py-0.5 rounded">
                  Near Expiry
                </span>
              </div>
            </div>
          </div>

          {/* Quick Clinic Information Card */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-sm">
            <h3 className="text-sm font-bold text-slate-800 mb-2">Clinic Operations</h3>
            <div className="space-y-1.5 text-xs text-slate-600">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Operating Hours</span>
                <span className="font-medium">09:00 AM – 08:00 PM</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Consultation Slot</span>
                <span className="font-medium">15 Minutes</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400">Backup Policy</span>
                <span className="font-medium text-emerald-600">Daily 09:00 PM (Local)</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-400">Offline Resilience</span>
                <span className="font-medium text-sky-600">Fully Enabled</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
