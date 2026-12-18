import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarCheck,
  CalendarPlus,
  Download,
  FileText,
  FlaskConical,
  HeartPulse,
  LogOut,
  Receipt,
  Save,
  ShieldCheck,
  User,
  Video,
  XCircle,
} from 'lucide-react';
import { getLocalTodayIso } from '../lib/api';
import {
  buildInvoicePdfBlob,
  buildLabReportPdfBlob,
  buildPrescriptionPdfBlob,
} from '../lib/pdfGenerator';
import {
  callPublicPortal,
  clearPatientSessionToken,
  formatSlotTimeLabel,
  getPatientSessionToken,
} from '../lib/publicPortalClient';
import { CliniqLogo } from '../components/common/CliniqLogo';
import { FormField, INPUT_CONTROL_CLASS } from '../components/forms/FormField';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { StatusBadge } from '../components/ui/StatusBadge';
import { Tabs } from '../components/ui/Tabs';
import { useToast } from '../components/ui/ToastNotification';

function openBlobInNewTab(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const PatientPortalPage: React.FC = () => {
  const navigate = useNavigate();
  const { notify } = useToast();

  const [tab, setTab] = useState<'APPOINTMENTS' | 'RECORDS' | 'LABS' | 'INVOICES' | 'DOCUMENTS' | 'CONSENTS'>('APPOINTMENTS');
  const [loading, setLoading] = useState(true);
  const [workspace, setWorkspace] = useState<any | null>(null);

  // Follow-up booking modal
  const [isFollowUpOpen, setIsFollowUpOpen] = useState(false);
  const [fuDoctorId, setFuDoctorId] = useState('');
  const [fuDate, setFuDate] = useState(getLocalTodayIso());
  const [fuSlots, setFuSlots] = useState<any[]>([]);
  const [fuSlot, setFuSlot] = useState('');
  const [fuReason, setFuReason] = useState('Follow-up review consultation');
  const [bookingFu, setBookingFu] = useState(false);

  // Profile & Consents form
  const [profileForm, setProfileForm] = useState({
    email: '',
    address: '',
    city: '',
    emergency_contact_name: '',
    emergency_contact_phone: '',
  });
  const [consentForm, setConsentForm] = useState({
    whatsapp_opt_in: true,
    email_opt_in: true,
    promotional_opt_in: false,
    telemedicine_consent: false,
    dpdp_data_consent: true,
  });
  const [savingProfile, setSavingProfile] = useState(false);

  const loadWorkspace = async () => {
    const token = getPatientSessionToken();
    if (!token) {
      navigate('/patient/login', { replace: true });
      return;
    }
    setLoading(true);
    try {
      const ws = await callPublicPortal<any>('portal_get_workspace', { session_token: token });
      if (!ws?.valid) {
        clearPatientSessionToken();
        navigate('/patient/login', { replace: true });
        return;
      }
      setWorkspace(ws);
      setProfileForm({
        email: ws.patient?.email || '',
        address: ws.patient?.address || '',
        city: ws.patient?.city || '',
        emergency_contact_name: ws.patient?.emergency_contact_name || '',
        emergency_contact_phone: ws.patient?.emergency_contact_phone || '',
      });
      setConsentForm({
        whatsapp_opt_in: Boolean(ws.consents?.whatsapp_opt_in ?? true),
        email_opt_in: Boolean(ws.consents?.email_opt_in ?? true),
        promotional_opt_in: Boolean(ws.consents?.promotional_opt_in ?? false),
        telemedicine_consent: Boolean(ws.consents?.telemedicine_consent ?? false),
        dpdp_data_consent: Boolean(ws.consents?.dpdp_data_consent ?? true),
      });
      if (Array.isArray(ws.doctors) && ws.doctors[0] && !fuDoctorId) {
        setFuDoctorId(ws.doctors[0].id);
      }
    } catch {
      clearPatientSessionToken();
      navigate('/patient/login', { replace: true });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspace();
  }, []);

  useEffect(() => {
    if (!isFollowUpOpen || !workspace?.clinic?.id || !fuDoctorId || !fuDate) return;
    setFuSlot('');
    callPublicPortal<any>('get_booking_slots', {
      clinic_id: workspace.clinic.id,
      doctor_id: fuDoctorId,
      date: fuDate,
    })
      .then((res) => setFuSlots(Array.isArray(res?.slots) ? res.slots : []))
      .catch(() => setFuSlots([]));
  }, [isFollowUpOpen, workspace?.clinic?.id, fuDoctorId, fuDate]);

  const handleBookFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = getPatientSessionToken();
    if (!token || !fuDoctorId || !fuSlot) {
      notify('Select doctor, date, and available time slot.', 'warning');
      return;
    }
    setBookingFu(true);
    try {
      const res = await callPublicPortal<any>('portal_book_followup', {
        session_token: token,
        payload: {
          doctor_id: fuDoctorId,
          appointment_date: fuDate,
          start_time: fuSlot,
          reason: fuReason.trim() || 'Follow-up consultation',
        },
      });
      notify(`Follow-up confirmed (${res.booking?.appointment_number})`, 'success');
      setIsFollowUpOpen(false);
      await loadWorkspace();
    } catch (err: any) {
      notify(err?.message || 'Unable to book follow-up', 'error');
    } finally {
      setBookingFu(false);
    }
  };

  const handleCancelAppointment = async (bookingToken: string) => {
    if (!bookingToken || !window.confirm('Cancel this upcoming appointment?')) return;
    try {
      await callPublicPortal('manage_public_booking', {
        booking_token: bookingToken,
        action_type: 'CANCEL',
      });
      notify('Appointment cancelled', 'info');
      await loadWorkspace();
    } catch (err: any) {
      notify(err?.message || 'Unable to cancel appointment', 'error');
    }
  };

  const handleSaveProfileAndConsents = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = getPatientSessionToken();
    if (!token) return;
    setSavingProfile(true);
    try {
      await callPublicPortal('portal_update_profile_consent', {
        session_token: token,
        payload: { ...profileForm, consents: consentForm },
      });
      notify('Profile & DPDP communication consents updated', 'success');
      await loadWorkspace();
    } catch (err: any) {
      notify(err?.message || 'Unable to update preferences', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDownloadAttachment = async (attachmentId: string) => {
    const token = getPatientSessionToken();
    if (!token) return;
    try {
      const res = await callPublicPortal<{ signed_url: string }>('portal_get_attachment_url', {
        session_token: token,
        attachment_id: attachmentId,
      });
      if (res?.signed_url) {
        window.open(res.signed_url, '_blank', 'noopener,noreferrer');
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to download attachment', 'error');
    }
  };

  const handleDownloadRxPdf = (rx: any) => {
    if (!workspace) return;
    const blob = buildPrescriptionPdfBlob({
      id: rx.id,
      prescription_number: rx.prescription_number,
      prescription_date: rx.prescription_date,
      patient_id: workspace.patient.id,
      patient_name: workspace.patient.full_name,
      patient_code: workspace.patient.patient_id,
      patient_age: workspace.patient.age,
      patient_gender: workspace.patient.gender,
      doctor_name: rx.doctor_name || 'Consulting Doctor',
      doctor_qualification: rx.doctor_qualification,
      doctor_registration: rx.doctor_registration,
      diagnosis_summary: rx.diagnosis_summary,
      general_advice: rx.general_advice,
      follow_up_days: rx.follow_up_days,
      language: rx.language || 'en',
      paper_format: rx.paper_format || 'A4',
      items: rx.items || [],
      clinic_name: workspace.clinic.name,
      clinic_address: [workspace.clinic.address, workspace.clinic.city, workspace.clinic.state].filter(Boolean).join(', '),
      clinic_phone: workspace.clinic.phone,
    });
    openBlobInNewTab(blob);
  };

  const handleDownloadInvoicePdf = (inv: any) => {
    if (!workspace) return;
    const blob = buildInvoicePdfBlob({
      id: inv.id,
      invoice_number: inv.invoice_number,
      invoice_date: inv.invoice_date,
      patient_id: workspace.patient.id,
      patient_name: workspace.patient.full_name,
      patient_code: workspace.patient.patient_id,
      patient_phone: workspace.patient.phone,
      supply_type: inv.supply_type || 'INTRA_STATE',
      subtotal: Number(inv.subtotal || 0),
      discount_amount: Number(inv.discount_amount || 0),
      tax_rate: Number(inv.tax_rate || 0),
      tax_amount: Number(inv.tax_amount || 0),
      cgst_amount: Number(inv.cgst_amount || 0),
      sgst_amount: Number(inv.sgst_amount || 0),
      igst_amount: Number(inv.igst_amount || 0),
      total_amount: Number(inv.total_amount || 0),
      amount_paid: Number(inv.amount_paid || 0),
      balance_amount: Number(inv.balance_amount || 0),
      status: inv.status,
      items: inv.items || [],
      clinic_name: workspace.clinic.name,
      clinic_address: workspace.clinic.address,
      clinic_phone: workspace.clinic.phone,
      clinic_tax_id: workspace.clinic.tax_id,
      clinic_state: workspace.clinic.state,
    });
    openBlobInNewTab(blob);
  };

  const handleDownloadLabPdf = (order: any) => {
    if (!workspace) return;
    const blob = buildLabReportPdfBlob({
      order_number: order.order_number,
      order_date: order.order_date,
      priority: order.priority || 'ROUTINE',
      status: order.status,
      patient_id: workspace.patient.id,
      patient_name: workspace.patient.full_name,
      patient_code: workspace.patient.patient_id,
      patient_age: workspace.patient.age,
      patient_gender: workspace.patient.gender,
      doctor_name: order.doctor_name || 'Consulting Doctor',
      clinical_notes: order.clinical_notes,
      review_notes: order.review_notes,
      clinic_name: workspace.clinic.name,
      clinic_address: workspace.clinic.address,
      clinic_phone: workspace.clinic.phone,
      results: (order.results || []).map((r: any) => ({
        test_name: r.test_name,
        result_status: r.status,
        summary_interpretation: r.summary_interpretation,
        result_values: Array.isArray(r.result_values) ? r.result_values : [],
      })),
    });
    openBlobInNewTab(blob);
  };

  const handleLogout = async () => {
    const token = getPatientSessionToken();
    if (token) {
      await callPublicPortal('portal_logout', { session_token: token }).catch(() => {});
    }
    clearPatientSessionToken();
    navigate('/patient/login', { replace: true });
  };

  const handleJoinTelemedicineSession = async (teleSessionId: string) => {
    const token = getPatientSessionToken();
    if (!token) return;
    try {
      const res = await callPublicPortal<any>('portal_prepare_telemedicine_join', {
        session_token: token,
        telemedicine_session_id: teleSessionId,
      });
      if (!res?.valid || !res?.raw_join_token) {
        notify(res?.error || 'Video consultation link unavailable.', 'error');
        return;
      }
      navigate(`/telemedicine/join/${encodeURIComponent(res.raw_join_token)}`);
    } catch (err: any) {
      notify(err?.message || 'Unable to launch telemedicine room', 'error');
    }
  };

  if (loading || !workspace) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const p = workspace.patient || {};
  const allergies: any[] = workspace.allergies || [];
  const appointments: any[] = workspace.appointments || [];
  const prescriptions: any[] = workspace.prescriptions || [];
  const labOrders: any[] = workspace.lab_orders || [];
  const invoices: any[] = workspace.invoices || [];
  const documents: any[] = workspace.documents || [];
  const hist = workspace.medical_history || {};

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-12">
      {/* Header */}
      <header className="bg-white border-b border-slate-200/80 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <CliniqLogo size="sm" />
            <div className="hidden sm:block border-l border-slate-200 pl-3">
              <p className="text-xs font-extrabold text-slate-900">{workspace.clinic?.name}</p>
              <p className="text-[11px] text-slate-500">Patient Self-Service Portal</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right text-xs hidden sm:block">
              <p className="font-bold text-slate-900">{p.full_name}</p>
              <p className="font-mono text-slate-500">{p.patient_id}</p>
            </div>
            <Button size="sm" leftIcon={<CalendarPlus className="w-3.5 h-3.5" />} onClick={() => setIsFollowUpOpen(true)}>
              Book Follow-Up
            </Button>
            <Button size="sm" variant="outline" leftIcon={<LogOut className="w-3.5 h-3.5" />} onClick={handleLogout}>
              Sign Out
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {allergies.some((a) => !a.is_nkda) && (
          <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 flex items-center gap-2.5 text-xs text-red-900 font-semibold">
            <AlertTriangle className="w-4 h-4 text-red-600 flex-shrink-0" />
            <span>
              Recorded Drug / Clinical Allergies:{' '}
              {allergies.filter((a) => !a.is_nkda).map((a) => `${a.allergen} (${a.severity})`).join(', ')}
            </span>
          </div>
        )}

        <div className="bg-white rounded-2xl border border-slate-200/80 p-3">
          <Tabs
            activeId={tab}
            onChange={setTab}
            items={[
              { id: 'APPOINTMENTS', label: 'Appointments', count: appointments.length },
              { id: 'RECORDS', label: 'Prescriptions & EMR', count: prescriptions.length },
              { id: 'LABS', label: 'Lab Reports', count: labOrders.length },
              { id: 'INVOICES', label: 'Invoices & Bills', count: invoices.length },
              { id: 'DOCUMENTS', label: 'Documents', count: documents.length },
              { id: 'CONSENTS', label: 'Profile & Consents' },
            ]}
          />
        </div>

        {tab === 'APPOINTMENTS' && (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            {Array.isArray(workspace.telemedicine_sessions) && workspace.telemedicine_sessions.filter((t: any) => !['COMPLETED', 'CANCELLED'].includes(String(t.status || '').toUpperCase())).length > 0 && (
              <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-wider text-indigo-800 flex items-center gap-1.5">
                  <Video className="w-4 h-4" /> Active Video Consultations Ready
                </p>
                {workspace.telemedicine_sessions
                  .filter((t: any) => !['COMPLETED', 'CANCELLED'].includes(String(t.status || '').toUpperCase()))
                  .map((t: any) => (
                    <div key={t.id} className="p-3 rounded-xl bg-white border border-indigo-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-bold text-slate-900">{t.doctor_name} • {t.room_code}</p>
                        <p className="text-slate-500">{t.appointment_date} {t.start_time ? `at ${formatSlotTimeLabel(t.start_time)}` : ''}</p>
                      </div>
                      <Button size="sm" leftIcon={<Video className="w-3.5 h-3.5" />} onClick={() => handleJoinTelemedicineSession(t.id)}>
                        Join Video Consult
                      </Button>
                    </div>
                  ))}
              </div>
            )}

            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <CalendarCheck className="w-4 h-4 text-blue-600" />
                <span>Your Appointments ({appointments.length})</span>
              </h2>
              <Button size="sm" variant="outline" onClick={() => setIsFollowUpOpen(true)}>
                Schedule Follow-Up
              </Button>
            </div>
            {appointments.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No appointments on record yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {appointments.map((apt) => (
                  <div key={apt.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-900">{apt.appointment_number}</span>
                        <StatusBadge status={apt.status} domain="appointment" dot />
                      </div>
                      <p className="font-semibold text-slate-800 mt-1">
                        {apt.appointment_date} {apt.start_time ? `at ${formatSlotTimeLabel(apt.start_time)}` : ''} • {apt.doctor_name || 'Clinic Doctor'}
                      </p>
                      {apt.reason && <p className="text-slate-500 mt-0.5">{apt.reason}</p>}
                    </div>
                    {apt.public_booking_token && !['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(String(apt.status).toUpperCase()) && (
                      <div className="flex items-center gap-2">
                        <Link
                          to={`/book?manage=${apt.public_booking_token}`}
                          className="px-3 py-1.5 rounded-xl border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Reschedule
                        </Link>
                        <Button
                          size="sm"
                          variant="ghost"
                          leftIcon={<XCircle className="w-3.5 h-3.5 text-red-600" />}
                          onClick={() => handleCancelAppointment(apt.public_booking_token)}
                        >
                          Cancel
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'RECORDS' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3 h-fit">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <HeartPulse className="w-4 h-4 text-rose-600" />
                <span>Clinical Summary &amp; History</span>
              </h2>
              <div className="space-y-2 text-xs text-slate-700">
                <p><span className="font-semibold text-slate-500">Skin / Fitzpatrick:</span> {hist.skin_type || '-'} / {hist.fitzpatrick_type || '-'}</p>
                <p><span className="font-semibold text-slate-500">Existing Medications:</span> {hist.current_medications || 'None recorded'}</p>
                <p><span className="font-semibold text-slate-500">Known Triggers / Conditions:</span> {hist.known_triggers || hist.previous_diseases || 'None recorded'}</p>
                <p><span className="font-semibold text-slate-500">Family History:</span> {hist.personal_family_history || 'None recorded'}</p>
              </div>
            </div>

            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600" />
                <span>Prescriptions ({prescriptions.length})</span>
              </h2>
              {prescriptions.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No prescriptions issued yet.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {prescriptions.map((rx) => (
                    <div key={rx.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div>
                        <p className="font-mono font-bold text-slate-900">{rx.prescription_number} • {rx.prescription_date}</p>
                        <p className="font-semibold text-slate-800">{rx.doctor_name} — {rx.diagnosis_summary || 'Consultation Rx'}</p>
                        <p className="text-slate-500 mt-0.5">{(rx.items || []).length} medicine(s) • Language: {String(rx.language || 'en').toUpperCase()}</p>
                      </div>
                      <Button size="sm" variant="outline" leftIcon={<Download className="w-3.5 h-3.5" />} onClick={() => handleDownloadRxPdf(rx)}>
                        Download Rx PDF
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'LABS' && (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-blue-600" />
              <span>Lab Orders &amp; Diagnostic Results ({labOrders.length})</span>
            </h2>
            {labOrders.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No lab investigations ordered yet.</p>
            ) : (
              <div className="space-y-3">
                {labOrders.map((order) => (
                  <div key={order.id} className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-900">{order.order_number}</span>
                        <StatusBadge status={order.status} domain="general" />
                        <span className="text-slate-500">{order.order_date}</span>
                      </div>
                      <Button size="sm" variant="outline" leftIcon={<Download className="w-3.5 h-3.5" />} onClick={() => handleDownloadLabPdf(order)}>
                        Download Report PDF
                      </Button>
                    </div>
                    {(order.results || []).map((r: any) => (
                      <div key={r.id} className="p-3 rounded-xl bg-white border border-slate-200/80 space-y-1">
                        <p className="font-bold text-slate-900">{r.test_name}</p>
                        {Array.isArray(r.result_values) && r.result_values.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                            {r.result_values.map((v: any, idx: number) => (
                              <div key={idx} className="flex justify-between px-2.5 py-1 rounded bg-slate-50 font-mono text-[11px]">
                                <span>{v.parameter}</span>
                                <span className={v.flag === 'HIGH' || v.flag === 'CRITICAL' ? 'text-red-700 font-bold' : 'text-slate-900'}>
                                  {v.value} {v.unit} ({v.reference_range || '-'})
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'INVOICES' && (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-emerald-600" />
              <span>Invoices &amp; Tax Receipts ({invoices.length})</span>
            </h2>
            {invoices.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No billing invoices on file yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {invoices.map((inv) => (
                  <div key={inv.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-900">{inv.invoice_number}</span>
                        <StatusBadge status={inv.status} domain="payment" dot />
                      </div>
                      <p className="text-slate-600 mt-1">
                        Date: {inv.invoice_date} • Total: <strong>₹{Number(inv.total_amount || 0).toLocaleString('en-IN')}</strong> • Balance: ₹{Number(inv.balance_amount || 0).toLocaleString('en-IN')}
                      </p>
                    </div>
                    <Button size="sm" variant="outline" leftIcon={<Download className="w-3.5 h-3.5" />} onClick={() => handleDownloadInvoicePdf(inv)}>
                      Download Tax Invoice
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'DOCUMENTS' && (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Uploaded Documents &amp; Scans ({documents.length})</h2>
            {documents.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No patient documents shared yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {documents.map((d) => (
                  <div key={d.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-bold text-slate-900">{d.file_name}</p>
                      <p className="text-slate-500">{d.category} • {String(d.created_at || '').slice(0, 10)}</p>
                    </div>
                    <Button size="sm" variant="outline" leftIcon={<Download className="w-3.5 h-3.5" />} onClick={() => handleDownloadAttachment(d.id)}>
                      Download
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'CONSENTS' && (
          <form onSubmit={handleSaveProfileAndConsents} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200/80 p-6 space-y-4">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <User className="w-4 h-4 text-blue-600" />
                <span>Personal Contact Details</span>
              </h2>
              <FormField label="Email">
                <input
                  type="email"
                  value={profileForm.email}
                  onChange={(e) => setProfileForm((s) => ({ ...s, email: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="Address">
                <input
                  type="text"
                  value={profileForm.address}
                  onChange={(e) => setProfileForm((s) => ({ ...s, address: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="City">
                  <input
                    type="text"
                    value={profileForm.city}
                    onChange={(e) => setProfileForm((s) => ({ ...s, city: e.target.value }))}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
                <FormField label="Emergency Phone">
                  <input
                    type="tel"
                    value={profileForm.emergency_contact_phone}
                    onChange={(e) => setProfileForm((s) => ({ ...s, emergency_contact_phone: e.target.value }))}
                    className={INPUT_CONTROL_CLASS}
                  />
                </FormField>
              </div>
              <FormField label="Emergency Contact Name">
                <input
                  type="text"
                  value={profileForm.emergency_contact_name}
                  onChange={(e) => setProfileForm((s) => ({ ...s, emergency_contact_name: e.target.value }))}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-6 space-y-4">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-teal-600" />
                <span>DPDP Privacy &amp; Communication Consents</span>
              </h2>
              <div className="space-y-3 text-xs text-slate-800">
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <input
                    type="checkbox"
                    checked={consentForm.dpdp_data_consent}
                    onChange={(e) => setConsentForm((c) => ({ ...c, dpdp_data_consent: e.target.checked }))}
                  />
                  <span>I authorize {workspace.clinic?.name} to maintain my clinical records securely under DPDP safeguards.</span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <input
                    type="checkbox"
                    checked={consentForm.whatsapp_opt_in}
                    onChange={(e) => setConsentForm((c) => ({ ...c, whatsapp_opt_in: e.target.checked }))}
                  />
                  <span>Receive appointment confirmations, reminders, prescriptions &amp; receipts on WhatsApp.</span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <input
                    type="checkbox"
                    checked={consentForm.email_opt_in}
                    onChange={(e) => setConsentForm((c) => ({ ...c, email_opt_in: e.target.checked }))}
                  />
                  <span>Receive verification codes and copies of billing statements via Email.</span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <input
                    type="checkbox"
                    checked={consentForm.telemedicine_consent}
                    onChange={(e) => setConsentForm((c) => ({ ...c, telemedicine_consent: e.target.checked }))}
                  />
                  <span>Consent to remote video teleconsultations when scheduled by my doctor.</span>
                </label>
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <input
                    type="checkbox"
                    checked={consentForm.promotional_opt_in}
                    onChange={(e) => setConsentForm((c) => ({ ...c, promotional_opt_in: e.target.checked }))}
                  />
                  <span>Optional clinic wellness notices and preventive check-up camps.</span>
                </label>
              </div>
              <div className="flex justify-end pt-2">
                <Button type="submit" loading={savingProfile} leftIcon={<Save className="w-4 h-4" />}>
                  Save Profile &amp; Consents
                </Button>
              </div>
            </div>
          </form>
        )}
      </main>

      {/* Follow-Up Self Booking Modal */}
      <Modal
        isOpen={isFollowUpOpen}
        onClose={() => setIsFollowUpOpen(false)}
        title="Schedule Follow-Up Appointment"
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setIsFollowUpOpen(false)}>Cancel</Button>
            <Button type="submit" form="fu-book-form" loading={bookingFu} disabled={!fuSlot}>Confirm Follow-Up</Button>
          </>
        }
      >
        <form id="fu-book-form" onSubmit={handleBookFollowup} className="space-y-4">
          <FormField label="Doctor" required>
            <select value={fuDoctorId} onChange={(e) => setFuDoctorId(e.target.value)} className={INPUT_CONTROL_CLASS}>
              {(workspace.doctors || []).map((d: any) => (
                <option key={d.id} value={d.id}>{d.full_name} ({d.specialization || 'Doctor'})</option>
              ))}
            </select>
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Follow-Up Date" required>
              <input
                type="date"
                required
                min={getLocalTodayIso()}
                value={fuDate}
                onChange={(e) => setFuDate(e.target.value)}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Reason">
              <input
                type="text"
                value={fuReason}
                onChange={(e) => setFuReason(e.target.value)}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <FormField label="Available Slot" required>
            {fuSlots.length === 0 ? (
              <p className="text-xs text-amber-700 bg-amber-50 p-2.5 rounded-xl border border-amber-200">
                No free slots left on {fuDate}. Choose another date.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2 max-h-36 overflow-y-auto">
                {fuSlots.map((s) => (
                  <button
                    key={s.start_time}
                    type="button"
                    onClick={() => setFuSlot(s.start_time)}
                    className={`py-2 px-2 rounded-xl text-xs font-bold border ${
                      fuSlot === s.start_time
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-slate-50 text-slate-800 border-slate-200 hover:border-blue-400'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}
          </FormField>
        </form>
      </Modal>
    </div>
  );
};
