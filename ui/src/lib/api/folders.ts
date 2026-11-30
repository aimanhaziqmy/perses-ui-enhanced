import type { DashboardResource, FolderItem, FolderResource } from '@perses-dev/client';

import { apiDelete, apiGetJson, apiSendJson } from '@/lib/api/http';

export function fetchFolders(project: string): Promise<FolderResource[]> {
  return apiGetJson<FolderResource[]>(`/api/v1/projects/${encodeURIComponent(project)}/folders`);
}

export function createFolder(project: string, folder: FolderResource): Promise<FolderResource> {
  return apiSendJson<FolderResource>(
    `/api/v1/projects/${encodeURIComponent(project)}/folders`,
    'POST',
    folder,
  );
}

export function updateFolder(project: string, folder: FolderResource): Promise<FolderResource> {
  return apiSendJson<FolderResource>(
    `/api/v1/projects/${encodeURIComponent(project)}/folders/${encodeURIComponent(folder.metadata.name)}`,
    'PUT',
    folder,
  );
}

export function deleteFolder(project: string, name: string): Promise<void> {
  return apiDelete(
    `/api/v1/projects/${encodeURIComponent(project)}/folders/${encodeURIComponent(name)}`,
  );
}

export function collectFolderDashboardNames(items: FolderItem[] | undefined): string[] {
  if (!items || items.length === 0) return [];
  const names: string[] = [];
  for (const item of items) {
    if (item.kind === 'Dashboard') {
      names.push(item.name);
    } else if (item.kind === 'Folder' && item.items) {
      names.push(...collectFolderDashboardNames(item.items));
    }
  }
  return names;
}

export function addDashboardToFolderItems(items: FolderItem[] | undefined, dashboardName: string): FolderItem[] {
  const existing = items ?? [];
  if (existing.some((i) => i.kind === 'Dashboard' && i.name === dashboardName)) {
    return existing;
  }
  return [...existing, { kind: 'Dashboard', name: dashboardName }];
}

export function removeDashboardFromFolderItems(
  items: FolderItem[] | undefined,
  dashboardName: string,
): FolderItem[] {
  if (!items) return [];
  return items
    .filter((i) => !(i.kind === 'Dashboard' && i.name === dashboardName))
    .map((i) =>
      i.kind === 'Folder' && i.items
        ? { ...i, items: removeDashboardFromFolderItems(i.items, dashboardName) }
        : i,
    );
}

export interface FolderDashboardGroup {
  folder: FolderResource;
  dashboards: DashboardResource[];
}

export function groupProjectDashboardsByFolder(
  dashboards: DashboardResource[],
  folders: FolderResource[],
): {
  folderGroups: FolderDashboardGroup[];
  unfoldered: DashboardResource[];
} {
  const byName = new Map<string, DashboardResource>();
  for (const d of dashboards) {
    byName.set(d.metadata.name, d);
  }

  const assigned = new Set<string>();
  const folderGroups: FolderDashboardGroup[] = folders.map((folder) => {
    const memberNames = collectFolderDashboardNames(folder.spec?.items);
    const memberDashboards: DashboardResource[] = [];
    for (const name of memberNames) {
      const dash = byName.get(name);
      if (dash && !assigned.has(name)) {
        assigned.add(name);
        memberDashboards.push(dash);
      }
    }
    return { folder, dashboards: memberDashboards };
  });

  const unfoldered = dashboards.filter((d) => !assigned.has(d.metadata.name));
  return { folderGroups, unfoldered };
}
