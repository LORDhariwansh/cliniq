import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { WifiOff, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStatus } from '../../context/StatusContext';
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
];

export const RealtimeSyncManager: React.FC = () => {
  const { user, isAuthenticated, userType } = useAuth();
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

    const handleReconnected = () => {
      emitSync('*', 'RECONNECTED');
    };
    window.addEventListener('cliniq:reconnected', handleReconnected);

    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      window.removeEventListener('cliniq:reconnected', handleReconnected);
      void client.removeChannel(channel);
    };
  }, [clinicId, refreshHealth, setRealtimeStatus]);

  if (!isOnline || !isServerReachable || realtimeStatus === 'Error') {
    return (
      <div className="bg-rose-600 text-white px-4 py-2 text-xs font-bold flex items-center justify-between gap-3 z-50 shadow-sm">
        <div className="flex items-center gap-2">
          <WifiOff className="w-4 h-4 flex-shrink-0" />
          <span>
            {!isOnline
              ? 'Internet Disconnected — CLINIQ requires internet access to sync with the shared clinic database. Changes cannot be saved offline.'
              : lastError || 'Connection issue communicating with CLINIQ cloud database.'}
          </span>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {!isSupabaseReady() && (
            <Link
              to="/onboarding"
              className="px-3 py-1 rounded-lg bg-white text-rose-700 hover:bg-rose-50 transition-colors"
            >
              Connect Clinic →
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              setRealtimeStatus('Synchronizing');
              void refreshHealth().then(() =>
                window.dispatchEvent(new CustomEvent('cliniq:realtime-sync', { detail: { table: '*', eventType: 'MANUAL_RETRY' } }))
              );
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

  return null;
};
