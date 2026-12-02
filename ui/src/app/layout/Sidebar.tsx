import {
  Avatar,
  Box,
  Collapse,
  Divider,
  IconButton,
  MenuItem,
  MenuList,
  Popover,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ChevronDown from 'mdi-material-ui/ChevronDown';
import ChevronRight from 'mdi-material-ui/ChevronRight';
import React, { useEffect, useMemo, useState } from 'react';

import type { SiteBrandingConfig } from '@/lib/api/branding';
import type { AppViewKey } from '@/lib/api/viewPermissions';
import {
  NAV_MANIFEST,
  type NavItemDef,
  type NavKey,
  type NavSectionDef,
  type NavSectionId,
} from './nav';
import {
  NavAlertsIcon,
  NavExplorerIcon,
  NavInfraIcon,
  NavIntegrationsIcon,
  NavOrgIcon,
  NavSystemIcon,
  PersesLogoMark,
  SidebarCollapseIcon,
} from '@/components/ui/BrandIcons';

export type { NavKey };

export interface NavSection extends NavSectionDef {
  icon: React.ReactNode;
}

const SECTION_ICONS: Record<NavSectionId, React.ReactNode> = {
  explorer: <NavExplorerIcon sx={{ fontSize: 18 }} />,
  alerts: <NavAlertsIcon sx={{ fontSize: 18 }} />,
  infrastructure: <NavInfraIcon sx={{ fontSize: 18 }} />,
  integrations: <NavIntegrationsIcon sx={{ fontSize: 18 }} />,
  organization: <NavOrgIcon sx={{ fontSize: 18 }} />,
  system: <NavSystemIcon sx={{ fontSize: 18 }} />,
};

export const NAV_SECTIONS: NavSection[] = NAV_MANIFEST.map((section) => ({
  ...section,
  icon: SECTION_ICONS[section.id],
}));

export interface SidebarProps {
  activeKey: NavKey;
  collapsed: boolean;
  isMobileDrawer: boolean;
  branding: SiteBrandingConfig;
  currentUsername: string;
  isSiteAdmin: boolean;
  canManageUsers?: boolean;
  hideClusterInfra?: boolean;
  allowedViews?: Set<AppViewKey>;
  onNavigate: (path: string) => void;
  onToggleCollapse: (collapsed: boolean) => void;
}

export const Sidebar = React.memo(function Sidebar({
  activeKey,
  collapsed: desktopCollapsed,
  isMobileDrawer,
  branding,
  currentUsername,
  isSiteAdmin,
  canManageUsers = false,
  hideClusterInfra = false,
  allowedViews,
  onNavigate,
  onToggleCollapse,
}: SidebarProps) {
  const theme = useTheme();
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    explorer: true,
    alerts: true,
    infrastructure: true,
    integrations: true,
    organization: true,
    system: true,
  });
  const [flyoutAnchor, setFlyoutAnchor] = useState<{
    sectionId: NavSectionId;
    anchorEl: HTMLElement;
  } | null>(null);

  const collapsed = isMobileDrawer ? false : desktopCollapsed;

  useEffect(() => {
    if (!collapsed) {
      setFlyoutAnchor(null);
    }
  }, [collapsed]);

  const visibleSections = useMemo(
    () =>
      NAV_SECTIONS.map((section) => {
        if (section.id === 'organization' && !canManageUsers) return null;
        if (hideClusterInfra && (section.id === 'infrastructure' || section.id === 'integrations')) return null;
        const visibleItems = section.items.filter((item) => {
          if (item.viewKey === 'settings' && !isSiteAdmin) return false;
          if (allowedViews && !allowedViews.has(item.viewKey)) return false;
          return true;
        });
        if (visibleItems.length === 0) return null;
        return { section, visibleItems };
      }).filter((entry): entry is { section: NavSection; visibleItems: NavItemDef[] } => entry !== null),
    [allowedViews, canManageUsers, hideClusterInfra, isSiteAdmin],
  );

  const activeFlyoutSection = useMemo(
    () =>
      flyoutAnchor
        ? visibleSections.find((entry) => entry.section.id === flyoutAnchor.sectionId) ?? null
        : null,
    [flyoutAnchor, visibleSections],
  );

  return (
    <Box
      sx={{
        width: collapsed ? 64 : 218,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: theme.palette.surface.bgSidebar,
        borderRight: `1px solid ${theme.palette.surface.borderSubtle}`,
        transition: 'width 0.18s ease',
      }}
    >
      <Box
        sx={{
          px: collapsed ? 1.25 : 1.75,
          height: 52,
          display: 'flex',
          alignItems: 'center',
          justifyContent: collapsed ? 'center' : 'space-between',
          borderBottom: `1px solid ${theme.palette.surface.borderSubtle}`,
        }}
      >
        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          onClick={() => onNavigate('/dashboards')}
          sx={{ cursor: 'pointer', minWidth: 0 }}
        >
          <PersesLogoMark size={26} logoUrl={branding.logoUrl} logoText={branding.logoText} />
          {!collapsed && (
            <Typography variant="subtitle1" fontWeight={800} letterSpacing="-0.02em" noWrap>
              {branding.appName}
            </Typography>
          )}
        </Stack>

        {!isMobileDrawer && !collapsed && (
          <Tooltip title="Collapse navigation">
            <IconButton size="small" onClick={() => onToggleCollapse(true)} sx={{ color: 'text.secondary' }}>
              <SidebarCollapseIcon collapsed={false} />
            </IconButton>
          </Tooltip>
        )}
      </Box>

      {!isMobileDrawer && collapsed && (
        <Stack
          alignItems="center"
          sx={{ py: 0.75, borderBottom: `1px solid ${theme.palette.surface.borderSubtle}` }}
        >
          <Tooltip title="Expand navigation" placement="right">
            <IconButton size="small" onClick={() => onToggleCollapse(false)} sx={{ color: 'text.secondary' }}>
              <SidebarCollapseIcon collapsed={true} />
            </IconButton>
          </Tooltip>
        </Stack>
      )}

      <Box sx={{ flex: 1, overflowY: 'auto', px: 1, py: 1.25 }}>
        {visibleSections.map(({ section, visibleItems }) => {
          const isOpen = openSections[section.id] ?? true;
          const sectionHasActive = visibleItems.some((item) => item.key === activeKey);
          const isFlyoutOpen = collapsed && flyoutAnchor?.sectionId === section.id;

          const sectionTrigger = (
            <Box
              component="button"
              type="button"
              aria-label={section.label}
              aria-haspopup={collapsed ? 'menu' : undefined}
              aria-expanded={collapsed ? isFlyoutOpen : isOpen}
              onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
                if (collapsed) {
                  const currentTarget = event.currentTarget;
                  setFlyoutAnchor((prev) =>
                    prev?.sectionId === section.id
                      ? null
                      : { sectionId: section.id, anchorEl: currentTarget },
                  );
                  return;
                }
                setOpenSections((prev) => ({ ...prev, [section.id]: !isOpen }));
              }}
              sx={{
                width: '100%',
                border: 'none',
                font: 'inherit',
                px: 1,
                py: 0.75,
                borderRadius: 1.25,
                display: 'flex',
                alignItems: 'center',
                justifyContent: collapsed ? 'center' : 'space-between',
                cursor: 'pointer',
                bgcolor: collapsed && sectionHasActive ? theme.palette.surface.bgActiveNav : 'transparent',
                color: collapsed && sectionHasActive ? 'primary.main' : 'text.secondary',
                '&:hover': {
                  bgcolor:
                    collapsed && sectionHasActive
                      ? theme.palette.surface.bgActiveNav
                      : theme.palette.surface.bgHover,
                  color: collapsed && sectionHasActive ? 'primary.main' : 'text.primary',
                },
              }}
            >
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
                {section.icon}
                {!collapsed && (
                  <Typography variant="caption" fontSize={12.5} fontWeight={600} noWrap>
                    {section.label}
                  </Typography>
                )}
              </Stack>
              {!collapsed && (
                <Box component="span" sx={{ display: 'inline-flex', color: 'text.secondary' }}>
                  {isOpen ? <ChevronDown sx={{ fontSize: 16 }} /> : <ChevronRight sx={{ fontSize: 16 }} />}
                </Box>
              )}
            </Box>
          );

          return (
            <Box key={section.id} sx={{ mb: 0.75 }}>
              {collapsed ? (
                <Tooltip title={section.label} placement="right" disableInteractive>
                  {sectionTrigger}
                </Tooltip>
              ) : (
                sectionTrigger
              )}

              {!collapsed && (
                <Collapse in={isOpen}>
                  <Stack spacing={0.25} sx={{ mt: 0.25 }}>
                    {visibleItems.map((item) => {
                      const selected = activeKey === item.key;
                      return (
                        <Box
                          key={item.key}
                          aria-current={selected ? 'page' : undefined}
                          onClick={() => onNavigate(item.path)}
                          sx={{
                            pl: 4,
                            pr: 1.25,
                            py: 0.7,
                            borderRadius: 1.25,
                            cursor: 'pointer',
                            position: 'relative',
                            fontSize: 13,
                            fontWeight: selected ? 600 : 400,
                            bgcolor: selected ? theme.palette.surface.bgActiveNav : 'transparent',
                            color: selected ? 'primary.main' : 'text.secondary',
                            '&:hover': {
                              bgcolor: selected
                                ? theme.palette.surface.bgActiveNav
                                : theme.palette.surface.bgHover,
                            },
                            '&::before': selected
                              ? {
                                  content: '""',
                                  position: 'absolute',
                                  left: 12,
                                  top: 7,
                                  bottom: 7,
                                  width: 2.5,
                                  borderRadius: 2,
                                  bgcolor: 'primary.main',
                                }
                              : undefined,
                          }}
                        >
                          {item.label}
                        </Box>
                      );
                    })}
                  </Stack>
                </Collapse>
              )}
            </Box>
          );
        })}
      </Box>

      <Popover
        open={Boolean(collapsed && activeFlyoutSection && flyoutAnchor)}
        anchorEl={flyoutAnchor?.anchorEl ?? null}
        onClose={() => setFlyoutAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{
          paper: {
            sx: {
              ml: 1,
              minWidth: 216,
              p: 0.75,
              bgcolor: theme.palette.surface.bgSurface,
              border: `1px solid ${theme.palette.surface.borderSubtle}`,
              borderRadius: 1.5,
              boxShadow:
                theme.palette.mode === 'light'
                  ? '0 10px 25px -5px rgba(15, 23, 42, 0.14)'
                  : '0 12px 28px -4px rgba(0, 0, 0, 0.55)',
            },
          },
        }}
      >
        {activeFlyoutSection && (
          <Box>
            <Typography
              variant="caption"
              fontWeight={700}
              color="text.secondary"
              sx={{ px: 1.25, py: 0.5, display: 'block', fontSize: 11, letterSpacing: '0.02em' }}
            >
              {activeFlyoutSection.section.label}
            </Typography>
            <Divider sx={{ my: 0.5 }} />
            <MenuList
              dense
              disablePadding
              autoFocusItem={Boolean(activeFlyoutSection)}
              aria-label={activeFlyoutSection.section.label}
            >
              {activeFlyoutSection.visibleItems.map((item) => {
                const selected = activeKey === item.key;
                return (
                  <MenuItem
                    key={item.key}
                    selected={selected}
                    aria-current={selected ? 'page' : undefined}
                    onClick={() => {
                      setFlyoutAnchor(null);
                      onNavigate(item.path);
                    }}
                    sx={{
                      pl: 2.25,
                      pr: 1.5,
                      py: 0.75,
                      borderRadius: 1,
                      position: 'relative',
                      fontSize: 13,
                      fontWeight: selected ? 600 : 400,
                      color: selected ? 'primary.main' : 'text.primary',
                      '&.Mui-selected': {
                        bgcolor: theme.palette.surface.bgActiveNav,
                        '&:hover': {
                          bgcolor: theme.palette.surface.bgActiveNav,
                        },
                      },
                      '&:hover': {
                        bgcolor: selected ? theme.palette.surface.bgActiveNav : theme.palette.surface.bgHover,
                      },
                      '&::before': selected
                        ? {
                            content: '""',
                            position: 'absolute',
                            left: 6,
                            top: 7,
                            bottom: 7,
                            width: 2.5,
                            borderRadius: 2,
                            bgcolor: 'primary.main',
                          }
                        : undefined,
                    }}
                  >
                    {item.label}
                  </MenuItem>
                );
              })}
            </MenuList>
          </Box>
        )}
      </Popover>

      <Divider />

      <Box
        sx={{
          p: collapsed ? 1 : 1.5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: collapsed ? 'center' : 'flex-start',
          gap: 1,
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
          <Avatar
            sx={{
              width: 28,
              height: 28,
              fontSize: 13,
              fontWeight: 700,
              bgcolor: 'primary.main',
              color: 'primary.contrastText',
            }}
          >
            {(currentUsername.trim()[0] || '?').toUpperCase()}
          </Avatar>
          {!collapsed && (
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="caption" fontWeight={700} display="block" noWrap>
                {currentUsername}
              </Typography>
              <Typography variant="caption" fontSize={10.5} color="text.secondary" display="block" noWrap>
                {branding.orgName}
              </Typography>
            </Box>
          )}
        </Stack>
      </Box>
    </Box>
  );
});
