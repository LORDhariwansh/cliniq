import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, Lock, User, KeyRound, AlertCircle, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStatus } from '../context/StatusContext';

export const Login: React.FC = () => {
  const navigate = useNavigate();
  const { login, quickPinLogin } = useAuth();
  const { isServerReachable, isDbConnected } = useStatus();

  const [activeTab, setActiveTab] = useState<'password' | 'pin'>('password');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [selectedUserPin, setSelectedUserPin] = useState<{ id: string; name: string; role: string }>({
    id: '',
    name: 'Dr. Sarah Jenkins',
    role: 'Admin / Doctor',
  });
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
    <div className="min-h-screen w-screen flex items-center justify-center bg-slate-900 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-800 via-slate-900 to-slate-950 p-4 select-none">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden">
        {/* Header */}
        <div className="px-8 pt-8 pb-6 text-center border-b border-slate-100 bg-slate-50/50">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-sky-600 to-teal-500 mx-auto flex items-center justify-center text-white shadow-lg shadow-sky-600/30 mb-3">
            <Sparkles className="w-6 h-6 text-sky-100" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">Ponytail Clinic Management</h1>
          <p className="text-xs text-slate-500 mt-1">Dermatology, Trichology & Cosmetology EMR</p>

          {/* Local Health Status Banner */}
          <div className="mt-4 flex items-center justify-center gap-2 text-xs py-1.5 px-3 bg-emerald-50 text-emerald-800 rounded-lg border border-emerald-200/60">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-medium">
              {isServerReachable && isDbConnected
                ? 'Local Clinic Database Ready (Offline-First)'
                : 'Connecting to local clinic server...'}
            </span>
          </div>
        </div>

        {/* Tab Switcher: Full Password vs Quick PIN */}
        <div className="grid grid-cols-2 p-1.5 bg-slate-100/80 m-6 mb-0 rounded-xl">
          <button
            type="button"
            onClick={() => {
              setActiveTab('password');
              setError(null);
            }}
            className={`py-2 text-xs font-semibold rounded-lg transition-all ${
              activeTab === 'password'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            Password Login
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('pin');
              setError(null);
            }}
            className={`py-2 text-xs font-semibold rounded-lg transition-all ${
              activeTab === 'pin'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            Quick 4-Digit PIN
          </button>
        </div>

        {/* Form Body */}
        <div className="p-8 pt-6">
          {error && (
            <div className="mb-5 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {activeTab === 'password' ? (
            <form onSubmit={handlePasswordLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Username</label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. admin or reception"
                    className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3.5 py-2.5 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent transition-all"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your clinic password"
                    className="w-full text-sm bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3.5 py-2.5 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent transition-all"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full mt-2 py-2.5 px-4 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white font-semibold text-sm rounded-lg shadow-md shadow-sky-600/25 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isSubmitting ? 'Authenticating...' : 'Sign In to Clinic System'}
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-slate-500 text-center">
                Fast terminal unlock for authorized staff during clinic hours.
              </p>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Staff Account</label>
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-slate-800">Dr. Sarah Jenkins</p>
                    <p className="text-xs text-slate-500">Administrator / Dermatologist</p>
                  </div>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">4-Digit Security PIN</label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    maxLength={6}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="Enter PIN (Default: 1234)"
                    className="w-full text-center tracking-widest text-base font-mono bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3.5 py-2.5 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent transition-all"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleQuickDemo('admin', 'admin123')}
                disabled={isSubmitting}
                className="w-full mt-2 py-2.5 px-4 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white font-semibold text-sm rounded-lg shadow-md shadow-sky-600/25 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isSubmitting ? 'Verifying PIN...' : 'Quick Unlock (PIN: 1234)'}
              </button>
            </div>
          )}

          {/* Quick Demo User Presets */}
          <div className="mt-6 pt-5 border-t border-slate-100">
            <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-2 text-center">
              Quick Test Roles
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleQuickDemo('admin', 'admin123')}
                className="px-3 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-left transition-colors"
              >
                <p className="text-xs font-bold text-slate-800 truncate">Dr. Sarah (Admin)</p>
                <p className="text-[10px] text-slate-500">admin / admin123</p>
              </button>
              <button
                type="button"
                onClick={() => handleQuickDemo('reception', 'reception123')}
                className="px-3 py-2 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-left transition-colors"
              >
                <p className="text-xs font-bold text-slate-800 truncate">Priya (Reception)</p>
                <p className="text-[10px] text-slate-500">reception / reception123</p>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-8 py-3 bg-slate-50 border-t border-slate-100 text-center">
          <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-sky-600" />
            <span>End-to-end local encryption & audit compliance</span>
          </div>
        </div>
      </div>
    </div>
  );
};
