import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Lock,
  User,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStatus } from '../context/StatusContext';
import { CliniqLogo } from '../components/common/CliniqLogo';

export const Login: React.FC = () => {
  const navigate = useNavigate();
  const { login } = useAuth();
  const { isOnline, isServerReachable, isDbConnected, connectionLabel } = useStatus();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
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

  return (
    <div className="min-h-screen w-screen flex items-center justify-center bg-[#F7F8FC] p-4 select-none relative overflow-hidden">
      {/* Ambient colorful gradient glows */}
      <div className="absolute top-0 -left-20 w-96 h-96 rounded-full bg-teal-200/40 blur-3xl pointer-events-none" />
      <div className="absolute bottom-0 -right-20 w-96 h-96 rounded-full bg-purple-200/40 blur-3xl pointer-events-none" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] rounded-full bg-blue-100/30 blur-3xl pointer-events-none" />

      <div className="w-full max-w-md bg-white rounded-3xl shadow-modal border border-[#E8ECF4] overflow-hidden relative z-10 animate-fadeIn">
        {/* Header */}
        <div className="px-8 pt-8 pb-6 text-center border-b border-[#E8ECF4] bg-white">
          <div className="flex justify-center mb-3.5">
            <CliniqLogo size="lg" />
          </div>
          <h1 className="text-xl font-extrabold text-[#20243A] tracking-tight">
            CLINIQ – Clinic Management System
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Dermatology, Clinical EMR &amp; Reception Suite
          </p>

          {/* Connection Status Banner */}
          <div className="mt-4 flex items-center justify-center gap-2 text-xs py-1.5 px-3 bg-teal-50 text-teal-800 rounded-xl border border-teal-200/80">
            <span className={`w-2 h-2 rounded-full ${isOnline && isServerReachable && isDbConnected ? 'bg-green-500 animate-pulse' : 'bg-amber-500'}`} />
            <span className="font-bold">{connectionLabel}</span>
          </div>
        </div>

        {/* Form Body */}
        <div className="p-6 pt-5 space-y-4">
          {error && (
            <div className="p-3 bg-coral-50 border border-coral-200 text-coral-800 rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-coral-600 flex-shrink-0" />
              <span className="font-semibold">{error}</span>
            </div>
          )}

          <form onSubmit={handlePasswordLogin} className="space-y-4 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Staff Email / Username</label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="staff@clinic.com"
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
              {isSubmitting ? 'Authenticating...' : 'Sign In to CLINIQ'}
            </button>
          </form>

          <div className="pt-3 border-t border-[#E8ECF4] flex items-center justify-between text-xs text-slate-500">
            <button onClick={() => navigate('/reception/login')} className="font-semibold text-blue-600 hover:underline">
              Reception Portal →
            </button>
            <button onClick={() => navigate('/doctor/login')} className="font-semibold text-teal-600 hover:underline">
              Doctor Portal →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
