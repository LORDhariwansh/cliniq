import React, { useState } from 'react';
import { Outlet, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Building2,
  Clock,
  Crown,
  DatabaseBackup,
  FileText,
  FlaskConical,
  LayoutDashboard,
  Package,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Stethoscope,
  Users,
  Video,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { AboutCliniqModal } from '../common/AboutCliniqModal';
import { AppHeader } from './AppHeader';
import { AppSidebar, SidebarNavSection } from './AppSidebar';
import { Button } from '../ui/Button';

export const DoctorShell: React.FC = () => {
  const { user, logout, hasRole } = useAuth();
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
        (q) =>
          ['IN_CONSULTATION', 'WAITING', 'ARRIVED', 'CHECKED_IN'].includes(String(q.status || '').toUpperCase()) &&
          q.id !== currentApptId,
      );
      const bookedFallback = queue.filter(
        (q) =>
          ['BOOKED', 'CONFIRMED', 'RESCHEDULED', 'SCHEDULED'].includes(String(q.status || '').toUpperCase()) &&
          q.id !== currentApptId,
      );
      const next = sentOrWaiting[0] || bookedFallback[0];

      if (!next) {
        setQueueNotice('No waiting patients left in today\'s queue.');
        window.setTimeout(() => setQueueNotice(null), 3500);
        navigate('/doctor/queue');
        return;
      }

      if (next.status !== 'IN_CONSULTATION') {
        try {
          await apiRequest(`/appointments/${next.id}/status`, {
            method: 'PUT',
            body: JSON.stringify({ status: 'IN_CONSULTATION' }),
          });
        } catch {
          // Proceed safely if already transitioned concurrently
        }
      }
      navigate(`/doctor/consultations?patient=${next.patient_id}&appt=${next.id}`);
    } catch {
      navigate('/doctor/dashboard');
    } finally {
      setIsCallingNext(false);
    }
  };

  const sections: SidebarNavSection[] = [
    {
      title: 'Overview',
      items: [{ name: 'Dashboard', path: '/doctor/dashboard', icon: LayoutDashboard }],
    },
    {
      title: 'Clinical Queue',
      items: [{ name: 'Patient Queue', path: '/doctor/queue', icon: Clock, badge: 'Live', badgeTone: 'amber' }],
    },
    {
      title: 'Patient Care',
      items: [
        { name: 'Patients / EMR', path: '/doctor/patients', icon: Users },
        { name: 'Consultations', path: '/doctor/consultations', icon: Stethoscope },
        { name: 'Telemedicine', path: '/doctor/telemedicine', icon: Video },
        { name: 'Prescriptions', path: '/doctor/prescriptions', icon: FileText },
        { name: 'Lab Reports', path: '/doctor/labs', icon: FlaskConical },
        { name: 'Documents & Scans', path: '/doctor/documents', icon: FileText },
        { name: 'Procedures', path: '/doctor/procedures', icon: Activity },
      ],
    },
    {
      title: 'Operations & Insights',
      items: [
        { name: 'Inventory', path: '/doctor/inventory', icon: Package },
        { name: 'Pharmacy POS', path: '/doctor/pharmacy-pos', icon: ShoppingCart },
        { name: 'Reports', path: '/doctor/reports', icon: BarChart3 },
      ],
    },
    {
      title: 'Configuration',
      items: [
        { name: 'Branches', path: '/doctor/branches', icon: Building2 },
        { name: 'Loyalty & Plans', path: '/doctor/loyalty', icon: Crown },
        ...(hasRole('ADMIN')
          ? [{ name: 'Staff & Audit Logs', path: '/doctor/governance', icon: ShieldCheck }]
          : []),
        { name: 'Backup & Offline', path: '/doctor/backups', icon: DatabaseBackup },
        { name: 'Settings', path: '/doctor/settings', icon: Settings },
      ],
    },
  ];

  const clinicLabel = (user as any)?.clinic_name || 'CLINIQ Dermatology';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50">
      <AppSidebar
        portalLabel="Doctor Portal"
        portalVariant="doctor"
        sections={sections}
        contextBanner={{
          title: clinicLabel,
          subtitle: 'Clinical Consultation Suite',
          active: true,
        }}
        userFullName={user?.full_name || 'Consulting Doctor'}
        userRoleLabel="Physician / EMR"
        onLogout={handleLogout}
        onOpenAbout={() => setShowAbout(true)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <AppHeader
          searchPlaceholder="Search patient EMR records or diagnosis..."
          onSearchSubmit={(q) => navigate(`/doctor/patients?q=${encodeURIComponent(q)}`)}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          userFullName={user?.full_name || 'Consulting Doctor'}
          userRoleLabel="Doctor EMR Access"
          portalSubtitle={clinicLabel}
          secondaryStatusNode={
            queueNotice ? (
              <span className="hidden sm:inline-block text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1 rounded-xl">
                {queueNotice}
              </span>
            ) : null
          }
          primaryAction={
            <Button
              size="sm"
              loading={isCallingNext}
              leftIcon={<Stethoscope className="w-3.5 h-3.5" />}
              onClick={handleNextWaitingPatient}
            >
              <span className="hidden sm:inline">Next Patient</span>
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
