import React from 'react';
import {
  AlertTriangle,
  Bot,
  Clock,
  Inbox,
  Send,
  Timer,
  UserCheck,
} from 'lucide-react';
import { StatCard } from '../../../components/shared';
import { DataColumn, DataTable } from '../../../components/tables';
import { StatusBadge } from '../../../components/ui';
import { WhatsAppAnalyticsData } from '../types';

interface WhatsAppAnalyticsTabProps {
  analytics: WhatsAppAnalyticsData | null;
  loading: boolean;
}

export const WhatsAppAnalyticsTab: React.FC<WhatsAppAnalyticsTabProps> = ({
  analytics,
  loading,
}) => {
  const failedColumns: DataColumn<WhatsAppAnalyticsData['recent_failed'][number]>[] = [
    {
      key: 'created_at',
      header: 'Timestamp',
      render: (r) => (
        <span className="text-xs font-medium text-slate-600">
          {new Date(r.created_at).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge domain="whatsapp" status={r.delivery_status} dot />,
    },
    {
      key: 'content',
      header: 'Message Preview',
      render: (r) => (
        <p className="text-xs text-slate-700 max-w-sm truncate">{r.content}</p>
      ),
    },
    {
      key: 'error',
      header: 'Failure Reason',
      render: (r) => (
        <p className="text-xs font-medium text-red-600 max-w-md truncate">
          {r.error_message || 'Delivery failed'}
        </p>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Core Volume KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard
          label="Incoming Messages"
          value={analytics?.incoming_messages ?? 0}
          icon={<Inbox className="w-5 h-5" />}
          tone="blue"
          subtitle="Patient inbound events"
        />
        <StatCard
          label="Outgoing Messages"
          value={analytics?.outgoing_messages ?? 0}
          icon={<Send className="w-5 h-5" />}
          tone="teal"
          subtitle="Total clinic replies"
        />
        <StatCard
          label="AI Responses"
          value={analytics?.ai_responses ?? 0}
          icon={<Bot className="w-5 h-5" />}
          tone="green"
          subtitle="Automated replies sent"
        />
        <StatCard
          label="Human Handoffs"
          value={analytics?.human_handoffs ?? 0}
          icon={<UserCheck className="w-5 h-5" />}
          tone="amber"
          subtitle="Awaiting receptionist"
        />
        <StatCard
          label="Failed Messages"
          value={analytics?.failed_messages ?? 0}
          icon={<AlertTriangle className="w-5 h-5" />}
          tone="red"
          subtitle={`${analytics?.jobs_pending ?? 0} AI jobs pending`}
        />
      </div>

      {/* Latency Telemetry */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <Timer className="w-4 h-4 text-blue-600" />
          <div>
            <h3 className="text-base font-bold text-slate-900">Response & Webhook Latency Telemetry</h3>
            <p className="text-xs text-slate-500">
              End-to-end processing speed measured across queued async AI jobs ({analytics?.jobs_completed ?? 0}{' '}
              completed jobs).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              label: 'Avg Response Latency',
              val: analytics?.avg_response_latency_ms ?? 0,
              note: 'End-to-end reply time',
            },
            {
              label: 'p50 Response Latency',
              val: analytics?.p50_response_latency_ms ?? 0,
              note: 'Median patient wait',
            },
            {
              label: 'p95 Response Latency',
              val: analytics?.p95_response_latency_ms ?? 0,
              note: '95th percentile ceiling',
            },
            {
              label: 'p95 Webhook ACK',
              val: analytics?.p95_ack_latency_ms ?? 0,
              note: 'Target < 2,000 ms for Meta',
            },
          ].map((m) => (
            <div
              key={m.label}
              className="p-4 rounded-xl bg-slate-50 border border-slate-200/70 space-y-1"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <Clock className="w-3.5 h-3.5 text-blue-600" />
                <span>{m.label}</span>
              </div>
              <p className="text-2xl font-extrabold text-slate-900">
                {m.val} <span className="text-xs font-semibold text-slate-500">ms</span>
              </p>
              <p className="text-[11px] text-slate-500">{m.note}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Failed Delivery Log */}
      <div className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">
          Recent Failed WhatsApp Deliveries
        </h3>
        <DataTable
          columns={failedColumns}
          rows={analytics?.recent_failed || []}
          rowKey={(r) => r.id}
          loading={loading}
          emptyTitle="Zero failed WhatsApp deliveries"
          emptyDescription="All recent outbound WhatsApp messages delivered cleanly without Meta errors."
          pageSize={10}
        />
      </div>
    </div>
  );
};
