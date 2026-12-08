import { apiDelete, apiGetJson, apiSendJson, persesFetchFn, throwForBadResponse } from '@/lib/api/http';

export interface PublicShareEntry {
  id: string;
  project: string;
  dashboard: string;
  panel?: string;
  label?: string;
  allowedNamespaces: string[];
  allowedDatasources?: string[];
  createdBy: string;
  createdAt: string;
  expiresAt?: string;
}

export interface PublicSharesConfig {
  shares: PublicShareEntry[];
}

export interface CreatePublicShareInput {
  project: string;
  dashboard: string;
  panel?: string;
  label?: string;
  allowedNamespaces: string[];
  allowedDatasources?: string[];
  expiresAt?: string;
}

export interface CreatePublicShareResponse {
  share: PublicShareEntry;
  token: string;
}

const EMPTY_PUBLIC_SHARES: PublicSharesConfig = { shares: [] };

export function isPublicShareFeatureEnabled(): boolean {
  return true;
}

export function normalizePublicShareEntry(raw: unknown): PublicShareEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<PublicShareEntry>;
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  const project = typeof item.project === 'string' ? item.project.trim() : '';
  const dashboard = typeof item.dashboard === 'string' ? item.dashboard.trim() : '';
  if (!id || !project || !dashboard) return null;

  const panel = typeof item.panel === 'string' && item.panel.trim() ? item.panel.trim() : undefined;
  const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim() : undefined;
  const expiresAt = typeof item.expiresAt === 'string' && item.expiresAt.trim() ? item.expiresAt.trim() : undefined;
  const rawNs = Array.isArray(item.allowedNamespaces) ? item.allowedNamespaces : [];
  const allowedNamespaces = Array.from(
    new Set(rawNs.map((ns) => (typeof ns === 'string' ? ns.trim() : '')).filter(Boolean)),
  );
  const rawDs = Array.isArray(item.allowedDatasources) ? item.allowedDatasources : [];
  const allowedDatasources = Array.from(
    new Set(rawDs.map((ds) => (typeof ds === 'string' ? ds.trim() : '')).filter(Boolean)),
  );

  return {
    id,
    project,
    dashboard,
    ...(panel ? { panel } : {}),
    ...(label ? { label } : {}),
    allowedNamespaces,
    ...(allowedDatasources.length > 0 ? { allowedDatasources } : {}),
    createdBy: typeof item.createdBy === 'string' ? item.createdBy : '',
    createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
    ...(expiresAt ? { expiresAt } : {}),
  };
}

export function normalizePublicSharesConfig(raw: unknown): PublicSharesConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Partial<PublicSharesConfig>) : null;
  const list = Array.isArray(obj?.shares) ? obj.shares : [];
  const seen = new Set<string>();
  const shares: PublicShareEntry[] = [];

  for (const item of list) {
    const entry = normalizePublicShareEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    shares.push(entry);
  }

  return { shares };
}

export async function fetchPublicShares(): Promise<PublicSharesConfig> {
  if (!isPublicShareFeatureEnabled()) {
    return EMPTY_PUBLIC_SHARES;
  }
  const raw = await apiGetJson<{ shares?: unknown[] }>('/api/shares');
  return normalizePublicSharesConfig(raw);
}

function normalizeStringList(values?: string[]): string[] {
  if (!Array.isArray(values)) return [];
  return Array.from(new Set(values.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean)));
}

export async function createPublicShare(input: CreatePublicShareInput): Promise<CreatePublicShareResponse> {
  const label = input.label?.trim() || undefined;
  const panel = input.panel?.trim() || undefined;
  const expiresAt = input.expiresAt?.trim() || undefined;
  const allowedNamespaces = normalizeStringList(input.allowedNamespaces);
  const allowedDatasources = normalizeStringList(input.allowedDatasources);
  const payload: CreatePublicShareInput = {
    project: input.project.trim(),
    dashboard: input.dashboard.trim(),
    ...(panel ? { panel } : {}),
    ...(label ? { label } : {}),
    allowedNamespaces,
    ...(allowedDatasources.length > 0 ? { allowedDatasources } : {}),
    ...(expiresAt ? { expiresAt } : {}),
  };

  const res = await apiSendJson<CreatePublicShareResponse>('/api/shares', 'POST', payload);
  const normalized = normalizePublicShareEntry(res?.share);
  if (!normalized || typeof res?.token !== 'string' || !res.token.trim()) {
    throw new Error('Invalid create share response from BFF');
  }
  return {
    share: normalized,
    token: res.token.trim(),
  };
}

export async function rotatePublicShare(id: string): Promise<CreatePublicShareResponse> {
  const res = await apiSendJson<CreatePublicShareResponse>(
    `/api/shares/${encodeURIComponent(id)}/rotate`,
    'POST',
    {},
  );
  const normalized = normalizePublicShareEntry(res?.share);
  if (!normalized || typeof res?.token !== 'string' || !res.token.trim()) {
    throw new Error('Invalid rotate share response from BFF');
  }
  return {
    share: normalized,
    token: res.token.trim(),
  };
}

export async function deletePublicShare(id: string): Promise<void> {
  await apiDelete(`/api/shares/${encodeURIComponent(id)}`);
}

export async function resolvePublicShare(token: string): Promise<PublicShareEntry> {
  const endpoint = '/api/public/shares/resolve';
  const res = await persesFetchFn(endpoint, {
    method: 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'X-Perses-Share-Token': token.trim(),
    },
  });
  if (!res.ok) {
    await throwForBadResponse(res, endpoint);
  }
  const raw = (await res.json()) as unknown;
  const entry = normalizePublicShareEntry(raw);
  if (!entry) {
    throw new Error('Invalid public share resolve response from BFF');
  }
  return entry;
}

export function findShareForTarget(
  config: PublicSharesConfig,
  project: string,
  dashboard: string,
  panel?: string,
): PublicShareEntry | undefined {
  const targetPanel = panel?.trim() || undefined;
  return config.shares.find(
    (s) => s.project === project && s.dashboard === dashboard && (s.panel || undefined) === targetPanel,
  );
}
