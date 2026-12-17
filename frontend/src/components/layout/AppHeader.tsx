import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  ChevronDown,
  Info,
  LogOut,
  Menu,
  RefreshCw,
  ShieldCheck,
  UserCircle2,
  WifiOff,
} from 'lucide-react';
import { useStatus } from '../../context/StatusContext';
import { SearchBar } from '../shared/SearchBar';

export interface HeaderNotification {
  id: string;
  title: string;
  detail: string;
  tone?: 'info' | 'warning' | 'danger';
  onClick?: () => void;
}

export interface AppHeaderProps {
  searchPlaceholder: string;
  onSearchSubmit: (query: string) => void;
  onOpenMobileNav: () => void;
  userFullName: string;
  userRoleLabel: string;
  portalSubtitle: string;
  notifications?: HeaderNotification[];
  primaryAction?: React.ReactNode;
  secondaryStatusNode?: React.ReactNode;
  onOpenAbout?: () => void;
  onLogout: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  searchPlaceholder,
  onSearchSubmit,
  onOpenMobileNav,
  userFullName,
  userRoleLabel,
  portalSubtitle,
  notifications = [],
  primaryAction,
  secondaryStatusNode,
  onOpenAbout,
  onLogout,
}) => {
  const { isOnline, isServerReachable, realtimeStatus, connectionLabel } = useStatus();
  const [notifOpen, setNotifOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const isHealthy = isOnline && isServerReachable;

  return (
    <header className="h-16 bg-white border-b border-slate-200/90 px-4 lg:px-6 flex items-center justify-between gap-3 z-20 flex-shrink-0">
      <div className="flex items-center gap-3 flex-1 max-w-lg min-w-0">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open menu"
          className="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
        >
          <Menu className="w-5 h-5" />
        </button>

        <SearchBar
          placeholder={searchPlaceholder}
          onSubmit={onSearchSubmit}
          ariaLabel={searchPlaceholder}
        />
      </div>

      <div className="flex items-center gap-2.5 sm:gap-3 flex-shrink-0">
        {secondaryStatusNode}
        {primaryAction}

        {/* Realtime / Connection Pill */}
        <div
          className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold ${
            isHealthy
              ? realtimeStatus === 'Synchronizing'
                ? 'bg-blue-50 border-blue-200 text-blue-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {!isHealthy ? (
            <WifiOff className="w-3.5 h-3.5 text-red-600" />
          ) : realtimeStatus === 'Synchronizing' ? (
            <RefreshCw className="w-3.5 h-3.5 text-blue-600 animate-spin" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          )}
          <span>{connectionLabel}</span>
        </div>

        {/* Notifications Bell */}
        <div className="relative" ref={notifRef}>
          <button
            type="button"
            onClick={() => setNotifOpen((v) => !v)}
            aria-label="Notifications"
            className="relative p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition-colors"
          >
            <Bell className="w-4 h-4" />
            {notifications.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">
                {notifications.length > 9 ? '9+' : notifications.length}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden z-30">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">Activity Alerts</span>
                <span className="text-[11px] font-semibold text-slate-500">{notifications.length} active</span>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                {notifications.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500 text-center">No pending notifications right now.</p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        n.onClick?.();
                      }}
                      className="w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors space-y-0.5"
                    >
                      <p className="text-xs font-bold text-slate-900">{n.title}</p>
                      <p className="text-[11px] text-slate-500">{n.detail}</p>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* User Profile Menu */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-2 pl-2 pr-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 transition-colors"
          >
            <UserCircle2 className="w-5 h-5 text-blue-600" />
            <div className="hidden xl:block text-left">
              <p className="text-xs font-bold text-slate-900 leading-tight truncate max-w-[130px]">{userFullName}</p>
              <p className="text-[10px] text-slate-500 leading-tight truncate">{portalSubtitle}</p>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 mt-2 w-56 bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden z-30 py-1">
              <div className="px-4 py-2.5 border-b border-slate-100">
                <p className="text-xs font-bold text-slate-900 truncate">{userFullName}</p>
                <p className="text-[11px] text-slate-500 truncate">{userRoleLabel}</p>
              </div>
              {onOpenAbout && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenAbout();
                  }}
                  className="w-full px-4 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                >
                  <Info className="w-3.5 h-3.5 text-slate-400" />
                  <span>About CLINIQ</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onLogout();
                }}
                className="w-full px-4 py-2 text-left text-xs font-semibold text-red-600 hover:bg-red-50 flex items-center gap-2"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
