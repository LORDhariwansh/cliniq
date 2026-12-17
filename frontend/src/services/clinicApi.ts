import { QueryClient } from '@tanstack/react-query';
import { apiRequest, getLocalTodayIso } from '../lib/api';

export const cliniqQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnWindowFocus: true,
    },
  },
});

export const clinicApi = {
  getDashboardStats: () => apiRequest<any>('/dashboard/stats'),
  getAppointmentsByDate: (dateIso = getLocalTodayIso()) =>
    apiRequest<any[]>(`/appointments?date=${encodeURIComponent(dateIso)}`),
  getQueue: (dateIso = getLocalTodayIso()) =>
    apiRequest<any[]>(`/appointments/queue?date=${encodeURIComponent(dateIso)}`),
  getPatients: (search = '') =>
    apiRequest<any[]>(`/patients${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  getWhatsAppOverview: () => apiRequest<any>('/whatsapp-ai/overview'),
  getWhatsAppAnalytics: () => apiRequest<any>('/whatsapp-ai/analytics'),
  getDoctors: () => apiRequest<any[]>('/clinic/doctors'),
  getFollowUps: () => apiRequest<any[]>('/followups'),
};
