import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserProfile, VendorUser } from '../types';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { setStoredToken, clearStoredToken } from '../lib/api';

type AnyUser = (UserProfile & { user_type?: 'CLINIC' }) | VendorUser;

interface AuthContextType {
  user: AnyUser | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  userType: 'CLINIC' | 'VENDOR' | null;
  portal: 'RECEPTION' | 'DOCTOR' | 'VENDOR' | null;
  login: (username: string, password: string) => Promise<UserProfile>;
  receptionLogin: (username: string, password: string) => Promise<UserProfile>;
  doctorLogin: (username: string, password: string) => Promise<UserProfile>;
  vendorLogin: (username: string, password: string) => Promise<VendorUser>;
  quickPinLogin: (userId: string, pin: string) => Promise<UserProfile>;
  resetPassword: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (permissionCode: string) => boolean;
  hasRole: (roleName: string) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function toLoginEmail(identifier: string): string {
  const cleaned = identifier.trim().toLowerCase();
  if (!cleaned) return '';
  return cleaned.includes('@') ? cleaned : `${cleaned}@cliniq.local`;
}

function normalizeUserProfile(raw: any): UserProfile {
  return {
    id: String(raw.id),
    clinic_id: String(raw.clinic_id),
    clinic_name: String(raw.clinic_name || 'CLINIQ Clinic'),
    username: String(raw.username || raw.email || ''),
    email: raw.email || undefined,
    full_name: String(raw.full_name || 'Clinic User'),
    phone: raw.phone || undefined,
    roles: Array.isArray(raw.roles) ? raw.roles.map((r: any) => String(r).toUpperCase()) : [],
    permissions: Array.isArray(raw.permissions) ? raw.permissions.map((p: any) => String(p)) : [],
    is_active: Boolean(raw.is_active),
    is_superuser: Boolean(raw.is_superuser),
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AnyUser | null>(() => {
    const saved = localStorage.getItem('ponytail_user');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return null;
      }
    }
    return null;
  });

  const [userType, setUserType] = useState<'CLINIC' | 'VENDOR' | null>(() => {
    return (localStorage.getItem('ponytail_user_type') as 'CLINIC' | 'VENDOR') || null;
  });

  const [portal, setPortal] = useState<'RECEPTION' | 'DOCTOR' | 'VENDOR' | null>(() => {
    return (localStorage.getItem('ponytail_portal') as 'RECEPTION' | 'DOCTOR' | 'VENDOR') || null;
  });

  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const clearSessionState = () => {
    clearStoredToken();
    localStorage.removeItem('ponytail_user');
    localStorage.removeItem('ponytail_user_type');
    localStorage.removeItem('ponytail_portal');
    setUser(null);
    setUserType(null);
    setPortal(null);
    setToken(null);
  };

  const loadSupabaseProfile = async (
    accessToken: string,
    targetPortal?: 'RECEPTION' | 'DOCTOR' | 'VENDOR' | null
  ): Promise<{ profile: AnyUser; resolvedType: 'CLINIC' | 'VENDOR'; resolvedPortal: 'RECEPTION' | 'DOCTOR' | 'VENDOR' }> => {
    if (!supabase) {
      throw new Error('Supabase configuration missing (.env VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).');
    }

    if (targetPortal === 'VENDOR') {
      const { data: vData, error: vErr } = await supabase.rpc('get_vendor_profile');
      if (vErr || !vData) {
        await supabase.auth.signOut();
        throw new Error('Access denied: Account is not registered as authorized Vendor Support personnel.');
      }
      if (!vData.is_active) {
        await supabase.auth.signOut();
        throw new Error('Your vendor account has been deactivated.');
      }
      const vendorProfile: VendorUser = { ...vData, user_type: 'VENDOR' };
      return { profile: vendorProfile, resolvedType: 'VENDOR', resolvedPortal: 'VENDOR' };
    }

    const { data: rawProfile, error: pErr } = await supabase.rpc('get_my_profile');
    if (pErr) {
      await supabase.auth.signOut();
      throw new Error(pErr.message || 'Unable to verify staff profile.');
    }

    if (!rawProfile) {
      // Check if user is a Vendor Support account signing in on restore
      const { data: vData } = await supabase.rpc('get_vendor_profile');
      if (vData && !targetPortal) {
        const vendorProfile: VendorUser = { ...vData, user_type: 'VENDOR' };
        return { profile: vendorProfile, resolvedType: 'VENDOR', resolvedPortal: 'VENDOR' };
      }
      await supabase.auth.signOut();
      throw new Error('No active clinic staff profile is linked to this login. Contact your Clinic Administrator.');
    }

    const profile = normalizeUserProfile(rawProfile);
    if (!profile.is_active) {
      await supabase.auth.signOut();
      throw new Error('This staff account is deactivated. Please contact the Clinic Administrator.');
    }

    const rolesUpper = profile.roles.map((r) => r.toUpperCase());
    if (targetPortal === 'RECEPTION') {
      const allowed = profile.is_superuser || rolesUpper.includes('RECEPTIONIST') || rolesUpper.includes('ADMIN');
      if (!allowed) {
        await supabase.auth.signOut();
        throw new Error('Portal access denied: Doctor-only accounts must sign in through the Doctor Portal (/doctor/login).');
      }
    } else if (targetPortal === 'DOCTOR') {
      const allowed = profile.is_superuser || rolesUpper.includes('DOCTOR') || rolesUpper.includes('ADMIN');
      if (!allowed) {
        await supabase.auth.signOut();
        throw new Error('Portal access denied: Reception accounts cannot access the Doctor Consultation Suite.');
      }
    }

    const inferredPortal: 'RECEPTION' | 'DOCTOR' =
      targetPortal === 'DOCTOR' || targetPortal === 'RECEPTION'
        ? targetPortal
        : rolesUpper.includes('DOCTOR')
          ? 'DOCTOR'
          : 'RECEPTION';

    // Update last_login_at audit timestamp cleanly (best-effort)
    void supabase
      .from('users')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', profile.id);

    setStoredToken(accessToken);
    return { profile, resolvedType: 'CLINIC', resolvedPortal: inferredPortal };
  };

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      clearSessionState();
      setIsLoading(false);
      return;
    }

    let mounted = true;
    const client = supabase;

    const initSession = async () => {
      try {
        const { data } = await client.auth.getSession();
        const session = data?.session;
        if (!session?.access_token) {
          if (mounted) clearSessionState();
          return;
        }

        const savedPortal = localStorage.getItem('ponytail_portal') as 'RECEPTION' | 'DOCTOR' | 'VENDOR' | null;
        const { profile, resolvedType, resolvedPortal } = await loadSupabaseProfile(
          session.access_token,
          savedPortal || undefined
        );
        if (!mounted) return;
        setToken(session.access_token);
        setStoredToken(session.access_token);
        setUser(profile);
        setUserType(resolvedType);
        setPortal(resolvedPortal);
        localStorage.setItem('ponytail_user', JSON.stringify(profile));
        localStorage.setItem('ponytail_user_type', resolvedType);
        localStorage.setItem('ponytail_portal', resolvedPortal);
      } catch (err) {
        console.warn('CLINIQ session verification failed:', err);
        if (mounted) clearSessionState();
      } finally {
        if (mounted) setIsLoading(false);
      }
    };

    initSession();

    const { data: authSub } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        if (window.location.pathname !== '/reset-password') {
          window.history.replaceState({}, '', `/reset-password${window.location.hash}`);
        }
        return;
      }
      if (event === 'SIGNED_OUT' || !session) {
        clearSessionState();
        return;
      }
      if (session.access_token) {
        setToken(session.access_token);
        setStoredToken(session.access_token);
      }
    });

    const handleUnauthorized = () => {
      clearSessionState();
    };
    window.addEventListener('auth:unauthorized', handleUnauthorized);

    return () => {
      mounted = false;
      authSub?.subscription?.unsubscribe();
      window.removeEventListener('auth:unauthorized', handleUnauthorized);
    };
  }, []);

  const performSupabaseLogin = async (
    identifier: string,
    password: string,
    targetPortal: 'RECEPTION' | 'DOCTOR' | 'VENDOR' | null
  ) => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
    }

    const email = toLoginEmail(identifier);
    if (!email || !password) {
      throw new Error('Staff email / username and password are required.');
    }

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.session?.access_token) {
      throw new Error(error?.message || 'Invalid credentials. Please verify your email and password.');
    }

    const { profile, resolvedType, resolvedPortal } = await loadSupabaseProfile(
      data.session.access_token,
      targetPortal
    );

    setToken(data.session.access_token);
    setStoredToken(data.session.access_token);
    setUser(profile);
    setUserType(resolvedType);
    setPortal(resolvedPortal);
    localStorage.setItem('ponytail_user', JSON.stringify(profile));
    localStorage.setItem('ponytail_user_type', resolvedType);
    localStorage.setItem('ponytail_portal', resolvedPortal);

    // Log audit event on sign-in
    if (resolvedType === 'CLINIC' && 'clinic_id' in profile) {
      void supabase.from('audit_logs').insert({
        clinic_id: profile.clinic_id,
        user_id: profile.id,
        action: 'LOGIN',
        entity_type: 'AuthSession',
        entity_id: profile.id,
        details: `Signed into ${resolvedPortal} portal (${profile.email || profile.username})`,
      });
    }

    return profile;
  };

  const login = async (username: string, password: string): Promise<UserProfile> => {
    return (await performSupabaseLogin(username, password, null)) as UserProfile;
  };

  const receptionLogin = async (username: string, password: string): Promise<UserProfile> => {
    return (await performSupabaseLogin(username, password, 'RECEPTION')) as UserProfile;
  };

  const doctorLogin = async (username: string, password: string): Promise<UserProfile> => {
    return (await performSupabaseLogin(username, password, 'DOCTOR')) as UserProfile;
  };

  const vendorLogin = async (username: string, password: string): Promise<VendorUser> => {
    return (await performSupabaseLogin(username, password, 'VENDOR')) as VendorUser;
  };

  const quickPinLogin = async (): Promise<UserProfile> => {
    throw new Error('Quick PIN login is disabled in CLINIQ Cloud mode. Sign in with your staff email and password.');
  };

  const resetPassword = async (identifier: string): Promise<void> => {
    if (!supabase) throw new Error('Supabase client unavailable');
    const email = toLoginEmail(identifier);
    if (!email || !email.includes('@')) {
      throw new Error('Enter your staff email address first to send a password reset link.');
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) throw new Error(error.message);
  };

  const logout = async () => {
    try {
      if (supabase && user && userType === 'CLINIC' && 'clinic_id' in user) {
        await supabase.from('audit_logs').insert({
          clinic_id: user.clinic_id,
          user_id: user.id,
          action: 'LOGOUT',
          entity_type: 'AuthSession',
          entity_id: user.id,
          details: `Signed out from ${portal || 'CLINIC'} portal`,
        });
      }
      if (supabase) {
        await supabase.auth.signOut();
      }
    } catch {
      // Clear local session regardless of network failure
    } finally {
      clearSessionState();
    }
  };

  const hasPermission = (permissionCode: string): boolean => {
    if (!user) return false;
    if ('is_superuser' in user && (user.is_superuser || user.permissions.includes('*'))) return true;
    if ('permissions' in user) return user.permissions.includes(permissionCode);
    return false;
  };

  const hasRole = (roleName: string): boolean => {
    if (!user) return false;
    if ('is_superuser' in user && user.is_superuser) return true;
    if ('roles' in user) {
      return user.roles.map((r) => r.toUpperCase()).includes(roleName.toUpperCase());
    }
    if ('role' in user) {
      return user.role.toUpperCase() === roleName.toUpperCase();
    }
    return false;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: !!user && !!token,
        isLoading,
        userType,
        portal,
        login,
        receptionLogin,
        doctorLogin,
        vendorLogin,
        quickPinLogin,
        resetPassword,
        logout,
        hasPermission,
        hasRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
