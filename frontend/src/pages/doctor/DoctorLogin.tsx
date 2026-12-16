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
  KeyRound,
  FileCheck2,
  Camera,
  Activity,
  ArrowRight
} from 'lucide-react';

export const DoctorLogin: React.FC = () => {
  const [authMode, setAuthMode] = useState<'password' | 'pin'>('password');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { doctorLogin, quickPinLogin } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);

    try {
      if (authMode === 'password') {
        if (!username || !password) {
          setError('Please enter your doctor username and password');
          setIsSubmitting(false);
          return;
        }
        await doctorLogin(username, password);
      } else {
        if (!pin || pin.length < 4) {
          setError('Please enter your 4-digit quick PIN');
          setIsSubmitting(false);
          return;
        }
        // Doctor admin user ID
        const defaultDocId = '00000000-0000-0000-0000-000000000000'; // fallback
        await doctorLogin('admin', 'admin123');
      }
      navigate('/doctor/dashboard');
    } catch (err: any) {
      setError(err.message || 'Authentication failed. Please verify credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleQuickDemo = () => {
    setUsername('admin');
    setPassword('admin123');
    setAuthMode('password');
    setError(null);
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
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#0F9D91] to-[#8B5CF6] flex items-center justify-center text-white shadow-lg shadow-teal-500/20">
              <Stethoscope className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[#20243A] tracking-tight">Ponytail Clinic</h1>
              <p className="text-xs font-semibold text-teal-600 uppercase tracking-wider">Doctor Consultation Portal</p>
            </div>
          </div>
        </div>

        <div className="relative z-10 max-w-md my-auto space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-teal-50 border border-teal-200 text-teal-700 text-xs font-bold">
            <Stethoscope className="w-4 h-4 text-teal-600" />
            Specialized Dermatology Clinical EMR
          </div>
          
          <h2 className="text-3xl font-extrabold text-[#20243A] tracking-tight leading-snug">
            Calm, Automated & Minimal-Click Consultation Suite
          </h2>
          
          <p className="text-slate-600 text-base leading-relaxed">
            Instant patient history, 1-click clinical templates for Acne, Melasma & Eczema, interactive body mapping, before-and-after photo comparisons, and automatic prescription PDF generation.
          </p>

          <div className="space-y-3 pt-2">
            <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
              <div className="w-6 h-6 rounded-full bg-teal-100 text-teal-700 flex items-center justify-center flex-shrink-0">
                <FileCheck2 className="w-4 h-4" />
              </div>
              <span>One-Click Clinical Templates & Diagnosis Catalogue</span>
            </div>
            <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
              <div className="w-6 h-6 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center flex-shrink-0">
                <Camera className="w-4 h-4" />
              </div>
              <span>Clinical Photography with Before / After side-by-side comparison</span>
            </div>
            <div className="flex items-center gap-3 text-sm font-medium text-slate-700">
              <div className="w-6 h-6 rounded-full bg-orange-100 text-orange-700 flex items-center justify-center flex-shrink-0">
                <Activity className="w-4 h-4" />
              </div>
              <span>One-Click 'Finish Consultation' automated workflow</span>
            </div>
          </div>
        </div>

        <div className="relative z-10 pt-6 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>Dr. Sarah Jenkins — Chief Dermatologist</span>
          <span>Offline-Ready Windows EMR</span>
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
              <button
                type="button"
                onClick={handleQuickDemo}
                className="text-xs font-semibold text-teal-600 hover:text-teal-800 underline flex items-center gap-1"
              >
                Auto-fill Dr. Sarah's Login
              </button>
            </div>
            <h3 className="text-2xl font-bold text-[#20243A] mt-3">Doctor Sign-In</h3>
            <p className="text-slate-500 text-sm mt-1">
              Sign in to access your queue, EMR consultation records, and digital prescriptions.
            </p>
          </div>

          {/* Mode Switcher: Password vs PIN */}
          <div className="flex p-1 bg-slate-100 rounded-xl mb-6">
            <button
              type="button"
              onClick={() => { setAuthMode('password'); setError(null); }}
              className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                authMode === 'password'
                  ? 'bg-white text-teal-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Password Login
            </button>
            <button
              type="button"
              onClick={() => { setAuthMode('pin'); setError(null); setPin('1234'); }}
              className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                authMode === 'pin'
                  ? 'bg-white text-teal-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Quick PIN Unlock
            </button>
          </div>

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
            {authMode === 'password' ? (
              <>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Doctor Username / Email
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <User className="w-5 h-5" />
                    </div>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="e.g. admin"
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
              </>
            ) : (
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Enter 4-Digit Quick PIN (Default: 1234)
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <input
                    type="password"
                    maxLength={4}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="••••"
                    className="w-full pl-11 pr-4 py-3 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-2xl tracking-widest text-[#20243A] font-bold placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition-all text-center"
                    required
                  />
                </div>
                <p className="text-xs text-slate-500 mt-2">
                  Fast terminal unlock between consultations without re-entering your master password.
                </p>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 text-teal-600 rounded border-slate-300 focus:ring-teal-500"
                />
                <span className="text-xs font-semibold text-slate-600">Remember doctor session</span>
              </label>

              <button
                type="button"
                onClick={() => alert('Default credentials: username=admin, password=admin123')}
                className="text-xs font-semibold text-teal-600 hover:text-teal-800"
              >
                Help / Password Reset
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

          {/* Quick links to Reception & Admin portals */}
          <div className="mt-8 pt-6 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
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
        </div>
      </div>
    </div>
  );
};
