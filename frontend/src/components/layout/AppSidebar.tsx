import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Info, LogOut, X } from 'lucide-react';
import { CliniqLogo } from '../common/CliniqLogo';

export interface SidebarNavItem {
  name: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  badgeTone?: 'blue' | 'amber' | 'green' | 'slate';
}

export interface SidebarNavSection {
  title: string;
  items: SidebarNavItem[];
}

export interface AppSidebarProps {
  portalLabel: string;
  portalVariant: 'reception' | 'doctor' | 'admin';
  sections: SidebarNavSection[];
  contextBanner?: {
    title: string;
    subtitle: string;
    active?: boolean;
  };
  userFullName: string;
  userRoleLabel: string;
  onLogout: () => void;
  onOpenAbout?: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  storageKey?: string;
}

const BADGE_CLASSES: Record<NonNullable<SidebarNavItem['badgeTone']>, string> = {
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const AppSidebar: React.FC<AppSidebarProps> = ({
  portalLabel,
  portalVariant,
  sections,
  contextBanner,
  userFullName,
  userRoleLabel,
  onLogout,
  onOpenAbout,
  mobileOpen,
  onCloseMobile,
  storageKey = `cliniq_sidebar_collapsed_${portalVariant}`,
}) => {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(storageKey) === 'true';
    } catch {
      return false;
    }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(storageKey, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 z-30 lg:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 lg:static bg-white text-slate-700 flex flex-col h-screen border-r border-slate-200/90 select-none flex-shrink-0 z-40 transition-all duration-200 ${
          collapsed ? 'w-64 lg:w-[76px]' : 'w-64'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Brand Row */}
        <div className="h-16 flex items-center justify-between px-4 border-b border-slate-200/80 bg-white gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <CliniqLogo size="sm" variant={portalVariant} />
            {!collapsed && (
              <div className="min-w-0">
                <span className="block text-sm font-extrabold text-slate-900 tracking-tight truncate">
                  CLINIQ
                </span>
                <span className="inline-block text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.2 rounded uppercase tracking-wider truncate">
                  {portalLabel}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 flex-shrink-0">
            {onOpenAbout && !collapsed && (
              <button
                type="button"
                onClick={onOpenAbout}
                title="About CLINIQ"
                className="p-1.5 rounded-lg text-slate-400 hover:text-blue-700 hover:bg-blue-50 transition-colors"
              >
                <Info className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={toggleCollapsed}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            >
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation"
              className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Context Banner */}
        {contextBanner && !collapsed && (
          <div className="mx-3 mt-3 mb-1 px-3 py-2.5 rounded-xl bg-blue-50/70 border border-blue-100 flex items-center gap-2.5">
            <span
              className={`w-2 h-2 rounded-full flex-shrink-0 ${
                contextBanner.active === false ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
            />
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 truncate">{contextBanner.title}</p>
              <p className="text-[11px] text-slate-600 truncate">{contextBanner.subtitle}</p>
            </div>
          </div>
        )}

        {/* Sectioned Navigation */}
        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-4 custom-scrollbar" aria-label={`${portalLabel} navigation`}>
          {sections.map((section) => (
            <div key={section.title} className="space-y-1">
              {!collapsed && (
                <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {section.title}
                </p>
              )}
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const badgeToneClass = BADGE_CLASSES[item.badgeTone || 'blue'];
                  return (
                    <NavLink
                      key={item.path}
                      to={item.path}
                      title={collapsed ? item.name : undefined}
                      onClick={onCloseMobile}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors ${
                          collapsed ? 'justify-center px-2' : ''
                        } ${
                          isActive
                            ? 'bg-blue-50 text-blue-700 border border-blue-200/80 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <Icon className={`w-[18px] h-[18px] flex-shrink-0 ${isActive ? 'text-blue-600' : 'text-slate-400'}`} />
                          {!collapsed && <span className="flex-1 truncate">{item.name}</span>}
                          {!collapsed && item.badge && (
                            <span className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full border ${badgeToneClass}`}>
                              {item.badge}
                            </span>
                          )}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* User Summary Footer */}
        <div className="p-2.5 border-t border-slate-200/80 bg-slate-50/70">
          <div className={`p-2.5 rounded-xl bg-white border border-slate-200/80 flex items-center ${collapsed ? 'justify-center' : 'justify-between gap-2'}`}>
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 font-bold text-xs flex items-center justify-center flex-shrink-0">
                {getInitials(userFullName)}
              </div>
              {!collapsed && (
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate">{userFullName}</p>
                  <p className="text-[10px] text-slate-500 truncate">{userRoleLabel}</p>
                </div>
              )}
            </div>
            {!collapsed && (
              <button
                type="button"
                onClick={onLogout}
                title="Sign Out"
                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
};
