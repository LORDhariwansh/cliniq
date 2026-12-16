import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Calendar,
  Clock,
  Stethoscope,
  Camera,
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
  ShieldCheck,
  Bot,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

interface NavItem {
  name: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
  badge?: string;
  color: 'teal' | 'blue' | 'purple' | 'orange' | 'green' | 'coral' | 'slate';
}

const navItems: NavItem[] = [
  { name: 'Dashboard', path: '/dashboard', icon: LayoutDashboard, color: 'teal' },
  { name: 'Reception / Today', path: '/reception', icon: Clock, permission: 'appointments:read', badge: 'Live', color: 'blue' },
  { name: 'Patients', path: '/patients', icon: Users, permission: 'patients:read', color: 'purple' },
  { name: 'Appointments', path: '/appointments', icon: Calendar, permission: 'appointments:read', color: 'blue' },
  { name: 'Consultations', path: '/consultations', icon: Stethoscope, permission: 'emr:read', color: 'teal' },
  { name: 'Prescriptions', path: '/prescriptions', icon: FileText, permission: 'prescriptions:read', color: 'orange' },
  { name: 'Clinical Photos', path: '/photography', icon: Camera, permission: 'emr:read', color: 'purple' },
  { name: 'Procedures & Packages', path: '/procedures', icon: Activity, permission: 'procedures:read', color: 'coral' },
  { name: 'Pharmacy & Inventory', path: '/pharmacy', icon: Pill, permission: 'pharmacy:read', color: 'green' },
  { name: 'Billing', path: '/billing', icon: Receipt, permission: 'billing:read', color: 'green' },
  { name: 'WhatsApp AI Assistant', path: '/legacy/whatsapp-ai', icon: Bot, permission: 'appointments:read', badge: 'AI', color: 'teal' },
  { name: 'WhatsApp Inbox', path: '/messages', icon: MessageSquare, permission: 'admin:all', color: 'green' },
  { name: 'Reports', path: '/reports', icon: BarChart3, permission: 'reports:read', color: 'purple' },
  { name: 'Documents', path: '/documents', icon: Folder, permission: 'patients:read', color: 'blue' },
  { name: 'Settings', path: '/settings', icon: Settings, permission: 'admin:all', color: 'slate' },
];

const colorStyles: Record<string, { active: string; icon: string; badge: string }> = {
  teal: {
    active: 'bg-teal-50 text-teal-700 font-semibold shadow-xs',
    icon: 'text-teal-600',
    badge: 'bg-teal-100 text-teal-700',
  },
  blue: {
    active: 'bg-blue-50 text-blue-700 font-semibold shadow-xs',
    icon: 'text-blue-600',
    badge: 'bg-blue-100 text-blue-700',
  },
  purple: {
    active: 'bg-purple-50 text-purple-700 font-semibold shadow-xs',
    icon: 'text-purple-600',
    badge: 'bg-purple-100 text-purple-700',
  },
  orange: {
    active: 'bg-orange-50 text-orange-700 font-semibold shadow-xs',
    icon: 'text-orange-600',
    badge: 'bg-orange-100 text-orange-700',
  },
  green: {
    active: 'bg-green-50 text-green-700 font-semibold shadow-xs',
    icon: 'text-green-600',
    badge: 'bg-green-100 text-green-700',
  },
  coral: {
    active: 'bg-coral-50 text-coral-700 font-semibold shadow-xs',
    icon: 'text-coral-600',
    badge: 'bg-coral-100 text-coral-700',
  },
  slate: {
    active: 'bg-slate-100 text-slate-900 font-semibold shadow-xs',
    icon: 'text-slate-700',
    badge: 'bg-slate-200 text-slate-800',
  },
};

export const Sidebar: React.FC = () => {
  const { hasPermission } = useAuth();

  return (
    <aside className="w-64 bg-white text-slate-700 flex flex-col h-screen border-r border-[#E8ECF4] select-none flex-shrink-0 shadow-[2px_0_12px_rgba(0,0,0,0.02)] z-20">
      {/* Clinic Brand Header */}
      <div className="h-16 flex items-center gap-3 px-5 border-b border-[#E8ECF4] bg-white">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#0F9D91] via-[#4776E6] to-[#8B5CF6] flex items-center justify-center text-white shadow-md shadow-teal-500/20 flex-shrink-0">
          <Sparkles className="w-5 h-5 text-white" />
        </div>
        <div className="overflow-hidden">
          <h1 className="text-sm font-bold text-[#20243A] tracking-tight truncate leading-tight">
            Ponytail Clinic
          </h1>
          <div className="flex items-center gap-1.5 mt-0.5">
            <span className="text-[10px] font-bold text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.2 rounded uppercase tracking-wider">
              Dermatology EMR
            </span>
          </div>
        </div>
      </div>

      {/* Navigation List */}
      <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-1 custom-scrollbar">
        {navItems.map((item) => {
          if (item.permission && !hasPermission(item.permission)) {
            return null;
          }

          const Icon = item.icon;
          const styles = colorStyles[item.color];

          return (
            <NavLink
              key={item.path}
              to={item.path}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-all duration-150 ${
                  isActive
                    ? styles.active
                    : 'text-slate-600 hover:text-[#20243A] hover:bg-slate-50 font-medium'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={`w-4 h-4 flex-shrink-0 transition-colors ${
                      isActive ? styles.icon : 'text-slate-400 group-hover:text-slate-600'
                    }`}
                  />
                  <span className="flex-1 truncate">{item.name}</span>
                  {item.badge && (
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full ${
                        isActive ? styles.badge : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Offline Status Callout in Sidebar Footer */}
      <div className="p-3 border-t border-[#E8ECF4] bg-[#F7F8FC]">
        <div className="p-3 rounded-xl bg-white border border-[#E8ECF4] shadow-xs">
          <div className="flex items-center justify-between font-bold text-xs text-[#20243A] mb-1">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-green-600" />
              Offline-First Engine
            </span>
            <span className="flex h-2 w-2 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
            </span>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Local clinic operations persist without internet. Records sync automatically.
          </p>
        </div>
      </div>
    </aside>
  );
};
