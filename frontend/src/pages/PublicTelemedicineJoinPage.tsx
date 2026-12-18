import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, ShieldCheck, Video } from 'lucide-react';
import { callPublicPortal, formatSlotTimeLabel } from '../lib/publicPortalClient';
import { WebRtcVideoRoom } from '../components/telemedicine/WebRtcVideoRoom';
import { CliniqLogo } from '../components/common/CliniqLogo';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/ToastNotification';

export const PublicTelemedicineJoinPage: React.FC = () => {
  const { token = '' } = useParams<{ token: string }>();
  const { notify } = useToast();

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [session, setSession] = useState<any | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [submittingConsent, setSubmittingConsent] = useState(false);
  const [joinedRoom, setJoinedRoom] = useState(false);

  useEffect(() => {
    if (!token) {
      setErrorMsg('Invalid telemedicine join link.');
      setLoading(false);
      return;
    }
    setLoading(true);
    callPublicPortal<any>('get_telemedicine_join', { join_token: token })
      .then((res) => {
        if (!res?.valid || !res?.session) {
          setErrorMsg(res?.error || 'Telemedicine link could not be verified.');
        } else {
          setSession(res.session);
          if (res.session.patient_consent_captured) {
            setConsentChecked(true);
          }
        }
      })
      .catch((err: any) => {
        setErrorMsg(err?.message || 'Unable to load telemedicine consultation.');
      })
      .finally(() => setLoading(false));
  }, [token]);

  const handleConfirmConsentAndJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consentChecked) {
      notify('Please confirm informed consent to begin your video consultation.', 'warning');
      return;
    }
    setSubmittingConsent(true);
    try {
      const res = await callPublicPortal<any>('submit_telemedicine_consent', {
        join_token: token,
        consent: true,
        notes: 'Patient confirmed electronic teleconsultation consent prior to room entry',
      });
      if (!res?.valid) {
        notify(res?.error || 'Unable to record consent', 'error');
        return;
      }
      setSession((prev: any) => (prev ? { ...prev, patient_consent_captured: true } : prev));
      setJoinedRoom(true);
    } catch (err: any) {
      notify(err?.message || 'Unable to start consultation', 'error');
    } finally {
      setSubmittingConsent(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-12">
      <header className="bg-white border-b border-slate-200/80">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <CliniqLogo size="sm" />
            <div>
              <p className="text-sm font-extrabold text-slate-900">{session?.clinic_name || 'CLINIQ Telemedicine'}</p>
              <p className="text-[11px] text-slate-500">Encrypted Video Consultation Suite</p>
            </div>
          </div>
          <Link to="/patient" className="text-xs font-bold text-blue-700 hover:underline">
            Patient Portal
          </Link>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-8 space-y-6">
        {errorMsg ? (
          <div className="bg-white rounded-3xl border border-rose-200 p-8 text-center space-y-3 max-w-lg mx-auto">
            <AlertCircle className="w-9 h-9 text-rose-600 mx-auto" />
            <h1 className="text-lg font-bold text-slate-900">Unable to Open Video Room</h1>
            <p className="text-xs text-slate-600">{errorMsg}</p>
            <Link to="/patient" className="inline-block text-xs font-bold text-blue-700 hover:underline">
              Return to Patient Portal
            </Link>
          </div>
        ) : joinedRoom ? (
          <WebRtcVideoRoom
            roomCode={session.room_code}
            role="PATIENT"
            participantName={session.patient_name || 'Patient'}
            peerDisplayName={session.doctor_name || 'Doctor'}
          />
        ) : (
          <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 max-w-2xl mx-auto space-y-5 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Video className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-extrabold text-slate-900">
                  Teleconsultation with {session.doctor_name}
                </h1>
                <p className="text-xs text-slate-500">
                  {session.doctor_specialization || 'Clinic Consultant'} • {session.appointment_date}{' '}
                  {session.start_time ? `at ${formatSlotTimeLabel(session.start_time)}` : ''} • Room {session.room_code}
                </p>
              </div>
            </div>

            <form onSubmit={handleConfirmConsentAndJoin} className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-2">
                <p className="font-bold text-slate-900 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  Informed Telemedicine Consultation Consent (India DPDP &amp; Telemedicine Guidelines)
                </p>
                <p>
                  You are joining an encrypted peer-to-peer video consultation for patient{' '}
                  <strong>{session.patient_name}</strong> ({session.patient_code}). You understand the limitations of remote visual examination versus an in-person clinical visit and consent to sharing clinical details during this session.
                </p>
              </div>

              <label className="flex items-start gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                />
                <span>
                  I consent to proceed with this video consultation with {session.doctor_name} at {session.clinic_name}.
                </span>
              </label>

              <Button
                type="submit"
                className="w-full"
                loading={submittingConsent}
                disabled={!consentChecked}
                leftIcon={<CheckCircle2 className="w-4 h-4" />}
              >
                Agree &amp; Enter Video Waiting Room
              </Button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
};
