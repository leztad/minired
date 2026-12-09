import { useState, useEffect, useCallback } from 'react';

export interface AuthSessionUser {
  username: string;
  fullName: string;
  role: 'admin' | 'auditor';
}

export function useAuthSession(onSessionLogoutLog?: (msg: string) => void) {
  const [authToken, setAuthToken] = useState<string | null>(() => {
    return localStorage.getItem('netmonitor_auth_token') || null;
  });

  const [currentUser, setCurrentUser] = useState<AuthSessionUser | null>(() => {
    const stored = localStorage.getItem('netmonitor_auth_user');
    if (stored) {
      try {
        return JSON.parse(stored);
      } catch {
        return null;
      }
    }
    return null;
  });

  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    const verifySession = async () => {
      if (!authToken) {
        if (active) setIsAuthChecking(false);
        return;
      }
      try {
        const res = await fetch('/api/auth/status', {
          headers: { Authorization: `Bearer ${authToken}` }
        });
        if (!active) return;
        if (res.ok) {
          const data = await res.json();
          setCurrentUser(data.user);
        } else {
          setAuthToken(null);
          setCurrentUser(null);
          localStorage.removeItem('netmonitor_auth_token');
          localStorage.removeItem('netmonitor_auth_user');
        }
      } catch (err) {
        console.error('Error al verificar la sesión con el backend:', err);
      } finally {
        if (active) setIsAuthChecking(false);
      }
    };
    verifySession();

    const handleExpired = () => {
      setAuthToken(null);
      setCurrentUser(null);
      localStorage.removeItem('netmonitor_auth_token');
      localStorage.removeItem('netmonitor_auth_user');
    };
    window.addEventListener('redmonitor-auth-expired', handleExpired);
    return () => {
      active = false;
      window.removeEventListener('redmonitor-auth-expired', handleExpired);
    };
  }, [authToken]);

  const handleAuthenticated = useCallback((token: string, user: AuthSessionUser) => {
    setAuthToken(token);
    setCurrentUser(user);
    localStorage.setItem('netmonitor_auth_token', token);
    localStorage.setItem('netmonitor_auth_user', JSON.stringify(user));
  }, []);

  const handleLogout = useCallback(async () => {
    if (authToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` }
        });
      } catch (e) {
        console.warn('No se pudo invalidar la sesión del backend:', e);
      }
    }
    setAuthToken(null);
    setCurrentUser(null);
    localStorage.removeItem('netmonitor_auth_token');
    localStorage.removeItem('netmonitor_auth_user');
    onSessionLogoutLog?.('🔓 Sesión de usuario finalizada correctamente.');
  }, [authToken, onSessionLogoutLog]);

  return {
    authToken,
    currentUser,
    isAuthChecking,
    handleAuthenticated,
    handleLogout
  };
}
