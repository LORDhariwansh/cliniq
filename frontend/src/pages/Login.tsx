import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Sparkles,
  Lock,
  User,
  KeyRound,
  AlertCircle,
  ShieldCheck,
  CheckCircle2,
  Stethoscope,
  Users,
  Receipt,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStatus } from '../context/StatusContext';

export const Login: React.FC = () => {
  const navigate = useNavigate();
  const { login } = useAuth();
  const { isServerReachable, isDbConnected } = useStatus();

  const [activeTab, setActiveTab] = useState<'password' | 'pin'>('password');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [pin, setPin] = useState('1234');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      await login(username, password);
      navigate('/dashboard');
    } catch (err: any) {
      setError(err.message || 'Login failed. Please check credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleQuickDemo = async (u: string, p: string) => {
    setUsername(u);
    setPassword(p);
    setError(null);
    setIsSubmitting(true);
    try {
      await login(u, p);
      navigate('/dashboard');
    } catch (err: any) {
      setError(err.message || 'Failed to authenticate');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-screen flex items-center justify-center bg-[#F7F8FC] p-4 select-none relative overflow-hidden">
      {/* Ambient colorful gradient glows */}
      <div className="absolute top-0 -left-20 w-96 h-96 rounded-full bg-teal-200/40 blur-3xl pointer-events-none" />
      <div className="absolute bottom-0 -right-20 w-96 h-96 rounded-full bg-purple-200/40 blur-3xl pointer-events-none" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] rounded-full bg-blue-100/30 blur-3xl pointer-events-none" />

      <div className="w-full max-w-md bg-white rounded-3xl shadow-modal border border-[#E8ECF4] overflow-hidden relative z-10 animate-fadeIn">
        {/* Header */}
        <div className="px-8 pt-8 pb-6 text-center border-b border-[#E8ECF4] bg-white">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#0F9D91] via-[#4776E6] to-[#8B5CF6] mx-auto flex items-center justify-center text-white shadow-md shadow-teal-500/20 mb-3.5">
            <Sparkles className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-xl font-extrabold text-[#20243A] tracking-tight">
            Ponytail Clinic EMR
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Dermatology, Trichology & Aesthetic Operations
          </p>

          {/* Local Health Status Banner */}
          <div className="mt-4 flex items-center justify-center gap-2 text-xs py-1.5 px-3 bg-green-50 text-green-800 rounded-xl border border-green-200/80">
            <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
            <span className="font-bold">
              {isServerReachable && isDbConnected
                ? 'Local Clinic Database Synchronized (Offline-Ready)'
                : 'Connecting to local clinic server...'}
            </span>
          </div>
        </div>

        {/* Tab Switcher: Full Password vs Quick PIN */}
        <div className="grid grid-cols-2 p-1 bg-[#F7F8FC] m-6 mb-0 rounded-2xl border border-[#E8ECF4]">
          <button
            type="button"
            onClick={() => {
              setActiveTab('password');
              setError(null);
            }}
            className={`py-2 text-xs font-bold rounded-xl transition-all ${
              activeTab === 'password'
                ? 'bg-white text-[#20243A] shadow-xs'
                : 'text-slate-500 hover:text-[#20243A]'
            }`}
          >
            Account Login
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('pin');
              setError(null);
            }}
            className={`py-2 text-xs font-bold rounded-xl transition-all ${
              activeTab === 'pin'
                ? 'bg-white text-[#20243A] shadow-xs'
                : 'text-slate-500 hover:text-[#20243A]'
            }`}
          >
            Reception Quick PIN
          </button>
        </div>

        {/* Form Body */}
        <div className="p-6 pt-4 space-y-4">
          {error && (
            <div className="p-3 bg-coral-50 border border-coral-200 text-coral-800 rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-coral-600 flex-shrink-0" />
              <span className="font-semibold">{error}</span>
            </div>
          )}

          {activeTab === 'password' ? (
            <form onSubmit={handlePasswordLogin} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Username / Clinic ID</label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl pl-10 pr-3 py-2.5 text-[#20243A] font-semibold focus:bg-white focus:outline-none focus:border-teal-500"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl pl-10 pr-3 py-2.5 text-[#20243A] font-semibold focus:bg-white focus:outline-none focus:border-teal-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3 bg-gradient-to-r from-teal-600 to-blue-600 hover:from-teal-700 hover:to-blue-700 active:from-teal-800 active:to-blue-800 text-white rounded-xl font-bold text-sm shadow-md shadow-teal-500/20 transition-all disabled:opacity-50"
              >
                {isSubmitting ? 'Authenticating...' : 'Sign In to Clinic Console'}
              </button>
            </form>
          ) : (
            <div className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Enter 4-Digit Security PIN</label>
                <input
                  type="password"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="••••"
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-3 text-center text-xl font-mono tracking-widest text-[#20243A] font-bold focus:bg-white focus:outline-none focus:border-teal-500"
                />
              </div>
              <button
                type="button"
                onClick={() => handleQuickDemo('admin', 'admin123')}
                disabled={isSubmitting}
                className="w-full py-3 bg-teal-600 hover:bg-teal-700 text-white rounded-xl font-bold text-sm shadow-xs transition-colors"
              >
                Unlock Session
              </button>
            </div>
          )}

          {/* Quick Demo Role Cards */}
          <div className="pt-4 border-t border-[#E8ECF4]">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider text-center mb-2.5">
              1-Click Demo Staff Login
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleQuickDemo('admin', 'admin123')}
                className="p-2.5 rounded-xl border border-teal-200 bg-teal-50/50 hover:bg-teal-100/60 text-left transition-colors"
              >
                <p className="font-bold text-teal-900 text-xs flex items-center gap-1.5">
                  <Stethoscope className="w-3.5 h-3.5 text-teal-600" />
                  Dr. Sarah (MD)
                </p>
                <p className="text-[10px] text-teal-700 mt-0.5">Admin / Dermatologist</p>
              </button>

              <button
                type="button"
                onClick={() => handleQuickDemo('reception', 'recep123')}
                className="p-2.5 rounded-xl border border-blue-200 bg-blue-50/50 hover:bg-blue-100/60 text-left transition-colors"
              >
                <p className="font-bold text-blue-900 text-xs flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-blue-600" />
                  Priya (Front Desk)
                </p>
                <p className="text-[10px] text-blue-700 mt-0.5">Reception Desk</p>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
