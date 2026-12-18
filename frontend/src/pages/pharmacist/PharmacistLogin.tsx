import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Pill,
  Lock,
  User,
  Eye,
  EyeOff,
  AlertCircle,
  ShieldCheck,
  Boxes,
  ReceiptText,
  ArrowRight,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { CliniqLogo } from '../../components/common/CliniqLogo';

export const PharmacistLogin: React.FC = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { pharmacistLogin, resetPassword } = useAuth();
  const navigate = useNavigate();

  const handleForgot = async () => {
    setError(null);
    setNotice(null);
    if (!username.trim()) {
      setError('Enter your pharmacist email first, then click Forgot Password.');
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
      setError('Please enter your pharmacist email / username and password');
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await pharmacistLogin(username, password);
      navigate('/pharmacist/pos');
    } catch (err: any) {
      setError(err?.message || 'Authentication failed. Please verify credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-screen flex bg-gradient-to-br from-teal-50 via-blue-50 to-[#F7F8FC] text-[#20243A]">
      <div className="hidden lg:flex lg:w-1/2 p-12 flex-col justify-between relative overflow-hidden bg-white border-r border-[#E8ECF4]">
        <div className="absolute -top-24 -left-24 w-96 h-96 bg-teal-100 rounded-full blur-3xl opacity-70 pointer-events-none" />
        <div className="relative z-10">
          <CliniqLogo size="lg" />
          <div className="mt-12 max-w-md space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-teal-50 text-teal-700 text-xs font-bold border border-teal-200">
              <Pill className="w-3.5 h-3.5" />
              <span>Dispensary &amp; Pharmacy Counter</span>
            </div>
            <h1 className="text-3xl font-extrabold text-slate-900 leading-tight">
              Safe, Expiry-Guarded Pharmacy POS &amp; Inventory
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Dispense doctor prescriptions with FEFO batch selection, automatic HSN/GST calculation, expired-stock blocking, and instant supplier replenishment.
            </p>
            <div className="space-y-3 pt-2">
              {[
                { icon: ShieldCheck, title: 'Expired Stock Blocking', desc: 'Hard atomic guard blocks dispensing of any expired batch.' },
                { icon: Boxes, title: 'Batch & Supplier Ledger', desc: 'Track supplier payables, purchase orders, and restocked returns.' },
                { icon: ReceiptText, title: 'GST Pharmacy Tax Bills', desc: 'Generate itemized CGST/SGST/IGST bills linked to patient Rx.' },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <Icon className="w-5 h-5 text-teal-600 mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="text-xs font-bold text-slate-900">{item.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{item.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div className="relative z-10 text-xs text-slate-400">
          CLINIQ by AI VARSH • Smart Clinic Management. Simplified.
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200/80 shadow-xl p-8 space-y-6">
          <div className="lg:hidden">
            <CliniqLogo size="md" />
          </div>
          <div>
            <h2 className="text-2xl font-extrabold text-slate-900">Pharmacist Sign In</h2>
            <p className="text-xs text-slate-500 mt-1">Sign in with your Pharmacist or Clinic Admin credentials</p>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
              {notice}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Staff Email or Username</label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="pharmacist@clinic.in"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>

            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="block text-xs font-bold text-slate-700">Password</label>
                <button type="button" onClick={handleForgot} className="text-xs font-semibold text-teal-600 hover:underline">
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-bold text-sm flex items-center justify-center gap-2 transition"
            >
              <span>{isSubmitting ? 'Signing In...' : 'Open Pharmacy Counter'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="pt-4 border-t border-slate-100 flex flex-wrap justify-between gap-2 text-xs text-slate-500">
            <Link to="/reception/login" className="hover:text-blue-600 font-medium">Reception Portal</Link>
            <Link to="/doctor/login" className="hover:text-blue-600 font-medium">Doctor Portal</Link>
            <Link to="/admin/login" className="hover:text-slate-800 font-medium">Platform Admin</Link>
          </div>
        </div>
      </div>
    </div>
  );
};
