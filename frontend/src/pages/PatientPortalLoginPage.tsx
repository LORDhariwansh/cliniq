import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CalendarCheck,
  FileText,
  FlaskConical,
  Mail,
  MessageCircle,
  Phone,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import {
  callPublicPortal,
  getPatientSessionToken,
  isValidIndianMobile,
  setPatientSessionToken,
} from '../lib/publicPortalClient';
import { CliniqLogo } from '../components/common/CliniqLogo';
import { FormField, INPUT_CONTROL_CLASS } from '../components/forms/FormField';
import { Button } from '../components/ui/Button';

export const PatientPortalLoginPage: React.FC = () => {
  const { clinicSlug } = useParams<{ clinicSlug?: string }>();
  const navigate = useNavigate();

  const [clinic, setClinic] = useState<any | null>(null);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [channel, setChannel] = useState<'WHATSAPP' | 'EMAIL'>('WHATSAPP');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [needsRegistration, setNeedsRegistration] = useState(false);
  const [fullName, setFullName] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState('Other');

  const [busyOtp, setBusyOtp] = useState(false);
  const [busyVerify, setBusyVerify] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (getPatientSessionToken()) {
      navigate('/patient/portal', { replace: true });
      return;
    }
    callPublicPortal<any>('get_booking_clinic', { clinic_slug: clinicSlug || null })
      .then((res) => {
        if (res?.valid && res?.clinic) setClinic(res.clinic);
      })
      .catch(() => {});
  }, [clinicSlug, navigate]);

  const handleRequestOtp = async () => {
    setError(null);
    setNotice(null);
    if (!clinic?.id) {
      setError('Clinic configuration unavailable.');
      return;
    }
    if (!isValidIndianMobile(phone)) {
      setError('Enter a valid 10-digit registered or new mobile number.');
      return;
    }
    if (channel === 'EMAIL' && !email.includes('@')) {
      setError('Enter your email address for Email OTP delivery.');
      return;
    }
    setBusyOtp(true);
    try {
      const res = await callPublicPortal<any>('request_otp', {
        clinic_id: clinic.id,
        phone,
        email: email.trim() || null,
        purpose: 'PORTAL_LOGIN',
        channel,
      });
      setOtpSent(true);
      setNotice(`6-digit OTP dispatched via ${res.channel || channel}. Valid for 10 minutes.`);
    } catch (err: any) {
      setError(err?.message || 'Unable to send OTP verification code.');
    } finally {
      setBusyOtp(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!clinic?.id || !otpCode.trim()) {
      setError('Enter the 6-digit verification OTP.');
      return;
    }
    if (needsRegistration && !fullName.trim()) {
      setError('Enter your full name to register your Patient Portal profile.');
      return;
    }
    setBusyVerify(true);
    try {
      const res = await callPublicPortal<any>('verify_portal_login', {
        clinic_id: clinic.id,
        phone,
        otp_code: otpCode.trim(),
        full_name: needsRegistration ? fullName.trim() : null,
        email: email.trim() || null,
        gender,
        age: age ? Number(age) : null,
      });
      if (res?.valid && res?.session_token) {
        setPatientSessionToken(res.session_token, clinic.code || clinicSlug);
        navigate('/patient/portal');
      }
    } catch (err: any) {
      if (err?.data?.needs_registration) {
        setNeedsRegistration(true);
        setError('First-time patient: please enter your Full Name to register and open your portal.');
      } else {
        setError(err?.message || 'OTP verification failed.');
      }
    } finally {
      setBusyVerify(false);
    }
  };

  return (
    <div className="min-h-screen w-screen flex bg-gradient-to-br from-blue-50 via-[#F8FAFC] to-teal-50 text-slate-900">
      <div className="hidden lg:flex lg:w-1/2 p-12 flex-col justify-between bg-white border-r border-slate-200/80">
        <div>
          <CliniqLogo size="lg" />
          <div className="mt-12 max-w-md space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-bold border border-blue-200">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{clinic?.name || 'CLINIQ Patient Access'}</span>
            </div>
            <h1 className="text-3xl font-extrabold text-slate-900 leading-tight">
              Your Prescriptions, Lab Reports, Invoices &amp; Follow-Ups in One Place
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Sign in securely with a one-time verification code sent on WhatsApp or Email. View medical history summaries, download GST invoices and signed prescriptions, and manage DPDP communication preferences.
            </p>
            <div className="space-y-3 pt-2">
              {[
                { icon: FileText, title: 'Digital Prescriptions & Tax Invoices', desc: 'Instant PDF download for every consultation and bill.' },
                { icon: FlaskConical, title: 'Doctor-Reviewed Lab Reports', desc: 'Inspect structured test results & reference ranges anytime.' },
                { icon: CalendarCheck, title: 'Appointments & Follow-Ups', desc: 'Reschedule, cancel, or book follow-up visits directly.' },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <Icon className="w-5 h-5 text-blue-600 mt-0.5 flex-shrink-0" />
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
        <div className="text-xs text-slate-400">CLINIQ by AI VARSH • DPDP Consent Protected</div>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200/80 shadow-xl p-8 space-y-6">
          <div className="lg:hidden">
            <CliniqLogo size="md" />
          </div>
          <div>
            <h2 className="text-2xl font-extrabold text-slate-900">Patient Portal Sign In</h2>
            <p className="text-xs text-slate-500 mt-1">
              {clinic?.name || 'Verified Clinic Patient Portal'} • Passwordless OTP access
            </p>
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

          <form onSubmit={handleVerify} className="space-y-4">
            <FormField label="Registered 10-Digit Mobile Number" required>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="9876543210"
                  className={`${INPUT_CONTROL_CLASS} pl-10`}
                />
              </div>
            </FormField>

            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-600">OTP Delivery Channel:</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setChannel('WHATSAPP')}
                  className={`px-2.5 py-1 rounded-lg font-semibold inline-flex items-center gap-1 border ${
                    channel === 'WHATSAPP' ? 'bg-emerald-50 text-emerald-700 border-emerald-300' : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  <MessageCircle className="w-3 h-3" /> WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => setChannel('EMAIL')}
                  className={`px-2.5 py-1 rounded-lg font-semibold inline-flex items-center gap-1 border ${
                    channel === 'EMAIL' ? 'bg-blue-50 text-blue-700 border-blue-300' : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  <Mail className="w-3 h-3" /> Email
                </button>
              </div>
            </div>

            {channel === 'EMAIL' && (
              <FormField label="Email Address" required>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="patient@example.com"
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                placeholder={otpSent ? 'Enter 6-digit OTP' : 'Click Send OTP'}
                className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono focus:ring-2 focus:ring-blue-500"
              />
              <Button type="button" variant="outline" loading={busyOtp} onClick={handleRequestOtp}>
                {otpSent ? 'Resend' : 'Send OTP'}
              </Button>
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 pt-1">
              <input
                type="checkbox"
                checked={needsRegistration}
                onChange={(e) => setNeedsRegistration(e.target.checked)}
              />
              <UserPlus className="w-3.5 h-3.5 text-blue-600" />
              <span>I am a new patient registering my portal account</span>
            </label>

            {needsRegistration && (
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <FormField label="Full Name" required>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Your full name"
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label="Age">
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={age}
                      onChange={(e) => setAge(e.target.value)}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="Gender">
                    <select value={gender} onChange={(e) => setGender(e.target.value)} className={INPUT_CONTROL_CLASS}>
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Other">Other</option>
                    </select>
                  </FormField>
                </div>
              </div>
            )}

            <Button type="submit" className="w-full" loading={busyVerify} rightIcon={<ArrowRight className="w-4 h-4" />}>
              Verify &amp; Open My Portal
            </Button>
          </form>

          <div className="pt-4 border-t border-slate-100 flex justify-between text-xs text-slate-500">
            <Link to="/book" className="text-blue-600 font-semibold hover:underline">Book Appointment</Link>
            <Link to="/reception/login" className="hover:text-slate-800 font-medium">Clinic Staff Login</Link>
          </div>
        </div>
      </div>
    </div>
  );
};
