import React, { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { getLocalTodayIso } from '../lib/api';
import {
  callPublicPortal,
  formatSlotTimeLabel,
  isValidIndianMobile,
} from '../lib/publicPortalClient';
import { CliniqLogo } from '../components/common/CliniqLogo';
import { FormField, INPUT_CONTROL_CLASS } from '../components/forms/FormField';
import { Button } from '../components/ui/Button';

export const PublicBookingPage: React.FC = () => {
  const { clinicSlug } = useParams<{ clinicSlug?: string }>();
  const [searchParams] = useSearchParams();
  const manageToken = searchParams.get('manage') || '';

  const [loading, setLoading] = useState(true);
  const [clinic, setClinic] = useState<any | null>(null);
  const [doctors, setDoctors] = useState<any[]>([]);
  const [pageError, setPageError] = useState<string | null>(null);

  // Manage Existing Booking state
  const [managedBooking, setManagedBooking] = useState<any | null>(null);
  const [reschedDate, setReschedDate] = useState(getLocalTodayIso());
  const [reschedSlots, setReschedSlots] = useState<any[]>([]);
  const [reschedSlot, setReschedSlot] = useState('');
  const [busyManage, setBusyManage] = useState(false);
  const [manageFeedback, setManageFeedback] = useState<string | null>(null);

  // New Booking state
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [selectedDate, setSelectedDate] = useState(getLocalTodayIso());
  const [slots, setSlots] = useState<any[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState('');

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState('Other');
  const [reason, setReason] = useState('');
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [dpdpConsent, setDpdpConsent] = useState(true);

  const [otpChannel, setOtpChannel] = useState<'WHATSAPP' | 'EMAIL'>('WHATSAPP');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [bookingSubmitting, setBookingSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState<{ tone: 'info' | 'error' | 'success'; text: string } | null>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<any | null>(null);

  useEffect(() => {
    const loadInitial = async () => {
      setLoading(true);
      setPageError(null);
      try {
        if (manageToken) {
          const b = await callPublicPortal<any>('manage_public_booking', {
            booking_token: manageToken,
            action_type: 'VIEW',
          });
          setManagedBooking(b);
          setReschedDate(b.appointment_date || getLocalTodayIso());
          if (b.clinic_id && b.doctor_id) {
            const sRes = await callPublicPortal<any>('get_booking_slots', {
              clinic_id: b.clinic_id,
              doctor_id: b.doctor_id,
              date: b.appointment_date || getLocalTodayIso(),
            }).catch(() => ({ slots: [] }));
            setReschedSlots(sRes.slots || []);
          }
          setLoading(false);
          return;
        }

        const ctx = await callPublicPortal<any>('get_booking_clinic', { clinic_slug: clinicSlug || null });
        if (!ctx?.valid || !ctx?.clinic) {
          setPageError(ctx?.error || 'Online booking clinic profile unavailable.');
          return;
        }
        setClinic(ctx.clinic);
        setDoctors(Array.isArray(ctx.doctors) ? ctx.doctors : []);
        if (Array.isArray(ctx.doctors) && ctx.doctors[0]) {
          setSelectedDoctorId(ctx.doctors[0].id);
        }
      } catch (err: any) {
        setPageError(err?.message || 'Unable to load clinic appointment booking.');
      } finally {
        setLoading(false);
      }
    };
    void loadInitial();
  }, [clinicSlug, manageToken]);

  useEffect(() => {
    if (!clinic?.id || !selectedDoctorId || !selectedDate) return;
    let active = true;
    setLoadingSlots(true);
    setSelectedSlot('');
    callPublicPortal<any>('get_booking_slots', {
      clinic_id: clinic.id,
      doctor_id: selectedDoctorId,
      date: selectedDate,
    })
      .then((res) => {
        if (active) setSlots(Array.isArray(res?.slots) ? res.slots : []);
      })
      .catch(() => {
        if (active) setSlots([]);
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });
    return () => {
      active = false;
    };
  }, [clinic?.id, selectedDoctorId, selectedDate]);

  useEffect(() => {
    if (!managedBooking?.clinic_id || !managedBooking?.doctor_id || !reschedDate) return;
    callPublicPortal<any>('get_booking_slots', {
      clinic_id: managedBooking.clinic_id,
      doctor_id: managedBooking.doctor_id,
      date: reschedDate,
    })
      .then((res) => setReschedSlots(Array.isArray(res?.slots) ? res.slots : []))
      .catch(() => setReschedSlots([]));
  }, [managedBooking?.clinic_id, managedBooking?.doctor_id, reschedDate]);

  const handleRequestOtp = async () => {
    setFormMsg(null);
    if (!clinic?.id) return;
    if (!isValidIndianMobile(phone)) {
      setFormMsg({ tone: 'error', text: 'Enter a valid 10-digit Indian mobile number first.' });
      return;
    }
    if (otpChannel === 'EMAIL' && !email.includes('@')) {
      setFormMsg({ tone: 'error', text: 'Enter a valid email address for Email OTP verification.' });
      return;
    }
    setSendingOtp(true);
    try {
      const res = await callPublicPortal<any>('request_otp', {
        clinic_id: clinic.id,
        phone,
        email: email.trim() || null,
        purpose: 'BOOKING',
        channel: otpChannel,
      });
      setOtpSent(true);
      setFormMsg({
        tone: 'success',
        text: `Verification code sent via ${res.channel || otpChannel}. Enter the 6-digit code below.`,
      });
    } catch (err: any) {
      setFormMsg({
        tone: 'error',
        text: err?.message || 'Unable to deliver verification OTP. Contact clinic reception.',
      });
    } finally {
      setSendingOtp(false);
    }
  };

  const handleSubmitBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormMsg(null);
    if (!clinic?.id || !selectedDoctorId || !selectedSlot) {
      setFormMsg({ tone: 'error', text: 'Select a doctor, date, and available time slot.' });
      return;
    }
    if (!fullName.trim() || !isValidIndianMobile(phone)) {
      setFormMsg({ tone: 'error', text: 'Patient full name and valid 10-digit mobile number are required.' });
      return;
    }
    if (!dpdpConsent) {
      setFormMsg({ tone: 'error', text: 'Please accept clinical data processing consent to confirm your booking.' });
      return;
    }
    if (!otpCode.trim()) {
      setFormMsg({ tone: 'error', text: 'Request and enter the 6-digit verification code first.' });
      return;
    }

    setBookingSubmitting(true);
    try {
      const res = await callPublicPortal<any>('create_public_booking', {
        clinic_id: clinic.id,
        doctor_id: selectedDoctorId,
        appointment_date: selectedDate,
        start_time: selectedSlot,
        full_name: fullName.trim(),
        phone,
        email: email.trim() || null,
        age: age ? Number(age) : null,
        gender,
        reason: reason.trim() || 'Online clinic consultation',
        otp_code: otpCode.trim(),
        whatsapp_opt_in: whatsappOptIn,
        dpdp_data_consent: dpdpConsent,
        app_origin: window.location.origin,
      });
      setConfirmedBooking(res.booking);
    } catch (err: any) {
      setFormMsg({ tone: 'error', text: err?.message || 'Booking confirmation failed.' });
    } finally {
      setBookingSubmitting(false);
    }
  };

  const handleReschedule = async () => {
    if (!reschedSlot || !managedBooking) return;
    setBusyManage(true);
    setManageFeedback(null);
    try {
      const updated = await callPublicPortal<any>('manage_public_booking', {
        booking_token: manageToken,
        action_type: 'RESCHEDULE',
        payload: { appointment_date: reschedDate, start_time: reschedSlot },
      });
      setManagedBooking((p: any) => ({
        ...p,
        appointment_date: updated.appointment_date,
        start_time: updated.start_time,
        status: updated.status,
      }));
      setManageFeedback(`Rescheduled to ${updated.appointment_date} at ${formatSlotTimeLabel(updated.start_time)}.`);
    } catch (err: any) {
      setManageFeedback(err?.message || 'Unable to reschedule appointment');
    } finally {
      setBusyManage(false);
    }
  };

  const handleCancelBooking = async () => {
    if (!managedBooking || !window.confirm('Are you sure you want to cancel this appointment?')) return;
    setBusyManage(true);
    setManageFeedback(null);
    try {
      const updated = await callPublicPortal<any>('manage_public_booking', {
        booking_token: manageToken,
        action_type: 'CANCEL',
      });
      setManagedBooking((p: any) => ({ ...p, status: updated.status || 'CANCELLED' }));
      setManageFeedback('Appointment cancelled cleanly.');
    } catch (err: any) {
      setManageFeedback(err?.message || 'Unable to cancel appointment');
    } finally {
      setBusyManage(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F7F8FC] flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-semibold text-slate-600">Loading clinic schedule...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50/70 via-[#F8FAFC] to-teal-50/60 py-8 px-4 sm:px-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white rounded-3xl border border-slate-200/80 px-6 py-4 shadow-xs">
          <CliniqLogo size="md" />
          <div className="flex items-center gap-3 text-xs">
            <Link to="/patient/login" className="px-3.5 py-2 rounded-xl bg-blue-50 text-blue-700 font-bold border border-blue-200 hover:bg-blue-100">
              Patient Portal Login
            </Link>
          </div>
        </div>

        {pageError ? (
          <div className="bg-white rounded-3xl border border-red-200 p-8 text-center space-y-3">
            <AlertCircle className="w-8 h-8 text-red-600 mx-auto" />
            <h1 className="text-lg font-bold text-slate-900">Booking Unavailable</h1>
            <p className="text-sm text-slate-600">{pageError}</p>
          </div>
        ) : managedBooking ? (
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-6 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h1 className="text-xl font-extrabold text-slate-900">Manage Appointment #{managedBooking.appointment_number}</h1>
                <p className="text-xs text-slate-500 mt-0.5">{managedBooking.clinic_name} • {managedBooking.doctor_name}</p>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                {managedBooking.status}
              </span>
            </div>

            {manageFeedback && (
              <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-900">
                {manageFeedback}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-sm">
              <div>
                <span className="text-xs text-slate-500">Scheduled Date</span>
                <p className="font-bold text-slate-900">{managedBooking.appointment_date}</p>
              </div>
              <div>
                <span className="text-xs text-slate-500">Time Slot</span>
                <p className="font-bold text-slate-900">{formatSlotTimeLabel(managedBooking.start_time)}</p>
              </div>
            </div>

            {managedBooking.status !== 'CANCELLED' && managedBooking.status !== 'COMPLETED' && (
              <div className="space-y-4">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-blue-600" />
                  <span>Reschedule to Another Slot</span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField label="New Date">
                    <input
                      type="date"
                      min={getLocalTodayIso()}
                      value={reschedDate}
                      onChange={(e) => setReschedDate(e.target.value)}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="Available Slot">
                    <select
                      value={reschedSlot}
                      onChange={(e) => setReschedSlot(e.target.value)}
                      className={INPUT_CONTROL_CLASS}
                    >
                      <option value="">Choose new slot...</option>
                      {reschedSlots.map((s) => (
                        <option key={s.start_time} value={s.start_time}>{s.label}</option>
                      ))}
                    </select>
                  </FormField>
                </div>
                <div className="flex flex-wrap justify-between gap-3 pt-2">
                  <Button
                    variant="outline"
                    leftIcon={<XCircle className="w-4 h-4 text-red-600" />}
                    onClick={handleCancelBooking}
                    loading={busyManage}
                  >
                    Cancel Appointment
                  </Button>
                  <Button
                    disabled={!reschedSlot}
                    loading={busyManage}
                    leftIcon={<RefreshCw className="w-4 h-4" />}
                    onClick={handleReschedule}
                  >
                    Confirm New Slot
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : confirmedBooking ? (
          <div className="bg-white rounded-3xl border border-emerald-200 shadow-sm p-8 text-center space-y-5">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900">Appointment Confirmed!</h1>
              <p className="text-sm text-slate-600 mt-1">
                Reference <span className="font-mono font-bold text-slate-900">{confirmedBooking.appointment_number}</span>
              </p>
            </div>
            <div className="max-w-md mx-auto text-left p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <p><span className="text-slate-500">Patient:</span> <strong>{confirmedBooking.patient_name}</strong> ({confirmedBooking.patient_code})</p>
              <p><span className="text-slate-500">Doctor:</span> <strong>{confirmedBooking.doctor_name}</strong></p>
              <p><span className="text-slate-500">Schedule:</span> <strong>{confirmedBooking.appointment_date} at {formatSlotTimeLabel(confirmedBooking.start_time)}</strong></p>
            </div>
            <div className="flex flex-wrap justify-center gap-3">
              {confirmedBooking.booking_token && (
                <Link
                  to={`/book?manage=${confirmedBooking.booking_token}`}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-800 hover:bg-slate-50"
                >
                  Manage / Reschedule / Cancel
                </Link>
              )}
              <Link
                to="/patient/login"
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700"
              >
                Open Patient Portal
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Clinic & Doctor Column */}
            <div className="lg:col-span-5 space-y-5">
              {clinic && (
                <div className="bg-white rounded-3xl border border-slate-200/80 p-6 space-y-3 shadow-xs">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 text-[11px] font-bold">
                    <CalendarCheck className="w-3.5 h-3.5" /> Online Appointment Desk
                  </div>
                  <h1 className="text-xl font-extrabold text-slate-900">{clinic.name}</h1>
                  {clinic.address && (
                    <p className="text-xs text-slate-600 flex items-start gap-2">
                      <MapPin className="w-4 h-4 text-slate-400 flex-shrink-0 mt-0.5" />
                      <span>{[clinic.address, clinic.city, clinic.state].filter(Boolean).join(', ')}</span>
                    </p>
                  )}
                  {clinic.phone && (
                    <p className="text-xs text-slate-600 flex items-center gap-2">
                      <Phone className="w-4 h-4 text-slate-400" />
                      <span>{clinic.phone}</span>
                    </p>
                  )}
                </div>
              )}

              <div className="bg-white rounded-3xl border border-slate-200/80 p-6 space-y-3 shadow-xs">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-2">
                  <Stethoscope className="w-4 h-4 text-blue-600" />
                  <span>1. Choose Specialist</span>
                </h2>
                <div className="space-y-2.5">
                  {doctors.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setSelectedDoctorId(d.id)}
                      className={`w-full text-left p-3.5 rounded-2xl border transition ${
                        selectedDoctorId === d.id
                          ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-500'
                          : 'bg-slate-50 border-slate-200 hover:border-blue-300'
                      }`}
                    >
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <p className="font-bold text-sm text-slate-900">{d.full_name}</p>
                          <p className="text-xs text-slate-600">{d.specialization || d.qualification}</p>
                        </div>
                        <span className="font-mono text-xs font-bold text-blue-700 bg-white px-2 py-0.5 rounded-lg border border-blue-100">
                          ₹{Number(d.consultation_fee || 500)}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Slots, Patient Details & OTP Column */}
            <form onSubmit={handleSubmitBooking} className="lg:col-span-7 bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-7 space-y-5 shadow-xs">
              <div className="space-y-3">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-blue-600" />
                  <span>2. Pick Date &amp; Available Slot</span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField label="Preferred Date" required>
                    <input
                      type="date"
                      required
                      min={getLocalTodayIso()}
                      value={selectedDate}
                      onChange={(e) => setSelectedDate(e.target.value)}
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="Slot Duration">
                    <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700">
                      {clinic?.default_appointment_duration || 15} mins clinic visit
                    </div>
                  </FormField>
                </div>

                {loadingSlots ? (
                  <p className="text-xs text-slate-500 py-3">Checking live doctor calendar...</p>
                ) : slots.length === 0 ? (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3">
                    No open slots remaining on {selectedDate}. Select another date.
                  </p>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-40 overflow-y-auto pr-1">
                    {slots.map((s) => (
                      <button
                        key={s.start_time}
                        type="button"
                        onClick={() => setSelectedSlot(s.start_time)}
                        className={`py-2 px-2 rounded-xl text-xs font-bold border transition ${
                          selectedSlot === s.start_time
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-slate-50 text-slate-800 border-slate-200 hover:border-blue-400'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-100 space-y-4">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-blue-600" />
                  <span>3. Patient Registration &amp; Verification</span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <FormField label="Full Name" required>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Patient full name"
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="Mobile Number (10-digit)" required>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="9876543210"
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <FormField label="Email (Optional / for Email OTP)">
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className={INPUT_CONTROL_CLASS}
                    />
                  </FormField>
                  <div className="grid grid-cols-2 gap-2">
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
                      <select
                        value={gender}
                        onChange={(e) => setGender(e.target.value)}
                        className={INPUT_CONTROL_CLASS}
                      >
                        <option value="Female">Female</option>
                        <option value="Male">Male</option>
                        <option value="Other">Other</option>
                      </select>
                    </FormField>
                  </div>
                </div>
                <FormField label="Reason for Visit / Concern">
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Follow-up, skin rash, consultation..."
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>

                {/* OTP Verification Block (WhatsApp / Email — No SMS) */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-900 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-teal-600" />
                      <span>Verify Contact via WhatsApp or Email OTP</span>
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setOtpChannel('WHATSAPP')}
                        className={`px-2.5 py-1 rounded-lg font-semibold inline-flex items-center gap-1 border ${
                          otpChannel === 'WHATSAPP' ? 'bg-emerald-50 text-emerald-700 border-emerald-300' : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        <MessageCircle className="w-3 h-3" /> WhatsApp
                      </button>
                      <button
                        type="button"
                        onClick={() => setOtpChannel('EMAIL')}
                        className={`px-2.5 py-1 rounded-lg font-semibold inline-flex items-center gap-1 border ${
                          otpChannel === 'EMAIL' ? 'bg-blue-50 text-blue-700 border-blue-300' : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        <Mail className="w-3 h-3" /> Email
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder={otpSent ? 'Enter 6-digit OTP' : 'Click Send OTP'}
                      className="flex-1 min-w-[160px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono"
                    />
                    <Button type="button" variant="outline" loading={sendingOtp} onClick={handleRequestOtp}>
                      {otpSent ? 'Resend OTP' : 'Send OTP'}
                    </Button>
                  </div>
                </div>

                <div className="space-y-2 text-xs text-slate-700">
                  <label className="flex items-center gap-2 font-medium">
                    <input type="checkbox" checked={whatsappOptIn} onChange={(e) => setWhatsappOptIn(e.target.checked)} />
                    <span>Send booking confirmation and appointment reminders on WhatsApp</span>
                  </label>
                  <label className="flex items-center gap-2 font-medium">
                    <input type="checkbox" checked={dpdpConsent} onChange={(e) => setDpdpConsent(e.target.checked)} />
                    <span>I consent to clinical record registration under India DPDP guidelines</span>
                  </label>
                </div>

                {formMsg && (
                  <div
                    className={`p-3 rounded-xl text-xs font-semibold ${
                      formMsg.tone === 'error'
                        ? 'bg-red-50 border border-red-200 text-red-700'
                        : 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                    }`}
                  >
                    {formMsg.text}
                  </div>
                )}

                <Button type="submit" className="w-full" loading={bookingSubmitting}>
                  Confirm Online Appointment
                </Button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
