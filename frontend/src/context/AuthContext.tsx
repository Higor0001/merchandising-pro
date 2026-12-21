import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  apiFetch,
  clearMemoryApiCache,
  clearStoredAuth,
  getStoredAuthToken,
  getStoredAuthUser,
  getStoredRememberMe,
  saveStoredAuth,
} from '../services/api';
import { clearAuthCaches } from '../services/offlineDb';

export interface User {
  id: number;
  name: string;
  email: string;
  role: 'promotor' | 'supervisor' | 'admin';
  region: string;
  city?: string;
  title?: string;
  phone?: string;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  sessionExpired: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  updateProfile: (data: { name?: string; phone?: string; region?: string }) => Promise<User>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => void;
}

const LAST_EMAIL_KEY = 'merchpro_last_email';

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

function clearSession() {
  clearStoredAuth();
  clearMemoryApiCache();
  void clearAuthCaches();
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => getStoredAuthUser<User>());
  const [loading, setLoading] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  const validateAndRefreshSession = useCallback(async () => {
    const token = getStoredAuthToken();
    if (!token) {
      setUser(null);
      return;
    }
    if (!navigator.onLine) return;

    const rememberMe = getStoredRememberMe();
    try {
      const refreshed = await apiFetch<{ token: string; user: User; rememberMe?: boolean }>('/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ rememberMe }),
      });
      if (refreshed?.token && refreshed?.user) {
        saveStoredAuth(refreshed.token, refreshed.user, refreshed.rememberMe ?? rememberMe);
        setUser(refreshed.user);
        setSessionExpired(false);
        return;
      }
    } catch {
      // Fallback para /auth/me caso backend ainda não exponha /auth/refresh ou erro temporário.
    }

    if (!getStoredAuthToken()) return;
    try {
      const response = await apiFetch<{ user: User }>('/auth/me');
      if (response?.user) {
        saveStoredAuth(getStoredAuthToken()!, response.user, rememberMe);
        setUser(response.user);
      } else {
        clearSession();
        setUser(null);
      }
    } catch {
      // apiFetch dispara auth-expired em respostas 401; falhas de rede preservam a sessão local.
    }
  }, []);

  useEffect(() => {
    const onExpired = () => {
      clearSession();
      setUser(null);
      setSessionExpired(true);
    };
    window.addEventListener('auth-expired', onExpired);
    void validateAndRefreshSession();
    return () => window.removeEventListener('auth-expired', onExpired);
  }, [validateAndRefreshSession]);

  const login = async (email: string, password: string, rememberMe = true) => {
    setLoading(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const response = await apiFetch<{ token: string; user: User; rememberMe?: boolean }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail, password, rememberMe }),
      });
      const persist = response.rememberMe ?? rememberMe;
      saveStoredAuth(response.token, response.user, persist);
      try {
        localStorage.setItem(LAST_EMAIL_KEY, cleanEmail);
      } catch {
        // ignore storage quota
      }
      setSessionExpired(false);
      setUser(response.user);
    } finally {
      setLoading(false);
    }
  };

  const updateProfile = async (data: { name?: string; phone?: string; region?: string }) => {
    const response = await apiFetch<{ user: User }>('/auth/me', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    const token = getStoredAuthToken();
    if (token && response?.user) {
      saveStoredAuth(token, response.user, getStoredRememberMe());
    }
    setUser(response.user);
    return response.user;
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    const response = await apiFetch<{ success: boolean; token?: string; rememberMe?: boolean }>(
      '/auth/change-password',
      {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      }
    );
    if (response?.token && user) {
      saveStoredAuth(response.token, user, response.rememberMe ?? getStoredRememberMe());
    }
  };

  const logout = () => {
    clearSession();
    setSessionExpired(false);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        sessionExpired,
        login,
        updateProfile,
        changePassword,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
