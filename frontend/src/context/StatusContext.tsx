import React, { createContext, useContext, useState, useEffect } from 'react';
import { SystemHealth } from '../types';
import { apiRequest } from '../lib/api';

interface StatusContextType {
  health: SystemHealth | null;
  isOnline: boolean;
  isServerReachable: boolean;
  isDbConnected: boolean;
  refreshHealth: () => Promise<void>;
}

const StatusContext = createContext<StatusContextType | undefined>(undefined);

export const StatusProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [isServerReachable, setIsServerReachable] = useState<boolean>(true);
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);

  const fetchHealth = async () => {
    try {
      const data = await apiRequest<SystemHealth>('/health');
      setHealth(data);
      setIsServerReachable(true);
    } catch {
      setIsServerReachable(false);
      setHealth((prev) =>
        prev
          ? { ...prev, status: 'offline', database: 'disconnected' }
          : null
      );
    }
  };

  useEffect(() => {
    fetchHealth();
    const interval = setInterval(fetchHealth, 15000);

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const isDbConnected = health?.database === 'connected';

  return (
    <StatusContext.Provider
      value={{
        health,
        isOnline,
        isServerReachable,
        isDbConnected,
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
