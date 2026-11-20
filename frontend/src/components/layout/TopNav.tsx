import React, { useState } from 'react';
import {
  Search,
  Server,
  Database,
  Wifi,
  WifiOff,
  MessageSquare,
  LogOut,
  Lock,
  User as UserIcon,
  Bell,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStatus } from '../../context/StatusContext';

export const TopNav: React.FC = () => {
  const { user, logout } = useAuth();
  const { health, isOnline, isServerReachable, isDbConnected, refreshHealth } = useStatus();
  const [searchQuery, setSearchQuery] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    await refreshHealth();
    setTimeout(() => setIsRefreshing(false), 500);
  };

  return (
    <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between select-none flex-shrink-0 z-10 shadow-sm">
      {/* Global Search Bar */}
      <div className="flex-1 max-w-md relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Quick search patient by name, mobile, PT ID, or invoice..."
          className="w-full bg-slate-100 hover:bg-slate-100/80 focus:bg-white text-sm text-slate-800 placeholder-slate-400 pl-10 pr-4 py-2 rounded-lg border border-transparent focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-100 transition-all"
        />
      </div>

      {/* Status Center & User Actions */}
      <div className="flex items-center gap-3">
        {/* System Status Indicators */}
        <div className="hidden lg:flex items-center gap-2 bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200 text-xs">
          {/* Local Backend Server */}
          <div
            className="flex items-center gap-1.5 font-medium"
            title={isServerReachable ? 'Local FastAPI Server connected' : 'Local FastAPI Server unreachable'}
          >
            <Server className={`w-3.5 h-3.5 ${isServerReachable ? 'text-emerald-600' : 'text-rose-600'}`} />
            <span className={isServerReachable ? 'text-slate-700' : 'text-rose-600'}>
              {isServerReachable ? 'Server OK' : 'Server Off'}
            </span>
          </div>

          <span className="text-slate-300">|</span>

          {/* Database */}
          <div
            className="flex items-center gap-1.5 font-medium"
            title={`PostgreSQL: ${health?.database || 'checking...'}`}
          >
            <Database className={`w-3.5 h-3.5 ${isDbConnected ? 'text-emerald-600' : 'text-rose-600'}`} />
            <span className={isDbConnected ? 'text-slate-700' : 'text-rose-600'}>
              {isDbConnected ? 'DB Live' : 'DB Err'}
            </span>
          </div>

          <span className="text-slate-300">|</span>

          {/* Internet */}
          <div
            className="flex items-center gap-1.5 font-medium"
            title={isOnline ? 'Internet connection available' : 'Internet offline - queuing notifications locally'}
          >
            {isOnline ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-sky-600" />
                <span className="text-slate-700">Online</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                <span className="text-amber-700">Offline Queue</span>
              </>
            )}
          </div>

          <span className="text-slate-300">|</span>

          {/* WhatsApp Integration Status */}
          <div
            className="flex items-center gap-1.5 font-medium"
            title={
              health?.integrations.whatsapp_configured
                ? 'WhatsApp Cloud API configured'
                : 'WhatsApp Cloud API pending configuration'
            }
          >
            <MessageSquare
              className={`w-3.5 h-3.5 ${
                health?.integrations.whatsapp_configured ? 'text-emerald-600' : 'text-slate-400'
              }`}
            />
            <span className={health?.integrations.whatsapp_configured ? 'text-slate-700' : 'text-slate-400'}>
              {health?.integrations.whatsapp_configured ? 'WhatsApp' : 'WA Standby'}
            </span>
          </div>

          {/* Refresh Health Button */}
          <button
            onClick={handleManualRefresh}
            className="p-0.5 text-slate-400 hover:text-slate-600 transition-colors ml-1"
            title="Refresh system health status"
          >
            <RefreshCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin text-sky-600' : ''}`} />
          </button>
        </div>

        {/* User Card & Logout */}
        <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-sky-100 border border-sky-200 flex items-center justify-center text-sky-700 font-semibold text-sm">
              {user?.full_name?.charAt(0) || <UserIcon className="w-4 h-4" />}
            </div>
            <div className="hidden sm:block text-left">
              <p className="text-xs font-semibold text-slate-900 leading-tight truncate max-w-[140px]">
                {user?.full_name || 'Dr. Doctor'}
              </p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] font-medium px-1.5 py-0.2 bg-slate-100 text-slate-600 rounded">
                  {user?.roles?.[0] || 'STAFF'}
                </span>
                <span className="text-[10px] text-slate-400 font-mono">@{user?.username}</span>
              </div>
            </div>
          </div>

          <button
            onClick={() => logout()}
            className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors ml-1"
            title="Sign out of clinic session"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
