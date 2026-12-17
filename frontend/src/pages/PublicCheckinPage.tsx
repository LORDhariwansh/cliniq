import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Calendar, CheckCircle2, Clock, MapPin, Phone, Stethoscope, UserCheck } from 'lucide-react';
import { getFunctionUrl } from '../lib/supabase';
import { CliniqLogo } from '../components/common/CliniqLogo';
import { Button } from '../components/ui/Button';

interface CheckinContext {
  valid: boolean;
  error?: string;
  clinic_name?: string;
  clinic_address?: string;
  clinic_phone?: string;
  patient_first_name?: string;
  doctor_name?: string;
  appointment_number?: string;
  appointment_date?: string;
  start_time?: string;
  token_number?: number;
  status?: string;
  already_checked_in?: boolean;
  patients_ahead?: number;
  estimated_wait_minutes?: number;
  duplicate_prevented?: boolean;
}

export const PublicCheckinPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const [ctx, setCtx] = useState<CheckinContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingIn, setCheckingIn] = useState(false);

  const loadCheckin = async () => {
    if (!token) {
      setCtx({ valid: false, error: 'Missing check-in token.' });
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const resp = await fetch(getFunctionUrl('public-portal'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_checkin', token }),
      });
      const data = await resp.json().catch(() => ({ valid: false, error: 'Unable to verify check-in link' }));
      setCtx(data);
    } catch {
      setCtx({ valid: false, error: 'Network error while connecting to clinic check-in.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCheckin();
  }, [token]);

  const handleConfirmCheckin = async () => {
    if (!token || checkingIn) return;
    setCheckingIn(true);
    try {
      const resp = await fetch(getFunctionUrl('public-portal'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'complete_checkin', token }),
      });
      const data = await resp.json().catch(() => ({ success: false, error: 'Check-in failed' }));
      if (data?.valid !== undefined) {
        setCtx(data);
      } else {
        setCtx((prev) => ({ ...(prev || { valid: true }), error: data?.error || 'Check-in failed' }));
      }
    } finally {
      setCheckingIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FC] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-lg p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <CliniqLogo size="sm" />
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-teal-50 text-teal-700 border border-teal-200">
            Digital Check-In
          </span>
        </div>

        {loading ? (
          <div className="py-12 text-center space-y-3">
            <div className="w-8 h-8 border-2 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-sm font-medium text-slate-600">Loading your appointment details...</p>
          </div>
        ) : !ctx?.valid ? (
          <div className="py-6 text-center space-y-3">
            <p className="text-base font-bold text-slate-900">Check-In Link Unavailable</p>
            <p className="text-sm text-slate-600">{ctx?.error || 'Please check in at the clinic reception desk.'}</p>
          </div>
        ) : (
          <>
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-teal-700">{ctx.clinic_name}</p>
              <h1 className="text-2xl font-extrabold text-[#20243A]">
                Hello, {ctx.patient_first_name}
              </h1>
              <p className="text-sm text-slate-600">
                Confirm your arrival to enter the doctor consultation queue.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <Stethoscope className="w-4 h-4 text-teal-600" /> Doctor
                </span>
                <span className="font-bold text-slate-900">{ctx.doctor_name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-blue-600" /> Slot
                </span>
                <span className="font-mono font-bold text-slate-900">
                  {ctx.appointment_date} • {String(ctx.start_time || '').slice(0, 5)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-amber-600" /> Queue Token
                </span>
                <span className="font-mono font-extrabold text-teal-700">#{ctx.token_number}</span>
              </div>
              {typeof ctx.estimated_wait_minutes === 'number' && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Estimated Wait</span>
                  <span className="font-bold text-slate-900">
                    {ctx.estimated_wait_minutes === 0
                      ? 'Up next (~5 mins)'
                      : `~${ctx.estimated_wait_minutes} mins (${ctx.patients_ahead ?? 0} ahead)`}
                  </span>
                </div>
              )}
            </div>

            {ctx.already_checked_in ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-2">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  <span>You are checked in and added to the live waiting queue!</span>
                </div>
                <p className="text-xs text-emerald-800">
                  Current status: <strong>{ctx.status}</strong>. Please take a seat in the waiting lounge; the doctor&apos;s team has been notified.
                </p>
                <Button variant="outline" size="sm" onClick={loadCheckin}>
                  Refresh Queue Status
                </Button>
              </div>
            ) : (
              <Button
                className="w-full py-3.5 text-base"
                loading={checkingIn}
                leftIcon={<UserCheck className="w-5 h-5" />}
                onClick={handleConfirmCheckin}
              >
                Mark Me Checked In
              </Button>
            )}

            {(ctx.clinic_address || ctx.clinic_phone) && (
              <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 space-y-1">
                {ctx.clinic_address && (
                  <p className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5" /> {ctx.clinic_address}
                  </p>
                )}
                {ctx.clinic_phone && (
                  <p className="flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5" /> {ctx.clinic_phone}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
