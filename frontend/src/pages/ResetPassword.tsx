import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, Eye, EyeOff, CheckCircle2, AlertCircle, KeyRound, ArrowRight } from 'lucide-react';
import {
  getSupabaseClient,
  isSupabaseReady,
  hydrateRuntimeSupabaseConfig,
} from '../lib/supabase';
import { CliniqLogo } from '../components/common/CliniqLogo';

export const ResetPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [isChecking, setIsChecking] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    let active = true;
    const checkRecovery = async () => {
      if (!isSupabaseReady()) {
        await hydrateRuntimeSupabaseConfig();
      }
      const client = getSupabaseClient();
      if (!client) {
        if (active) {
          setError('Supabase configuration missing.');
          setIsChecking(false);
        }
        return;
      }

      const { data } = await client.auth.getSession();
      if (data?.session) {
        if (active) {
          setIsReady(true);
          setIsChecking(false);
        }
        return;
      }

      const { data: sub } = client.auth.onAuthStateChange((event, session) => {
        if (!active) return;
        if (event === 'PASSWORD_RECOVERY' || (session && event === 'SIGNED_IN')) {
          setIsReady(true);
          setIsChecking(false);
        }
      });

      window.setTimeout(() => {
        if (active) setIsChecking(false);
      }, 2500);

      return () => sub?.subscription?.unsubscribe();
    };

    void checkRecovery();
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    const client = getSupabaseClient();
    if (!client) {
      setError('Supabase client is unavailable.');
      return;
    }

    setIsSubmitting(true);
    try {
      const { error: upErr } = await client.auth.updateUser({ password });
      if (upErr) throw new Error(upErr.message);
      setSuccess(true);
      await client.auth.signOut();
      window.setTimeout(() => navigate('/reception/login', { replace: true }), 2200);
    } catch (err: any) {
      setError(err?.message || 'Unable to reset password. Your recovery link may have expired.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-screen flex items-center justify-center bg-[#F7F8FC] p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-[#E8ECF4] shadow-xl p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="flex justify-center">
            <CliniqLogo size="lg" />
          </div>
          <h1 className="text-2xl font-extrabold text-[#20243A]">Reset CLINIQ Password</h1>
          <p className="text-xs text-slate-500">
            Set a new strong password (8+ characters) for your Reception or Doctor portal account.
          </p>
        </div>

        {isChecking ? (
          <div className="py-8 flex flex-col items-center gap-3 text-slate-500">
            <div className="w-7 h-7 border-2 border-teal-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-semibold">Validating recovery token...</p>
          </div>
        ) : success ? (
          <div className="p-5 rounded-2xl bg-green-50 border border-green-200 text-green-800 space-y-2 text-center">
            <CheckCircle2 className="w-8 h-8 text-green-600 mx-auto" />
            <p className="text-sm font-bold">Password Updated Successfully</p>
            <p className="text-xs text-green-700">Redirecting you to sign in cleanly with your new password...</p>
          </div>
        ) : !isReady ? (
          <div className="p-5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 space-y-3 text-xs">
            <div className="flex items-start gap-2">
              <KeyRound className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
              <p className="font-semibold">
                {error || 'No active password recovery link detected or the link has expired. Request a new password reset from your login portal.'}
              </p>
            </div>
            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={() => navigate('/reception/login')}
                className="flex-1 py-2 rounded-xl bg-white border border-amber-300 font-bold text-slate-700 hover:bg-slate-50"
              >
                Reception Login
              </button>
              <button
                type="button"
                onClick={() => navigate('/doctor/login')}
                className="flex-1 py-2 rounded-xl bg-teal-600 text-white font-bold hover:bg-teal-700"
              >
                Doctor Login
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2 text-red-700 text-xs font-semibold">
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">New Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPwd ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full pl-10 pr-10 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd(!showPwd)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Confirm New Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPwd ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full pl-10 pr-4 py-2.5 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-[#0F9D91] to-[#4776E6] text-white font-bold text-sm flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-60"
            >
              <span>{isSubmitting ? 'Saving Password...' : 'Save New Password'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
