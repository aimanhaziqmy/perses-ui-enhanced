import type { AppViewKey } from '@/lib/api/viewPermissions';

export type NavKey = AppViewKey | 'alerts-backend' | 'secrets' | 'variables';

export type NavSectionId =
  | 'explorer'
  | 'alerts'
  | 'infrastructure'
  | 'integrations'
  | 'organization'
  | 'system';

export interface NavItemDef {
  key: NavKey;
  viewKey: AppViewKey;
  label: string;
  path: string;
}

export interface NavSectionDef {
  id: NavSectionId;
  label: string;
  items: NavItemDef[];
}

export const NAV_MANIFEST: NavSectionDef[] = [
  {
    id: 'explorer',
    label: 'Explorer',
    items: [
      { key: 'metrics', viewKey: 'metrics', label: 'Metrics Explorer', path: '/explore/metrics' },
      { key: 'logs', viewKey: 'logs', label: 'Logs Explorer', path: '/explore/logs' },
      { key: 'traces', viewKey: 'traces', label: 'Traces Explorer', path: '/explore/traces' },
      { key: 'dashboards', viewKey: 'dashboards', label: 'Dashboards', path: '/dashboards' },
    ],
  },
  {
    id: 'alerts',
    label: 'Alerts & Notifications',
    items: [
      { key: 'alerts', viewKey: 'alerts', label: 'Alert Rules', path: '/alerts' },
      { key: 'alerts-backend', viewKey: 'alerts', label: 'Backend Rules & Alerts', path: '/alerts/backend' },
      { key: 'events', viewKey: 'events', label: 'Cluster Events', path: '/events' },
    ],
  },
  {
    id: 'infrastructure',
    label: 'Infrastructure',
    items: [{ key: 'hosts', viewKey: 'hosts', label: 'Hosts', path: '/hosts' }],
  },
  {
    id: 'integrations',
    label: 'Integrations',
    items: [
      { key: 'datasources', viewKey: 'datasources', label: 'Data Sources', path: '/datasources' },
      { key: 'secrets', viewKey: 'datasources', label: 'Secrets', path: '/secrets' },
      { key: 'variables', viewKey: 'datasources', label: 'Variables', path: '/variables' },
    ],
  },
  {
    id: 'organization',
    label: 'Organization',
    items: [
      { key: 'users', viewKey: 'users', label: 'Users', path: '/users' },
      { key: 'roles', viewKey: 'roles', label: 'Roles & Permissions', path: '/roles' },
    ],
  },
  {
    id: 'system',
    label: 'System',
    items: [
      { key: 'settings', viewKey: 'settings', label: 'Site Settings', path: '/settings' },
      { key: 'about', viewKey: 'about', label: 'About', path: '/about' },
    ],
  },
];

export const ROUTE_TITLES: Record<NavKey, string> = NAV_MANIFEST.flatMap((section) => section.items).reduce(
  (acc, item) => {
    acc[item.key] = item.label;
    return acc;
  },
  {} as Record<NavKey, string>,
);

export function navKeyFromPath(pathname: string): NavKey {
  if (pathname.startsWith('/explore/logs')) return 'logs';
  if (pathname.startsWith('/explore/traces')) return 'traces';
  if (pathname.startsWith('/explore')) return 'metrics';
  if (pathname.startsWith('/alerts/backend')) return 'alerts-backend';
  if (pathname.startsWith('/alerts')) return 'alerts';
  if (pathname.startsWith('/events')) return 'events';
  if (pathname.startsWith('/hosts')) return 'hosts';
  if (pathname.startsWith('/datasources')) return 'datasources';
  if (pathname.startsWith('/secrets')) return 'secrets';
  if (pathname.startsWith('/variables')) return 'variables';
  if (pathname.startsWith('/users')) return 'users';
  if (pathname.startsWith('/roles')) return 'roles';
  if (pathname.startsWith('/settings')) return 'settings';
  if (pathname.startsWith('/about')) return 'about';
  return 'dashboards';
}

export function viewKeyFromNavKey(key: NavKey): AppViewKey {
  if (key === 'alerts-backend') return 'alerts';
  if (key === 'secrets' || key === 'variables') return 'datasources';
  return key;
}
