import React, { useEffect, useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import {
  Activity,
  Building2,
  Headphones,
  LayoutDashboard,
  Plug,
  Settings,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { AboutCliniqModal } from '../common/AboutCliniqModal';
import { AppHeader } from './AppHeader';
import { AppSidebar, SidebarNavSection } from './AppSidebar';

export const AdminShell: React.FC = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [fleetBanner, setFleetBanner] = useState<{ title: string; subtitle: string; active: boolean }>({
    title: 'CLINIQ Control Plane',
    subtitle: 'Checking tenant registry...',
    active: true,
  });

  useEffect(() => {
    let mounted = true;
    apiRequest<any>('/admin/overview')
      .then((overview) => {
        if (!mounted || !overview) return;
        const active = Number(overview.active_installations ?? 0);
        const total = Number(overview.total_clinics ?? 0);
        const degraded = Number(overview.degraded_installations ?? 0);
        setFleetBanner({
          title: `${active} / ${total} Active Clinics`,
          subtitle: degraded > 0 ? `${degraded} integration alert(s)` : 'Zero tenant PHI stored centrally',
          active: degraded === 0,
        });
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const handleLogout = async () => {
    await logout();
    navigate('/admin/login');
  };

  const sections: SidebarNavSection[] = [
    {
      title: 'Platform',
      items: [{ name: 'Platform Overview', path: '/admin/overview', icon: LayoutDashboard }],
    },
    {
      title: 'Tenants',
      items: [{ name: 'Clinic Management', path: '/admin/clinics', icon: Building2 }],
    },
    {
      title: 'Operations',
      items: [
        { name: 'Integrations', path: '/admin/integrations', icon: Plug },
        { name: 'Monitoring', path: '/admin/monitoring', icon: Activity },
        { name: 'Support', path: '/admin/support', icon: Headphones },
      ],
    },
    {
      title: 'Governance',
      items: [{ name: 'Platform Settings', path: '/admin/settings', icon: Settings }],
    },
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50">
      <AppSidebar
        portalLabel="Platform Admin"
        portalVariant="admin"
        sections={sections}
        contextBanner={fleetBanner}
        userFullName={user?.full_name || 'Platform Admin'}
        userRoleLabel="CLINIQ Cloud Operations"
        onLogout={handleLogout}
        onOpenAbout={() => setShowAbout(true)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <AppHeader
          searchPlaceholder="Search clinic name, slug, or project ref..."
          onSearchSubmit={(q) => navigate(`/admin/clinics?q=${encodeURIComponent(q)}`)}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          userFullName={user?.full_name || 'Platform Admin'}
          userRoleLabel="Vendor Super Admin"
          portalSubtitle="Central Control Plane"
          onOpenAbout={() => setShowAbout(true)}
          onLogout={handleLogout}
        />

        <main className="flex-1 overflow-y-auto p-5 lg:p-6 bg-slate-50 custom-scrollbar">
          <Outlet />
        </main>
      </div>

      <AboutCliniqModal isOpen={showAbout} onClose={() => setShowAbout(false)} />
    </div>
  );
};
