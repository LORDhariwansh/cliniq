import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  Stethoscope,
  Lock,
  User,
  Eye,
  EyeOff,
  AlertCircle,
  FileCheck2,
  Camera,
  Activity,
  ArrowRight
} from 'lucide-react';
import { CliniqLogo } from '../../components/common/CliniqLogo';

export const DoctorLogin: React.FC = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { doctorLogin, resetPassword } = useAuth();
  const navigate = useNavigate();

  const handleForgot = async () => {
    setError(null);
    setNotice(null);
    if (!username.trim()) {
      setError('Enter your doctor email first, then click Forgot Password.');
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
      setError('Please enter your doctor email / username and password');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await doctorLogin(username, password);
      navigate('/doctor/dashboard');
    } catch (err: any) {
      setError(err.message || 'Authentication failed. Please verify credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-screen flex bg-gradient-to-br from-teal-50 via-purple-50 to-[#F7F8FC] text-[#20243A]">
      {/* Left Visual Brand Column */}
      <div className="hidden lg:flex lg:w-1/2 p-12 flex-col justify-between relative overflow-hidden bg-white border-r border-[#E8ECF4]">
        {/* Soft background ambient glow */}
        <div className="absolute -top-24 -left-24 w-96 h-96 bg-teal-100 rounded-full blur-3xl opacity-70 pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-96 h-96 bg-purple-100 rounded-full blur-3xl opacity-70 pointer-events-none" />

        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <CliniqLogo size="lg" variant="doctor" />
            <div>
              <h1 className="text-xl font-extrabold text-[#20243A] tracking-tight">CLINIQ</h1>
              <p className="text-xs font-semibold text-teal-600 uppercase tracking-wider">
                Clinic Management System • Doctor Portal
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 max-w-md my-auto space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-teal-50 border border-teal-200 text-teal-700 text-xs font-bold">
            <Stethoscope className="w-4 h-4 text-teal-600" />
            Specialized Dermatology Clinical EMR
          </div>
          
          <h2 className="text-3xl font-extrabold text-[#20243A] tracking-tight leading-snug">
            Calm, Automated &amp; Minimal-Click Consultation Suite
          </h2>
          
          <p className="text-slate-600 text-base leading-relaxed">
            Instant patient history, 1-click clinical templates for Acne, Melasma &amp; Eczema, interactive body mapping, before-and-after photo comparisons, and automatic prescription PDF generation.
          </p>

          <div className="space-y-3 pt-2">
            <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
              <div className="w-6 h-6 rounded-full bg-teal-100 text-teal-700 flex items-center justify-center flex-shrink-0">
                <FileCheck2 className="w-4 h-4" />
              </div>
              <span>One-Click Clinical Templates &amp; Diagnosis Catalogue</span>
            </div>
            <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
              <div className="w-6 h-6 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center flex-shrink-0">
                <Camera className="w-4 h-4" />
              </div>
              <span>Private Clinical Photography with Before / After Comparison</span>
            </div>
            <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
              <div className="w-6 h-6 rounded-full bg-orange-100 text-orange-700 flex items-center justify-center flex-shrink-0">
                <Activity className="w-4 h-4" />
              </div>
              <span>Live Sync with Reception Workstation &amp; Queue</span>
            </div>
          </div>
        </div>

        <div className="relative z-10 pt-6 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>CLINIQ – Clinic Management System v1.0.0</span>
          <span>Cloud Web EMR (Real-Time Sync)</span>
        </div>
      </div>

      {/* Right Login Box */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white p-8 sm:p-10 rounded-3xl border border-[#E8ECF4] shadow-xl shadow-slate-200/50">
          <div className="mb-8">
            <div className="flex items-center justify-between">
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-teal-100 text-teal-800">
                Doctor Consultation Suite
              </span>
              <span className="text-[11px] font-semibold text-slate-400">CLINIQ Web App</span>
            </div>
            <h3 className="text-2xl font-bold text-[#20243A] mt-3">Doctor Sign-In</h3>
            <p className="text-slate-500 text-sm mt-1">
              Sign in with your dedicated doctor credentials to access consultations, records, and prescriptions.
            </p>
          </div>

          {notice && (
            <div className="mb-6 p-4 rounded-xl bg-green-50 border border-green-200 flex items-start gap-3 text-green-800 text-sm animate-fadeIn">
              <FileCheck2 className="w-5 h-5 flex-shrink-0 mt-0.5 text-green-600" />
              <p className="text-xs font-semibold">{notice}</p>
            </div>
          )}

          {error && (
            <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 flex items-start gap-3 text-red-700 text-sm animate-fadeIn">
              <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Authentication failed</p>
                <p className="text-xs mt-0.5 text-red-600">{error}</p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                Doctor Email / Username
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <User className="w-5 h-5" />
                </div>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="doctor@clinic.com"
                  className="w-full pl-11 pr-4 py-3 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-base text-[#20243A] font-medium placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition-all"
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
                  className="w-full pl-11 pr-11 py-3 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-base text-[#20243A] font-medium placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition-all"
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
                  className="w-4 h-4 text-teal-600 rounded border-slate-300 focus:ring-teal-500"
                />
                <span className="text-xs font-semibold text-slate-600">Keep signed in on this workstation</span>
              </label>

              <button
                type="button"
                onClick={handleForgot}
                className="text-xs font-semibold text-teal-600 hover:text-teal-800"
              >
                Forgot Password?
              </button>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-[#0F9D91] via-[#4776E6] to-[#8B5CF6] hover:opacity-95 text-white font-bold text-base shadow-lg shadow-teal-500/25 flex items-center justify-center gap-2 transition-all transform active:scale-[0.99] disabled:opacity-50"
            >
              {isSubmitting ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Enter Consultation Suite</span>
                  <ArrowRight className="w-5 h-5" />
                </>
              )}
            </button>
          </form>

          {/* Quick links to Reception, Admin & Clinic Onboarding */}
          <div className="mt-8 pt-6 border-t border-slate-100 space-y-3 text-xs text-slate-500">
            <div className="flex items-center justify-between">
              <span>Other portals:</span>
              <div className="flex gap-4">
                <button
                  onClick={() => navigate('/reception/login')}
                  className="font-semibold text-blue-600 hover:underline"
                >
                  ← Reception Desk
                </button>
                <button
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
                className="font-bold text-teal-600 hover:underline"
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
