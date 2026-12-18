import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  Clock,
  FileText,
  Plus,
  RefreshCw,
  Send,
  Share2,
  ShieldCheck,
  Stethoscope,
  Video,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest, getLocalTodayIso } from '../../lib/api';
import { buildTelemedicineJoinUrl, formatCallDuration } from '../../lib/phase6Helpers';
import {
  copyTextReliably,
  DEFAULT_PUBLIC_APP_URL,
  isProtectedDeploymentPreviewOrigin,
  resolvePublicAppOrigin,
} from '../../lib/shareUtils';
import {
  ShareTelemedicineLinkModal,
  TelemedicineShareState,
} from '../../components/telemedicine/ShareTelemedicineLinkModal';
import { WebRtcVideoRoom } from '../../components/telemedicine/WebRtcVideoRoom';
import { FormField, INPUT_CONTROL_CLASS } from '../../components/forms/FormField';
import { PageHeader } from '../../components/shared/PageHeader';
import { StatCard } from '../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../components/tables/DataTable';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Tabs } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/ToastNotification';

export const TelemedicineWorkspacePage: React.FC = () => {
  const { user, hasRole } = useAuth();
  const navigate = useNavigate();
  const { notify } = useToast();
  const isDoctorOrAdmin = hasRole('DOCTOR') || hasRole('ADMIN');

  const [tab, setTab] = useState<'upcoming' | 'history'>('upcoming');
  const [sessions, setSessions] = useState<any[]>([]);
  const [appointments, setAppointments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Create session modal
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedApptId, setSelectedApptId] = useState('');
  const [sendWhatsappInvite, setSendWhatsappInvite] = useState(true);
  const [creating, setCreating] = useState(false);
  const [sharingSessionId, setSharingSessionId] = useState<string | null>(null);
  const [sendingWaApptId, setSendingWaApptId] = useState<string | null>(null);
  const [shareModalState, setShareModalState] = useState<TelemedicineShareState | null>(null);

  // Live active video call workspace
  const [activeSession, setActiveSession] = useState<any | null>(null);
  const [sessionNotes, setSessionNotes] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const videoRoomRef = useRef<HTMLDivElement | null>(null);
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const onProtectedPreviewOrigin = isProtectedDeploymentPreviewOrigin(currentOrigin);
  const publicAppOrigin = resolvePublicAppOrigin(currentOrigin);

  const scrollToVideoRoom = () => {
    if (typeof window === 'undefined') return;
    window.requestAnimationFrame(() => {
      videoRoomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  useEffect(() => {
    if (activeSession?.id) {
      scrollToVideoRoom();
    }
  }, [activeSession?.id]);

  const loadData = async () => {
    setLoading(true);
    try {
      const today = getLocalTodayIso();
      const [sessRows, apptRows] = await Promise.all([
        apiRequest<any[]>('/telemedicine/sessions').catch(() => []),
        apiRequest<any[]>(`/appointments?start_date=${today}`).catch(() => []),
      ]);
      const activeAppts = (Array.isArray(apptRows) ? apptRows : []).filter(
        (a) => !['CANCELLED', 'NO_SHOW', 'COMPLETED'].includes(String(a.status || '').toUpperCase()),
      );
      setSessions(Array.isArray(sessRows) ? sessRows : []);
      setAppointments(activeAppts);
      if (activeAppts.length > 0 && !selectedApptId) {
        setSelectedApptId(activeAppts[0].id);
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to load telemedicine sessions', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    const onSync = (ev: Event) => {
      const table = (ev as CustomEvent<{ table?: string }>).detail?.table;
      if (!table || table === '*' || table === 'telemedicine_sessions' || table === 'appointments') {
        void loadData();
      }
    };
    window.addEventListener('cliniq:realtime-sync', onSync);
    return () => window.removeEventListener('cliniq:realtime-sync', onSync);
  }, []);

  const notifyDeliveryOutcome = (
    roomCode: string,
    delivery: { status?: string; reason?: string | null } | null | undefined,
    copied: boolean,
  ) => {
    const st = String(delivery?.status || 'MANUAL_ONLY').toUpperCase();
    if (st === 'SENT') {
      notify(
        `Video room ${roomCode} WhatsApp invite sent${copied ? ' & join link copied!' : '!'}`,
        'success',
      );
    } else if (st === 'SKIPPED' || st === 'FAILED' || st === 'NO_PHONE') {
      notify(
        `Video room ${roomCode} ready. Auto-WhatsApp ${st.toLowerCase()}: ${delivery?.reason || 'use Share / Open in WhatsApp below.'}`,
        'warning',
      );
    } else if (st === 'QUEUED' || st === 'PENDING' || st === 'PROCESSING') {
      notify(
        `Video room ${roomCode} ready & WhatsApp invite queued${copied ? ' (link copied)' : ''}.`,
        'info',
      );
    } else {
      notify(
        copied
          ? `Patient join link copied for ${roomCode}.`
          : `Patient join link ready for ${roomCode} — tap Share or Copy below.`,
        'success',
      );
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedApptId) {
      notify('Select an appointment first.', 'warning');
      return;
    }
    setCreating(true);
    try {
      const created = await apiRequest<any>('/telemedicine/sessions', {
        method: 'POST',
        body: JSON.stringify({
          appointment_id: selectedApptId,
          send_whatsapp: sendWhatsappInvite,
          app_base_url: publicAppOrigin,
        }),
      });
      const url = created?.raw_join_token
        ? buildTelemedicineJoinUrl(created.raw_join_token, publicAppOrigin)
        : '';
      const copied = url ? await copyTextReliably(url) : false;
      notifyDeliveryOutcome(created?.room_code || 'Video Room', created?.whatsapp_delivery, copied);
      setCreateOpen(false);
      if (url) {
        const apptMatch = appointments.find((a) => a.id === selectedApptId);
        setShareModalState({
          appointmentId: selectedApptId,
          roomCode: created?.room_code || 'Video Room',
          patientName: created?.patient_name || apptMatch?.patient_name || 'Patient',
          patientPhone: created?.patient_phone || apptMatch?.patient_phone || null,
          doctorName: created?.doctor_name || apptMatch?.doctor_name || null,
          appointmentDate: created?.appointment_date || apptMatch?.appointment_date || null,
          startTime: created?.start_time || apptMatch?.start_time || null,
          joinUrl: url,
          copiedAutomatically: copied,
          whatsappDelivery: created?.whatsapp_delivery || null,
        });
      }
      await loadData();
    } catch (err: any) {
      notify(err?.message || 'Unable to create video room', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleShareOrCopyLink = async (session: any, sendWhatsApp = false) => {
    if (sendWhatsApp) {
      setSendingWaApptId(session.appointment_id);
    } else {
      setSharingSessionId(session.id);
    }
    try {
      const updated = await apiRequest<any>('/telemedicine/sessions', {
        method: 'POST',
        body: JSON.stringify({
          appointment_id: session.appointment_id,
          send_whatsapp: sendWhatsApp,
          app_base_url: publicAppOrigin,
        }),
      });
      const url = updated?.raw_join_token
        ? buildTelemedicineJoinUrl(updated.raw_join_token, publicAppOrigin)
        : '';
      if (!url) {
        notify('Unable to prepare patient join URL.', 'error');
        return;
      }
      const copied = await copyTextReliably(url);
      const delivery = sendWhatsApp
        ? updated?.whatsapp_delivery
        : session.whatsapp_invite_sent_at
          ? { status: 'SENT', reason: null }
          : { status: 'MANUAL_ONLY', reason: null };
      notifyDeliveryOutcome(session.room_code, delivery, copied);
      setShareModalState({
        appointmentId: session.appointment_id,
        roomCode: session.room_code,
        patientName: session.patient_name || updated?.patient_name || 'Patient',
        patientPhone: session.patient_phone || updated?.patient_phone || null,
        doctorName: session.doctor_name || updated?.doctor_name || null,
        appointmentDate: session.appointment_date || updated?.appointment_date || null,
        startTime: session.start_time || updated?.start_time || null,
        joinUrl: url,
        copiedAutomatically: copied,
        whatsappDelivery: delivery,
      });
      if (sendWhatsApp) {
        await loadData();
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to share patient join link', 'error');
    } finally {
      setSharingSessionId(null);
      setSendingWaApptId(null);
    }
  };

  const handleRetryAutoWhatsAppFromModal = async (appointmentId: string) => {
    setSendingWaApptId(appointmentId);
    try {
      const updated = await apiRequest<any>('/telemedicine/sessions', {
        method: 'POST',
        body: JSON.stringify({
          appointment_id: appointmentId,
          send_whatsapp: true,
          app_base_url: publicAppOrigin,
        }),
      });
      const url = updated?.raw_join_token
        ? buildTelemedicineJoinUrl(updated.raw_join_token, publicAppOrigin)
        : shareModalState?.joinUrl || '';
      notifyDeliveryOutcome(
        updated?.room_code || shareModalState?.roomCode || 'Video Room',
        updated?.whatsapp_delivery,
        false,
      );
      setShareModalState((prev) =>
        prev
          ? {
              ...prev,
              joinUrl: url,
              whatsappDelivery: updated?.whatsapp_delivery || prev.whatsappDelivery,
            }
          : prev,
      );
      await loadData();
    } catch (err: any) {
      notify(err?.message || 'Unable to send WhatsApp invite', 'error');
    } finally {
      setSendingWaApptId(null);
    }
  };

  const handleStartDoctorRoom = async (session: any) => {
    if (activeSession?.id === session.id) {
      scrollToVideoRoom();
      return;
    }
    setActiveSession({ ...session, status: 'IN_PROGRESS' });
    setSessionNotes(session.session_notes || '');
    setConsentChecked(Boolean(session.patient_consent_captured));
    setSessions((prev) =>
      prev.map((row) => (row.id === session.id ? { ...row, status: 'IN_PROGRESS' } : row)),
    );
    scrollToVideoRoom();
    await apiRequest(`/telemedicine/sessions/${session.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'IN_PROGRESS' }),
    }).catch(() => {});
  };

  const handleSaveNotesAndStatus = async (nextStatus?: string) => {
    if (!activeSession) return;
    setSavingNotes(true);
    try {
      const updated = await apiRequest<any>(`/telemedicine/sessions/${activeSession.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus || activeSession.status || 'IN_PROGRESS',
          session_notes: sessionNotes,
          patient_consent_captured: consentChecked,
        }),
      });
      setActiveSession((prev: any) => (prev ? { ...prev, ...updated } : null));
      notify(
        nextStatus === 'COMPLETED' ? 'Telemedicine session marked completed.' : 'Consultation notes saved.',
        'success',
      );
      if (nextStatus === 'COMPLETED') {
        setActiveSession(null);
      }
      await loadData();
    } catch (err: any) {
      notify(err?.message || 'Unable to update session', 'error');
    } finally {
      setSavingNotes(false);
    }
  };

  const upcomingSessions = sessions.filter(
    (s) => !['COMPLETED', 'CANCELLED'].includes(String(s.status || '').toUpperCase()),
  );
  const completedSessions = sessions.filter((s) =>
    ['COMPLETED', 'CANCELLED'].includes(String(s.status || '').toUpperCase()),
  );

  const historyCols: DataColumn<any>[] = [
    {
      key: 'room',
      header: 'Room & Date',
      render: (s) => (
        <div>
          <p className="font-mono font-bold text-slate-900">{s.room_code}</p>
          <p className="text-[11px] text-slate-500">
            {s.appointment_date} {String(s.start_time || '').slice(0, 5)}
          </p>
        </div>
      ),
    },
    {
      key: 'patient',
      header: 'Patient',
      render: (s) => (
        <div>
          <p className="font-bold text-slate-900">{s.patient_name}</p>
          <p className="text-[11px] text-slate-500">{s.patient_phone}</p>
        </div>
      ),
    },
    {
      key: 'doctor',
      header: 'Doctor',
      render: (s) => <span className="text-xs font-semibold text-slate-800">{s.doctor_name}</span>,
    },
    {
      key: 'consent',
      header: 'Consent',
      render: (s) => (
        <span
          className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
            s.patient_consent_captured ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
          }`}
        >
          {s.patient_consent_captured ? 'Recorded' : 'Pending'}
        </span>
      ),
    },
    {
      key: 'dur',
      header: 'Duration',
      align: 'right',
      render: (s) => <span className="font-mono text-xs">{formatCallDuration(s.duration_seconds || 0)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => <StatusBadge status={s.status} domain="general" />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (s) => (
        <div className="inline-flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            loading={sharingSessionId === s.id}
            leftIcon={<Share2 className="w-3.5 h-3.5" />}
            onClick={() => handleShareOrCopyLink(s, false)}
          >
            Share Link
          </Button>
          {String(s.status || '').toUpperCase() !== 'CANCELLED' && (
            <Button
              size="sm"
              variant={activeSession?.id === s.id ? 'success' : 'primary'}
              leftIcon={activeSession?.id === s.id ? <ArrowUp className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
              onClick={() => handleStartDoctorRoom(s)}
            >
              {activeSession?.id === s.id ? 'Open Video' : 'Rejoin'}
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Clinical', to: isDoctorOrAdmin ? '/doctor/dashboard' : '/reception/dashboard' }, { label: 'Telemedicine' }]}
        title="Telemedicine & Video Consultations"
        description="Launch encrypted WebRTC video consultations, verify patient teleconsult consent, record notes, and issue e-prescriptions."
        secondaryActions={
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadData}>
            Refresh
          </Button>
        }
        primaryAction={
          <Button leftIcon={<Plus className="w-4 h-4" />} onClick={() => setCreateOpen(true)}>
            Create Video Room
          </Button>
        }
      />

      {onProtectedPreviewOrigin && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">You are viewing an older Vercel preview URL</p>
              <p className="text-amber-800 mt-0.5">
                Patients cannot open preview URLs without Vercel login. Patient join links generated here automatically use the public clinic URL.
              </p>
            </div>
          </div>
          <a
            href={`${DEFAULT_PUBLIC_APP_URL}/doctor/telemedicine`}
            className="inline-flex items-center px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap"
          >
            Open Main App URL
          </a>
        </div>
      )}

      {activeSession && (
        <div ref={videoRoomRef} className="space-y-4 scroll-mt-20">
          <WebRtcVideoRoom
            key={activeSession.id}
            roomCode={activeSession.room_code}
            role="DOCTOR"
            participantName={user?.full_name || activeSession.doctor_name || 'Doctor'}
            peerDisplayName={activeSession.patient_name || 'Patient'}
            onEndCall={() => void handleSaveNotesAndStatus('COMPLETED')}
          />

          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Live Teleconsult Clinical Workspace — {activeSession.patient_name} ({activeSession.room_code})
                </h3>
                <p className="text-xs text-slate-500">
                  Capture verbal/telemedicine consent, document notes, or launch full Prescription &amp; SOAP EMR.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  loading={sharingSessionId === activeSession.id}
                  leftIcon={<Share2 className="w-3.5 h-3.5 text-indigo-600" />}
                  onClick={() => handleShareOrCopyLink(activeSession, false)}
                >
                  Share Patient Link
                </Button>
                {isDoctorOrAdmin && (
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<FileText className="w-3.5 h-3.5 text-teal-600" />}
                    onClick={() =>
                      navigate(`/doctor/consultations?patient=${activeSession.patient_id}&appt=${activeSession.appointment_id}`)
                    }
                  >
                    Open Full Consultation &amp; Rx
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  loading={savingNotes}
                  onClick={() => handleSaveNotesAndStatus()}
                >
                  Save Notes
                </Button>
                <Button
                  size="sm"
                  loading={savingNotes}
                  leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                  onClick={() => handleSaveNotesAndStatus('COMPLETED')}
                >
                  Complete Session
                </Button>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
              />
              Patient verbal/electronic consent verified for Telemedicine consultation
            </label>

            <textarea
              rows={3}
              value={sessionNotes}
              onChange={(e) => setSessionNotes(e.target.value)}
              placeholder="Document teleconsultation observations, patient guidance, and follow-up plan..."
              className="w-full p-3 rounded-xl border border-slate-200 text-xs text-slate-800"
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Active Video Queue"
          value={upcomingSessions.length}
          subtitle="Scheduled or in waiting room"
          tone="blue"
          icon={<Video className="w-5 h-5" />}
        />
        <StatCard
          label="Completed Teleconsults"
          value={completedSessions.filter((s) => s.status === 'COMPLETED').length}
          subtitle="Logged with timestamps"
          tone="green"
          icon={<CheckCircle2 className="w-5 h-5" />}
        />
        <StatCard
          label="Consents Verified"
          value={sessions.filter((s) => s.patient_consent_captured).length}
          subtitle="Telemedicine Practice compliance"
          tone="teal"
          icon={<ShieldCheck className="w-5 h-5" />}
        />
        <StatCard
          label="Eligible Active Visits"
          value={appointments.length}
          subtitle="Appointments available for video"
          tone="amber"
          icon={<Clock className="w-5 h-5" />}
        />
      </div>

      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'upcoming', label: 'Scheduled & Live Rooms', count: upcomingSessions.length },
            { id: 'history', label: 'Session History', count: completedSessions.length },
          ]}
        />
      </div>

      {activeSession && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>
              Live video room open above: <span className="font-mono">{activeSession.room_code}</span> ({activeSession.patient_name})
            </span>
          </div>
          <Button
            size="sm"
            variant="success"
            leftIcon={<ArrowUp className="w-3.5 h-3.5" />}
            onClick={scrollToVideoRoom}
          >
            Go to Video Room
          </Button>
        </div>
      )}

      {tab === 'upcoming' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {upcomingSessions.length === 0 ? (
            <div className="md:col-span-2 bg-white rounded-2xl border border-slate-200/80 p-8 text-center text-sm text-slate-500">
              No active telemedicine rooms yet. Click &ldquo;Create Video Room&rdquo; or use &ldquo;Video Link&rdquo; inside Appointments.
            </div>
          ) : (
            upcomingSessions.map((s) => (
              <div key={s.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                        {s.room_code}
                      </span>
                      <StatusBadge status={s.status} domain="general" />
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        s.patient_consent_captured ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {s.patient_consent_captured ? 'Patient Consent Ready' : 'Awaiting Consent'}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{s.patient_name}</h3>
                  <p className="text-xs text-slate-600 flex items-center gap-1.5">
                    <Stethoscope className="w-3.5 h-3.5 text-slate-400" />
                    {s.doctor_name} • {s.appointment_date} {String(s.start_time || '').slice(0, 5)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      loading={sharingSessionId === s.id}
                      leftIcon={<Share2 className="w-3.5 h-3.5" />}
                      onClick={() => handleShareOrCopyLink(s, false)}
                    >
                      Share / Copy Link
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      loading={sendingWaApptId === s.appointment_id}
                      leftIcon={<Send className="w-3.5 h-3.5 text-emerald-600" />}
                      onClick={() => handleShareOrCopyLink(s, true)}
                    >
                      {s.whatsapp_invite_sent_at ? 'Resend WhatsApp' : 'Send WhatsApp'}
                    </Button>
                  </div>
                  <div className="flex items-center gap-2">
                    {isDoctorOrAdmin && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => navigate(`/doctor/consultations?patient=${s.patient_id}&appt=${s.appointment_id}`)}
                      >
                        EMR / Rx
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant={activeSession?.id === s.id ? 'success' : 'primary'}
                      leftIcon={activeSession?.id === s.id ? <ArrowUp className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
                      onClick={() => handleStartDoctorRoom(s)}
                    >
                      {activeSession?.id === s.id ? 'Open Video' : 'Join Video'}
                    </Button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'history' && (
        <DataTable
          columns={historyCols}
          rows={completedSessions}
          rowKey={(r) => r.id}
          loading={loading}
          emptyTitle="No completed telemedicine sessions yet"
        />
      )}

      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Launch Appointment Video Consultation"
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" form="create-tele-form" loading={creating}>Create Video Room</Button>
          </div>
        }
      >
        <form id="create-tele-form" onSubmit={handleCreateSession} className="space-y-4">
          <FormField label="Select Upcoming Appointment" required>
            <select
              value={selectedApptId}
              onChange={(e) => setSelectedApptId(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="">Choose appointment...</option>
              {appointments.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.appointment_date} {String(a.start_time || '').slice(0, 5)} — {a.patient_name} ({a.doctor_name})
                </option>
              ))}
            </select>
          </FormField>

          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={sendWhatsappInvite}
              onChange={(e) => setSendWhatsappInvite(e.target.checked)}
            />
            Send automated WhatsApp video link &amp; consent prompt to patient immediately
          </label>
        </form>
      </Modal>

      <ShareTelemedicineLinkModal
        shareState={shareModalState}
        onClose={() => setShareModalState(null)}
        onRetryAutoWhatsApp={handleRetryAutoWhatsAppFromModal}
        retryingAutoWhatsApp={Boolean(shareModalState && sendingWaApptId === shareModalState.appointmentId)}
      />
    </div>
  );
};
