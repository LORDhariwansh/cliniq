import { useQuery } from '@tanstack/react-query';
import { clinicApi } from '../services/clinicApi';

export function useDashboardStatsQuery(enabled = true) {
  return useQuery({
    queryKey: ['clinic', 'dashboard-stats'],
    queryFn: clinicApi.getDashboardStats,
    enabled,
  });
}

export function useDoctorQueueQuery(dateIso: string, enabled = true) {
  return useQuery({
    queryKey: ['clinic', 'queue', dateIso],
    queryFn: () => clinicApi.getQueue(dateIso),
    enabled,
  });
}

export function usePatientsSearchQuery(search: string, enabled = true) {
  return useQuery({
    queryKey: ['clinic', 'patients', search],
    queryFn: () => clinicApi.getPatients(search),
    enabled,
  });
}

export function useWhatsAppAnalyticsQuery(enabled = true) {
  return useQuery({
    queryKey: ['whatsapp', 'analytics'],
    queryFn: clinicApi.getWhatsAppAnalytics,
    enabled,
  });
}

export function useDoctorsQuery(enabled = true) {
  return useQuery({
    queryKey: ['clinic', 'doctors'],
    queryFn: clinicApi.getDoctors,
    staleTime: 60_000,
    enabled,
  });
}
