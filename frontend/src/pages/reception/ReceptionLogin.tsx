import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  Lock,
  User,
  Eye,
  EyeOff,
  AlertCircle,
  Clock,
  CheckCircle2,
  CalendarCheck,
  ShieldCheck,
  ArrowRight
} from 'lucide-react';
import { CliniqLogo } from '../../components/common/CliniqLogo';

export const ReceptionLogin: React.FC = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { receptionLogin, resetPassword } = useAuth();
  const navigate = useNavigate();

  const handleForgot = async () => {
    setError(null);
    setNotice(null);
    if (!username.trim()) {
      setError('Enter your reception staff email first, then click Forgot Password.');
      return;
    }
    try {
      await resetPassword(username);
      setNotice('Password reset instructions sent if this email is registered.');
    } catch (err: any) {
      setError(err?.message || 'Unable to trigger password reset.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !password) {
      setError('Please enter your reception email / username and password');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await receptionLogin(username, password);
      navigate('/reception/dashboard');
    } catch (err: any) {
      setError(err.message || 'Authentication failed. Please verify credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-screen flex bg-gradient-to-br from-blue-50 via-teal-50 to-[#F7F8FC] text-[#20243A]">
      {/* Left Visual Brand Column */}
      <div className="hidden lg:flex lg:w-1/2 p-12 flex-col justify-between relative overflow-hidden bg-white border-r border-[#E8ECF4]">
        {/* Soft background ambient glow */}
        <div className="absolute -top-24 -left-24 w-96 h-96 bg-blue-100 rounded-full blur-3xl opacity-70 pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-96 h-96 bg-teal-100 rounded-full blur-3xl opacity-70 pointer-events-none" />

        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <CliniqLogo size="lg" variant="reception" />
            <div>
              <h1 className="text-xl font-extrabold text-[#20243A] tracking-tight">CLINIQ</h1>
              <p className="text-xs font-semibold text-blue-600 uppercase tracking-wider">
                Clinic Management System • Reception Desk
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 max-w-md my-auto space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-xs font-bold">
            <Clock className="w-4 h-4 text-blue-600" />
            Front-Desk &amp; Patient Queue Operations
          </div>
          
          <h2 className="text-3xl font-extrabold text-[#20243A] tracking-tight leading-snug">
            Streamlined Front-Desk Workflow for Fast Patient Care
          </h2>
          
          <p className="text-slate-600 text-base leading-relaxed">
            Register walk-ins in seconds, synchronize live doctor queues, generate receipts, and coordinate WhatsApp reminders across your clinic workstations.
          </p>

          <div className="space-y-3 pt-2">
            <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
              <div className="w-6 h-6 rounded-full bg-green-100 text-green-700 flex items-center justify-center flex-shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <span>1-Click Patient Check-In &amp; Live Doctor Queue Sync</span>
            </div>
            <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
              <div className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center flex-shrink-0">
                <CalendarCheck className="w-4 h-4" />
              </div>
              <span>Collision-free appointment scheduling with WhatsApp confirmation</span>
            </div>
            <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
              <div className="w-6 h-6 rounded-full bg-teal-100 text-teal-700 flex items-center justify-center flex-shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <span>Role-isolated access with private document storage</span>
            </div>
          </div>
        </div>

        <div className="relative z-10 pt-6 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>CLINIQ – Clinic Management System v1.0.0</span>
          <span>Cloud Web Platform (Real-Time Sync)</span>
        </div>
      </div>

      {/* Right Login Box */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white p-8 sm:p-10 rounded-3xl border border-[#E8ECF4] shadow-xl shadow-slate-200/50">
          <div className="mb-8">
            <div className="flex items-center justify-between">
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-800">
                Reception Terminal
              </span>
              <span className="text-[11px] font-semibold text-slate-400">CLINIQ Web App</span>
            </div>
            <h3 className="text-2xl font-bold text-[#20243A] mt-3">Welcome, Reception Staff</h3>
            <p className="text-slate-500 text-sm mt-1">
              Sign in with your dedicated reception staff email or username.
            </p>
          </div>

          {notice && (
            <div className="mb-6 p-4 rounded-xl bg-green-50 border border-green-200 flex items-start gap-3 text-green-800 text-sm animate-fadeIn">
              <CheckCircle2 className="w-5 h-5 flex-shrink-0 mt-0.5 text-green-600" />
              <p className="text-xs font-semibold">{notice}</p>
            </div>
          )}

          {error && (
            <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 flex items-start gap-3 text-red-700 text-sm animate-fadeIn">
              <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Sign-in failed</p>
                <p className="text-xs mt-0.5 text-red-600">{error}</p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                Staff Username
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <User className="w-5 h-5" />
                </div>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. reception"
                  className="w-full pl-11 pr-4 py-3 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-base text-[#20243A] font-medium placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <Lock className="w-5 h-5" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-11 pr-11 py-3 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-base text-[#20243A] font-medium placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500"
                />
                <span className="text-xs font-semibold text-slate-600">Keep me signed in on this terminal</span>
              </label>

              <button
                type="button"
                onClick={handleForgot}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800"
              >
                Forgot Password?
              </button>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-[#4776E6] to-[#0F9D91] hover:opacity-95 text-white font-bold text-base shadow-lg shadow-blue-500/25 flex items-center justify-center gap-2 transition-all transform active:scale-[0.99] disabled:opacity-50"
            >
              {isSubmitting ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Open Reception Desk</span>
                  <ArrowRight className="w-5 h-5" />
                </>
              )}
            </button>
          </form>

          {/* Quick links to Doctor, Admin & Clinic Onboarding */}
          <div className="mt-8 pt-6 border-t border-slate-100 space-y-3 text-xs text-slate-500">
            <div className="flex items-center justify-between">
              <span>Other portals:</span>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => navigate('/doctor/login')}
                  className="font-semibold text-teal-600 hover:underline"
                >
                  Doctor →
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/pharmacist/login')}
                  className="font-semibold text-emerald-700 hover:underline"
                >
                  Pharmacist →
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/book')}
                  className="font-semibold text-blue-600 hover:underline"
                >
                  Online Booking →
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/patient/login')}
                  className="font-semibold text-blue-600 hover:underline"
                >
                  Patient Portal →
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/admin/login')}
                  className="font-semibold text-slate-600 hover:underline"
                >
                  Vendor Admin →
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span>Connect another clinic Supabase workspace:</span>
              <button
                onClick={() => navigate('/onboarding')}
                className="font-bold text-blue-600 hover:underline"
              >
                Clinic Onboarding / Switcher →
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
