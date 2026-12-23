import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  clearStoredToken,
  getStoredToken,
  setUnauthorizedHandler,
  storeToken,
} from '../services/apiClient';
import {
  fetchCurrentUser,
  loginUser,
  logoutUser,
  signupUser,
} from '../services/authService';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(() => getStoredToken());
  const [loading, setLoading] = useState(() => Boolean(getStoredToken()));
  const [sessionMessage, setSessionMessage] = useState('');

  const clearSession = useCallback((notice = '') => {
    clearStoredToken();
    setToken(null);
    setUser(null);
    setLoading(false);
    if (notice) setSessionMessage(notice);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession('Your session expired or is no longer valid. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  useEffect(() => {
    let active = true;
    const existingToken = getStoredToken();
    if (!existingToken) {
      setLoading(false);
      return;
    }

    fetchCurrentUser()
      .then((res) => {
        if (!active) return;
        setUser(res.user);
        setToken(existingToken);
      })
      .catch(() => {
        if (!active) return;
        clearSession();
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [clearSession]);

  const login = useCallback(async ({ email, password, remember = false }) => {
    setSessionMessage('');
    const data = await loginUser({ email, password });
    storeToken(data.token, remember);
    setToken(data.token);
    setUser(data.user);
    return data;
  }, []);

  const signup = useCallback(async ({ name, email, password, phone }) => {
    setSessionMessage('');
    const data = await signupUser({ name, email, password, phone });
    // Revoke the temporary signup token so the user explicitly signs in on /login
    if (data?.token) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${data.token}` },
        });
      } catch {
        // Ignore cleanup failure
      }
    }
    return data;
  }, []);

  const logout = useCallback(async () => {
    try {
      if (getStoredToken()) {
        await logoutUser();
      }
    } catch {
      // Clear local session regardless of server logout result
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const clearSessionMessage = useCallback(() => setSessionMessage(''), []);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: Boolean(user && token),
        loading,
        sessionMessage,
        clearSessionMessage,
        login,
        signup,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
