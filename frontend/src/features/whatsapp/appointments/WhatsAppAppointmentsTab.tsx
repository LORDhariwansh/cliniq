import React, { useMemo, useState } from 'react';
import { CalendarCheck2, Clock, MessageSquare } from 'lucide-react';
import { DataColumn, DataTable } from '../../../components/tables';
import { Button, StatusBadge } from '../../../components/ui';
import { ConversationItem, WhatsAppAppointmentsData } from '../types';

type ApptFilter = 'ALL' | 'PENDING_CONFIRMATION' | 'BOOKED' | 'RESCHEDULING' | 'CANCELLATION';

interface WhatsAppAppointmentsTabProps {
  data: WhatsAppAppointmentsData | null;
  loading: boolean;
  onOpenThread: (convId: string) => void;
}

const FILTER_BUTTONS: Array<{ id: ApptFilter; label: string }> = [
  { id: 'ALL', label: 'All Activity' },
  { id: 'PENDING_CONFIRMATION', label: 'Pending Confirmation' },
  { id: 'BOOKED', label: 'Confirmed Bookings' },
  { id: 'RESCHEDULING', label: 'Rescheduling' },
  { id: 'CANCELLATION', label: 'Cancellations' },
];

export const WhatsAppAppointmentsTab: React.FC<WhatsAppAppointmentsTabProps> = ({
  data,
  loading,
  onOpenThread,
}) => {
  const [filter, setFilter] = useState<ApptFilter>('ALL');

  const filteredRequests = useMemo(() => {
    const reqs = data?.requests || [];
    if (filter === 'ALL') return reqs;
    if (filter === 'PENDING_CONFIRMATION') {
      return reqs.filter((r) =>
        ['SELECTING_DOCTOR', 'FETCHING_AVAILABILITY', 'SELECTING_SLOT', 'AWAITING_CONFIRMATION', 'BOOKING'].includes(
          String(r.conversation_state?.state || '').toUpperCase(),
        ),
      );
    }
    if (filter === 'RESCHEDULING') {
      return reqs.filter(
        (r) =>
          String(r.conversation_state?.state || '').toUpperCase() === 'RESCHEDULING' ||
          String(r.current_intent || '').toUpperCase() === 'RESCHEDULING',
      );
    }
    if (filter === 'CANCELLATION') {
      return reqs.filter(
        (r) =>
          String(r.conversation_state?.state || '').toUpperCase() === 'CANCELLATION' ||
          String(r.current_intent || '').toUpperCase() === 'CANCELLATION',
      );
    }
    return [];
  }, [data, filter]);

  const filteredAppointments = useMemo(() => {
    const appts = data?.appointments || [];
    if (filter === 'ALL') return appts;
    if (filter === 'BOOKED') return appts.filter((a) => a.status !== 'CANCELLED');
    if (filter === 'CANCELLATION') return appts.filter((a) => a.status === 'CANCELLED');
    if (filter === 'PENDING_CONFIRMATION' || filter === 'RESCHEDULING') return [];
    return appts;
  }, [data, filter]);

  const reqColumns: DataColumn<ConversationItem>[] = [
    {
      key: 'patient',
      header: 'WhatsApp Contact',
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900">
            {r.whatsapp_name || r.contact_name || 'Patient'}
          </p>
          <p className="text-xs font-mono text-slate-500">+{r.contact_phone || r.phone_number}</p>
        </div>
      ),
    },
    {
      key: 'state',
      header: 'Flow State',
      render: (r) => (
        <div className="space-y-1">
          <span className="inline-block px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-xs font-semibold">
            {r.conversation_state?.state || r.current_intent || 'ACTIVE'}
          </span>
          {r.conversation_state?.selected_doctor_name && (
            <p className="text-[11px] text-slate-500">
              {r.conversation_state.selected_doctor_name}{' '}
              {r.conversation_state.selected_date ? `• ${r.conversation_state.selected_date}` : ''}{' '}
              {r.conversation_state.selected_slot || ''}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'preview',
      header: 'Last Message',
      render: (r) => (
        <p className="text-xs text-slate-600 max-w-xs truncate">{r.last_message_preview || '—'}</p>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      align: 'right',
      render: (r) => (
        <Button
          size="sm"
          variant="outline"
          leftIcon={<MessageSquare className="w-3.5 h-3.5" />}
          onClick={() => onOpenThread(r.id)}
        >
          Open Thread
        </Button>
      ),
    },
  ];

  const apptColumns: DataColumn<WhatsAppAppointmentsData['appointments'][number]>[] = [
    {
      key: 'patient',
      header: 'Patient',
      render: (a) => (
        <div>
          <p className="font-semibold text-slate-900">{a.patient_name}</p>
          <p className="text-xs font-mono text-slate-500">
            {a.patient_code} • {a.patient_phone}
          </p>
        </div>
      ),
    },
    {
      key: 'doctor',
      header: 'Doctor',
      render: (a) => <span className="font-medium text-slate-800">{a.doctor_name}</span>,
    },
    {
      key: 'schedule',
      header: 'Slot',
      render: (a) => (
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <Clock className="w-3.5 h-3.5 text-blue-600" />
          <span>
            {a.appointment_date} • {String(a.start_time || '').slice(0, 5)}
          </span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (a) => <StatusBadge domain="appointment" status={a.status} dot />,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CalendarCheck2 className="w-4 h-4 text-blue-600" />
          <span className="text-sm font-bold text-slate-900">WhatsApp Booking Pipeline</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {FILTER_BUTTONS.map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setFilter(btn.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                filter === btn.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      {filteredRequests.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">
            Active Conversational Requests ({filteredRequests.length})
          </h3>
          <DataTable
            columns={reqColumns}
            rows={filteredRequests}
            rowKey={(r) => r.id}
            loading={loading}
            pageSize={8}
          />
        </div>
      )}

      <div className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">
          CMS Appointments Booked via WhatsApp ({filteredAppointments.length})
        </h3>
        <DataTable
          columns={apptColumns}
          rows={filteredAppointments}
          rowKey={(a) => a.id}
          loading={loading}
          emptyTitle="No WhatsApp appointments matching filter"
          emptyDescription="Confirmed bookings created by the WhatsApp AI Receptionist appear here automatically."
          pageSize={12}
        />
      </div>
    </div>
  );
};
