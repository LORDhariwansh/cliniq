import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw, RotateCcw, SkipForward, Stethoscope } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { AppointmentCard } from '../../../components/shared/AppointmentCard';
import { FilterPanel } from '../../../components/shared/FilterPanel';
import { PageHeader } from '../../../components/shared/PageHeader';
import { SearchBar } from '../../../components/shared/SearchBar';
import { Button } from '../../../components/ui/Button';
import { EmptyState } from '../../../components/ui/EmptyState';
import { ErrorState } from '../../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../../components/ui/LoadingSkeleton';
import { Tabs } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/ToastNotification';

const WAITING_SET = new Set(['WAITING', 'ARRIVED', 'CHECKED_IN', 'BOOKED', 'CONFIRMED', 'SCHEDULED', 'RESCHEDULED']);
const SKIPPED_SET = new Set(['SKIPPED', 'NO_SHOW', 'CANCELLED']);

export const DoctorQueuePage: React.FC = () => {
  const navigate = useNavigate();
  const { notify } = useToast();

  const [queue, setQueue] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'WAITING' | 'IN_CONSULTATION' | 'COMPLETED' | 'SKIPPED'>('WAITING');
  const [search, setSearch] = useState('');

  const loadQueue = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<any[]>('/appointments/queue');
      setQueue(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load patient queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadQueue();
    const onSync = () => void loadQueue();
    window.addEventListener('cliniq:realtime-sync', onSync);
    return () => window.removeEventListener('cliniq:realtime-sync', onSync);
  }, []);

  const handleTransition = async (item: any, nextStatus: string, label: string) => {
    try {
      await apiRequest(`/appointments/${item.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify(`${item.patient_name}: ${label}`, 'success');
      await loadQueue();
    } catch (err: any) {
      notify(err?.message || 'Failed to update patient status', 'error');
    }
  };

  const handleStartConsult = async (item: any) => {
    if (String(item.status).toUpperCase() !== 'IN_CONSULTATION') {
      try {
        await apiRequest(`/appointments/${item.id}/status`, {
          method: 'PUT',
          body: JSON.stringify({ status: 'IN_CONSULTATION' }),
        });
      } catch {
        // Non-blocking
      }
    }
    navigate(`/doctor/consultations?patient=${item.patient_id}&appt=${item.id}`);
  };

  const counts = useMemo(() => {
    return {
      waiting: queue.filter((q) => WAITING_SET.has(String(q.status || '').toUpperCase())).length,
      consulting: queue.filter((q) => String(q.status || '').toUpperCase() === 'IN_CONSULTATION').length,
      completed: queue.filter((q) => String(q.status || '').toUpperCase() === 'COMPLETED').length,
      skipped: queue.filter((q) => SKIPPED_SET.has(String(q.status || '').toUpperCase())).length,
    };
  }, [queue]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return queue.filter((item) => {
      const st = String(item.status || '').toUpperCase();
      const inTab =
        tab === 'WAITING'
          ? WAITING_SET.has(st)
          : tab === 'IN_CONSULTATION'
          ? st === 'IN_CONSULTATION'
          : tab === 'COMPLETED'
          ? st === 'COMPLETED'
          : SKIPPED_SET.has(st);
      if (!inTab) return false;
      if (!q) return true;
      return (
        String(item.patient_name || '').toLowerCase().includes(q) ||
        String(item.patient_phone || '').toLowerCase().includes(q) ||
        String(item.patient_code || '').toLowerCase().includes(q) ||
        String(item.token_number || '').includes(q)
      );
    });
  }, [queue, tab, search]);

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Doctor', to: '/doctor/dashboard' }, { label: 'Patient Queue' }]}
        title="Clinical Patient Queue"
        description="Manage waiting patients, active consultations, completed visits, and skipped slots."
        primaryAction={
          <Button variant="outline" leftIcon={<RefreshCw className="w-4 h-4" />} onClick={loadQueue}>
            Refresh Queue
          </Button>
        }
      />

      <FilterPanel
        rightSlot={
          <SearchBar
            value={search}
            onChange={setSearch}
            placeholder="Search patient, mobile, or token..."
            className="w-64 sm:w-72"
          />
        }
      >
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'WAITING', label: 'Waiting', count: counts.waiting },
            { id: 'IN_CONSULTATION', label: 'In Consultation', count: counts.consulting },
            { id: 'COMPLETED', label: 'Completed', count: counts.completed },
            { id: 'SKIPPED', label: 'Skipped', count: counts.skipped },
          ]}
        />
      </FilterPanel>

      {error ? (
        <ErrorState message={error} onRetry={loadQueue} />
      ) : loading && queue.length === 0 ? (
        <LoadingSkeleton variant="table" rows={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={`No patients in "${tab.replace('_', ' ').toLowerCase()}"`}
          description="Checked-in patients and status changes sync automatically from Reception."
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const st = String(item.status || '').toUpperCase();
            return (
              <AppointmentCard
                key={item.id}
                appointment={{
                  id: item.id,
                  token_number: item.token_number,
                  patient_name: item.patient_name,
                  patient_phone: item.patient_phone,
                  doctor_name: item.doctor_name,
                  appointment_time: item.start_time ? String(item.start_time).slice(0, 5) : 'Walk-in',
                  visit_reason: item.chief_complaint || item.appointment_type,
                  status: item.status,
                  estimated_wait_minutes: WAITING_SET.has(st) ? item.estimated_wait_minutes : undefined,
                  queue_position: WAITING_SET.has(st) ? item.queue_position : undefined,
                  checkin_method: item.checkin_method,
                }}
                actions={
                  <>
                    {(WAITING_SET.has(st) || st === 'IN_CONSULTATION') && (
                      <Button
                        size="sm"
                        leftIcon={<Stethoscope className="w-3.5 h-3.5" />}
                        onClick={() => handleStartConsult(item)}
                      >
                        {st === 'IN_CONSULTATION' ? 'Resume Consultation' : 'Start Consultation'}
                      </Button>
                    )}
                    {WAITING_SET.has(st) && (
                      <Button
                        variant="outline"
                        size="sm"
                        leftIcon={<SkipForward className="w-3.5 h-3.5" />}
                        onClick={() => handleTransition(item, 'SKIPPED', 'Moved to Skipped')}
                      >
                        Skip
                      </Button>
                    )}
                    {SKIPPED_SET.has(st) && (
                      <Button
                        variant="outline"
                        size="sm"
                        leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                        onClick={() => handleTransition(item, 'WAITING', 'Returned to Waiting Queue')}
                      >
                        Re-queue
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => navigate(`/doctor/patients?q=${encodeURIComponent(item.patient_code || item.patient_name)}`)}
                    >
                      View EMR
                    </Button>
                  </>
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
