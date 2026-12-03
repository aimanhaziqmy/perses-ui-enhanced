export interface UserWorkspaceScope {
  workspaceName: string;
  namespace: string;
  role: string;
}

export const NO_WORKSPACE_SENTINEL = '__no_workspace_assigned__';

export type ActiveNamespaceScopeMode = 'unscoped' | 'scoped' | 'no-workspace';

export interface ActiveNamespaceScopeSummary {
  mode: ActiveNamespaceScopeMode;
  isScoped: boolean;
  namespaces: string[];
  shortLabel: string;
  label: string;
  description: string;
}

let enforcedNamespaces: string[] | null = null;
const scopeListeners = new Set<() => void>();

export function subscribeEnforcedNamespaces(listener: () => void): () => void {
  scopeListeners.add(listener);
  return () => {
    scopeListeners.delete(listener);
  };
}

export function setEnforcedNamespaces(
  namespaces: string[] | null,
  options?: { notify?: boolean },
): void {
  enforcedNamespaces =
    namespaces && namespaces.length > 0 ? [...namespaces] : namespaces === null ? null : [NO_WORKSPACE_SENTINEL];
  if (options?.notify === false) return;
  for (const listener of scopeListeners) {
    listener();
  }
}

export function getEnforcedNamespaces(): string[] | null {
  return enforcedNamespaces;
}

export function getRequestedWorkspaceHeaderValue(namespaces?: string[] | null): string | null {
  const active = namespaces !== undefined ? namespaces : enforcedNamespaces;
  if (active === null) {
    return null;
  }
  const valid = Array.from(
    new Set(active.map((ns) => ns.trim()).filter((ns) => Boolean(ns) && ns !== NO_WORKSPACE_SENTINEL)),
  );
  if (valid.length === 0) {
    return null;
  }
  return valid.join(',');
}

export function describeActiveNamespaceScope(
  namespaces?: string[] | null,
  lockedNamespace?: string,
): ActiveNamespaceScopeSummary {
  const active = namespaces !== undefined ? namespaces : enforcedNamespaces;
  const trimmedLocked = lockedNamespace?.trim() || '';

  if (active === null) {
    if (trimmedLocked) {
      return {
        mode: 'scoped',
        isScoped: true,
        namespaces: [trimmedLocked],
        shortLabel: trimmedLocked,
        label: `Active Scope: ${trimmedLocked}`,
        description: `Queries are locked to namespace "${trimmedLocked}" via workspace context (with server-side Go BFF workspace enforcement when active).`,
      };
    }
    return {
      mode: 'unscoped',
      isScoped: false,
      namespaces: [],
      shortLabel: 'Cluster-wide',
      label: 'Active Scope: Cluster-wide',
      description:
        'Unscoped (cluster-wide) access. No workspace namespace filter is enforced by the UI or server-side Go BFF gateway.',
    };
  }

  const validNs = Array.from(
    new Set(active.map((ns) => ns.trim()).filter((ns) => Boolean(ns) && ns !== NO_WORKSPACE_SENTINEL)),
  );

  if (validNs.length === 0) {
    return {
      mode: 'no-workspace',
      isScoped: true,
      namespaces: [],
      shortLabel: 'No workspace',
      label: 'Active Scope: No workspace assigned',
      description:
        'No workspace is assigned to your account. Queries are blocked by both UI workspace enforcement and the server-side Go BFF gateway.',
    };
  }

  const effectiveNs = trimmedLocked && validNs.includes(trimmedLocked) ? [trimmedLocked] : validNs;

  if (effectiveNs.length === 1) {
    const ns = effectiveNs[0];
    return {
      mode: 'scoped',
      isScoped: true,
      namespaces: effectiveNs,
      shortLabel: ns,
      label: `Active Scope: ${ns}`,
      description: `Queries are locked to namespace "${ns}" by the server-side Go BFF gateway and UI workspace enforcement.`,
    };
  }

  const preview =
    effectiveNs.length <= 2 ? effectiveNs.join(', ') : `${effectiveNs[0]}, ${effectiveNs[1]} +${effectiveNs.length - 2}`;

  return {
    mode: 'scoped',
    isScoped: true,
    namespaces: effectiveNs,
    shortLabel: preview,
    label: `Active Scope: ${preview}`,
    description: `Queries are scoped to ${effectiveNs.length} namespaces (${effectiveNs.join(', ')}) by the server-side Go BFF gateway and UI workspace enforcement.`,
  };
}

export function getNamespaceScopeKey(namespaces?: string[] | null): string {
  const active = namespaces !== undefined ? namespaces : enforcedNamespaces;
  if (active === null) return '__admin__';
  if (active.length === 0) return NO_WORKSPACE_SENTINEL;
  return [...active].sort().join(',');
}

export function splitFirstUnquotedPipe(query: string): { filterPart: string; pipePart: string } {
  const trimmed = query.trim();
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '|' && !inSingle && !inDouble) {
      return {
        filterPart: trimmed.slice(0, i).trim(),
        pipePart: trimmed.slice(i).trim(),
      };
    }
  }
  return { filterPart: trimmed, pipePart: '' };
}
