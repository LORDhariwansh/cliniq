import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Calendar,
  Clock,
  Stethoscope,
  FileText,
  Activity,
  Package,
  Receipt,
  Pill,
  MessageSquare,
  BarChart3,
  Folder,
  Settings,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

interface NavItem {
  name: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
  badge?: string;
}

const navItems: NavItem[] = [
  { name: 'Dashboard', path: '/dashboard', icon: LayoutDashboard },
  { name: 'Patients', path: '/patients', icon: Users, permission: 'patients:read' },
  { name: 'Appointments', path: '/appointments', icon: Calendar, permission: 'appointments:read' },
  { name: 'Waiting Queue', path: '/queue', icon: Clock, permission: 'appointments:read', badge: '3' },
  { name: 'Consultations', path: '/consultations', icon: Stethoscope, permission: 'emr:read' },
  { name: 'Prescriptions', path: '/prescriptions', icon: FileText, permission: 'prescriptions:read' },
  { name: 'Procedures', path: '/procedures', icon: Activity, permission: 'procedures:read' },
  { name: 'Packages', path: '/packages', icon: Package, permission: 'procedures:read' },
  { name: 'Billing & Invoices', path: '/billing', icon: Receipt, permission: 'billing:read' },
  { name: 'Pharmacy & Stock', path: '/pharmacy', icon: Pill, permission: 'pharmacy:read' },
  { name: 'Messages & WhatsApp', path: '/messages', icon: MessageSquare, permission: 'admin:all' },
  { name: 'Reports & Analytics', path: '/reports', icon: BarChart3, permission: 'reports:read' },
  { name: 'Documents', path: '/documents', icon: Folder, permission: 'patients:read' },
  { name: 'Clinic Settings', path: '/settings', icon: Settings, permission: 'admin:all' },
];

export const Sidebar: React.FC = () => {
  const { hasPermission } = useAuth();

  return (
    <aside className="w-64 bg-slate-900 text-slate-300 flex flex-col h-screen border-r border-slate-800 select-none flex-shrink-0">
      {/* Clinic Header */}
      <div className="h-16 flex items-center gap-3 px-5 border-b border-slate-800 bg-slate-950/40">
        <div className="w-9 h-9 rounded-lg bg-gradient-to-tr from-sky-600 to-teal-500 flex items-center justify-center text-white shadow-md shadow-sky-900/40 flex-shrink-0">
          <Sparkles className="w-5 h-5 text-sky-100" />
        </div>
        <div className="overflow-hidden">
          <h1 className="text-sm font-semibold text-white tracking-tight truncate">Ponytail Clinic</h1>
          <p className="text-[11px] text-sky-400 font-medium tracking-wide uppercase truncate">Dermatology EMR</p>
        </div>
      </div>

      {/* Nav List */}
      <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-0.5 custom-scrollbar">
        {navItems.map((item) => {
          if (item.permission && !hasPermission(item.permission)) {
            return null;
          }

          const Icon = item.icon;
          return (
            <NavLink
              key={item.path}
              to={item.path}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                }`
              }
            >
              <Icon className="w-4 h-4 flex-shrink-0" />
              <span className="flex-1 truncate">{item.name}</span>
              {item.badge && (
                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-sky-500/20 text-sky-300 rounded-full border border-sky-400/30">
                  {item.badge}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Offline Status Callout in Sidebar Footer */}
      <div className="p-3 border-t border-slate-800 bg-slate-950/30">
        <div className="p-2.5 rounded-lg bg-slate-800/50 border border-slate-700/60 text-xs">
          <div className="flex items-center justify-between text-slate-300 font-medium mb-1">
            <span>Offline-First Mode</span>
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          </div>
          <p className="text-[11px] text-slate-400">All clinical records persist safely on local computer.</p>
        </div>
      </div>
    </aside>
  );
};
