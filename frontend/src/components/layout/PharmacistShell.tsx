import React, { useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Boxes,
  Pill,
  ShoppingCart,
  Truck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { AboutCliniqModal } from '../common/AboutCliniqModal';
import { AppHeader } from './AppHeader';
import { AppSidebar, SidebarNavSection } from './AppSidebar';

export const PharmacistShell: React.FC = () => {
  const { user, logout, hasRole } = useAuth();
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);

  const clinicLabel = (user && 'clinic_name' in user && user.clinic_name) || 'CLINIQ Dispensary';

  const sections: SidebarNavSection[] = [
    {
      title: 'Pharmacy Counter',
      items: [
        { name: 'POS & Dispensing', path: '/pharmacist/pos', icon: ShoppingCart },
      ],
    },
    {
      title: 'Stock & Procurement',
      items: [
        { name: 'Catalogue & Batches', path: '/pharmacist/inventory', icon: Boxes },
        { name: 'Suppliers & Ledger', path: '/pharmacist/inventory?tab=SUPPLIERS', icon: Truck },
      ],
    },
    {
      title: 'Financial & GST',
      items: [
        { name: 'Financial & GST Reports', path: '/pharmacist/reports?tab=financial', icon: BarChart3 },
      ],
    },
  ];

  if (hasRole('ADMIN')) {
    sections.push({
      title: 'Portal Switch',
      items: [
        { name: 'Reception Desk', path: '/reception/dashboard', icon: Pill },
      ],
    });
  }

  const roleLabel =
    user && 'roles' in user && user.roles.length > 0 ? user.roles.join(', ') : 'Pharmacist';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900">
      <AppSidebar
        portalLabel="Pharmacy Portal"
        portalVariant="reception"
        sections={sections}
        contextBanner={{
          title: clinicLabel,
          subtitle: 'Dispensary & Inventory Counter',
          active: true,
        }}
        userFullName={user?.full_name || 'Pharmacist'}
        userRoleLabel={roleLabel}
        onLogout={() => void logout()}
        onOpenAbout={() => setIsAboutOpen(true)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        storageKey="cliniq_sidebar_collapsed_pharmacist"
      />

      <div className="flex-1 flex flex-col min-w-0">
        <AppHeader
          searchPlaceholder="Search medicine catalogue or POS..."
          onSearchSubmit={() => navigate('/pharmacist/pos')}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          userFullName={user?.full_name || 'Pharmacist'}
          userRoleLabel={roleLabel}
          portalSubtitle="Pharmacy & Dispensary"
          onOpenAbout={() => setIsAboutOpen(true)}
          onLogout={() => void logout()}
        />

        <main className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6">
          <Outlet />
        </main>
      </div>

      <AboutCliniqModal isOpen={isAboutOpen} onClose={() => setIsAboutOpen(false)} />
    </div>
  );
};
