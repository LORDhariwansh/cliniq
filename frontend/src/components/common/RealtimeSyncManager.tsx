import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, WifiOff, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStatus } from '../../context/StatusContext';
import { apiRequest } from '../../lib/api';
import { flushOfflineOutbox, listOfflineOutbox } from '../../lib/offlineStore';
import { summarizeOutboxState } from '../../lib/phase7Helpers';
import { isSupabaseReady, getSupabaseClient } from '../../lib/supabase';

const REALTIME_TABLES = [
  'appointments',
  'patients',
  'encounters',
  'prescriptions',
  'invoices',
  'payments',
  'patient_attachments',
  'whatsapp_conversations',
  'whatsapp_messages',
  'automation_jobs',
  'patient_feedback',
  'telemedicine_sessions',
];

export const RealtimeSyncManager: React.FC = () => {
  const { user, isAuthenticated, userType, portal } = useAuth();
  const {
    isOnline,
    isServerReachable,
    realtimeStatus,
    setRealtimeStatus,
    refreshHealth,
    lastError,
  } = useStatus();

  const recentKeysRef = useRef<Set<string>>(new Set());
  const debounceTimerRef = useRef<number | null>(null);
  const wasDisconnectedRef = useRef<boolean>(false);
  const [outboxStats, setOutboxStats] = useState({ pending: 0, conflicts: 0, failed: 0, synced: 0, attentionCount: 0 });
  const backupCenterPath = portal === 'DOCTOR' ? '/doctor/backups' : '/reception/backups';

  const clinicId =
    isAuthenticated && userType === 'CLINIC' && user && 'clinic_id' in user
      ? user.clinic_id
      : null;

  useEffect(() => {
    const client = getSupabaseClient();
    if (!isSupabaseReady() || !client || !clinicId) {
      return;
    }
    setRealtimeStatus(navigator.onLine ? 'Connecting' : 'Disconnected');

    const emitSync = (table: string, eventType: string) => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('cliniq:realtime-sync', {
            detail: { table, eventType, timestamp: Date.now() },
          })
        );
      }, 200);
    };

    const channel = client.channel(`cliniq-sync-${clinicId}`);

    REALTIME_TABLES.forEach((tbl) => {
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: tbl,
          filter: `clinic_id=eq.${clinicId}`,
        },
        (payload: any) => {
          const recId = payload?.new?.id || payload?.old?.id || payload?.commit_timestamp || '';
          const dedupKey = `${tbl}:${payload?.eventType}:${recId}:${payload?.commit_timestamp || ''}`;
          if (recentKeysRef.current.has(dedupKey)) {
            return;
          }
          recentKeysRef.current.add(dedupKey);
          if (recentKeysRef.current.size > 200) {
            const first = recentKeysRef.current.values().next().value;
            if (first) recentKeysRef.current.delete(first);
          }

          setRealtimeStatus('Synchronizing');
          emitSync(tbl, String(payload?.eventType || 'UPDATE'));
          window.setTimeout(() => {
            setRealtimeStatus((prev) => (prev === 'Synchronizing' ? 'Connected' : prev));
          }, 500);
        }
      );
    });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        setRealtimeStatus('Connected');
        if (wasDisconnectedRef.current) {
          wasDisconnectedRef.current = false;
          refreshHealth();
          emitSync('*', 'RECONNECTED');
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        wasDisconnectedRef.current = true;
        setRealtimeStatus('Error');
      } else if (status === 'CLOSED') {
        wasDisconnectedRef.current = true;
        setRealtimeStatus('Disconnected');
      }
    });

    const refreshOutboxStats = async () => {
      const items = await listOfflineOutbox();
      setOutboxStats(summarizeOutboxState(items));
    };

    const runAutoSync = async () => {
      if (!navigator.onLine || !isAuthenticated || userType !== 'CLINIC') {
        await refreshOutboxStats();
        return;
      }
      await flushOfflineOutbox(async (item, forceOverwrite = false) => {
        return await apiRequest<any>('/offline/sync-item', {
          method: 'POST',
          body: JSON.stringify({
            op_type: item.op_type,
            client_idempotency_key: item.client_idempotency_key,
            client_base_updated_at: item.client_base_updated_at,
            force_overwrite: forceOverwrite,
            data: item.payload,
          }),
        });
      }).catch(() => {});
      await refreshOutboxStats();
    };

    void refreshOutboxStats();
    const handleOutboxUpdate = () => void refreshOutboxStats();
    const handleReconnected = () => {
      emitSync('*', 'RECONNECTED');
      void runAutoSync();
    };
    window.addEventListener('cliniq:reconnected', handleReconnected);
    window.addEventListener('cliniq:offline-outbox-updated', handleOutboxUpdate);

    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      window.removeEventListener('cliniq:reconnected', handleReconnected);
      window.removeEventListener('cliniq:offline-outbox-updated', handleOutboxUpdate);
      void client.removeChannel(channel);
    };
  }, [clinicId, refreshHealth, setRealtimeStatus, isAuthenticated, userType]);

  if (!isOnline || !isServerReachable || realtimeStatus === 'Error') {
    return (
      <div className="bg-amber-600 text-white px-4 py-2 text-xs font-bold flex items-center justify-between gap-3 z-50 shadow-sm">
        <div className="flex items-center gap-2">
          <WifiOff className="w-4 h-4 flex-shrink-0" />
          <span>
            {!isOnline
              ? `Offline Mode Active (IndexedDB Cache) — ${outboxStats.pending + outboxStats.failed} change(s) queued safely for sync on reconnect.`
              : lastError || 'Connection issue communicating with CLINIQ cloud database.'}
          </span>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {isAuthenticated && userType === 'CLINIC' && (
            <Link
              to={backupCenterPath}
              className="px-3 py-1 rounded-lg bg-white text-amber-800 hover:bg-amber-50 transition-colors"
            >
              Offline Queue ({outboxStats.attentionCount})
            </Link>
          )}
          {!isSupabaseReady() && (
            <Link
              to="/onboarding"
              className="px-3 py-1 rounded-lg bg-white text-amber-800 hover:bg-amber-50 transition-colors"
            >
              Connect Clinic →
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              setRealtimeStatus('Synchronizing');
              void refreshHealth().then(() => {
                window.dispatchEvent(new Event('cliniq:reconnected'));
                window.dispatchEvent(new CustomEvent('cliniq:realtime-sync', { detail: { table: '*', eventType: 'MANUAL_RETRY' } }));
              });
            }}
            className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white transition-colors flex-shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Sync</span>
          </button>
        </div>
      </div>
    );
  }

  if (isAuthenticated && userType === 'CLINIC' && outboxStats.conflicts > 0) {
    return (
      <div className="bg-amber-500 text-white px-4 py-2 text-xs font-bold flex items-center justify-between gap-3 z-50 shadow-sm">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>
            {outboxStats.conflicts} offline clinical/slot sync conflict(s) detected. Newer cloud records were preserved — review before applying.
          </span>
        </div>
        <Link to={backupCenterPath} className="px-3 py-1 rounded-lg bg-white text-amber-900 hover:bg-amber-50 transition-colors flex-shrink-0">
          Resolve Conflicts →
        </Link>
      </div>
    );
  }

  return null;
};
