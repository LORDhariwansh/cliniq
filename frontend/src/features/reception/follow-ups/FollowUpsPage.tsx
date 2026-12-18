import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BellRing, Calendar, Phone, RefreshCw, Send } from 'lucide-react';
import { apiRequest, getLocalTodayIso } from '../../../lib/api';
import { FilterPanel } from '../../../components/shared/FilterPanel';
import { PageHeader } from '../../../components/shared/PageHeader';
import { SearchBar } from '../../../components/shared/SearchBar';
import { StatCard } from '../../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { Tabs } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/ToastNotification';

interface FollowUpItem {
  id: string;
  patient_id: string;
  patient_code: string;
  patient_name: string;
  phone: string;
  diagnosis: string;
  original_visit_date: string;
  due_date: string;
  days_overdue: number;
  status: 'DUE' | 'NOTIFIED' | 'BOOKED';
}

export const FollowUpsPage: React.FC = () => {
  const navigate = useNavigate();
  const { notify } = useToast();
  const [rows, setRows] = useState<FollowUpItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'DUE_TODAY' | 'UPCOMING' | 'OVERDUE' | 'ALL'>('DUE_TODAY');
  const [search, setSearch] = useState('');
  const [sendingId, setSendingId] = useState<string | null>(null);

  const todayIso = getLocalTodayIso();

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<FollowUpItem[]>('/consultations/follow-ups');
      setRows(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load follow-up schedule');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleSendWhatsApp = async (item: FollowUpItem) => {
    setSendingId(item.id);
    try {
      await apiRequest('/notifications/whatsapp/direct', {
        method: 'POST',
        body: JSON.stringify({
          recipient_phone: item.phone,
          patient_id: item.patient_id,
          template_name: 'followup_reminder',
          message_text: `Hello ${item.patient_name}, you are due for your follow-up visit on ${item.due_date} at CLINIQ Clinic. Reply BOOK to confirm your preferred slot.`,
        }),
      });
      setRows((prev) => prev.map((r) => (r.id === item.id ? { ...r, status: 'NOTIFIED' } : r)));
      notify(`WhatsApp reminder sent to ${item.patient_name}`, 'success');
    } catch (err: any) {
      notify(err?.message || `Unable to message ${item.patient_name}`, 'error');
    } finally {
      setSendingId(null);
    }
  };

  const counts = useMemo(() => {
    return {
      dueToday: rows.filter((r) => r.due_date === todayIso && r.status !== 'BOOKED').length,
      upcoming: rows.filter((r) => r.due_date > todayIso && r.status !== 'BOOKED').length,
      overdue: rows.filter((r) => (r.due_date < todayIso || r.days_overdue > 0) && r.status !== 'BOOKED').length,
      all: rows.length,
    };
  }, [rows, todayIso]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((item) => {
      const inTab =
        tab === 'DUE_TODAY'
          ? item.due_date === todayIso
          : tab === 'UPCOMING'
          ? item.due_date > todayIso
          : tab === 'OVERDUE'
          ? item.due_date < todayIso || item.days_overdue > 0
          : true;
      if (!inTab) return false;
      if (!q) return true;
      return (
        item.patient_name.toLowerCase().includes(q) ||
        item.phone.toLowerCase().includes(q) ||
        item.patient_code.toLowerCase().includes(q)
      );
    });
  }, [rows, tab, search, todayIso]);

  const columns: DataColumn<FollowUpItem>[] = [
    {
      key: 'patient',
      header: 'Patient',
      render: (f) => (
        <div>
          <p className="font-bold text-slate-900">{f.patient_name}</p>
          <p className="text-[11px] text-slate-500">
            <span className="font-mono">{f.patient_code}</span> • {f.phone}
          </p>
        </div>
      ),
    },
    {
      key: 'review',
      header: 'Follow-up Note',
      render: (f) => <span className="text-slate-700 font-medium">{f.diagnosis}</span>,
    },
    {
      key: 'dates',
      header: 'Due Date',
      render: (f) => (
        <div>
          <p className="font-mono font-semibold text-slate-900">{f.due_date}</p>
          <p className="text-[11px] text-slate-500">Last visit: {f.original_visit_date}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (f) => (
        <div className="flex items-center gap-2">
          <StatusBadge status={f.status} domain="general" />
          {f.days_overdue > 0 && f.status !== 'BOOKED' && (
            <span className="text-[11px] font-bold text-red-600">{f.days_overdue}d overdue</span>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (f) => (
        <div className="inline-flex items-center gap-2">
          <a
            href={`tel:${f.phone}`}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            <Phone className="w-3.5 h-3.5" />
            <span>Call</span>
          </a>
          <Button
            variant="outline"
            size="sm"
            loading={sendingId === f.id}
            leftIcon={<Send className="w-3.5 h-3.5 text-emerald-600" />}
            onClick={() => handleSendWhatsApp(f)}
          >
            WhatsApp
          </Button>
          {f.status === 'BOOKED' ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold">
              <Calendar className="w-3.5 h-3.5" />
              Auto-Booked
            </span>
          ) : (
            <Button
              size="sm"
              leftIcon={<Calendar className="w-3.5 h-3.5" />}
              onClick={() => navigate(`/reception/appointments?action=new&patient=${f.patient_id}`)}
            >
              Schedule
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Reception', to: '/reception/dashboard' }, { label: 'Follow-ups' }]}
        title="Follow-up Recall Queue"
        description="Track consultations due for follow-up today, upcoming reviews, and overdue recalls."
        primaryAction={
          <Button variant="outline" leftIcon={<RefreshCw className="w-4 h-4" />} onClick={loadData}>
            Refresh Queue
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Due Today" value={counts.dueToday} tone="amber" icon={<BellRing className="w-5 h-5" />} active={tab === 'DUE_TODAY'} onClick={() => setTab('DUE_TODAY')} />
        <StatCard label="Upcoming" value={counts.upcoming} tone="blue" icon={<Calendar className="w-5 h-5" />} active={tab === 'UPCOMING'} onClick={() => setTab('UPCOMING')} />
        <StatCard label="Overdue Recalls" value={counts.overdue} tone="red" icon={<ClockBadge />} active={tab === 'OVERDUE'} onClick={() => setTab('OVERDUE')} />
      </div>

      <FilterPanel
        rightSlot={
          <SearchBar
            value={search}
            onChange={setSearch}
            placeholder="Search patient name or phone..."
            className="w-64"
          />
        }
      >
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'DUE_TODAY', label: 'Due Today', count: counts.dueToday },
            { id: 'UPCOMING', label: 'Upcoming', count: counts.upcoming },
            { id: 'OVERDUE', label: 'Overdue', count: counts.overdue },
            { id: 'ALL', label: 'All Follow-ups', count: counts.all },
          ]}
        />
      </FilterPanel>

      <DataTable
        columns={columns}
        rows={filtered}
        rowKey={(r) => r.id}
        loading={loading}
        error={error}
        onRetry={loadData}
        emptyTitle="No follow-ups in this bucket"
        emptyDescription="Follow-up dates created after doctor consultations will appear here automatically."
      />
    </div>
  );
};

const ClockBadge = () => <BellRing className="w-5 h-5" />;
