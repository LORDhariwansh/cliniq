import React, { useEffect, useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import {
  BellRing,
  Bot,
  Building2,
  Calendar,
  Clock,
  Crown,
  DatabaseBackup,
  FlaskConical,
  FolderOpen,
  LayoutDashboard,
  Plus,
  Receipt,
  Settings,
  ShieldCheck,
  Users,
  Video,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { AboutCliniqModal } from '../common/AboutCliniqModal';
import { AppHeader, HeaderNotification } from './AppHeader';
import { AppSidebar, SidebarNavSection } from './AppSidebar';
import { Button } from '../ui/Button';

export const ReceptionShell: React.FC = () => {
  const { user, logout, hasRole } = useAuth();
  const navigate = useNavigate();
  const [showAbout, setShowAbout] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [primaryDoctor, setPrimaryDoctor] = useState<{ name: string; status: string } | null>(null);
  const [notifications, setNotifications] = useState<HeaderNotification[]>([]);

  useEffect(() => {
    let active = true;
    const loadContext = async () => {
      try {
        const [doctors, queue, alertsRes] = await Promise.all([
          apiRequest<any[]>('/clinic/doctors').catch(() => []),
          apiRequest<any[]>('/appointments/queue').catch(() => []),
          apiRequest<any[]>('/automation/alerts').catch(() => []),
        ]);
        if (!active) return;
        const firstDoc = Array.isArray(doctors) ? doctors[0] : null;
        if (firstDoc?.full_name) {
          setPrimaryDoctor({
            name: firstDoc.full_name,
            status: firstDoc.specialization || 'Clinic Consultant Active',
          });
        }
        const waitingCount = (Array.isArray(queue) ? queue : []).filter((q) =>
          ['WAITING', 'ARRIVED', 'CHECKED_IN'].includes(String(q.status || '').toUpperCase()),
        ).length;
        const alerts: HeaderNotification[] = [];
        if (waitingCount > 0) {
          alerts.push({
            id: 'waiting-room',
            title: `${waitingCount} patient${waitingCount > 1 ? 's' : ''} waiting`,
            detail: 'Review checked-in queue in Waiting Room',
            tone: 'info',
            onClick: () => navigate('/reception/waiting-room'),
          });
        }
        (Array.isArray(alertsRes) ? alertsRes.slice(0, 4) : []).forEach((al: any) => {
          const r = al.execution_result || {};
          if (!r.alert_title) return;
          alerts.push({
            id: al.id,
            title: String(r.alert_title),
            detail: String(r.alert_message || ''),
            tone: r.severity === 'danger' ? 'danger' : r.severity === 'warning' ? 'warning' : 'info',
            onClick: () =>
              navigate(
                al.rule_key?.includes('inventory')
                  ? '/reception/settings?tab=automation'
                  : al.rule_key?.includes('checked_in')
                  ? '/reception/waiting-room'
                  : '/reception/settings?tab=automation',
              ),
          });
        });
        setNotifications(alerts);
      } catch {
        // Non-blocking header hydration
      }
    };
    void loadContext();
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleLogout = async () => {
    await logout();
    navigate('/reception/login');
  };

  const sections: SidebarNavSection[] = [
    {
      title: 'Overview',
      items: [{ name: 'Dashboard', path: '/reception/dashboard', icon: LayoutDashboard }],
    },
    {
      title: 'Front Desk',
      items: [
        { name: 'Waiting Room', path: '/reception/waiting-room', icon: Clock, badge: 'Live', badgeTone: 'amber' },
        { name: 'Appointments', path: '/reception/appointments', icon: Calendar },
        { name: 'Telemedicine', path: '/reception/telemedicine', icon: Video },
        { name: 'Patients', path: '/reception/patients', icon: Users },
        { name: 'Follow-ups', path: '/reception/follow-ups', icon: BellRing },
      ],
    },
    {
      title: 'Finance & Docs',
      items: [
        { name: 'Billing', path: '/reception/billing', icon: Receipt },
        { name: 'Loyalty & Plans', path: '/reception/loyalty', icon: Crown },
        { name: 'Documents', path: '/reception/documents', icon: FolderOpen },
        { name: 'Lab Reports', path: '/reception/labs', icon: FlaskConical },
      ],
    },
    {
      title: 'Automation',
      items: [
        { name: 'WhatsApp', path: '/reception/whatsapp', icon: Bot, badge: 'Ops', badgeTone: 'blue' },
        { name: 'Automation Centre', path: '/reception/settings?tab=automation', icon: Settings },
      ],
    },
    {
      title: 'Configuration',
      items: [
        { name: 'Branches', path: '/reception/branches', icon: Building2 },
        ...(hasRole('ADMIN')
          ? [{ name: 'Staff & Audit Logs', path: '/reception/governance', icon: ShieldCheck }]
          : []),
        { name: 'Backup & Offline', path: '/reception/backups', icon: DatabaseBackup },
        { name: 'Settings', path: '/reception/settings', icon: Settings },
      ],
    },
  ];

  const clinicLabel = (user as any)?.clinic_name || 'CLINIQ Clinic';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50">
      <AppSidebar
        portalLabel="Reception Portal"
        portalVariant="reception"
        sections={sections}
        contextBanner={{
          title: primaryDoctor?.name || clinicLabel,
          subtitle: primaryDoctor?.status || 'Front Desk Operations Active',
          active: true,
        }}
        userFullName={user?.full_name || 'Front Desk Staff'}
        userRoleLabel="Reception Desk"
        onLogout={handleLogout}
        onOpenAbout={() => setShowAbout(true)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <AppHeader
          searchPlaceholder="Search patient by mobile number or name..."
          onSearchSubmit={(q) => navigate(`/reception/patients?q=${encodeURIComponent(q)}`)}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          userFullName={user?.full_name || 'Front Desk Staff'}
          userRoleLabel="Reception Executive"
          portalSubtitle={clinicLabel}
          notifications={notifications}
          primaryAction={
            <Button
              size="sm"
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              onClick={() => navigate('/reception/appointments')}
            >
              <span className="hidden sm:inline">New Appointment</span>
            </Button>
          }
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
