import type { DatasourceTarget } from '@/lib/api/datasources';
import { UnauthorizedError, persesFetchFn, toProxyBasePath } from '@/lib/api/http';
import { NO_WORKSPACE_SENTINEL, getEnforcedNamespaces } from '@/lib/api/workspace';

const TRACE_NAMESPACE_KEYS = new Set([
  'k8s.namespace.name',
  'namespace',
  'kubernetes.namespace_name',
  'kubernetes.pod_namespace',
]);

export function traceMatchesNamespaces(trace: TraceDetail, namespaces: string[]): boolean {
  if (namespaces.length === 0 || (namespaces.length === 1 && namespaces[0] === NO_WORKSPACE_SENTINEL)) {
    return false;
  }
  const allowed = new Set(namespaces);
  return trace.spans.some(
    (span) =>
      span.tags.some((t) => TRACE_NAMESPACE_KEYS.has(t.key) && allowed.has(t.value)) ||
      span.processTags.some((t) => TRACE_NAMESPACE_KEYS.has(t.key) && allowed.has(t.value)),
  );
}

export interface TraceTag {
  key: string;
  value: string;
}

export interface TraceLogEvent {
  timestampUs: number;
  fields: TraceTag[];
}

export interface TraceSpan {
  spanId: string;
  parentSpanId?: string;
  operationName: string;
  serviceName: string;
  startTimeUs: number;
  durationUs: number;
  relativeStartUs: number;
  depth: number;
  hasError: boolean;
  tags: TraceTag[];
  processTags: TraceTag[];
  logs?: TraceLogEvent[];
}

export interface TraceSummary {
  traceId: string;
  rootService: string;
  rootOperation: string;
  startTimeUs: number;
  durationUs: number;
  spanCount: number;
  errorCount: number;
  services: string[];
}

export interface TraceDetail extends TraceSummary {
  spans: TraceSpan[];
}

interface RawJaegerSpan {
  spanID?: string;
  operationName?: string;
  startTime?: number;
  duration?: number;
  processID?: string;
  references?: Array<{ refType?: string; spanID?: string }>;
  tags?: Array<{ key?: string; value?: unknown }>;
  logs?: Array<{ timestamp?: number; fields?: Array<{ key?: string; value?: unknown }> }>;
}

interface RawJaegerTrace {
  traceID?: string;
  spans?: RawJaegerSpan[];
  processes?: Record<string, { serviceName?: string; tags?: Array<{ key?: string; value?: unknown }> }>;
}

export function normalizeJaegerTrace(raw: RawJaegerTrace): TraceDetail {
  const traceId = String(raw.traceID ?? '');
  const processes = raw.processes ?? {};
  const rawSpans = Array.isArray(raw.spans) ? raw.spans : [];

  let minStartUs = Number.POSITIVE_INFINITY;
  let maxEndUs = 0;

  const flatSpans: TraceSpan[] = rawSpans.map((s) => {
    const startUs = Number(s.startTime ?? 0);
    const durUs = Math.max(0, Number(s.duration ?? 0));
    if (startUs < minStartUs) minStartUs = startUs;
    if (startUs + durUs > maxEndUs) maxEndUs = startUs + durUs;

    const proc = s.processID ? processes[s.processID] : undefined;
    const serviceName = proc?.serviceName || 'unknown';
    const childOf = (s.references ?? []).find((r) => r.refType === 'CHILD_OF' || !r.refType);
    const tags: TraceTag[] = (s.tags ?? [])
      .filter((t) => Boolean(t.key))
      .map((t) => ({ key: String(t.key), value: String(t.value ?? '') }));
    const processTags: TraceTag[] = (proc?.tags ?? [])
      .filter((t) => Boolean(t.key))
      .map((t) => ({ key: String(t.key), value: String(t.value ?? '') }));
    const logs: TraceLogEvent[] = (s.logs ?? []).map((entry) => ({
      timestampUs: Number(entry.timestamp ?? startUs),
      fields: (entry.fields ?? [])
        .filter((f) => Boolean(f.key))
        .map((f) => ({ key: String(f.key), value: String(f.value ?? '') })),
    }));

    const hasError = tags.some(
      (t) =>
        (t.key === 'error' && t.value === 'true') ||
        (t.key === 'otel.status_code' && t.value.toUpperCase() === 'ERROR') ||
        (t.key === 'http.status_code' && Number(t.value) >= 500),
    );

    return {
      spanId: String(s.spanID ?? ''),
      parentSpanId: childOf?.spanID,
      operationName: String(s.operationName ?? 'unknown'),
      serviceName,
      startTimeUs: startUs,
      durationUs: durUs,
      relativeStartUs: 0,
      depth: 0,
      hasError,
      tags,
      processTags,
      logs,
    };
  });

  return finalizeTraceDetail(traceId, flatSpans, minStartUs, maxEndUs);
}

function finalizeTraceDetail(
  traceId: string,
  flatSpans: TraceSpan[],
  minStartUs: number,
  maxEndUs: number,
): TraceDetail {
  if (!Number.isFinite(minStartUs)) minStartUs = 0;
  const byId = new Map<string, TraceSpan>();
  const childrenByParent = new Map<string, TraceSpan[]>();
  for (const sp of flatSpans) {
    sp.relativeStartUs = Math.max(0, sp.startTimeUs - minStartUs);
    byId.set(sp.spanId, sp);
  }
  const roots: TraceSpan[] = [];
  for (const sp of flatSpans) {
    if (sp.parentSpanId && byId.has(sp.parentSpanId)) {
      const list = childrenByParent.get(sp.parentSpanId) ?? [];
      list.push(sp);
      childrenByParent.set(sp.parentSpanId, list);
    } else {
      roots.push(sp);
    }
  }

  roots.sort((a, b) => a.startTimeUs - b.startTimeUs);
  const ordered: TraceSpan[] = [];
  const visit = (node: TraceSpan, depth: number, visited: Set<string>) => {
    if (visited.has(node.spanId)) return;
    visited.add(node.spanId);
    node.depth = depth;
    ordered.push(node);
    const kids = (childrenByParent.get(node.spanId) ?? []).sort((a, b) => a.startTimeUs - b.startTimeUs);
    for (const k of kids) {
      visit(k, depth + 1, visited);
    }
  };
  const visited = new Set<string>();
  for (const r of roots) visit(r, 0, visited);
  for (const sp of flatSpans) {
    if (!visited.has(sp.spanId)) visit(sp, 0, visited);
  }

  const root = ordered[0];
  const services = Array.from(new Set(ordered.map((s) => s.serviceName)));
  const errorCount = ordered.filter((s) => s.hasError).length;

  return {
    traceId,
    rootService: root?.serviceName ?? services[0] ?? 'unknown',
    rootOperation: root?.operationName ?? 'unknown',
    startTimeUs: minStartUs,
    durationUs: Math.max(0, maxEndUs - minStartUs),
    spanCount: ordered.length,
    errorCount,
    services,
    spans: ordered,
  };
}

interface RawOtlpAttr {
  key?: string;
  value?: {
    stringValue?: string;
    intValue?: string | number;
    doubleValue?: number;
    boolValue?: boolean;
  };
}

interface RawOtlpEvent {
  timeUnixNano?: string | number;
  name?: string;
  attributes?: RawOtlpAttr[];
}

interface RawOtlpSpan {
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  name?: string;
  startTimeUnixNano?: string | number;
  endTimeUnixNano?: string | number;
  attributes?: RawOtlpAttr[];
  events?: RawOtlpEvent[];
  status?: { code?: number | string; message?: string };
}

export interface RawOtlpResourceSpans {
  resource?: { attributes?: RawOtlpAttr[] };
  scopeSpans?: Array<{ spans?: RawOtlpSpan[] }>;
}

function otlpAttrsToTags(attrs?: RawOtlpAttr[]): TraceTag[] {
  return (attrs ?? [])
    .filter((a) => Boolean(a.key))
    .map((a) => {
      const v = a.value ?? {};
      const str =
        v.stringValue !== undefined
          ? v.stringValue
          : v.intValue !== undefined
            ? String(v.intValue)
            : v.doubleValue !== undefined
              ? String(v.doubleValue)
              : v.boolValue !== undefined
                ? String(v.boolValue)
                : '';
      return { key: String(a.key), value: str };
    });
}

function nanoToUs(val?: string | number): number {
  if (val === undefined || val === null || val === '') return 0;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed)) {
      return Number(BigInt(trimmed) / 1000n);
    }
  }
  const num = Number(val);
  return Number.isFinite(num) ? Math.floor(num / 1000) : 0;
}

export function normalizeOtlpResourceSpans(resourceSpans: RawOtlpResourceSpans[]): TraceDetail[] {
  const byTrace = new Map<string, { spans: TraceSpan[]; minStartUs: number; maxEndUs: number }>();

  for (const rs of resourceSpans ?? []) {
    const processTags = otlpAttrsToTags(rs.resource?.attributes);
    const serviceName = processTags.find((t) => t.key === 'service.name')?.value || 'unknown';

    for (const ss of rs.scopeSpans ?? []) {
      for (const s of ss.spans ?? []) {
        const traceId = String(s.traceId ?? '');
        if (!traceId) continue;
        const startUs = nanoToUs(s.startTimeUnixNano);
        const endUs = nanoToUs(s.endTimeUnixNano);
        const durUs = Math.max(0, endUs - startUs);
        const tags = otlpAttrsToTags(s.attributes);
        const logs: TraceLogEvent[] = (s.events ?? []).map((ev) => {
          const fields: TraceTag[] = [];
          if (ev.name) {
            fields.push({ key: 'event', value: String(ev.name) });
          }
          fields.push(...otlpAttrsToTags(ev.attributes));
          const hasEventTs = ev.timeUnixNano !== undefined && ev.timeUnixNano !== null && ev.timeUnixNano !== '';
          return {
            timestampUs: hasEventTs ? nanoToUs(ev.timeUnixNano) : startUs,
            fields,
          };
        });
        const statusCode = s.status?.code;
        const statusErr = statusCode === 2 || String(statusCode ?? '').toUpperCase() === 'STATUS_CODE_ERROR';
        const hasError =
          statusErr ||
          tags.some(
            (t) =>
              (t.key === 'error' && t.value === 'true') ||
              (t.key === 'otel.status_code' && t.value.toUpperCase() === 'ERROR') ||
              (t.key === 'http.status_code' && Number(t.value) >= 500),
          );

        let bucket = byTrace.get(traceId);
        if (!bucket) {
          bucket = { spans: [], minStartUs: Number.POSITIVE_INFINITY, maxEndUs: 0 };
          byTrace.set(traceId, bucket);
        }
        if (startUs < bucket.minStartUs) bucket.minStartUs = startUs;
        if (startUs + durUs > bucket.maxEndUs) bucket.maxEndUs = startUs + durUs;

        bucket.spans.push({
          spanId: String(s.spanId ?? ''),
          parentSpanId: s.parentSpanId ? String(s.parentSpanId) : undefined,
          operationName: String(s.name ?? 'unknown'),
          serviceName,
          startTimeUs: startUs,
          durationUs: durUs,
          relativeStartUs: 0,
          depth: 0,
          hasError,
          tags,
          processTags,
          logs,
        });
      }
    }
  }

  return Array.from(byTrace.entries()).map(([traceId, bucket]) =>
    finalizeTraceDetail(traceId, bucket.spans, bucket.minStartUs, bucket.maxEndUs),
  );
}

export function parseJaegerV3TracesResponse(rawText: string): TraceDetail[] {
  const allResourceSpans: RawOtlpResourceSpans[] = [];
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const chunk = JSON.parse(trimmed) as {
        result?: { resourceSpans?: RawOtlpResourceSpans[] };
        resourceSpans?: RawOtlpResourceSpans[];
      };
      const rs = chunk.result?.resourceSpans ?? chunk.resourceSpans ?? [];
      if (Array.isArray(rs) && rs.length > 0) {
        allResourceSpans.push(...rs);
      }
    } catch {
      // Skip malformed NDJSON chunk
    }
  }
  return normalizeOtlpResourceSpans(allResourceSpans);
}

export function buildJaegerSearchParams(params: {
  service?: string;
  operation?: string;
  startIso: string;
  endIso: string;
  minDuration?: string;
  maxDuration?: string;
  tags?: string;
  limit?: number;
}): URLSearchParams {
  const qs = new URLSearchParams();
  if (params.service) qs.set('service', params.service);
  if (params.operation) qs.set('operation', params.operation);
  const startMs = new Date(params.startIso).getTime();
  const endMs = new Date(params.endIso).getTime();
  if (Number.isFinite(startMs)) qs.set('start', String(Math.floor(startMs * 1000)));
  if (Number.isFinite(endMs)) qs.set('end', String(Math.floor(endMs * 1000)));
  if (params.minDuration?.trim()) qs.set('minDuration', params.minDuration.trim());
  if (params.maxDuration?.trim()) qs.set('maxDuration', params.maxDuration.trim());
  if (params.tags?.trim()) {
    const tagMap: Record<string, string> = {};
    for (const part of params.tags.split(/\s+/)) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        tagMap[part.slice(0, idx)] = part.slice(idx + 1);
      }
    }
    if (Object.keys(tagMap).length > 0) {
      qs.set('tags', JSON.stringify(tagMap));
    }
  }
  qs.set('limit', String(params.limit ?? 20));
  return qs;
}

export function buildJaegerV3SearchParams(params: {
  service?: string;
  operation?: string;
  startIso: string;
  endIso: string;
  minDuration?: string;
  maxDuration?: string;
  tags?: string;
  limit?: number;
}): URLSearchParams {
  const qs = new URLSearchParams();
  if (params.service) qs.set('query.service_name', params.service);
  if (params.operation) qs.set('query.operation_name', params.operation);
  const startDate = new Date(params.startIso);
  const endDate = new Date(params.endIso);
  if (!Number.isNaN(startDate.getTime())) qs.set('query.start_time_min', startDate.toISOString());
  if (!Number.isNaN(endDate.getTime())) qs.set('query.start_time_max', endDate.toISOString());
  if (params.minDuration?.trim()) qs.set('query.duration_min', params.minDuration.trim());
  if (params.maxDuration?.trim()) qs.set('query.duration_max', params.maxDuration.trim());
  if (params.tags?.trim()) {
    for (const part of params.tags.split(/\s+/)) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        qs.set(`query.attributes[${part.slice(0, idx)}]`, part.slice(idx + 1));
      }
    }
  }
  qs.set('query.num_traces', String(params.limit ?? 20));
  return qs;
}

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeTempoTagValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function buildTempoNamespaceTraceQL(namespaces: string[]): string {
  if (namespaces.length === 1) {
    return `{k8s.namespace.name="${escapeTempoTagValue(namespaces[0])}"}`;
  }
  const pattern = namespaces.map(escapeRegexLiteral).join('|');
  return `{k8s.namespace.name=~"^(${pattern})$"}`;
}

export function parseUserTraceTags(rawTags?: string): TraceTag[] {
  const trimmed = rawTags?.trim();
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

  const out: TraceTag[] = [];
  for (const tok of tokens) {
    const idx = tok.indexOf('=');
    if (idx <= 0) continue;
    const key = tok.slice(0, idx).trim();
    let val = tok.slice(idx + 1).trim();
    if (!key) continue;
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).replace(/\\(.)/g, '$1');
    }
    out.push({ key, value: val });
  }
  return out;
}

async function fetchJaegerServicesForNs(basePath: string, ns?: string): Promise<string[]> {
  const qs = ns ? `?namespace=${encodeURIComponent(ns)}` : '';
  const res = await persesFetchFn(`${basePath}/api/services${qs}`, { credentials: 'include' });
  if (res.status === 401) throw new UnauthorizedError('Session expired while loading trace services');
  if (res.status === 404) {
    const v3Res = await persesFetchFn(`${basePath}/api/v3/services${qs}`, { credentials: 'include' });
    if (v3Res.status === 401) throw new UnauthorizedError('Session expired while loading trace services');
    if (!v3Res.ok) throw new Error(`Jaeger v3 services HTTP ${v3Res.status}: ${await v3Res.text()}`);
    const v3Payload = (await v3Res.json()) as { services?: string[] };
    return (v3Payload.services ?? []).filter(Boolean);
  }
  if (!res.ok) throw new Error(`Jaeger services HTTP ${res.status}: ${await res.text()}`);
  const payload = (await res.json()) as { data?: string[] };
  return (payload.data ?? []).filter(Boolean);
}

function extractTempoTagValues(payload: { tagValues?: Array<string | { value?: string }> }): string[] {
  const names = (payload.tagValues ?? [])
    .map((entry) => (typeof entry === 'string' ? entry : entry?.value ?? ''))
    .filter(Boolean);
  return Array.from(new Set(names)).sort();
}

export async function fetchTraceServices(target: DatasourceTarget): Promise<string[]> {
  const enforcedNs = getEnforcedNamespaces();
  if (enforcedNs && enforcedNs.length === 1 && enforcedNs[0] === NO_WORKSPACE_SENTINEL) {
    return [];
  }
  const basePath = toProxyBasePath(target);
  if (target.pluginKind === 'TempoDatasource') {
    const qs =
      enforcedNs && enforcedNs.length > 0
        ? `?q=${encodeURIComponent(buildTempoNamespaceTraceQL(enforcedNs))}`
        : '';
    const res = await persesFetchFn(`${basePath}/api/search/tag/service.name/values${qs}`, {
      credentials: 'include',
    });
    if (res.status === 401) throw new UnauthorizedError('Session expired while loading trace services');
    if (res.status === 404) {
      const v2Res = await persesFetchFn(`${basePath}/api/v2/search/tag/service.name/values${qs}`, {
        credentials: 'include',
      });
      if (v2Res.status === 401) throw new UnauthorizedError('Session expired while loading trace services');
      if (!v2Res.ok) throw new Error(`Tempo v2 services HTTP ${v2Res.status}: ${await v2Res.text()}`);
      const v2Payload = (await v2Res.json()) as { tagValues?: Array<string | { value?: string }> };
      return extractTempoTagValues(v2Payload);
    }
    if (!res.ok) throw new Error(`Tempo services HTTP ${res.status}: ${await res.text()}`);
    const payload = (await res.json()) as { tagValues?: Array<string | { value?: string }> };
    return extractTempoTagValues(payload);
  }
  if (enforcedNs && enforcedNs.length > 1) {
    const perNs = await Promise.all(enforcedNs.map((ns) => fetchJaegerServicesForNs(basePath, ns)));
    return Array.from(new Set(perNs.flat())).sort();
  }
  const services = await fetchJaegerServicesForNs(basePath, enforcedNs?.[0]);
  return Array.from(new Set(services)).sort();
}

export async function fetchTraceOperations(target: DatasourceTarget, service: string): Promise<string[]> {
  if (!service || target.pluginKind === 'TempoDatasource') return [];
  const basePath = toProxyBasePath(target);
  const res = await persesFetchFn(`${basePath}/api/services/${encodeURIComponent(service)}/operations`, {
    credentials: 'include',
  });
  if (res.status === 401) throw new UnauthorizedError('Session expired while loading trace operations');
  if (res.status === 404) {
    const v3Res = await persesFetchFn(
      `${basePath}/api/v3/operations?service=${encodeURIComponent(service)}`,
      { credentials: 'include' },
    );
    if (v3Res.status === 401) throw new UnauthorizedError('Session expired while loading trace operations');
    if (!v3Res.ok) return [];
    const v3Payload = (await v3Res.json()) as { operations?: Array<{ name?: string }> };
    return Array.from(new Set((v3Payload.operations ?? []).map((o) => o.name ?? '').filter(Boolean))).sort();
  }
  if (!res.ok) return [];
  const payload = (await res.json()) as { data?: string[] };
  return (payload.data ?? []).filter(Boolean).sort();
}

interface TraceSearchParams {
  service?: string;
  operation?: string;
  startIso: string;
  endIso: string;
  minDuration?: string;
  maxDuration?: string;
  tags?: string;
  limit?: number;
}

async function searchTracesSingleScope(
  target: DatasourceTarget,
  params: TraceSearchParams,
  scopedNs?: string,
): Promise<TraceDetail[]> {
  const basePath = toProxyBasePath(target);
  const scopedTags = scopedNs
    ? [params.tags?.trim(), `k8s.namespace.name=${scopedNs}`].filter(Boolean).join(' ')
    : params.tags;
  const scopedParams: TraceSearchParams = { ...params, tags: scopedTags };

  if (target.pluginKind === 'TempoDatasource') {
    const qs = new URLSearchParams({
      start: String(Math.floor(new Date(scopedParams.startIso).getTime() / 1000)),
      end: String(Math.floor(new Date(scopedParams.endIso).getTime() / 1000)),
      limit: String(scopedParams.limit ?? 20),
    });
    if (scopedParams.minDuration?.trim()) qs.set('minDuration', scopedParams.minDuration.trim());
    if (scopedParams.maxDuration?.trim()) qs.set('maxDuration', scopedParams.maxDuration.trim());
    const tempoTags: string[] = [];
    if (scopedParams.service) {
      tempoTags.push(`service.name="${escapeTempoTagValue(scopedParams.service)}"`);
    }
    for (const tag of parseUserTraceTags(params.tags)) {
      if (scopedNs && tag.key === 'k8s.namespace.name') continue;
      if (scopedParams.service && tag.key === 'service.name') continue;
      tempoTags.push(`${tag.key}="${escapeTempoTagValue(tag.value)}"`);
    }
    if (scopedNs) {
      tempoTags.push(`k8s.namespace.name="${escapeTempoTagValue(scopedNs)}"`);
    }
    if (tempoTags.length > 0) qs.set('tags', tempoTags.join(' '));
    const res = await persesFetchFn(`${basePath}/api/search?${qs.toString()}`, { credentials: 'include' });
    if (res.status === 401) throw new UnauthorizedError('Session expired while searching Tempo traces');
    if (!res.ok) throw new Error(`Tempo search HTTP ${res.status}: ${await res.text()}`);
    const payload = (await res.json()) as {
      traces?: Array<{
        traceID?: string;
        rootServiceName?: string;
        rootTraceName?: string;
        startTimeUnixNano?: string;
        durationMs?: number;
      }>;
    };
    return (payload.traces ?? []).map((t) => ({
      traceId: String(t.traceID ?? ''),
      rootService: String(t.rootServiceName ?? 'unknown'),
      rootOperation: String(t.rootTraceName ?? 'unknown'),
      startTimeUs: nanoToUs(t.startTimeUnixNano),
      durationUs: Math.max(0, Number(t.durationMs ?? 0) * 1000),
      spanCount: 1,
      errorCount: 0,
      services: [String(t.rootServiceName ?? 'unknown')],
      spans: [],
    }));
  }

  const filterNamespaces = scopedNs ? [scopedNs] : null;
  const qs = buildJaegerSearchParams(scopedParams);
  const res = await persesFetchFn(`${basePath}/api/traces?${qs.toString()}`, { credentials: 'include' });
  if (res.status === 401) throw new UnauthorizedError('Session expired while searching Jaeger traces');
  if (res.status === 404) {
    const v3Qs = buildJaegerV3SearchParams(scopedParams);
    const v3Res = await persesFetchFn(`${basePath}/api/v3/traces?${v3Qs.toString()}`, { credentials: 'include' });
    if (v3Res.status === 401) throw new UnauthorizedError('Session expired while searching Jaeger traces');
    if (v3Res.status === 404) {
      const body = await v3Res.text();
      if (body.toLowerCase().includes('no traces found')) return [];
      throw new Error(`Jaeger v3 search HTTP 404: ${body}`);
    }
    if (!v3Res.ok) throw new Error(`Jaeger v3 search HTTP ${v3Res.status}: ${await v3Res.text()}`);
    const v3Traces = parseJaegerV3TracesResponse(await v3Res.text()).sort((a, b) => b.startTimeUs - a.startTimeUs);
    return filterNamespaces ? v3Traces.filter((t) => traceMatchesNamespaces(t, filterNamespaces)) : v3Traces;
  }
  if (!res.ok) throw new Error(`Jaeger search HTTP ${res.status}: ${await res.text()}`);
  const payload = (await res.json()) as { data?: RawJaegerTrace[] };
  const traces = (payload.data ?? []).map(normalizeJaegerTrace).sort((a, b) => b.startTimeUs - a.startTimeUs);
  return filterNamespaces ? traces.filter((t) => traceMatchesNamespaces(t, filterNamespaces)) : traces;
}

export async function searchTraces(
  target: DatasourceTarget,
  params: TraceSearchParams,
): Promise<TraceDetail[]> {
  const enforcedNs = getEnforcedNamespaces();
  if (enforcedNs && enforcedNs.length === 1 && enforcedNs[0] === NO_WORKSPACE_SENTINEL) {
    return [];
  }
  if (enforcedNs && enforcedNs.length > 1) {
    const perNs = await Promise.all(enforcedNs.map((ns) => searchTracesSingleScope(target, params, ns)));
    const deduped = new Map<string, TraceDetail>();
    for (const batch of perNs) {
      for (const trace of batch) {
        if (!deduped.has(trace.traceId)) {
          deduped.set(trace.traceId, trace);
        }
      }
    }
    return Array.from(deduped.values())
      .sort((a, b) => b.startTimeUs - a.startTimeUs)
      .slice(0, params.limit ?? 20);
  }
  return searchTracesSingleScope(target, params, enforcedNs?.[0]);
}

export async function fetchTraceById(target: DatasourceTarget, traceId: string): Promise<TraceDetail> {
  const enforcedNs = getEnforcedNamespaces();
  if (enforcedNs && enforcedNs.length === 1 && enforcedNs[0] === NO_WORKSPACE_SENTINEL) {
    throw new Error(`Trace "${traceId}" is outside your workspace namespace scope.`);
  }
  const basePath = toProxyBasePath(target);
  const res = await persesFetchFn(`${basePath}/api/traces/${encodeURIComponent(traceId)}`, {
    credentials: 'include',
  });
  if (res.status === 401) throw new UnauthorizedError('Session expired while loading trace detail');
  if (res.status === 404) {
    if (target.pluginKind === 'TempoDatasource') {
      throw new Error(`Trace "${traceId}" not found.`);
    }
    const v3Res = await persesFetchFn(`${basePath}/api/v3/traces/${encodeURIComponent(traceId)}`, {
      credentials: 'include',
    });
    if (v3Res.status === 401) throw new UnauthorizedError('Session expired while loading trace detail');
    if (v3Res.status === 404) {
      throw new Error(`Trace "${traceId}" not found.`);
    }
    if (v3Res.status === 400) {
      const v3Body = await v3Res.text();
      if (v3Body.toLowerCase().includes('unsupported path')) {
        throw new Error(`Trace "${traceId}" not found.`);
      }
      throw new Error(`Jaeger v3 trace fetch HTTP 400: ${v3Body}`);
    }
    if (!v3Res.ok) throw new Error(`Jaeger v3 trace fetch HTTP ${v3Res.status}: ${await v3Res.text()}`);
    const traces = parseJaegerV3TracesResponse(await v3Res.text());
    const firstV3 = traces[0];
    if (!firstV3) {
      throw new Error(`Trace "${traceId}" not found.`);
    }
    if (enforcedNs && !traceMatchesNamespaces(firstV3, enforcedNs)) {
      throw new Error(`Trace "${traceId}" is outside your workspace namespace scope.`);
    }
    return firstV3;
  }
  if (!res.ok) throw new Error(`Trace fetch HTTP ${res.status}: ${await res.text()}`);
  const payload = (await res.json()) as {
    data?: RawJaegerTrace[];
    batches?: RawOtlpResourceSpans[];
    resourceSpans?: RawOtlpResourceSpans[];
    trace?: { resourceSpans?: RawOtlpResourceSpans[] };
  };
  let normalized: TraceDetail | undefined;
  if (Array.isArray(payload.batches)) {
    normalized = normalizeOtlpResourceSpans(payload.batches)[0];
  } else if (Array.isArray(payload.resourceSpans)) {
    normalized = normalizeOtlpResourceSpans(payload.resourceSpans)[0];
  } else if (Array.isArray(payload.trace?.resourceSpans)) {
    normalized = normalizeOtlpResourceSpans(payload.trace.resourceSpans)[0];
  } else if (payload.data?.[0]) {
    normalized = normalizeJaegerTrace(payload.data[0]);
  }
  if (!normalized) {
    throw new Error(`Trace "${traceId}" not found.`);
  }
  if (enforcedNs && !traceMatchesNamespaces(normalized, enforcedNs)) {
    throw new Error(`Trace "${traceId}" is outside your workspace namespace scope.`);
  }
  return normalized;
}
