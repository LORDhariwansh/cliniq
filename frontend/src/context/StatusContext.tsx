import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { SystemHealth } from '../types';
import { apiRequest } from '../lib/api';
import { isSupabaseConfigured, supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/supabase';

export type RealtimeConnState = 'Connected' | 'Connecting' | 'Disconnected' | 'Synchronizing' | 'Error';

interface StatusContextType {
  health: SystemHealth | null;
  isOnline: boolean;
  isServerReachable: boolean;
  isDbConnected: boolean;
  realtimeStatus: RealtimeConnState;
  setRealtimeStatus: React.Dispatch<React.SetStateAction<RealtimeConnState>>;
  connectionLabel: string;
  modeLabel: string;
  lastError: string | null;
  lastSyncedAt: string | null;
  refreshHealth: () => Promise<void>;
}

const StatusContext = createContext<StatusContextType | undefined>(undefined);

export const StatusProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [isServerReachable, setIsServerReachable] = useState<boolean>(true);
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeConnState>(
    navigator.onLine ? 'Connecting' : 'Disconnected'
  );
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const fetchHealth = useCallback(async () => {
    if (!navigator.onLine) {
      setIsOnline(false);
      setIsServerReachable(false);
      setRealtimeStatus('Disconnected');
      setLastError('No internet connection. Shared clinic records require connectivity.');
      return;
    }

    if (isSupabaseConfigured && supabase) {
      try {
        setRealtimeStatus((prev) => (prev === 'Connected' ? 'Connected' : 'Synchronizing'));
        const ping = await fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/health`, {
          headers: { apikey: SUPABASE_ANON_KEY },
        });
        if (!ping.ok) {
          throw new Error(`Supabase service returned HTTP ${ping.status}`);
        }
        let clinicName = 'CLINIQ – Clinic Management System';
        const { data: sessionData } = await supabase.auth.getSession();
        if (sessionData.session) {
          const { data: clinicRow } = await supabase
            .from('clinics')
            .select('name')
            .limit(1)
            .maybeSingle();
          if (clinicRow?.name) clinicName = clinicRow.name;
        }
        setHealth({
          status: 'healthy',
          clinic_name: clinicName,
          database: 'connected',
          version: '1.0.0',
          offline_ready: false,
        } as SystemHealth);
        setIsServerReachable(true);
        setLastError(null);
        setLastSyncedAt(new Date().toISOString());
        setRealtimeStatus((prev) => (prev === 'Error' ? 'Connected' : prev === 'Synchronizing' ? 'Connected' : prev));
      } catch (err: any) {
        setIsServerReachable(false);
        setRealtimeStatus('Error');
        setLastError(err?.message || 'Unable to reach shared Supabase clinic database.');
        setHealth((prev) =>
          prev ? { ...prev, status: 'offline', database: 'disconnected' } : null
        );
      }
      return;
    }

    // Legacy local FastAPI health fallback only when VITE_SUPABASE_URL is unset
    try {
      const data = await apiRequest<SystemHealth>('/health');
      setHealth(data);
      setIsServerReachable(true);
      setLastError(null);
      setLastSyncedAt(new Date().toISOString());
      setRealtimeStatus('Connected');
    } catch {
      setIsServerReachable(false);
      setRealtimeStatus('Disconnected');
      setLastError('Backend unavailable. Configure Supabase environment variables to connect.');
      setHealth((prev) =>
        prev ? { ...prev, status: 'offline', database: 'disconnected' } : null
      );
    }
  }, []);

  useEffect(() => {
    fetchHealth();
    const interval = setInterval(fetchHealth, 20000);

    const handleOnline = () => {
      setIsOnline(true);
      setRealtimeStatus('Synchronizing');
      fetchHealth().then(() => {
        window.dispatchEvent(new Event('cliniq:reconnected'));
      });
    };
    const handleOffline = () => {
      setIsOnline(false);
      setIsServerReachable(false);
      setRealtimeStatus('Disconnected');
      setLastError('Internet connection lost. Unsaved edits will not be saved until reconnected.');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [fetchHealth]);

  const isDbConnected = isOnline && isServerReachable && health?.database === 'connected';
  const modeLabel = isSupabaseConfigured ? 'Supabase Cloud' : 'Local API Fallback';

  const connectionLabel = !isOnline
    ? 'Disconnected (No Internet)'
    : !isServerReachable
    ? 'Error Reaching Cloud DB'
    : realtimeStatus === 'Synchronizing'
    ? 'Synchronizing...'
    : realtimeStatus === 'Connecting'
    ? 'Connecting...'
    : realtimeStatus === 'Error'
    ? 'Sync Error'
    : 'Connected (Live Sync)';

  return (
    <StatusContext.Provider
      value={{
        health,
        isOnline,
        isServerReachable,
        isDbConnected,
        realtimeStatus,
        setRealtimeStatus,
        connectionLabel,
        modeLabel,
        lastError,
        lastSyncedAt,
        refreshHealth: fetchHealth,
      }}
    >
      {children}
    </StatusContext.Provider>
  );
};

export const useStatus = () => {
  const context = useContext(StatusContext);
  if (!context) {
    throw new Error('useStatus must be used within a StatusProvider');
  }
  return context;
};
