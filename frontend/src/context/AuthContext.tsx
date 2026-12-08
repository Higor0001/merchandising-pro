import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, clearMemoryApiCache } from '../services/api';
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

export interface ProvisionalCertificate {
  serial: string;
  tipo: string;
  sistema: string;
  promotor: string;
  cidade: string;
  uf: string;
  email: string;
  emitido_em: string;
  status: string;
  algoritmo: string;
  assinatura_digital: string;
}

interface AuthContextType {
  user: User | null;
  certificate: ProvisionalCertificate | null;
  loginDisabled: boolean;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  importCertificateFile: (file: File) => Promise<{ valid: boolean; message: string }>;
  downloadCertificate: () => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

function clearSession() {
  localStorage.removeItem('merchpro_token');
  localStorage.removeItem('merchpro_user');
  clearMemoryApiCache();
  void clearAuthCaches();
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => {
    try {
      const saved = localStorage.getItem('merchpro_user');
      const token = localStorage.getItem('merchpro_token');
      return saved && token ? JSON.parse(saved) as User : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(false);

  const validateSession = useCallback(async () => {
    const token = localStorage.getItem('merchpro_token');
    if (!token) {
      setUser(null);
      return;
    }
    if (!navigator.onLine) return;

    try {
      const response = await apiFetch<{ user: User }>('/auth/me');
      if (response?.user) {
        localStorage.setItem('merchpro_user', JSON.stringify(response.user));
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
    };
    window.addEventListener('auth-expired', onExpired);
    void validateSession();
    return () => window.removeEventListener('auth-expired', onExpired);
  }, [validateSession]);

  const login = async (email: string, password: string) => {
    setLoading(true);
    try {
      const response = await apiFetch<{ token: string; user: User }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      localStorage.setItem('merchpro_token', response.token);
      localStorage.setItem('merchpro_user', JSON.stringify(response.user));
      setUser(response.user);
    } finally {
      setLoading(false);
    }
  };

  const importCertificateFile = async (_file: File) => ({
    valid: false,
    message: 'Certificados provisórios foram desativados. Entre com seu e-mail e senha.',
  });

  const downloadCertificate = () => {
    // Certificados provisórios não são mais emitidos ou utilizados para autenticação.
  };

  const logout = () => {
    clearSession();
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        certificate: null,
        loginDisabled: false,
        loading,
        login,
        importCertificateFile,
        downloadCertificate,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
