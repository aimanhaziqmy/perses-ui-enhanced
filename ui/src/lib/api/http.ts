import type { GlobalVariableResource } from '@perses-dev/client';

import { getRequestedWorkspaceHeaderValue } from '@/lib/api/workspace';

export class UserFriendlyError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'UserFriendlyError';
    this.statusCode = statusCode;
    Object.setPrototypeOf(this, UserFriendlyError.prototype);
  }
}

export class FetchError extends UserFriendlyError {
  response: Response;

  constructor(response: Response) {
    super(`HTTP ${response.status} ${response.statusText || 'Request failed'}`, response.status);
    this.name = 'FetchError';
    this.response = response;
    Object.setPrototypeOf(this, FetchError.prototype);
  }
}

export function buildProxyUrl(params: { project?: string; dashboard?: string; name?: string }): string {
  const safeName = encodeURIComponent(params.name ?? '');
  if (params.project && params.dashboard) {
    return `/proxy/projects/${encodeURIComponent(params.project)}/dashboards/${encodeURIComponent(params.dashboard)}/datasources/${safeName}`;
  }
  if (params.project) {
    return `/proxy/projects/${encodeURIComponent(params.project)}/datasources/${safeName}`;
  }
  return `/proxy/globaldatasources/${safeName}`;
}

export function getResourceDisplayName(resource: {
  metadata: { name: string };
  spec?: { display?: { name?: string } };
}): string {
  return resource.spec?.display?.name || resource.metadata.name;
}

export class UnauthorizedError extends UserFriendlyError {
  constructor(message = 'Authentication required') {
    super(message, 401);
    this.name = 'UnauthorizedError';
    Object.setPrototypeOf(this, UnauthorizedError.prototype);
  }
}

export class ForbiddenError extends UserFriendlyError {
  constructor(message = 'Permission denied (403 Forbidden)') {
    super(message, 403);
    this.name = 'ForbiddenError';
    Object.setPrototypeOf(this, ForbiddenError.prototype);
  }
}

const nativeFetch = globalThis.fetch.bind(globalThis);
let refreshInFlight: Promise<boolean> | null = null;
let scopedProxyInterceptorCount = 0;
let previousGlobalFetch: typeof globalThis.fetch | null = null;
let activePublicShareToken: string | null = null;
const sessionExpiredListeners = new Set<() => void>();

export function subscribeSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

function notifySessionExpired(): void {
  for (const listener of sessionExpiredListeners) {
    listener();
  }
}

export function setActivePublicShareToken(token: string | null): void {
  const trimmed = token?.trim() ?? '';
  activePublicShareToken = trimmed || null;
}

export function getActivePublicShareToken(): string | null {
  return activePublicShareToken;
}

/**
 * Scopes globalThis.fetch interception to the lifetime of <PersesRuntimeBoundary>
 * so Module Federation remote plugins inherit auth refresh, share-token, and
 * workspace headers without polluting global startup on non-Perses routes.
 */
export function acquireScopedProxyFetchInterceptor(): () => void {
  if (typeof globalThis.fetch !== 'function') {
    return () => {};
  }
  if (scopedProxyInterceptorCount === 0) {
    previousGlobalFetch = globalThis.fetch;
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => persesFetchFn(input, init);
  }
  scopedProxyInterceptorCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    scopedProxyInterceptorCount = Math.max(0, scopedProxyInterceptorCount - 1);
    if (scopedProxyInterceptorCount === 0 && previousGlobalFetch) {
      globalThis.fetch = previousGlobalFetch;
      previousGlobalFetch = null;
    }
  };
}

export async function refreshAuthSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = nativeFetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export async function persesFetchFn(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const urlStr =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

  const isProxyRequest = urlStr.startsWith('/proxy/') || urlStr.includes('/proxy/');
  const isApiRequest = urlStr.startsWith('/api/v1/') || urlStr.includes('/api/v1/');
  const requestedNsHeader = !activePublicShareToken && isProxyRequest ? getRequestedWorkspaceHeaderValue() : null;
  const attachShareToken = Boolean(activePublicShareToken && (isApiRequest || isProxyRequest));

  let finalInput = input;
  let finalInit = init;
  if (attachShareToken || requestedNsHeader) {
    const mergedHeaders = new Headers(
      finalInit?.headers ?? (finalInput instanceof Request ? finalInput.headers : undefined),
    );
    if (attachShareToken && activePublicShareToken && !mergedHeaders.has('X-Perses-Share-Token')) {
      mergedHeaders.set('X-Perses-Share-Token', activePublicShareToken);
    }
    if (requestedNsHeader && !mergedHeaders.has('X-Perses-Workspace-Namespace')) {
      mergedHeaders.set('X-Perses-Workspace-Namespace', requestedNsHeader);
    }
    if (finalInput instanceof Request) {
      finalInput = new Request(finalInput, { headers: mergedHeaders });
    } else {
      finalInit = { ...finalInit, headers: mergedHeaders };
    }
  }

  const retryRequest = finalInput instanceof Request ? finalInput.clone() : null;
  const res = await nativeFetch(finalInput, finalInit);
  const isPublicOrAuthEndpoint =
    urlStr.includes('/api/auth/') ||
    urlStr.includes('/api/public/') ||
    urlStr === '/api/me' ||
    urlStr.startsWith('/api/me?') ||
    urlStr.endsWith('/api/me') ||
    urlStr.includes('/api/me?');
  if (res.status === 401 && !activePublicShareToken && !isPublicOrAuthEndpoint) {
    const refreshed = await refreshAuthSession();
    if (refreshed) {
      return nativeFetch(retryRequest ?? finalInput, finalInit);
    }
    notifySessionExpired();
  }
  return res;
}

export async function throwForBadResponse(res: Response, url: string): Promise<never> {
  if (res.status === 401) {
    if (activePublicShareToken || url.includes('/api/public/shares/resolve')) {
      throw new UnauthorizedError('This public share link has expired, been revoked, or is invalid.');
    }
    throw new UnauthorizedError('Perses session expired or unauthenticated');
  }
  const body = await res.text();
  if (res.status === 403) {
    throw new ForbiddenError(`Permission denied (403): ${body || 'Your role lacks permission for this action.'}`);
  }
  if (body) {
    throw new UserFriendlyError(`HTTP ${res.status} from ${url}: ${body}`, res.status);
  }
  throw new FetchError(res);
}

export async function apiGetJson<T>(url: string, options?: { signal?: AbortSignal }): Promise<T> {
  const res = await persesFetchFn(url, {
    method: 'GET',
    credentials: 'include',
    signal: options?.signal,
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    await throwForBadResponse(res, url);
  }
  return (await res.json()) as T;
}

export async function apiSendJson<T>(url: string, method: 'POST' | 'PUT', payload: unknown): Promise<T> {
  const res = await persesFetchFn(url, {
    method,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    await throwForBadResponse(res, url);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export async function apiDelete(url: string): Promise<void> {
  const res = await persesFetchFn(url, {
    method: 'DELETE',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    await throwForBadResponse(res, url);
  }
}

export interface DatasourceTargetRef {
  scope: 'global' | 'project';
  project?: string;
  name: string;
}

export function toProxyBasePath(target: DatasourceTargetRef | string): string {
  if (typeof target === 'string') {
    return buildProxyUrl({ name: target });
  }
  return buildProxyUrl({
    project: target.scope === 'project' ? target.project : undefined,
    name: target.name,
  });
}

export async function fetchGlobalJsonConfig<T>(
  varName: string,
  storageKey: string,
  normalize: (raw: unknown) => T,
  fallback: T,
  options?: { allowUnauthorizedFallback?: boolean },
): Promise<T> {
  let localVal = fallback;
  try {
    const rawLocal = window.localStorage.getItem(storageKey);
    if (rawLocal) {
      localVal = normalize(JSON.parse(rawLocal));
    }
  } catch {
    localVal = fallback;
  }

  const endpoint = `/api/v1/globalvariables/${encodeURIComponent(varName)}`;
  const res = await persesFetchFn(endpoint, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) {
    return localVal;
  }
  if (res.status === 401 && options?.allowUnauthorizedFallback) {
    return localVal;
  }
  if (!res.ok) {
    await throwForBadResponse(res, endpoint);
  }
  const payload = (await res.json()) as GlobalVariableResource;
  const rawValue = payload?.spec?.kind === 'TextVariable' ? payload.spec.spec?.value : undefined;
  if (!rawValue) return localVal;
  const normalized = normalize(JSON.parse(rawValue));
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota errors
  }
  return normalized;
}

export async function saveGlobalJsonConfig<T>(
  varName: string,
  storageKey: string,
  value: T,
  displayName: string,
  description: string,
): Promise<T> {
  const resource: GlobalVariableResource = {
    kind: 'GlobalVariable',
    metadata: { name: varName },
    spec: {
      kind: 'TextVariable',
      spec: {
        name: varName,
        value: JSON.stringify(value),
        constant: true,
        display: {
          name: displayName,
          description,
          hidden: true,
        },
      },
    },
  };

  const putRes = await persesFetchFn(`/api/v1/globalvariables/${encodeURIComponent(varName)}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(resource),
  });

  if (putRes.status === 404) {
    const postRes = await persesFetchFn('/api/v1/globalvariables', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(resource),
    });
    if (!postRes.ok) {
      await throwForBadResponse(postRes, '/api/v1/globalvariables');
    }
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      // Ignore storage quota errors
    }
    return value;
  }

  if (!putRes.ok) {
    await throwForBadResponse(putRes, `/api/v1/globalvariables/${varName}`);
  }

  try {
    window.localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }

  return value;
}
