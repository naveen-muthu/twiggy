import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getProfile, updateProfile } from '../services/profileService';
import { useAuth } from './AuthContext';

const ProfileContext = createContext(null);

export function ProfileProvider({ children }) {
  const { isAuthenticated, user } = useAuth();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const refreshProfile = useCallback(async () => {
    if (!isAuthenticated) {
      setProfile(null);
      return null;
    }
    setLoading(true);
    setError('');
    try {
      const data = await getProfile();
      setProfile(data.profile);
      return data.profile;
    } catch (err) {
      setError(err.message || 'Failed to load user profile.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated && user?.id) {
      refreshProfile();
    } else {
      setProfile(null);
      setError('');
    }
  }, [isAuthenticated, user?.id, refreshProfile]);

  const saveProfile = useCallback(async (payload) => {
    setError('');
    const data = await updateProfile(payload);
    setProfile(data.profile);
    return data;
  }, []);

  return (
    <ProfileContext.Provider
      value={{
        profile,
        loading,
        error,
        refreshProfile,
        saveProfile,
      }}
    >
      {children}
    </ProfileContext.Provider>
  );
}

export function useProfile() {
  const ctx = useContext(ProfileContext);
  if (!ctx) throw new Error('useProfile must be used inside ProfileProvider');
  return ctx;
}
