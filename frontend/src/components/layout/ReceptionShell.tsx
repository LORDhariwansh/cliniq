import React, { useState } from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Calendar,
  Clock,
  UserPlus,
  Receipt,
  MessageSquare,
  BellRing,
  LogOut,
  ShieldCheck,
  Search,
  Bot,
  FolderOpen,
  FileText,
  Info,
  WifiOff,
  RefreshCw,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStatus } from '../../context/StatusContext';
import { CliniqLogo } from '../common/CliniqLogo';
import { AboutCliniqModal } from '../common/AboutCliniqModal';

export const ReceptionShell: React.FC = () => {
  const { user, logout } = useAuth();
  const { isOnline, isServerReachable, realtimeStatus, connectionLabel } = useStatus();
  const navigate = useNavigate();
  const [showAbout, setShowAbout] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/reception/login');
  };

  const navItems = [
    { name: "Today's Desk", path: '/reception/dashboard', icon: LayoutDashboard, color: 'blue' },
    { name: 'Live Waiting Queue', path: '/reception/queue', icon: Clock, badge: 'Live', color: 'orange' },
    { name: 'Quick Registration', path: '/reception/register', icon: UserPlus, color: 'teal' },
    { name: 'Appointments', path: '/reception/appointments', icon: Calendar, color: 'blue' },
    { name: 'Patient Search', path: '/reception/patients', icon: Users, color: 'purple' },
    { name: 'Patient Documents', path: '/reception/documents', icon: FolderOpen, color: 'blue' },
    { name: 'Prescriptions (View)', path: '/reception/prescriptions', icon: FileText, color: 'purple' },
    { name: 'Front-Desk Billing', path: '/reception/billing', icon: Receipt, color: 'green' },
    { name: 'WhatsApp AI Assistant', path: '/reception/whatsapp-ai', icon: Bot, badge: 'AI', color: 'teal' },
    { name: 'WhatsApp & SMS', path: '/reception/whatsapp', icon: MessageSquare, color: 'green' },
    { name: 'Follow-ups Due', path: '/reception/followups', icon: BellRing, color: 'coral' },
  ];

  const isHealthy = isOnline && isServerReachable;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F7F8FC]">
      {mobileNavOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 z-30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      {/* Reception Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 lg:static w-64 bg-white text-slate-700 flex flex-col h-screen border-r border-[#E8ECF4] select-none flex-shrink-0 shadow-[2px_0_12px_rgba(0,0,0,0.02)] z-40 transform transition-transform duration-200 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand Header */}
        <div className="h-16 flex items-center justify-between px-5 border-b border-[#E8ECF4] bg-white">
          <div className="flex items-center gap-3 overflow-hidden">
            <CliniqLogo size="md" variant="reception" />
            <div className="overflow-hidden">
              <h1 className="text-sm font-extrabold text-[#20243A] tracking-tight truncate leading-tight">
                CLINIQ
              </h1>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.2 rounded uppercase tracking-wider">
                  Reception Desk
                </span>
              </div>
            </div>
          </div>
          <button
            onClick={() => setShowAbout(true)}
            title="About CLINIQ"
            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
          >
            <Info className="w-4 h-4" />
          </button>
          <button
            onClick={() => setMobileNavOpen(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Doctor Status Banner */}
        <div className="p-3 mx-3 my-2 rounded-xl bg-teal-50/70 border border-teal-100 flex items-center gap-2.5">
          <div className="w-2.5 h-2.5 rounded-full bg-teal-500 animate-pulse flex-shrink-0" />
          <div className="text-xs overflow-hidden">
            <p className="font-bold text-teal-900 truncate">Dr. Sarah Jenkins</p>
            <p className="text-[11px] text-teal-700 truncate">Consultation Suite 1 (Active)</p>
          </div>
        </div>

        {/* Navigation List */}
        <nav className="flex-1 overflow-y-auto py-2 px-3 space-y-1.5 custom-scrollbar">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                onClick={() => setMobileNavOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-semibold transition-all duration-150 ${
                    isActive
                      ? 'bg-blue-50 text-blue-700 shadow-xs border border-blue-200/60'
                      : 'text-slate-600 hover:text-[#20243A] hover:bg-slate-50'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={`w-5 h-5 flex-shrink-0 ${
                        isActive ? 'text-blue-600' : 'text-slate-400 group-hover:text-slate-600'
                      }`}
                    />
                    <span className="flex-1 truncate">{item.name}</span>
                    {item.badge && (
                      <span className="px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-orange-100 text-orange-700">
                        {item.badge}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* User Card & Logout */}
        <div className="p-3 border-t border-[#E8ECF4] bg-[#F7F8FC]">
          <div className="p-3 rounded-xl bg-white border border-[#E8ECF4] flex items-center justify-between">
            <div className="flex items-center gap-2.5 overflow-hidden">
              <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs flex-shrink-0">
                PS
              </div>
              <div className="overflow-hidden">
                <p className="text-xs font-bold text-[#20243A] truncate">{user?.full_name || 'Priya Sharma'}</p>
                <p className="text-[10px] text-slate-500 truncate">Front Desk Executive</p>
              </div>
            </div>
            <button
              onClick={handleLogout}
              title="Sign Out"
              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* Top Header */}
        <header className="h-16 bg-white border-b border-[#E8ECF4] px-4 lg:px-6 flex items-center justify-between gap-3 z-10 flex-shrink-0">
          <div className="flex items-center gap-3 flex-1 max-w-lg">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-[#E8ECF4] text-slate-600 hover:bg-slate-50"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="relative w-full">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search patient by mobile number or name (Alt + S)..."
                className="w-full pl-10 pr-4 py-2 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-medium text-[#20243A] placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    navigate(`/reception/patients?q=${(e.target as HTMLInputElement).value}`);
                  }
                }}
              />
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div
              className={`hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold ${
                isHealthy
                  ? realtimeStatus === 'Synchronizing'
                    ? 'bg-blue-50 border-blue-200 text-blue-700'
                    : 'bg-green-50 border-green-200 text-green-700'
                  : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}
            >
              {!isHealthy ? (
                <WifiOff className="w-4 h-4 text-rose-600" />
              ) : realtimeStatus === 'Synchronizing' ? (
                <RefreshCw className="w-4 h-4 text-blue-600 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-green-600" />
              )}
              <span>{connectionLabel}</span>
            </div>

            <div className="text-right text-xs">
              <p className="font-bold text-[#20243A]">
                {new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
              </p>
              <p className="text-slate-500 font-medium">CLINIQ Front Desk</p>
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 overflow-y-auto p-6 bg-[#F7F8FC] custom-scrollbar">
          <Outlet />
        </main>
      </div>
      <AboutCliniqModal isOpen={showAbout} onClose={() => setShowAbout(false)} />
    </div>
  );
};
