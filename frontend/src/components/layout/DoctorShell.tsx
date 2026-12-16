import React, { useState } from 'react';
import { Outlet, NavLink, useNavigate, useSearchParams } from 'react-router-dom';
import {
  LayoutDashboard,
  Stethoscope,
  FileText,
  Camera,
  Activity,
  Users,
  Clock,
  Settings,
  LogOut,
  Search,
  Bot,
  FolderOpen,
  BarChart3,
  Info,
  WifiOff,
  ShieldCheck,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useStatus } from '../../context/StatusContext';
import { apiRequest } from '../../lib/api';
import { CliniqLogo } from '../common/CliniqLogo';
import { AboutCliniqModal } from '../common/AboutCliniqModal';

export const DoctorShell: React.FC = () => {
  const { user, logout } = useAuth();
  const { isOnline, isServerReachable, connectionLabel } = useStatus();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const [isCallingNext, setIsCallingNext] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/doctor/login');
  };

  const handleNextWaitingPatient = async () => {
    if (isCallingNext) return;
    setIsCallingNext(true);
    setQueueNotice(null);
    try {
      const currentApptId = searchParams.get('appt');
      const queue = await apiRequest<any[]>('/appointments/queue');
      const sentOrWaiting = queue.filter(
        (q) => ['IN_CONSULTATION', 'WAITING', 'ARRIVED'].includes(q.status) && q.id !== currentApptId
      );
      const bookedFallback = queue.filter(
        (q) => ['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'SCHEDULED'].includes(q.status) && q.id !== currentApptId
      );
      const next = sentOrWaiting[0] || bookedFallback[0];

      if (!next) {
        setQueueNotice('No waiting patients left in today\'s queue.');
        setTimeout(() => setQueueNotice(null), 3500);
        navigate('/doctor/dashboard');
        return;
      }

      if (next.status !== 'IN_CONSULTATION') {
        try {
          await apiRequest(`/appointments/${next.id}/status`, {
            method: 'PUT',
            body: JSON.stringify({ status: 'IN_CONSULTATION' }),
          });
        } catch {
          // Proceed cleanly if status was already updated concurrently
        }
      }
      navigate(`/doctor/consultation?patient=${next.patient_id}&appt=${next.id}`);
    } catch {
      navigate('/doctor/dashboard');
    } finally {
      setIsCallingNext(false);
    }
  };

  const navItems = [
    { name: 'Doctor Desk', path: '/doctor/dashboard', icon: LayoutDashboard, color: 'teal' },
    { name: 'Patient Queue', path: '/doctor/queue', icon: Clock, badge: 'Live', color: 'orange' },
    { name: 'Active Consultation', path: '/doctor/consultation', icon: Stethoscope, color: 'teal' },
    { name: 'Smart Prescriptions', path: '/doctor/prescriptions', icon: FileText, color: 'purple' },
    { name: 'Clinical Photos', path: '/doctor/photography', icon: Camera, color: 'purple' },
    { name: 'Procedures & Packages', path: '/doctor/procedures', icon: Activity, color: 'coral' },
    { name: 'Patient EMR Records', path: '/doctor/patients', icon: Users, color: 'blue' },
    { name: 'Patient Documents', path: '/doctor/documents', icon: FolderOpen, color: 'blue' },
    { name: 'Clinic Reports', path: '/doctor/reports', icon: BarChart3, color: 'purple' },
    { name: 'WhatsApp AI Assistant', path: '/doctor/whatsapp-ai', icon: Bot, badge: 'AI', color: 'teal' },
    { name: 'Doctor Settings', path: '/doctor/settings', icon: Settings, color: 'slate' },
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
      {/* Doctor Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 lg:static w-64 bg-white text-slate-700 flex flex-col h-screen border-r border-[#E8ECF4] select-none flex-shrink-0 shadow-[2px_0_12px_rgba(0,0,0,0.02)] z-40 transform transition-transform duration-200 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand Header */}
        <div className="h-16 flex items-center justify-between px-5 border-b border-[#E8ECF4] bg-white">
          <div className="flex items-center gap-3 overflow-hidden">
            <CliniqLogo size="md" variant="doctor" />
            <div className="overflow-hidden">
              <h1 className="text-sm font-extrabold text-[#20243A] tracking-tight truncate leading-tight">
                CLINIQ
              </h1>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] font-bold text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.2 rounded uppercase tracking-wider">
                  Doctor EMR Suite
                </span>
              </div>
            </div>
          </div>
          <button
            onClick={() => setShowAbout(true)}
            title="About CLINIQ"
            className="p-1.5 rounded-lg text-slate-400 hover:text-teal-700 hover:bg-teal-50 transition-colors"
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

        {/* Doctor Suite Badge */}
        <div className="p-3 mx-3 my-2 rounded-xl bg-gradient-to-r from-teal-50 to-purple-50 border border-teal-100/80 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold text-teal-800 uppercase tracking-wider">Consultation Suite</p>
            <p className="text-xs font-extrabold text-[#20243A]">Suite #1 (Dermatology)</p>
          </div>
          <div className="w-2.5 h-2.5 rounded-full bg-teal-500 animate-pulse" />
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
                      ? 'bg-teal-50 text-teal-800 shadow-xs border border-teal-200/60 font-bold'
                      : 'text-slate-600 hover:text-[#20243A] hover:bg-slate-50'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={`w-5 h-5 flex-shrink-0 ${
                        isActive ? 'text-teal-600' : 'text-slate-400 group-hover:text-slate-600'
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

        {/* Doctor Profile & Quick Lock */}
        <div className="p-3 border-t border-[#E8ECF4] bg-[#F7F8FC]">
          <div className="p-3 rounded-xl bg-white border border-[#E8ECF4] flex items-center justify-between">
            <div className="flex items-center gap-2.5 overflow-hidden">
              <div className="w-8 h-8 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-xs flex-shrink-0">
                SJ
              </div>
              <div className="overflow-hidden">
                <p className="text-xs font-bold text-[#20243A] truncate">{user?.full_name || 'Dr. Sarah Jenkins'}</p>
                <p className="text-[10px] text-teal-700 truncate font-medium">MD (Dermatology)</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={handleLogout}
                title="Lock Terminal / Sign Out"
                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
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
                placeholder="Search patient records or diagnosis (Ctrl + K)..."
                className="w-full pl-10 pr-4 py-2 bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl text-sm font-medium text-[#20243A] placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition-all"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    navigate(`/doctor/patients?q=${(e.target as HTMLInputElement).value}`);
                  }
                }}
              />
            </div>
          </div>

          <div className="flex items-center gap-4">
            {queueNotice && (
              <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-xl">
                {queueNotice}
              </span>
            )}
            <button
              onClick={handleNextWaitingPatient}
              disabled={isCallingNext}
              className="px-4 py-2 bg-gradient-to-r from-teal-600 to-blue-600 text-white rounded-xl text-xs font-extrabold shadow-md shadow-teal-500/20 hover:opacity-95 transition-all flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              <Stethoscope className="w-4 h-4" />
              <span>{isCallingNext ? 'Loading Next...' : 'Next Waiting Patient →'}</span>
            </button>

            <div className="hidden xl:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold bg-[#F7F8FC] border-[#E8ECF4]">
              {isHealthy ? (
                <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-rose-600" />
              )}
              <span className={isHealthy ? 'text-teal-700' : 'text-rose-700'}>{connectionLabel}</span>
            </div>

            <div className="text-right text-xs">
              <p className="font-bold text-[#20243A]">
                {new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
              </p>
              <p className="text-teal-700 font-semibold">CLINIQ Clinical Suite</p>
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
