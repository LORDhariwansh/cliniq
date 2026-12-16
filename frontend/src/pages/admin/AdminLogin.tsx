import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  ShieldAlert,
  Lock,
  User,
  Eye,
  EyeOff,
  AlertCircle,
  Terminal,
  Activity,
  Server,
  Layers,
  ArrowRight
} from 'lucide-react';

export const AdminLogin: React.FC = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { vendorLogin } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !password) {
      setError('Please enter vendor administrative credentials');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await vendorLogin(username, password);
      navigate('/admin/overview');
    } catch (err: any) {
      setError(err.message || 'Vendor authentication failed. Unauthorized access.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const fillSuperAdmin = () => {
    setUsername('vendor.admin');
    setPassword('vendor123');
    setError(null);
  };

  const fillSupport = () => {
    setUsername('vendor.support');
    setPassword('support123');
    setError(null);
  };

  return (
    <div className="min-h-screen w-screen flex bg-slate-900 text-slate-100">
      {/* Left Visual Brand Column */}
      <div className="hidden lg:flex lg:w-1/2 p-12 flex-col justify-between relative overflow-hidden bg-slate-950 border-r border-slate-800">
        <div className="absolute -top-24 -left-24 w-96 h-96 bg-indigo-900/30 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-96 h-96 bg-teal-900/20 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white shadow-lg shadow-indigo-500/20">
              <Terminal className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight">Ponytail Technologies</h1>
              <p className="text-xs font-semibold text-indigo-400 uppercase tracking-wider">Vendor Management HQ</p>
            </div>
          </div>
        </div>

        <div className="relative z-10 max-w-md my-auto space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-indigo-950/80 border border-indigo-700/50 text-indigo-300 text-xs font-bold">
            <ShieldAlert className="w-4 h-4 text-indigo-400" />
            Internal Systems & Clinic Fleet Management
          </div>
          
          <h2 className="text-3xl font-extrabold text-white tracking-tight leading-snug">
            Enterprise Fleet Control, Remote Diagnostics & Pilot Support
          </h2>
          
          <p className="text-slate-400 text-base leading-relaxed">
            Monitor clinic host installations, inspect database heartbeat telemetry, respond to SLA tickets, manage versions, and safely deploy synthetic pilot demo environments.
          </p>

          <div className="space-y-3 pt-2">
            <div className="flex items-center gap-3 text-sm font-medium text-slate-300">
              <div className="w-6 h-6 rounded-full bg-indigo-900/50 text-indigo-400 flex items-center justify-center flex-shrink-0 border border-indigo-700/50">
                <Server className="w-4 h-4" />
              </div>
              <span>Multi-Clinic Installation Registry & Heartbeat Watchdog</span>
            </div>
            <div className="flex items-center gap-3 text-sm font-medium text-slate-300">
              <div className="w-6 h-6 rounded-full bg-teal-900/50 text-teal-400 flex items-center justify-center flex-shrink-0 border border-teal-700/50">
                <Activity className="w-4 h-4" />
              </div>
              <span>Live System Diagnostics & Integration Health Metrics</span>
            </div>
            <div className="flex items-center gap-3 text-sm font-medium text-slate-300">
              <div className="w-6 h-6 rounded-full bg-purple-900/50 text-purple-400 flex items-center justify-center flex-shrink-0 border border-purple-700/50">
                <Layers className="w-4 h-4" />
              </div>
              <span>Support Ticket Resolution & Pilot Demo Mode Seeder</span>
            </div>
          </div>
        </div>

        <div className="relative z-10 pt-6 border-t border-slate-800 flex items-center justify-between text-xs text-slate-500">
          <span>Vendor Administration Network</span>
          <span>Encrypted Mutual TLS Ready</span>
        </div>
      </div>

      {/* Right Login Box */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-slate-800/80 backdrop-blur-md p-8 sm:p-10 rounded-3xl border border-slate-700 shadow-2xl">
          <div className="mb-8">
            <div className="flex items-center justify-between">
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-indigo-900/60 text-indigo-300 border border-indigo-700/50">
                HQ Super Admin Portal
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={fillSuperAdmin}
                  className="text-xs font-semibold text-indigo-400 hover:text-indigo-300 underline"
                >
                  Admin
                </button>
                <span className="text-slate-600">|</span>
                <button
                  type="button"
                  onClick={fillSupport}
                  className="text-xs font-semibold text-indigo-400 hover:text-indigo-300 underline"
                >
                  Support
                </button>
              </div>
            </div>
            <h3 className="text-2xl font-bold text-white mt-3">Vendor Team Login</h3>
            <p className="text-slate-400 text-sm mt-1">
              Restricted to authorized vendor engineering and support personnel.
            </p>
          </div>

          {error && (
            <div className="mb-6 p-4 rounded-xl bg-red-950/60 border border-red-800/60 flex items-start gap-3 text-red-300 text-sm animate-fadeIn">
              <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5 text-red-400" />
              <div>
                <p className="font-semibold">Authentication Denied</p>
                <p className="text-xs mt-0.5 text-red-400">{error}</p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-sm font-semibold text-slate-300 mb-1.5">
                Vendor Username or Email
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                  <User className="w-5 h-5" />
                </div>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. vendor.admin"
                  className="w-full pl-11 pr-4 py-3 bg-slate-900 border border-slate-700 rounded-xl text-base text-white font-medium placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                  <Lock className="w-5 h-5" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-11 pr-11 py-3 bg-slate-900 border border-slate-700 rounded-xl text-base text-white font-medium placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-200"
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
                  className="w-4 h-4 text-indigo-500 rounded border-slate-600 bg-slate-900 focus:ring-indigo-500"
                />
                <span className="text-xs font-semibold text-slate-400">Remember device token</span>
              </label>

              <span className="text-xs text-slate-500">
                Audit logged (IP & Timestamp)
              </span>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-indigo-500 via-purple-600 to-indigo-600 hover:opacity-95 text-white font-bold text-base shadow-lg shadow-indigo-500/25 flex items-center justify-center gap-2 transition-all transform active:scale-[0.99] disabled:opacity-50"
            >
              {isSubmitting ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Sign In to Super Admin</span>
                  <ArrowRight className="w-5 h-5" />
                </>
              )}
            </button>
          </form>

          {/* Quick links to Clinic portals */}
          <div className="mt-8 pt-6 border-t border-slate-700/60 flex items-center justify-between text-xs text-slate-400">
            <span>Clinic portals:</span>
            <div className="flex gap-4">
              <button
                onClick={() => navigate('/reception/login')}
                className="font-semibold text-blue-400 hover:underline"
              >
                Reception Desk →
              </button>
              <button
                onClick={() => navigate('/doctor/login')}
                className="font-semibold text-teal-400 hover:underline"
              >
                Doctor Suite →
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
