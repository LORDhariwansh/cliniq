import React, { useState } from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import {
  Server,
  Activity,
  Layers,
  LogOut,
  Terminal,
  Database,
  HardDrive,
  Users,
  KeyRound,
  Headphones,
  CheckCircle2,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export const AdminShell: React.FC = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate('/admin/login');
  };

  const navItems = [
    { name: 'Fleet Overview', path: '/admin/overview', icon: Server, color: 'indigo' },
    { name: 'Clinic Installations', path: '/admin/clinics', icon: Layers, color: 'blue' },
    { name: 'System Monitoring', path: '/admin/monitoring', icon: Activity, color: 'teal' },
    { name: 'Support Tickets', path: '/admin/tickets', icon: Headphones, badge: 'SLA', color: 'purple' },
    { name: 'Remote Diagnostics', path: '/admin/support', icon: KeyRound, color: 'orange' },
    { name: 'Vendor Team Accounts', path: '/admin/users', icon: Users, color: 'slate' },
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
      {mobileNavOpen && (
        <div
          className="fixed inset-0 bg-slate-950/60 z-30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      {/* Enterprise Dark Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 lg:static w-64 bg-slate-900 border-r border-slate-800 flex flex-col h-screen select-none flex-shrink-0 z-40 transform transition-transform duration-200 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand Header */}
        <div className="h-16 flex items-center justify-between gap-2 px-5 border-b border-slate-800 bg-slate-900">
          <div className="flex items-center gap-3 overflow-hidden">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white shadow-md shadow-indigo-500/20 flex-shrink-0">
              <Terminal className="w-5 h-5 text-white" />
            </div>
            <div className="overflow-hidden">
              <h1 className="text-sm font-bold text-white tracking-tight truncate leading-tight">
                CLINIQ Cloud HQ
              </h1>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] font-bold text-indigo-400 bg-indigo-950/80 border border-indigo-700/50 px-1.5 py-0.2 rounded uppercase tracking-wider">
                  Vendor HQ Admin
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Global Network Health Pill */}
        <div className="p-3 mx-3 my-2 rounded-xl bg-slate-800/80 border border-slate-700/60 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-bold text-slate-300">Fleet Health: 100%</span>
          </div>
          <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-950 px-1.5 py-0.5 rounded border border-emerald-800">
            Online
          </span>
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
                      ? 'bg-indigo-600 text-white font-bold shadow-md shadow-indigo-600/30'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={`w-5 h-5 flex-shrink-0 ${
                        isActive ? 'text-white' : 'text-slate-400 group-hover:text-slate-300'
                      }`}
                    />
                    <span className="flex-1 truncate">{item.name}</span>
                    {item.badge && (
                      <span className="px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-indigo-900 text-indigo-200 border border-indigo-700">
                        {item.badge}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Vendor User Badge & Logout */}
        <div className="p-3 border-t border-slate-800 bg-slate-950/60">
          <div className="p-3 rounded-xl bg-slate-800/80 border border-slate-700/60 flex items-center justify-between">
            <div className="flex items-center gap-2.5 overflow-hidden">
              <div className="w-8 h-8 rounded-full bg-indigo-900 text-indigo-200 border border-indigo-700 flex items-center justify-center font-bold text-xs flex-shrink-0">
                HQ
              </div>
              <div className="overflow-hidden">
                <p className="text-xs font-bold text-white truncate">{user?.full_name || 'Vendor Admin'}</p>
                <p className="text-[10px] text-indigo-400 truncate font-medium">Enterprise Super Admin</p>
              </div>
            </div>
            <button
              onClick={handleLogout}
              title="Sign Out of Vendor Admin"
              className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-700 rounded-lg transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden bg-slate-950">
        {/* Top Header */}
        <header className="h-16 bg-slate-900 border-b border-slate-800 px-4 lg:px-6 flex items-center justify-between gap-3 z-10 flex-shrink-0">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-bold text-slate-300">
              <Database className="w-4 h-4 text-emerald-400" />
              <span>Supabase PostgreSQL Cloud</span>
            </div>
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-bold text-slate-300">
              <HardDrive className="w-4 h-4 text-indigo-400" />
              <span>Bucket: cliniq-documents</span>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs">
            <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-950/60 border border-emerald-800/60 text-emerald-400 font-bold">
              <CheckCircle2 className="w-4 h-4" />
              <span>Supabase Edge &amp; TLS Active</span>
            </div>
            <div className="text-right">
              <p className="font-bold text-white">Vendor HQ Control Center</p>
              <p className="text-slate-500 font-medium">Zero-Trust Audited Session</p>
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 overflow-y-auto p-6 bg-slate-950 custom-scrollbar text-slate-100">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
