import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { StatusProvider } from './context/StatusContext';
import { ToastProvider } from './components/ui/ToastNotification';
import { LoadingSkeleton } from './components/ui/LoadingSkeleton';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { CliniqLogo } from './components/common/CliniqLogo';
import { RealtimeSyncManager } from './components/common/RealtimeSyncManager';
import { cliniqQueryClient } from './services/clinicApi';

// Auth & Onboarding (Lazy route chunks)
const ReceptionLogin = lazy(() =>
  import('./pages/reception/ReceptionLogin').then((m) => ({ default: m.ReceptionLogin })),
);
const DoctorLogin = lazy(() =>
  import('./pages/doctor/DoctorLogin').then((m) => ({ default: m.DoctorLogin })),
);
const AdminLogin = lazy(() =>
  import('./pages/admin/AdminLogin').then((m) => ({ default: m.AdminLogin })),
);
const PharmacistLogin = lazy(() =>
  import('./pages/pharmacist/PharmacistLogin').then((m) => ({ default: m.PharmacistLogin })),
);
const ResetPasswordPage = lazy(() =>
  import('./pages/ResetPassword').then((m) => ({ default: m.ResetPasswordPage })),
);
const OnboardingWizard = lazy(() =>
  import('./pages/OnboardingWizard').then((m) => ({ default: m.OnboardingWizard })),
);
const PublicCheckinPage = lazy(() =>
  import('./pages/PublicCheckinPage').then((m) => ({ default: m.PublicCheckinPage })),
);
const PublicFeedbackPage = lazy(() =>
  import('./pages/PublicFeedbackPage').then((m) => ({ default: m.PublicFeedbackPage })),
);
const PublicBookingPage = lazy(() =>
  import('./pages/PublicBookingPage').then((m) => ({ default: m.PublicBookingPage })),
);
const PatientPortalLoginPage = lazy(() =>
  import('./pages/PatientPortalLoginPage').then((m) => ({ default: m.PatientPortalLoginPage })),
);
const PatientPortalPage = lazy(() =>
  import('./pages/PatientPortalPage').then((m) => ({ default: m.PatientPortalPage })),
);
const PublicTelemedicineJoinPage = lazy(() =>
  import('./pages/PublicTelemedicineJoinPage').then((m) => ({ default: m.PublicTelemedicineJoinPage })),
);
const TelemedicineWorkspacePage = lazy(() =>
  import('./features/telemedicine/TelemedicineWorkspacePage').then((m) => ({
    default: m.TelemedicineWorkspacePage,
  })),
);

// Role Shells (Lazy split by portal)
const ReceptionShell = lazy(() =>
  import('./components/layout/ReceptionShell').then((m) => ({ default: m.ReceptionShell })),
);
const DoctorShell = lazy(() =>
  import('./components/layout/DoctorShell').then((m) => ({ default: m.DoctorShell })),
);
const AdminShell = lazy(() =>
  import('./components/layout/AdminShell').then((m) => ({ default: m.AdminShell })),
);
const PharmacistShell = lazy(() =>
  import('./components/layout/PharmacistShell').then((m) => ({ default: m.PharmacistShell })),
);
const PharmacyPosPage = lazy(() =>
  import('./features/pharmacy/PharmacyPosPage').then((m) => ({ default: m.PharmacyPosPage })),
);

// Reception Portal Features
const ReceptionDashboardPage = lazy(() =>
  import('./features/reception/dashboard/ReceptionDashboardPage').then((m) => ({
    default: m.ReceptionDashboardPage,
  })),
);
const WaitingRoomPage = lazy(() =>
  import('./features/reception/waiting-room/WaitingRoomPage').then((m) => ({
    default: m.WaitingRoomPage,
  })),
);
const AppointmentsWorkspacePage = lazy(() =>
  import('./features/reception/appointments/AppointmentsWorkspacePage').then((m) => ({
    default: m.AppointmentsWorkspacePage,
  })),
);
const ReceptionPatientsPage = lazy(() =>
  import('./features/reception/patients/ReceptionPatientsPage').then((m) => ({
    default: m.ReceptionPatientsPage,
  })),
);
const FollowUpsPage = lazy(() =>
  import('./features/reception/follow-ups/FollowUpsPage').then((m) => ({
    default: m.FollowUpsPage,
  })),
);
const ReceptionBillingPage = lazy(() =>
  import('./features/reception/billing/ReceptionBillingPage').then((m) => ({
    default: m.ReceptionBillingPage,
  })),
);
const DocumentsWorkspacePage = lazy(() =>
  import('./features/reception/documents/DocumentsWorkspacePage').then((m) => ({
    default: m.DocumentsWorkspacePage,
  })),
);
const ReceptionSettingsPage = lazy(() =>
  import('./features/reception/settings/ReceptionSettingsPage').then((m) => ({
    default: m.ReceptionSettingsPage,
  })),
);
const WhatsAppOperationsPage = lazy(() =>
  import('./features/whatsapp/WhatsAppOperationsPage').then((m) => ({
    default: m.WhatsAppOperationsPage,
  })),
);
const LabReportsPage = lazy(() =>
  import('./features/labs/LabReportsPage').then((m) => ({
    default: m.LabReportsPage,
  })),
);
const BranchesManagementPage = lazy(() =>
  import('./features/branches/BranchesManagementPage').then((m) => ({
    default: m.BranchesManagementPage,
  })),
);
const LoyaltyMembershipPage = lazy(() =>
  import('./features/loyalty/LoyaltyMembershipPage').then((m) => ({
    default: m.LoyaltyMembershipPage,
  })),
);
const ClinicGovernancePage = lazy(() =>
  import('./features/governance/ClinicGovernancePage').then((m) => ({
    default: m.ClinicGovernancePage,
  })),
);
const BackupAndOfflineCenterPage = lazy(() =>
  import('./features/backup/BackupAndOfflineCenterPage').then((m) => ({
    default: m.BackupAndOfflineCenterPage,
  })),
);

// Doctor Portal Features
const DoctorDashboardPage = lazy(() =>
  import('./features/doctor/dashboard/DoctorDashboardPage').then((m) => ({
    default: m.DoctorDashboardPage,
  })),
);
const DoctorQueuePage = lazy(() =>
  import('./features/doctor/queue/DoctorQueuePage').then((m) => ({
    default: m.DoctorQueuePage,
  })),
);
const DoctorConsultation = lazy(() =>
  import('./pages/doctor/DoctorConsultation').then((m) => ({
    default: m.DoctorConsultation,
  })),
);
const DoctorPatientsPage = lazy(() =>
  import('./features/doctor/patients/DoctorPatientsPage').then((m) => ({
    default: m.DoctorPatientsPage,
  })),
);
const PrescriptionsPage = lazy(() =>
  import('./pages/Prescriptions').then((m) => ({ default: m.PrescriptionsPage })),
);
const PhotographyPage = lazy(() =>
  import('./pages/Photography').then((m) => ({ default: m.PhotographyPage })),
);
const ProceduresPage = lazy(() =>
  import('./pages/Procedures').then((m) => ({ default: m.ProceduresPage })),
);
const DoctorInventoryPage = lazy(() =>
  import('./features/doctor/inventory/DoctorInventoryPage').then((m) => ({
    default: m.DoctorInventoryPage,
  })),
);
const DoctorReportsPage = lazy(() =>
  import('./features/doctor/reports/DoctorReportsPage').then((m) => ({
    default: m.DoctorReportsPage,
  })),
);
const DoctorSettingsPage = lazy(() =>
  import('./features/doctor/settings/DoctorSettingsPage').then((m) => ({
    default: m.DoctorSettingsPage,
  })),
);

// Platform Admin Features
const PlatformOverviewPage = lazy(() =>
  import('./features/admin/dashboard/PlatformOverviewPage').then((m) => ({
    default: m.PlatformOverviewPage,
  })),
);
const ClinicManagementPage = lazy(() =>
  import('./features/admin/clinics/ClinicManagementPage').then((m) => ({
    default: m.ClinicManagementPage,
  })),
);
const PlatformIntegrationsPage = lazy(() =>
  import('./features/admin/integrations/PlatformIntegrationsPage').then((m) => ({
    default: m.PlatformIntegrationsPage,
  })),
);
const PlatformMonitoringPage = lazy(() =>
  import('./features/admin/monitoring/PlatformMonitoringPage').then((m) => ({
    default: m.PlatformMonitoringPage,
  })),
);
const PlatformSupportPage = lazy(() =>
  import('./features/admin/support/PlatformSupportPage').then((m) => ({
    default: m.PlatformSupportPage,
  })),
);
const PlatformSettingsPage = lazy(() =>
  import('./features/admin/settings/PlatformSettingsPage').then((m) => ({
    default: m.PlatformSettingsPage,
  })),
);

// Role Protected Route Guards
const ReceptionGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading, userType, hasRole } = useAuth();
  if (isLoading) return <LoadingScreen message="Accessing Reception Desk..." />;
  if (!isAuthenticated || userType !== 'CLINIC') return <Navigate to="/reception/login" replace />;
  const isClinicDeskAllowed = hasRole('RECEPTIONIST') || hasRole('ADMIN') || hasRole('ACCOUNTANT');
  if (!isClinicDeskAllowed && hasRole('DOCTOR')) {
    return <Navigate to="/doctor/dashboard" replace />;
  }
  if (!isClinicDeskAllowed && hasRole('PHARMACIST')) {
    return <Navigate to="/pharmacist/pos" replace />;
  }
  return <>{children}</>;
};

const DoctorGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading, userType, hasRole } = useAuth();
  if (isLoading) return <LoadingScreen message="Opening Doctor Consultation Suite..." />;
  if (!isAuthenticated || userType !== 'CLINIC') return <Navigate to="/doctor/login" replace />;
  if (!hasRole('DOCTOR') && !hasRole('ADMIN')) return <Navigate to="/reception/dashboard" replace />;
  return <>{children}</>;
};

const PharmacistGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading, userType, hasRole } = useAuth();
  if (isLoading) return <LoadingScreen message="Opening Pharmacy Counter..." />;
  if (!isAuthenticated || userType !== 'CLINIC') return <Navigate to="/pharmacist/login" replace />;
  if (!hasRole('PHARMACIST') && !hasRole('ADMIN')) return <Navigate to="/reception/dashboard" replace />;
  return <>{children}</>;
};

const VendorGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading, userType } = useAuth();
  if (isLoading) return <LoadingScreen message="Connecting to Vendor HQ Network..." />;
  if (!isAuthenticated || userType !== 'VENDOR') return <Navigate to="/admin/login" replace />;
  return <>{children}</>;
};

const LoadingScreen: React.FC<{ message: string }> = ({ message }) => (
  <div className="h-screen w-screen flex items-center justify-center bg-slate-50 text-slate-700">
    <div className="flex flex-col items-center gap-3">
      <CliniqLogo size="lg" />
      <div className="w-7 h-7 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mt-1" />
      <p className="text-xs font-semibold text-slate-600">{message}</p>
    </div>
  </div>
);

const RouteFallback: React.FC = () => (
  <div className="p-6 max-w-7xl mx-auto">
    <LoadingSkeleton variant="page" />
  </div>
);

// Intelligent Root Dispatcher
const RootDispatcher: React.FC = () => {
  const { isAuthenticated, isLoading, userType, portal, hasRole } = useAuth();
  if (isLoading) return <LoadingScreen message="Loading CLINIQ – Clinic Management System..." />;
  if (!isAuthenticated) return <Navigate to="/reception/login" replace />;

  if (userType === 'VENDOR') return <Navigate to="/admin/overview" replace />;
  if (portal === 'PHARMACIST' || (hasRole('PHARMACIST') && !hasRole('DOCTOR') && !hasRole('RECEPTIONIST'))) {
    return <Navigate to="/pharmacist/pos" replace />;
  }
  if (portal === 'DOCTOR' || hasRole('DOCTOR')) return <Navigate to="/doctor/dashboard" replace />;
  return <Navigate to="/reception/dashboard" replace />;
};

export const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={cliniqQueryClient}>
        <BrowserRouter>
          <StatusProvider>
            <ToastProvider>
              <AuthProvider>
                <RealtimeSyncManager />
                <Suspense fallback={<RouteFallback />}>
                  <Routes>
                    {/* Root Intelligent Redirection */}
                    <Route path="/" element={<RootDispatcher />} />

                    {/* 1. SEPARATE ROLE LOGINS & ACCOUNT RECOVERY */}
                    <Route path="/reception/login" element={<ReceptionLogin />} />
                    <Route path="/doctor/login" element={<DoctorLogin />} />
                    <Route path="/pharmacist/login" element={<PharmacistLogin />} />
                    <Route path="/admin/login" element={<AdminLogin />} />
                    <Route path="/reset-password" element={<ResetPasswordPage />} />
                    <Route path="/onboarding" element={<OnboardingWizard />} />
                    <Route path="/checkin/:token" element={<PublicCheckinPage />} />
                    <Route path="/feedback/:token" element={<PublicFeedbackPage />} />
                    <Route path="/book" element={<PublicBookingPage />} />
                    <Route path="/book/:clinicSlug" element={<PublicBookingPage />} />
                    <Route path="/patient/login" element={<PatientPortalLoginPage />} />
                    <Route path="/patient/:clinicSlug/login" element={<PatientPortalLoginPage />} />
                    <Route path="/patient" element={<PatientPortalPage />} />
                    <Route path="/patient/portal" element={<PatientPortalPage />} />
                    <Route path="/telemedicine/join/:token" element={<PublicTelemedicineJoinPage />} />
                    <Route path="/login" element={<Navigate to="/reception/login" replace />} />

                    {/* 2. RECEPTIONIST DASHBOARD ROUTE TREE (/reception/*) */}
                    <Route
                      path="/reception"
                      element={
                        <ReceptionGuard>
                          <ReceptionShell />
                        </ReceptionGuard>
                      }
                    >
                      <Route index element={<Navigate to="/reception/dashboard" replace />} />
                      <Route path="dashboard" element={<ReceptionDashboardPage />} />
                      <Route path="waiting-room" element={<WaitingRoomPage />} />
                      <Route path="queue" element={<Navigate to="/reception/waiting-room" replace />} />
                      <Route path="register" element={<Navigate to="/reception/patients?action=new" replace />} />
                      <Route path="appointments" element={<AppointmentsWorkspacePage />} />
                      <Route path="patients" element={<ReceptionPatientsPage />} />
                      <Route path="billing" element={<ReceptionBillingPage />} />
                      <Route path="documents" element={<DocumentsWorkspacePage />} />
                      <Route path="labs" element={<LabReportsPage />} />
                      <Route path="prescriptions" element={<Navigate to="/reception/documents" replace />} />
                      <Route path="follow-ups" element={<FollowUpsPage />} />
                      <Route path="followups" element={<Navigate to="/reception/follow-ups" replace />} />
                      <Route path="whatsapp" element={<WhatsAppOperationsPage />} />
                      <Route path="telemedicine" element={<TelemedicineWorkspacePage />} />
                      <Route path="whatsapp-ai" element={<Navigate to="/reception/whatsapp" replace />} />
                      <Route path="branches" element={<BranchesManagementPage />} />
                      <Route path="loyalty" element={<LoyaltyMembershipPage />} />
                      <Route path="governance" element={<ClinicGovernancePage />} />
                      <Route path="backups" element={<BackupAndOfflineCenterPage />} />
                      <Route path="reports" element={<DoctorReportsPage />} />
                      <Route path="settings" element={<ReceptionSettingsPage />} />
                    </Route>

                    {/* 3. DOCTOR DASHBOARD ROUTE TREE (/doctor/*) */}
                    <Route
                      path="/doctor"
                      element={
                        <DoctorGuard>
                          <DoctorShell />
                        </DoctorGuard>
                      }
                    >
                      <Route index element={<Navigate to="/doctor/dashboard" replace />} />
                      <Route path="dashboard" element={<DoctorDashboardPage />} />
                      <Route path="queue" element={<DoctorQueuePage />} />
                      <Route path="consultations" element={<DoctorConsultation />} />
                      <Route path="consultation" element={<DoctorConsultation />} />
                      <Route path="prescriptions" element={<PrescriptionsPage />} />
                      <Route path="photography" element={<PhotographyPage />} />
                      <Route path="procedures" element={<ProceduresPage />} />
                      <Route path="patients" element={<DoctorPatientsPage />} />
                      <Route path="documents" element={<DocumentsWorkspacePage />} />
                      <Route path="labs" element={<LabReportsPage />} />
                      <Route path="inventory" element={<DoctorInventoryPage />} />
                      <Route path="pharmacy-pos" element={<PharmacyPosPage />} />
                      <Route path="telemedicine" element={<TelemedicineWorkspacePage />} />
                      <Route path="reports" element={<DoctorReportsPage />} />
                      <Route path="branches" element={<BranchesManagementPage />} />
                      <Route path="loyalty" element={<LoyaltyMembershipPage />} />
                      <Route path="governance" element={<ClinicGovernancePage />} />
                      <Route path="backups" element={<BackupAndOfflineCenterPage />} />
                      <Route path="whatsapp-ai" element={<Navigate to="/doctor/dashboard" replace />} />
                      <Route path="settings" element={<DoctorSettingsPage />} />
                    </Route>

                    {/* 3B. PHARMACIST PORTAL ROUTE TREE (/pharmacist/*) */}
                    <Route
                      path="/pharmacist"
                      element={
                        <PharmacistGuard>
                          <PharmacistShell />
                        </PharmacistGuard>
                      }
                    >
                      <Route index element={<Navigate to="/pharmacist/pos" replace />} />
                      <Route path="pos" element={<PharmacyPosPage />} />
                      <Route path="inventory" element={<DoctorInventoryPage />} />
                      <Route path="reports" element={<DoctorReportsPage />} />
                    </Route>

                    {/* 4. VENDOR SUPER ADMIN ROUTE TREE (/admin/*) */}
                    <Route
                      path="/admin"
                      element={
                        <VendorGuard>
                          <AdminShell />
                        </VendorGuard>
                      }
                    >
                      <Route index element={<Navigate to="/admin/overview" replace />} />
                      <Route path="overview" element={<PlatformOverviewPage />} />
                      <Route path="clinics" element={<ClinicManagementPage />} />
                      <Route path="integrations" element={<PlatformIntegrationsPage />} />
                      <Route path="monitoring" element={<PlatformMonitoringPage />} />
                      <Route path="support" element={<PlatformSupportPage />} />
                      <Route path="tickets" element={<Navigate to="/admin/support" replace />} />
                      <Route path="settings" element={<PlatformSettingsPage />} />
                      <Route path="users" element={<Navigate to="/admin/settings" replace />} />
                    </Route>

                    {/* 5. LEGACY BOOKMARK REDIRECTS (ZERO DEAD CODE BUNDLED) */}
                    <Route path="/legacy/dashboard" element={<Navigate to="/reception/dashboard" replace />} />
                    <Route path="/legacy/reception" element={<Navigate to="/reception/waiting-room" replace />} />
                    <Route path="/legacy/patients" element={<Navigate to="/reception/patients" replace />} />
                    <Route path="/legacy/appointments" element={<Navigate to="/reception/appointments" replace />} />
                    <Route path="/legacy/consultations" element={<Navigate to="/doctor/consultations" replace />} />
                    <Route path="/legacy/photography" element={<Navigate to="/doctor/photography" replace />} />
                    <Route path="/legacy/prescriptions" element={<Navigate to="/doctor/prescriptions" replace />} />
                    <Route path="/legacy/procedures" element={<Navigate to="/doctor/procedures" replace />} />
                    <Route path="/legacy/billing" element={<Navigate to="/reception/billing" replace />} />
                    <Route path="/legacy/pharmacy" element={<Navigate to="/doctor/inventory" replace />} />
                    <Route path="/legacy/messages" element={<Navigate to="/reception/whatsapp" replace />} />
                    <Route path="/legacy/whatsapp-ai" element={<Navigate to="/reception/whatsapp" replace />} />
                    <Route path="/legacy/reports" element={<Navigate to="/doctor/reports" replace />} />
                    <Route path="/legacy/documents" element={<Navigate to="/reception/documents" replace />} />
                    <Route path="/legacy/settings" element={<Navigate to="/reception/settings" replace />} />
                    <Route path="/legacy/*" element={<Navigate to="/" replace />} />

                    {/* Catch-All */}
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </AuthProvider>
            </ToastProvider>
          </StatusProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
};
