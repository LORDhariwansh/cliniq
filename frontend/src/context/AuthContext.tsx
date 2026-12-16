import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserProfile, VendorUser, AuthResponse, VendorAuthResponse } from '../types';
import { apiRequest, getStoredToken, setStoredToken, clearStoredToken } from '../lib/api';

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
  logout: () => Promise<void>;
  hasPermission: (permissionCode: string) => boolean;
  hasRole: (roleName: string) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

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
    return (localStorage.getItem('ponytail_portal') as any) || null;
  });

  const [token, setToken] = useState<string | null>(getStoredToken);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Initialize and verify session
  useEffect(() => {
    const verifySession = async () => {
      const storedToken = getStoredToken();
      const storedType = localStorage.getItem('ponytail_user_type');

      if (!storedToken) {
        setUser(null);
        setUserType(null);
        setPortal(null);
        setIsLoading(false);
        return;
      }

      try {
        if (storedType === 'VENDOR') {
          const profile = await apiRequest<VendorUser>('/auth/vendor/me');
          setUser(profile);
          setUserType('VENDOR');
          localStorage.setItem('ponytail_user', JSON.stringify(profile));
        } else {
          const profile = await apiRequest<UserProfile>('/auth/me');
          setUser(profile);
          setUserType('CLINIC');
          localStorage.setItem('ponytail_user', JSON.stringify(profile));
        }
      } catch (err) {
        console.warn('Session verification failed, logging out:', err);
        clearStoredToken();
        localStorage.removeItem('ponytail_user_type');
        localStorage.removeItem('ponytail_portal');
        setUser(null);
        setUserType(null);
        setPortal(null);
        setToken(null);
      } finally {
        setIsLoading(false);
      }
    };

    verifySession();

    const handleUnauthorized = () => {
      setUser(null);
      setUserType(null);
      setPortal(null);
      setToken(null);
      localStorage.removeItem('ponytail_user_type');
      localStorage.removeItem('ponytail_portal');
    };

    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', handleUnauthorized);
  }, []);

  const login = async (username: string, password: string): Promise<UserProfile> => {
    const data = await apiRequest<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });

    setStoredToken(data.token.access_token);
    setToken(data.token.access_token);
    setUser(data.user);
    setUserType('CLINIC');
    localStorage.setItem('ponytail_user', JSON.stringify(data.user));
    localStorage.setItem('ponytail_user_type', 'CLINIC');
    return data.user;
  };

  const receptionLogin = async (username: string, password: string): Promise<UserProfile> => {
    const data = await apiRequest<AuthResponse>('/auth/reception/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });

    setStoredToken(data.token.access_token);
    setToken(data.token.access_token);
    setUser(data.user);
    setUserType('CLINIC');
    setPortal('RECEPTION');
    localStorage.setItem('ponytail_user', JSON.stringify(data.user));
    localStorage.setItem('ponytail_user_type', 'CLINIC');
    localStorage.setItem('ponytail_portal', 'RECEPTION');
    return data.user;
  };

  const doctorLogin = async (username: string, password: string): Promise<UserProfile> => {
    const data = await apiRequest<AuthResponse>('/auth/doctor/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });

    setStoredToken(data.token.access_token);
    setToken(data.token.access_token);
    setUser(data.user);
    setUserType('CLINIC');
    setPortal('DOCTOR');
    localStorage.setItem('ponytail_user', JSON.stringify(data.user));
    localStorage.setItem('ponytail_user_type', 'CLINIC');
    localStorage.setItem('ponytail_portal', 'DOCTOR');
    return data.user;
  };

  const vendorLogin = async (username: string, password: string): Promise<VendorUser> => {
    const data = await apiRequest<VendorAuthResponse>('/auth/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });

    setStoredToken(data.token.access_token);
    setToken(data.token.access_token);
    setUser(data.user);
    setUserType('VENDOR');
    setPortal('VENDOR');
    localStorage.setItem('ponytail_user', JSON.stringify(data.user));
    localStorage.setItem('ponytail_user_type', 'VENDOR');
    localStorage.setItem('ponytail_portal', 'VENDOR');
    return data.user;
  };

  const quickPinLogin = async (userId: string, pin: string): Promise<UserProfile> => {
    const data = await apiRequest<AuthResponse>('/auth/quick-pin-login', {
      method: 'POST',
      body: JSON.stringify({ user_id: userId, pin }),
    });

    setStoredToken(data.token.access_token);
    setToken(data.token.access_token);
    setUser(data.user);
    setUserType('CLINIC');
    localStorage.setItem('ponytail_user', JSON.stringify(data.user));
    localStorage.setItem('ponytail_user_type', 'CLINIC');
    return data.user;
  };

  const logout = async () => {
    try {
      if (token) {
        await apiRequest('/auth/logout', { method: 'POST' });
      }
    } catch {
      // Ignore network errors on logout
    } finally {
      clearStoredToken();
      localStorage.removeItem('ponytail_user_type');
      localStorage.removeItem('ponytail_portal');
      setUser(null);
      setUserType(null);
      setPortal(null);
      setToken(null);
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
