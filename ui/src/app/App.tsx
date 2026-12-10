import { Alert, Box, Drawer } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';

import { ViewForbiddenState, ViewLoadingState } from '@/components/ui/ViewStates';
import { LoginView } from '@/features/auth/LoginView';
import { useSession } from '@/features/auth/hooks/useSession';
import { useWorkspaceScope } from '@/features/workspace/hooks/useWorkspaceScope';
import { fetchPersesConfig, fetchPersesHealth } from '@/lib/api/auth';
import {
  type SiteBrandingConfig,
  applySiteBrandingToDocument,
  getLocalSiteBranding,
  saveClusterSiteBranding,
} from '@/lib/api/branding';
import { setActivePublicShareToken } from '@/lib/api/http';
import { isPublicShareFeatureEnabled } from '@/lib/api/publicShares';
import { queryKeys } from '@/lib/api/queryKeys';
import { fetchUserPermissions, getUiCapabilities } from '@/lib/api/rbac';
import {
  type AppViewKey,
  type RoleViewPermissionsConfig,
  ALL_APP_VIEW_KEYS,
  DEFAULT_ROLE_VIEW_PERMISSIONS,
  fetchRoleViewPermissions,
  getDefaultRouteForAllowedViews,
  saveRoleViewPermissions,
} from '@/lib/api/viewPermissions';
import type { ThemeMode } from '@/theme/persesTheme';
import { AppHeader } from './layout/Header';
import { Sidebar } from './layout/Sidebar';
import { navKeyFromPath, viewKeyFromNavKey } from './layout/nav';
import { AppRoutes, EmbedDashboardRoute } from './router/routes';

export function App({ themeMode, onToggleTheme }: { themeMode: ThemeMode; onToggleTheme: () => void }) {
  const theme = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const activeKey = navKeyFromPath(location.pathname);
  const activeViewKey = viewKeyFromNavKey(activeKey);
  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const isEmbedRoute = location.pathname.startsWith('/embed/') || searchParams.get('embed') === '1';
  const publicShareEnabled = isPublicShareFeatureEnabled();
  const shareToken = isEmbedRoute && publicShareEnabled ? (searchParams.get('share') || '').trim() : '';
  const isPublicEmbed = isEmbedRoute && publicShareEnabled && Boolean(shareToken);

  // Set synchronously so initial embed fetches include X-Perses-Share-Token
  setActivePublicShareToken(shareToken || null);
  useEffect(() => {
    setActivePublicShareToken(shareToken || null);
    return () => setActivePublicShareToken(null);
  }, [shareToken]);

  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [branding, setBranding] = useState<SiteBrandingConfig>(() => getLocalSiteBranding());

  const { sessionState, sessionMe, authError, currentUsername, verifySession, handleLogout, handleAuthenticated } =
    useSession(setBranding);

  useEffect(() => {
    applySiteBrandingToDocument(branding);
  }, [branding]);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const hasOpenModal = Array.from(document.querySelectorAll('.MuiModal-root:not(.MuiModal-hidden)')).some(
        (modal) => {
          const backdrop = modal.querySelector('.MuiBackdrop-root') as HTMLElement | null;
          const paper = modal.querySelector('.MuiDrawer-paper, .MuiDialog-paper, .MuiPopover-paper') as HTMLElement | null;
          if (backdrop && backdrop.style.opacity === '0') return false;
          if (paper && paper.style.opacity === '0') return false;
          return true;
        },
      );
      if (hasOpenModal) return;
      setIsFullscreen(false);
      if (document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  const toggleFullscreen = useCallback(async () => {
    if (!isFullscreen) {
      setIsFullscreen(true);
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Fallback to CSS kiosk mode if fullscreen API is blocked
      }
    } else {
      setIsFullscreen(false);
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        }
      } catch {
        // Ignore exit errors
      }
    }
  }, [isFullscreen]);

  const { data: config } = useQuery({
    queryKey: queryKeys.persesConfig,
    queryFn: fetchPersesConfig,
    retry: false,
  });

  const { data: health } = useQuery({
    queryKey: queryKeys.persesHealth,
    queryFn: fetchPersesHealth,
    retry: false,
    refetchInterval: 30000,
  });

  const authEnabled = sessionMe ? sessionMe.authEnabled : Boolean(config?.security?.enable_auth ?? true);
  const { data: userPermissions, isLoading: loadingPermissions } = useQuery({
    queryKey: queryKeys.userPermissions(currentUsername),
    queryFn: () => fetchUserPermissions(currentUsername),
    enabled: sessionState === 'authenticated' && authEnabled && Boolean(currentUsername) && currentUsername !== 'guest',
    retry: false,
  });

  const capabilities = useMemo(
    () => getUiCapabilities(userPermissions, authEnabled),
    [userPermissions, authEnabled],
  );
  const isSiteAdmin = sessionMe ? sessionMe.isSiteAdmin || !sessionMe.authEnabled : capabilities.isSiteAdmin;

  const { data: roleViewPermissions = DEFAULT_ROLE_VIEW_PERMISSIONS } = useQuery({
    queryKey: queryKeys.roleViewPermissions,
    queryFn: fetchRoleViewPermissions,
    enabled: sessionState === 'authenticated' && isSiteAdmin,
    retry: false,
  });

  const allowedViews = useMemo<Set<AppViewKey>>(() => {
    if (!authEnabled) return new Set<AppViewKey>(ALL_APP_VIEW_KEYS);
    if (sessionMe?.allowedViews) {
      return new Set<AppViewKey>(
        sessionMe.allowedViews.filter((v): v is AppViewKey => ALL_APP_VIEW_KEYS.includes(v as AppViewKey)),
      );
    }
    if (isSiteAdmin) return new Set<AppViewKey>(ALL_APP_VIEW_KEYS);
    return new Set<AppViewKey>();
  }, [authEnabled, sessionMe?.allowedViews, isSiteAdmin]);
  const defaultAllowedPath = useMemo(() => getDefaultRouteForAllowedViews(allowedViews), [allowedViews]);

  const {
    userWorkspaces,
    allWorkspaceNamespaces,
    isNamespaceScoped,
    selectedWorkspaceNs,
    setSelectedWorkspaceNs,
    workspaceScopeKey,
    workspaceContext,
  } = useWorkspaceScope({
    workspaceIsolationEnabled: Boolean(sessionMe?.workspaceIsolationEnabled),
    workspaces: sessionMe?.workspaces,
    availableNamespaces: sessionMe?.availableNamespaces,
    authEnabled,
    isSiteAdmin,
    searchParams,
  });

  const handleSaveBranding = useCallback(async (next: SiteBrandingConfig) => {
    const saved = await saveClusterSiteBranding(next);
    setBranding(saved);
  }, []);

  const handleSaveRolePermissions = useCallback(
    async (next: RoleViewPermissionsConfig) => {
      const saved = await saveRoleViewPermissions(next);
      queryClient.setQueryData(queryKeys.roleViewPermissions, saved);
      void verifySession();
    },
    [queryClient, verifySession],
  );

  const handleNavigate = useCallback(
    (path: string) => {
      navigate(path);
      setMobileMenuOpen(false);
    },
    [navigate],
  );

  if (sessionState === 'checking') {
    return (
      <Box sx={{ minHeight: '100vh', bgcolor: theme.palette.surface.bgCanvas, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <ViewLoadingState message={`Connecting to ${branding.appName} Backend...`} />
      </Box>
    );
  }

  if (sessionState === 'unauthenticated' && !isPublicEmbed) {
    return (
      <LoginView
        config={config}
        branding={branding}
        initialError={authError}
        themeMode={themeMode}
        onToggleTheme={onToggleTheme}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const sidebarWidth = sidebarCollapsed ? 64 : 218;
  const hideChrome = isEmbedRoute || isFullscreen;
  const logsInitialQuery = searchParams.get('query') || '*';

  return (
    <Box
      sx={{
        ...(isFullscreen ? { height: '100vh', overflow: 'hidden' } : { minHeight: '100vh' }),
        display: 'flex',
        bgcolor: theme.palette.surface.bgCanvas,
      }}
    >
      {!hideChrome && (
        <Box
          component="nav"
          sx={{
            width: sidebarWidth,
            flexShrink: 0,
            display: { xs: 'none', lg: 'block' },
            position: 'sticky',
            top: 0,
            height: '100vh',
          }}
        >
          <Sidebar
            activeKey={activeKey}
            collapsed={sidebarCollapsed}
            isMobileDrawer={false}
            branding={branding}
            currentUsername={currentUsername}
            isSiteAdmin={isSiteAdmin}
            canManageUsers={capabilities.canManageUsers}
            hideClusterInfra={isNamespaceScoped}
            allowedViews={allowedViews}
            onNavigate={handleNavigate}
            onToggleCollapse={setSidebarCollapsed}
          />
        </Box>
      )}

      {!hideChrome && (
        <Drawer open={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)}>
          <Sidebar
            activeKey={activeKey}
            collapsed={false}
            isMobileDrawer={true}
            branding={branding}
            currentUsername={currentUsername}
            isSiteAdmin={isSiteAdmin}
            canManageUsers={capabilities.canManageUsers}
            hideClusterInfra={isNamespaceScoped}
            allowedViews={allowedViews}
            onNavigate={handleNavigate}
            onToggleCollapse={setSidebarCollapsed}
          />
        </Drawer>
      )}

      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          ...(isFullscreen ? { overflow: 'hidden' } : {}),
        }}
      >
        {!hideChrome && (
          <AppHeader
            activeKey={activeKey}
            themeMode={themeMode}
            health={health}
            isNamespaceScoped={isNamespaceScoped}
            userWorkspaces={userWorkspaces}
            selectedWorkspaceNs={selectedWorkspaceNs}
            onSelectWorkspaceNs={setSelectedWorkspaceNs}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onToggleTheme={onToggleTheme}
            onLogout={handleLogout}
          />
        )}

        <Box
          component="main"
          sx={{
            flex: 1,
            p: isEmbedRoute || isFullscreen ? 0 : { xs: 1.5, md: 2 },
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            ...(isFullscreen ? { height: '100vh', overflow: 'hidden' } : {}),
          }}
        >
          {isNamespaceScoped && userWorkspaces.length === 0 && (
            <Alert severity="warning" sx={{ mb: 1.5, flexShrink: 0 }}>
              No Kubernetes workspace namespace is assigned to account <strong>{currentUsername}</strong> yet. Metrics and
              logs are restricted until a workspace membership is granted.
            </Alert>
          )}
          {isEmbedRoute ? (
            <EmbedDashboardRoute isFullscreen={isFullscreen} onToggleFullscreen={toggleFullscreen} />
          ) : authEnabled && loadingPermissions && !allowedViews.has(activeViewKey) ? (
            <ViewLoadingState message="Checking view permissions..." />
          ) : authEnabled && allowedViews.size === 0 ? (
            <ViewForbiddenState
              description="No sidebar views are permitted for your role. Contact your site administrator."
              onBack={handleLogout}
              backLabel="Sign Out"
            />
          ) : authEnabled && !allowedViews.has(activeViewKey) ? (
            <Navigate to={defaultAllowedPath} replace />
          ) : (
            <AppRoutes
              isFullscreen={isFullscreen}
              onToggleFullscreen={toggleFullscreen}
              workspaceScopeKey={workspaceScopeKey}
              workspaceContext={workspaceContext}
              logsInitialQuery={logsInitialQuery}
              isNamespaceScoped={isNamespaceScoped}
              workspaceIsolationEnabled={Boolean(sessionMe?.workspaceIsolationEnabled)}
              isSiteAdmin={isSiteAdmin}
              availableNamespaces={allWorkspaceNamespaces}
              loadingPermissions={loadingPermissions}
              capabilities={capabilities}
              branding={branding}
              onSaveBranding={handleSaveBranding}
              roleViewPermissions={roleViewPermissions}
              onSaveRolePermissions={handleSaveRolePermissions}
              health={health}
              config={config}
              defaultAllowedPath={defaultAllowedPath}
              onNavigate={navigate}
            />
          )}
        </Box>
      </Box>
    </Box>
  );
}
