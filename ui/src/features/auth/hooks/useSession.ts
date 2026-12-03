import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';

import {
  type SessionMeResponse,
  fetchSessionMe,
  getCurrentPersesUsername,
  logoutPerses,
} from '@/lib/api/auth';
import { type SiteBrandingConfig, fetchPublicSiteBranding } from '@/lib/api/branding';
import { subscribeSessionExpired } from '@/lib/api/http';

export type SessionState = 'checking' | 'authenticated' | 'unauthenticated';

export function useSession(onBrandingLoaded: (branding: SiteBrandingConfig) => void) {
  const queryClient = useQueryClient();
  const [sessionState, setSessionState] = useState<SessionState>('checking');
  const [sessionMe, setSessionMe] = useState<SessionMeResponse | null>(null);
  const [authError, setAuthError] = useState<string | undefined>(undefined);
  const [currentUsername, setCurrentUsername] = useState<string>(() => getCurrentPersesUsername());

  const loadBranding = useCallback(() => {
    void fetchPublicSiteBranding().then((remote) => {
      onBrandingLoaded(remote);
    });
  }, [onBrandingLoaded]);

  const verifySession = useCallback(async () => {
    setSessionState('checking');
    setAuthError(undefined);
    loadBranding();
    try {
      const me = await fetchSessionMe();
      if (me.authenticated) {
        setSessionMe(me);
        setCurrentUsername(me.username?.trim() || (me.authEnabled ? getCurrentPersesUsername() : 'anonymous'));
        setSessionState('authenticated');
        return;
      }
      setSessionMe(me);
      setCurrentUsername('guest');
      setSessionState('unauthenticated');
    } catch (err) {
      setSessionMe(null);
      setCurrentUsername('guest');
      setAuthError(err instanceof Error ? err.message : String(err));
      setSessionState('unauthenticated');
    }
  }, [loadBranding]);

  useEffect(() => {
    void verifySession();
  }, [verifySession]);

  useEffect(() => {
    return subscribeSessionExpired(() => {
      queryClient.clear();
      setSessionMe(null);
      setCurrentUsername('guest');
      setAuthError('Your session has expired. Please sign in again.');
      setSessionState('unauthenticated');
    });
  }, [queryClient]);

  const handleLogout = useCallback(async () => {
    try {
      const res = await logoutPerses();
      queryClient.clear();
      setSessionMe(null);
      setCurrentUsername('guest');
      setSessionState('unauthenticated');
      if (res.endSessionUrl) {
        window.location.assign(res.endSessionUrl);
      }
    } catch {
      queryClient.clear();
      setSessionMe(null);
      setCurrentUsername('guest');
      setSessionState('unauthenticated');
    }
  }, [queryClient]);

  const handleAuthenticated = useCallback(() => {
    queryClient.clear();
    void verifySession();
  }, [queryClient, verifySession]);

  return {
    sessionState,
    sessionMe,
    authError,
    currentUsername,
    verifySession,
    handleLogout,
    handleAuthenticated,
  };
}
