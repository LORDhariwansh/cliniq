import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  Server,
  Database,
  Wifi,
  WifiOff,
  Bell,
  Plus,
  Calendar,
  User as UserIcon,
  LogOut,
  Sparkles,
  ChevronDown,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStatus } from '../../context/StatusContext';

export const TopNav: React.FC = () => {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { isOnline, isServerReachable, isDbConnected, connectionLabel } = useStatus();
  const [searchQuery, setSearchQuery] = useState('');
  const [showNotifications, setShowNotifications] = useState(false);
  const [showQuickMenu, setShowQuickMenu] = useState(false);

  // Live date string
  const [currentDateStr, setCurrentDateStr] = useState('');

  useEffect(() => {
    const updateDate = () => {
      const now = new Date();
      const options: Intl.DateTimeFormatOptions = {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      };
      setCurrentDateStr(now.toLocaleDateString('en-US', options));
    };
    updateDate();
    const timer = setInterval(updateDate, 60000);
    return () => clearInterval(timer);
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/patients?search=${encodeURIComponent(searchQuery.trim())}`);
    }
  };

  return (
    <header className="h-16 bg-white border-b border-[#E8ECF4] px-6 flex items-center justify-between select-none flex-shrink-0 z-10 shadow-[0_1px_4px_rgba(0,0,0,0.02)]">
      {/* Left: Global Patient Search Bar */}
      <form onSubmit={handleSearchSubmit} className="flex-1 max-w-md relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search patient by name, mobile, PT ID..."
          className="w-full bg-[#F7F8FC] hover:bg-slate-100/80 focus:bg-white text-sm text-[#20243A] placeholder-slate-400 pl-10 pr-12 py-2 rounded-xl border border-transparent focus:border-teal-500 focus:outline-none focus:ring-3 focus:ring-teal-100/60 transition-all"
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono text-slate-400 bg-white px-1.5 py-0.5 rounded border border-[#E8ECF4]">
          ↵ Enter
        </span>
      </form>

      {/* Right Controls: Date, Quick Actions, Status, Notifications, Profile */}
      <div className="flex items-center gap-3">
        {/* Current Date Display */}
        <div className="hidden xl:flex items-center gap-1.5 text-xs font-semibold text-slate-600 bg-[#F7F8FC] px-3 py-1.5 rounded-xl border border-[#E8ECF4]">
          <Calendar className="w-3.5 h-3.5 text-blue-600" />
          <span>{currentDateStr}</span>
        </div>

        {/* Quick Actions Button */}
        <div className="relative">
          <button
            onClick={() => setShowQuickMenu(!showQuickMenu)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-teal-500 to-teal-600 hover:from-teal-600 hover:to-teal-700 text-white rounded-xl text-xs font-bold shadow-sm shadow-teal-500/20 transition-all"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Quick Action</span>
            <ChevronDown className="w-3 h-3 opacity-80" />
          </button>

          {showQuickMenu && (
            <div
              className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-modal border border-[#E8ECF4] py-1.5 z-50 animate-fadeIn"
              onClick={() => setShowQuickMenu(false)}
            >
              <button
                onClick={() => navigate('/reception?action=new-booking')}
                className="w-full text-left px-3.5 py-2 text-xs font-semibold text-[#20243A] hover:bg-blue-50 hover:text-blue-700 flex items-center gap-2 transition-colors"
              >
                <div className="w-2 h-2 rounded-full bg-blue-500" />
                <span>+ New Booking</span>
              </button>
              <button
                onClick={() => navigate('/reception?action=walkin')}
                className="w-full text-left px-3.5 py-2 text-xs font-semibold text-[#20243A] hover:bg-orange-50 hover:text-orange-700 flex items-center gap-2 transition-colors"
              >
                <div className="w-2 h-2 rounded-full bg-orange-500" />
                <span>+ Walk-In Patient</span>
              </button>
              <button
                onClick={() => navigate('/patients?action=new')}
                className="w-full text-left px-3.5 py-2 text-xs font-semibold text-[#20243A] hover:bg-purple-50 hover:text-purple-700 flex items-center gap-2 transition-colors"
              >
                <div className="w-2 h-2 rounded-full bg-purple-500" />
                <span>+ Register Patient</span>
              </button>
              <button
                onClick={() => navigate('/billing?action=new-invoice')}
                className="w-full text-left px-3.5 py-2 text-xs font-semibold text-[#20243A] hover:bg-green-50 hover:text-green-700 flex items-center gap-2 transition-colors"
              >
                <div className="w-2 h-2 rounded-full bg-green-500" />
                <span>+ Quick Billing</span>
              </button>
            </div>
          )}
        </div>

        {/* Network / Cloud Status Indicator */}
        <div
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold border transition-colors ${
            isOnline && isServerReachable
              ? 'bg-green-50 border-green-200 text-green-700'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
          title={connectionLabel}
        >
          {isOnline && isServerReachable ? (
            <>
              <Wifi className="w-3.5 h-3.5 text-green-600" />
              <span className="hidden md:inline">{connectionLabel}</span>
            </>
          ) : (
            <>
              <WifiOff className="w-3.5 h-3.5 text-rose-600" />
              <span className="hidden md:inline">Disconnected</span>
            </>
          )}
        </div>

        {/* Server & DB Status (Desktop) */}
        <div className="hidden lg:flex items-center gap-2 bg-[#F7F8FC] px-2.5 py-1 rounded-xl border border-[#E8ECF4] text-xs">
          <div
            className="flex items-center gap-1 font-medium text-slate-700"
            title={isServerReachable ? 'Local FastAPI Server connected' : 'Local Server disconnected'}
          >
            <Server className={`w-3.5 h-3.5 ${isServerReachable ? 'text-teal-600' : 'text-rose-600'}`} />
            <span className="text-[11px] font-semibold">{isServerReachable ? 'Local API' : 'API Off'}</span>
          </div>
          <span className="text-slate-300">·</span>
          <div
            className="flex items-center gap-1 font-medium text-slate-700"
            title={isDbConnected ? 'PostgreSQL Database running' : 'PostgreSQL disconnected'}
          >
            <Database className={`w-3.5 h-3.5 ${isDbConnected ? 'text-teal-600' : 'text-rose-600'}`} />
            <span className="text-[11px] font-semibold">{isDbConnected ? 'DB Live' : 'DB Off'}</span>
          </div>
        </div>

        {/* Notifications Icon with Badge */}
        <div className="relative">
          <button
            onClick={() => setShowNotifications(!showNotifications)}
            className="p-2 text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors relative"
            title="Clinic Notifications"
          >
            <Bell className="w-4 h-4" />
            <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-coral-500 ring-2 ring-white"></span>
          </button>

          {showNotifications && (
            <div
              className="absolute right-0 mt-2 w-72 bg-white rounded-2xl shadow-modal border border-[#E8ECF4] p-3 z-50 animate-fadeIn"
              onClick={() => setShowNotifications(false)}
            >
              <div className="flex items-center justify-between pb-2 border-b border-[#E8ECF4] mb-2">
                <h4 className="text-xs font-bold text-[#20243A]">Clinic Notifications</h4>
                <span className="text-[10px] font-bold text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded">2 New</span>
              </div>
              <div className="space-y-2">
                <div className="p-2 rounded-xl bg-blue-50/60 border border-blue-100 text-xs">
                  <p className="font-semibold text-blue-900">3 Patients in Waiting Queue</p>
                  <p className="text-[11px] text-blue-700 mt-0.5">Dr. Sarah Jenkins has next token ready.</p>
                </div>
                <div className="p-2 rounded-xl bg-orange-50/60 border border-orange-100 text-xs">
                  <p className="font-semibold text-orange-900">Low Stock Alert: Tretinoin 0.05%</p>
                  <p className="text-[11px] text-orange-700 mt-0.5">8 units remaining in pharmacy stock.</p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* User Card Profile & Logout */}
        <div className="flex items-center gap-2 pl-2 border-l border-[#E8ECF4]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-teal-500 to-blue-600 flex items-center justify-center text-white font-bold text-xs shadow-xs">
              {user?.full_name?.charAt(0) || <UserIcon className="w-4 h-4" />}
            </div>
            <div className="hidden sm:block text-left">
              <p className="text-xs font-bold text-[#20243A] leading-tight truncate max-w-[130px]">
                {user?.full_name || 'Clinic Staff'}
              </p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] font-bold px-1.5 py-0.2 bg-teal-50 text-teal-700 border border-teal-200/60 rounded">
                  {user && 'roles' in user ? user.roles[0] : (user as any)?.role || 'STAFF'}
                </span>
                <span className="text-[10px] text-slate-400 font-mono">@{user?.username}</span>
              </div>
            </div>
          </div>

          <button
            onClick={() => logout()}
            className="p-2 text-slate-400 hover:text-coral-600 hover:bg-coral-50 rounded-xl transition-colors ml-1"
            title="Sign out of clinic session"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
