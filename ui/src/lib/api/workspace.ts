export interface WorkspaceMember {
  name?: string;
  role?: string;
  serviceAccount?: boolean;
  subject?: string;
}

export interface RawK8sWorkspaceItem {
  metadata?: {
    name?: string;
    labels?: Record<string, string>;
  };
  spec?: {
    namespace?: string;
    members?: WorkspaceMember[];
  };
  status?: {
    namespaceRef?: { name?: string };
  };
}

export interface WorkspaceMapPayload {
  enabled: boolean;
  data?: {
    items?: RawK8sWorkspaceItem[];
  };
}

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
        description: `Queries are locked to namespace "${trimmedLocked}" via workspace context (with server-side Nginx njs + UI workspace enforcement when active).`,
      };
    }
    return {
      mode: 'unscoped',
      isScoped: false,
      namespaces: [],
      shortLabel: 'Cluster-wide',
      label: 'Active Scope: Cluster-wide',
      description:
        'Unscoped (cluster-wide) access. No workspace namespace filter is enforced by the UI or server-side Nginx njs proxy.',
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
        'No workspace is assigned to your account. Queries are blocked by both UI workspace enforcement and server-side Nginx njs.',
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
      description: `Queries are locked to namespace "${ns}" by server-side Nginx njs and UI workspace enforcement.`,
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
    description: `Queries are scoped to ${effectiveNs.length} namespaces (${effectiveNs.join(', ')}) by server-side Nginx njs and UI workspace enforcement.`,
  };
}

export function getNamespaceScopeKey(namespaces?: string[] | null): string {
  const active = namespaces !== undefined ? namespaces : enforcedNamespaces;
  if (active === null) return '__admin__';
  if (active.length === 0) return NO_WORKSPACE_SENTINEL;
  return [...active].sort().join(',');
}

function normalizeIdentity(val: string | undefined): string {
  return (val ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isIdenticalTokenNameMatch(memberName: string | undefined, rawUserLower: string): boolean {
  if (!rawUserLower || !memberName) return false;
  const tokens = memberName.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((t) => t === rawUserLower);
}

export function resolveUserWorkspaces(
  payload: WorkspaceMapPayload | undefined,
  username: string,
  sub: string | string[] = '',
): UserWorkspaceScope[] {
  if (!payload?.enabled) return [];
  const items = payload.data?.items ?? [];
  const normUser = normalizeIdentity(username);
  const rawUserLower = (username ?? '').trim().toLowerCase();
  const subList = Array.isArray(sub) ? sub : sub ? [sub] : [];
  const subLowers = Array.from(new Set(subList.map((s) => (s ?? '').trim().toLowerCase()).filter(Boolean)));
  const normCandidates = Array.from(
    new Set([normUser, ...subList.map((s) => normalizeIdentity(s))].filter(Boolean)),
  );

  if (!normUser && subLowers.length === 0) return [];

  const matched: UserWorkspaceScope[] = [];
  const seenNs = new Set<string>();

  for (const item of items) {
    const wsName = item.metadata?.name?.trim() || '';
    const labels = item.metadata?.labels ?? {};
    const nsLabel = Object.entries(labels).find(([k]) => k.endsWith('/namespace'))?.[1]?.trim();
    const ns =
      item.spec?.namespace?.trim() ||
      item.status?.namespaceRef?.name?.trim() ||
      nsLabel ||
      wsName;
    if (!ns) continue;

    const members = item.spec?.members ?? [];

    const hasLabelMatch = Object.entries(labels).some(([k, v]) => {
      if (v !== 'true') return false;
      const lowerK = k.toLowerCase();
      return (
        subLowers.some((s) => lowerK.endsWith(`/${s}`)) ||
        (Boolean(rawUserLower) && lowerK.endsWith(`/${rawUserLower}`))
      );
    });

    const memberMatch = members.find((m) => {
      if (m.serviceAccount) return false;
      const mSub = (m.subject ?? '').trim().toLowerCase();
      const mNameLower = (m.name ?? '').trim().toLowerCase();
      const mNorm = normalizeIdentity(m.name);
      if (mSub && subLowers.includes(mSub)) return true;
      if (rawUserLower && (mSub === rawUserLower || mNameLower === rawUserLower)) return true;
      if (mNameLower && subLowers.includes(mNameLower)) return true;
      if (mNorm && normCandidates.includes(mNorm)) return true;
      if (isIdenticalTokenNameMatch(m.name, rawUserLower)) return true;
      return false;
    });

    if (hasLabelMatch || memberMatch) {
      if (!seenNs.has(ns)) {
        seenNs.add(ns);
        matched.push({
          workspaceName: wsName || ns,
          namespace: ns,
          role: memberMatch?.role || 'viewer',
        });
      }
    }
  }

  return matched;
}

export async function fetchWorkspaceMap(): Promise<WorkspaceMapPayload> {
  try {
    const res = await globalThis.fetch('/workspace-map.json', {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return { enabled: false, data: { items: [] } };
    const parsed = (await res.json()) as WorkspaceMapPayload;
    return {
      enabled: Boolean(parsed?.enabled),
      data: parsed?.data ?? { items: [] },
    };
  } catch {
    return { enabled: false, data: { items: [] } };
  }
}

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

function prependLogsQLClause(query: string, filterExpr: string): string {
  const { filterPart, pipePart } = splitFirstUnquotedPipe(query.trim() || '*');
  const base = filterPart || '*';
  const combined = base === '*' ? filterExpr : `(${base}) AND ${filterExpr}`;
  return pipePart ? `${combined} ${pipePart}` : combined;
}

export function injectLogsQLNamespaceFilter(query: string, namespaces: string[]): string {
  const safeList = namespaces.length > 0 ? namespaces : [NO_WORKSPACE_SENTINEL];
  const pattern = safeList.map(escapeRegexLiteral).join('|');
  const nsExpr = `(kubernetes.pod_namespace:~"^(${pattern})$" OR kubernetes.namespace_name:~"^(${pattern})$" OR namespace:~"^(${pattern})$" OR objectRef.namespace:~"^(${pattern})$")`;
  return prependLogsQLClause(query, nsExpr);
}

const PROMQL_RESERVED = new Set([
  'and',
  'or',
  'unless',
  'by',
  'without',
  'on',
  'ignoring',
  'group_left',
  'group_right',
  'bool',
  'offset',
  'sum',
  'avg',
  'min',
  'max',
  'count',
  'stddev',
  'stdvar',
  'topk',
  'bottomk',
  'count_values',
  'quantile',
  'rate',
  'irate',
  'increase',
  'delta',
  'idelta',
  'deriv',
  'predict_linear',
  'histogram_quantile',
  'label_replace',
  'label_join',
  'vector',
  'scalar',
  'time',
  'absent',
  'absent_over_time',
  'changes',
  'resets',
  'sort',
  'sort_desc',
  'clamp',
  'clamp_min',
  'clamp_max',
  'round',
  'floor',
  'ceil',
  'abs',
  'sgn',
  'exp',
  'ln',
  'log2',
  'log10',
  'sqrt',
  'avg_over_time',
  'min_over_time',
  'max_over_time',
  'sum_over_time',
  'count_over_time',
  'quantile_over_time',
  'stddev_over_time',
  'stdvar_over_time',
  'last_over_time',
  'present_over_time',
]);

const PROMQL_LABEL_LIST_MODIFIERS = new Set(['by', 'without', 'on', 'ignoring', 'group_left', 'group_right']);

function hasExactMatcher(inner: string, matcher: string): boolean {
  // Check if the exact enforced matcher already appears as a label matcher outside quotes
  let i = 0;
  let depthQuote: string | null = null;
  while (i < inner.length) {
    const ch = inner[i];
    if (depthQuote) {
      if (ch === '\\' && depthQuote !== '`') {
        i += 2;
        continue;
      }
      if (ch === depthQuote) depthQuote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      depthQuote = ch;
      i++;
      continue;
    }
    if (inner.startsWith(matcher, i)) {
      const prevOk = i === 0 || /[\s,{(]/.test(inner[i - 1]);
      const nextIdx = i + matcher.length;
      const nextOk = nextIdx === inner.length || /[\s,})]/.test(inner[nextIdx]);
      if (prevOk && nextOk) return true;
    }
    i++;
  }
  return false;
}

function readBalancedQuoted(str: string, start: number): number {
  const quote = str[start];
  let i = start + 1;
  while (i < str.length) {
    if (str[i] === '\\' && quote !== '`') {
      i += 2;
      continue;
    }
    if (str[i] === quote) {
      return i + 1;
    }
    i++;
  }
  return str.length;
}

export function injectPromQLNamespaceFilter(expr: string, namespaces: string[]): string {
  const trimmed = expr.trim();
  if (!trimmed) return trimmed;
  const safeList = namespaces.length > 0 ? namespaces : [NO_WORKSPACE_SENTINEL];
  const matcher =
    safeList.length === 1
      ? `namespace="${safeList[0].replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
      : `namespace=~"^(${safeList.map(escapeRegexLiteral).join('|')})$"`;

  let out = '';
  let i = 0;
  let expectLabelListParen = false;

  while (i < trimmed.length) {
    const ch = trimmed[i];

    // String literals
    if (ch === '"' || ch === "'" || ch === '`') {
      const end = readBalancedQuoted(trimmed, i);
      out += trimmed.slice(i, end);
      i = end;
      expectLabelListParen = false;
      continue;
    }

    // Comments
    if (ch === '#') {
      const nl = trimmed.indexOf('\n', i);
      const end = nl === -1 ? trimmed.length : nl + 1;
      out += trimmed.slice(i, end);
      i = end;
      continue;
    }

    // Whitespace
    if (/\s/.test(ch)) {
      out += ch;
      i++;
      continue;
    }

    // Label list after by/without/on/ignoring/group_left/group_right
    if (ch === '(' && expectLabelListParen) {
      let depth = 1;
      let j = i + 1;
      while (j < trimmed.length && depth > 0) {
        if (trimmed[j] === '"' || trimmed[j] === "'" || trimmed[j] === '`') {
          j = readBalancedQuoted(trimmed, j);
          continue;
        }
        if (trimmed[j] === '(') depth++;
        else if (trimmed[j] === ')') depth--;
        j++;
      }
      out += trimmed.slice(i, j);
      i = j;
      expectLabelListParen = false;
      continue;
    }
    expectLabelListParen = false;

    // Range / subquery brackets [...]
    if (ch === '[') {
      const close = trimmed.indexOf(']', i + 1);
      const end = close === -1 ? trimmed.length : close + 1;
      out += trimmed.slice(i, end);
      i = end;
      continue;
    }

    // Label selector block {...}
    if (ch === '{') {
      let j = i + 1;
      while (j < trimmed.length && trimmed[j] !== '}') {
        if (trimmed[j] === '"' || trimmed[j] === "'" || trimmed[j] === '`') {
          j = readBalancedQuoted(trimmed, j);
          continue;
        }
        j++;
      }
      const hasClose = j < trimmed.length && trimmed[j] === '}';
      const inner = trimmed.slice(i + 1, j);
      if (hasExactMatcher(inner, matcher)) {
        out += trimmed.slice(i, hasClose ? j + 1 : j);
      } else {
        const cleanInner = inner.trim().replace(/,\s*$/, '');
        out += cleanInner ? `{${cleanInner},${matcher}}` : `{${matcher}}`;
      }
      i = hasClose ? j + 1 : j;
      continue;
    }

    // Identifiers (metrics, functions, keywords)
    if (/[a-zA-Z_:]/.test(ch)) {
      const start = i;
      while (i < trimmed.length && /[a-zA-Z0-9_:]/.test(trimmed[i])) i++;
      const ident = trimmed.slice(start, i);
      const lower = ident.toLowerCase();

      if (PROMQL_LABEL_LIST_MODIFIERS.has(lower)) {
        out += ident;
        expectLabelListParen = true;
        continue;
      }

      if (PROMQL_RESERVED.has(lower)) {
        out += ident;
        continue;
      }

      // Look ahead past whitespace for '(' (function call) or '{' (existing selector)
      let k = i;
      while (k < trimmed.length && /\s/.test(trimmed[k])) k++;
      if (trimmed[k] === '(' || trimmed[k] === '{') {
        out += ident;
        continue;
      }

      // Bare metric identifier
      out += `${ident}{${matcher}}`;
      continue;
    }

    // Numbers and duration literals (e.g. 1e5, 0x10, 5m, 1h30m, 500ms)
    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < trimmed.length && /[0-9a-fA-FxXeE._]/.test(trimmed[i])) i++;
      // Consume PromQL duration suffixes like 5m, 1h30m, 500ms
      while (i < trimmed.length) {
        const rest = trimmed.slice(i);
        const durMatch = rest.match(/^(?:ms|[smhdwy])(?:[0-9]+(?:ms|[smhdwy]))*/);
        if (durMatch && (i + durMatch[0].length >= trimmed.length || !/[a-zA-Z0-9_:]/.test(trimmed[i + durMatch[0].length]))) {
          i += durMatch[0].length;
        } else {
          break;
        }
      }
      out += trimmed.slice(start, i);
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

function escapeTempoString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function buildTempoNamespaceTraceQLMatcher(nsList: string[]): string {
  if (nsList.length === 1) {
    return `k8s.namespace.name="${escapeTempoString(nsList[0])}"`;
  }
  return `k8s.namespace.name=~"^(${nsList.map(escapeRegexLiteral).join('|')})$"`;
}

function parseTempoTags(rawTags: string): Array<{ raw: string; key: string; value: string; wasQuoted: boolean }> {
  const trimmed = rawTags.trim();
  if (!trimmed) return [];
  const tokens: string[] = [];
  let current = '';
  let quote: string | null = null;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      current += ch;
      escaped = true;
      continue;
    }
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);

  return tokens.map((tok) => {
    const eqIdx = tok.indexOf('=');
    if (eqIdx <= 0) return { raw: tok, key: '', value: '', wasQuoted: false };
    const key = tok.slice(0, eqIdx).trim();
    const rawVal = tok.slice(eqIdx + 1).trim();
    let wasQuoted = false;
    let val = rawVal;
    if (
      (rawVal.length >= 2 && rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.length >= 2 && rawVal.startsWith("'") && rawVal.endsWith("'"))
    ) {
      wasQuoted = true;
      val = rawVal.slice(1, -1).replace(/\\(.)/g, '$1');
    }
    return { raw: tok, key, value: val, wasQuoted };
  });
}

function hasUnquotedOrOrNegation(inner: string): boolean {
  let i = 0;
  let depthQuote: string | null = null;
  while (i < inner.length) {
    const ch = inner[i];
    if (depthQuote) {
      if (ch === '\\' && depthQuote !== '`') {
        i += 2;
        continue;
      }
      if (ch === depthQuote) depthQuote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      depthQuote = ch;
      i++;
      continue;
    }
    if (ch === '|' && inner[i + 1] === '|') return true;
    if (ch === '!' && inner[i + 1] !== '=' && inner[i + 1] !== '~') return true;
    i++;
  }
  return false;
}

function isTraceQLBlockAlreadyScoped(inner: string, nsList: string[], exactMatcher: string): boolean {
  if (hasUnquotedOrOrNegation(inner)) return false;
  if (hasExactMatcher(inner, exactMatcher)) return true;
  let i = 0;
  const len = inner.length;
  let depthQuote: string | null = null;
  let foundAllowedEq = false;
  const targetAttr = 'k8s.namespace.name';
  while (i < len) {
    const ch = inner[i];
    if (depthQuote) {
      if (ch === '\\' && depthQuote !== '`') {
        i += 2;
        continue;
      }
      if (ch === depthQuote) depthQuote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      depthQuote = ch;
      i++;
      continue;
    }
    if (inner.startsWith(targetAttr, i)) {
      const prevOk = i === 0 || /[\s(&.]/.test(inner[i - 1]);
      const afterKey = i + targetAttr.length;
      if (prevOk && (afterKey === len || /[\s=!~]/.test(inner[afterKey]))) {
        let k = afterKey;
        while (k < len && /\s/.test(inner[k])) k++;
        if (inner[k] === '=' && inner[k + 1] !== '~') {
          k++;
          while (k < len && /\s/.test(inner[k])) k++;
          if (inner[k] === '"' || inner[k] === "'") {
            const qEnd = readBalancedQuoted(inner, k);
            const rawVal = inner.slice(k + 1, qEnd - 1).replace(/\\(.)/g, '$1');
            if (!nsList.includes(rawVal)) return false;
            foundAllowedEq = true;
            i = qEnd;
            continue;
          }
        }
        return false;
      }
    }
    i++;
  }
  return foundAllowedEq;
}

function injectTraceQLNamespaceFilter(rawQ: string, nsList: string[]): string {
  const matcher = buildTempoNamespaceTraceQLMatcher(nsList);
  const trimmed = rawQ.trim();
  if (!trimmed || trimmed === '{}') return `{${matcher}}`;

  let out = '';
  let i = 0;
  const len = trimmed.length;
  let blockCount = 0;

  while (i < len) {
    const ch = trimmed[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const qEnd = readBalancedQuoted(trimmed, i);
      out += trimmed.slice(i, qEnd);
      i = qEnd;
      continue;
    }
    if (ch === '|') {
      out += trimmed.slice(i);
      break;
    }
    if (ch === '{') {
      blockCount++;
      let j = i + 1;
      while (j < len && trimmed[j] !== '}') {
        if (trimmed[j] === '"' || trimmed[j] === "'" || trimmed[j] === '`') {
          j = readBalancedQuoted(trimmed, j);
          continue;
        }
        j++;
      }
      const hasClose = j < len && trimmed[j] === '}';
      const inner = trimmed.slice(i + 1, j);
      if (isTraceQLBlockAlreadyScoped(inner, nsList, matcher)) {
        out += trimmed.slice(i, hasClose ? j + 1 : j);
      } else {
        const cleanInner = inner.trim();
        if (!cleanInner) {
          out += `{${matcher}}`;
        } else if (hasUnquotedOrOrNegation(cleanInner)) {
          out += `{(${cleanInner}) && ${matcher}}`;
        } else {
          out += `{${cleanInner} && ${matcher}}`;
        }
      }
      i = hasClose ? j + 1 : j;
      continue;
    }
    out += ch;
    i++;
  }

  if (blockCount === 0) {
    return trimmed.startsWith('|') ? `{${matcher}} ${trimmed}` : `{${matcher}}`;
  }
  return out;
}

export function rewriteProxyRequestForNamespaces(
  input: RequestInfo | URL,
  init?: RequestInit,
  overrideNamespaces?: string[] | null,
): { input: RequestInfo | URL; init?: RequestInit } {
  const activeNsRaw = overrideNamespaces !== undefined ? overrideNamespaces : enforcedNamespaces;
  if (!activeNsRaw) return { input, init };
  const activeNs = activeNsRaw.length > 0 ? activeNsRaw : [NO_WORKSPACE_SENTINEL];

  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (!urlStr.includes('/proxy/')) return { input, init };

  const baseOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
  const urlObj = new URL(urlStr, baseOrigin);
  const path = urlObj.pathname;

  const isVictoriaLogs =
    path.includes('/select/logsql/query_range') ||
    path.includes('/select/logsql/query') ||
    path.includes('/select/logsql/hits') ||
    path.includes('/select/logsql/stats_query_range') ||
    path.includes('/select/logsql/stats_query') ||
    path.includes('/select/logsql/field_values') ||
    path.includes('/select/logsql/field_names') ||
    path.includes('/select/logsql/facets');

  const isPrometheus =
    path.endsWith('/api/v1/query') ||
    path.endsWith('/api/v1/query_range') ||
    path.endsWith('/api/v1/series') ||
    path.endsWith('/api/v1/labels') ||
    path.includes('/api/v1/label/');

  const isJaegerV2Traces = path.endsWith('/api/traces');
  const isJaegerV3Traces = path.endsWith('/api/v3/traces');
  const isTempoSearch = path.endsWith('/api/search');
  const isTempoTagValues = /\/api\/(?:v2\/)?search\/tag\/[^/]+\/values$/.test(path);
  const isTraceServices = path.endsWith('/api/services') || path.endsWith('/api/v3/services');

  if (
    !isVictoriaLogs &&
    !isPrometheus &&
    !isJaegerV2Traces &&
    !isJaegerV3Traces &&
    !isTempoSearch &&
    !isTempoTagValues &&
    !isTraceServices
  ) {
    return { input, init };
  }

  let nextInit = init ? { ...init } : undefined;

  if (isVictoriaLogs) {
    if (urlObj.searchParams.has('query')) {
      const q = urlObj.searchParams.get('query') ?? '*';
      urlObj.searchParams.set('query', injectLogsQLNamespaceFilter(q, activeNs));
    }
    if (typeof nextInit?.body === 'string' && nextInit.body.includes('query=')) {
      const bodyParams = new URLSearchParams(nextInit.body);
      if (bodyParams.has('query')) {
        bodyParams.set('query', injectLogsQLNamespaceFilter(bodyParams.get('query') ?? '*', activeNs));
        nextInit = { ...nextInit, body: bodyParams.toString() };
      }
    }
  }

  if (isPrometheus) {
    const nsMatcher =
      activeNs.length === 1
        ? `namespace="${activeNs[0]}"`
        : `namespace=~"^(${activeNs.map(escapeRegexLiteral).join('|')})$"`;
    const isLabelOrSeriesEndpoint =
      path.endsWith('/api/v1/series') ||
      path.endsWith('/api/v1/labels') ||
      path.includes('/api/v1/label/');

    if (activeNs.length === 1) {
      urlObj.searchParams.append('extra_label', `namespace=${activeNs[0]}`);
    }
    if (urlObj.searchParams.has('query')) {
      const q = urlObj.searchParams.get('query') ?? '';
      urlObj.searchParams.set('query', injectPromQLNamespaceFilter(q, activeNs));
    }
    if (urlObj.searchParams.has('match[]')) {
      const matches = urlObj.searchParams.getAll('match[]');
      urlObj.searchParams.delete('match[]');
      for (const m of matches) {
        urlObj.searchParams.append('match[]', injectPromQLNamespaceFilter(m, activeNs));
      }
    } else if (isLabelOrSeriesEndpoint && !(typeof nextInit?.body === 'string' && nextInit.body.includes('match%5B%5D='))) {
      urlObj.searchParams.append('match[]', `{${nsMatcher}}`);
    }
    if (typeof nextInit?.body === 'string' && (nextInit.body.includes('query=') || nextInit.body.includes('match%5B%5D='))) {
      const bodyParams = new URLSearchParams(nextInit.body);
      if (bodyParams.has('query')) {
        bodyParams.set('query', injectPromQLNamespaceFilter(bodyParams.get('query') ?? '', activeNs));
      }
      if (bodyParams.has('match[]')) {
        const matches = bodyParams.getAll('match[]');
        bodyParams.delete('match[]');
        for (const m of matches) {
          bodyParams.append('match[]', injectPromQLNamespaceFilter(m, activeNs));
        }
      }
      nextInit = { ...nextInit, body: bodyParams.toString() };
    }
  }

  if (isJaegerV2Traces) {
    let tagMap: Record<string, string> = {};
    const rawTags = urlObj.searchParams.get('tags');
    if (rawTags) {
      try {
        const parsed = JSON.parse(rawTags) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          tagMap = parsed as Record<string, string>;
        }
      } catch {
        // Ignore malformed client tags and overwrite with enforced namespace map
      }
    }
    const existingJ2Ns = tagMap['k8s.namespace.name'];
    if (activeNs.length === 1 || typeof existingJ2Ns !== 'string' || !activeNs.includes(existingJ2Ns)) {
      tagMap['k8s.namespace.name'] = activeNs[0];
    }
    urlObj.searchParams.set('tags', JSON.stringify(tagMap));
  }

  if (isJaegerV3Traces) {
    const existingJ3Ns = urlObj.searchParams.get('query.attributes[k8s.namespace.name]');
    if (activeNs.length === 1 || !existingJ3Ns || !activeNs.includes(existingJ3Ns)) {
      urlObj.searchParams.set('query.attributes[k8s.namespace.name]', activeNs[0]);
    }
  }

  if (isTempoSearch) {
    if (urlObj.searchParams.has('q')) {
      urlObj.searchParams.set('q', injectTraceQLNamespaceFilter(urlObj.searchParams.get('q') ?? '', activeNs));
      urlObj.searchParams.delete('tags');
    } else {
      const existingTags = urlObj.searchParams.getAll('tags').join(' ').trim();
      const entries = parseTempoTags(existingTags);
      const nsValues = entries.filter((e) => e.key === 'k8s.namespace.name').map((e) => e.value);
      const otherEntries = entries.filter((e) => e.key !== 'k8s.namespace.name');
      const allAllowed = nsValues.length > 0 && nsValues.every((v) => activeNs.includes(v));
      if (allAllowed) {
        urlObj.searchParams.set('tags', existingTags);
      } else {
        if (activeNs.length === 1) {
          const nextTags = otherEntries.map((e) => e.raw).filter(Boolean);
          nextTags.push(`k8s.namespace.name="${escapeTempoString(activeNs[0])}"`);
          urlObj.searchParams.set('tags', nextTags.join(' '));
        } else {
          const terms = otherEntries
            .filter((e) => e.key)
            .map((e) => {
              if (e.wasQuoted) return `${e.key}="${escapeTempoString(e.value)}"`;
              if (e.value === 'true' || e.value === 'false' || /^-?\d+(\.\d+)?$/.test(e.value)) {
                return `${e.key}=${e.value}`;
              }
              return `${e.key}="${escapeTempoString(e.value)}"`;
            });
          terms.push(buildTempoNamespaceTraceQLMatcher(activeNs));
          urlObj.searchParams.set('q', `{${terms.join(' && ')}}`);
          urlObj.searchParams.delete('tags');
        }
      }
    }
  }

  if (isTempoTagValues) {
    const rawQ = urlObj.searchParams.get('q') ?? '{}';
    urlObj.searchParams.set('q', injectTraceQLNamespaceFilter(rawQ, activeNs));
  }

  if (isTraceServices) {
    const existingSvcNs = urlObj.searchParams.get('namespace');
    if (activeNs.length === 1 || !existingSvcNs || !activeNs.includes(existingSvcNs)) {
      urlObj.searchParams.set('namespace', activeNs[0]);
    }
  }

  const finalUrl = urlStr.startsWith('http') ? urlObj.toString() : `${urlObj.pathname}${urlObj.search}`;
  if (input instanceof Request) {
    return {
      input: new Request(finalUrl, {
        method: input.method,
        headers: input.headers,
        credentials: input.credentials,
        mode: input.mode,
        ...nextInit,
      }),
      init: undefined,
    };
  }
  return { input: finalUrl, init: nextInit };
}
