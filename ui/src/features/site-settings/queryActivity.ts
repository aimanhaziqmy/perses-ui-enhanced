import type { VictoriaLogEntry } from '@/lib/api/logs';

export type QueryActivityWindow = '1h' | '24h' | '7d';

export const QUERY_ACTIVITY_WINDOWS: Array<{ id: QueryActivityWindow; label: string; minutes: number }> = [
  { id: '1h', label: 'Last 1 hour', minutes: 60 },
  { id: '24h', label: 'Last 24 hours', minutes: 24 * 60 },
  { id: '7d', label: 'Last 7 days', minutes: 7 * 24 * 60 },
];

const VOLATILE_QUERY_PARAMS = new Set(['start', 'end', 'limit', 'timeout']);

export function safeDecodeUri(rawUri: string): string {
  const input = String(rawUri ?? '').trim();
  if (!input) return '/';
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

export function normalizeAuditUri(rawUri: string): { path: string; shape: string; decodedUri: string } {
  const input = String(rawUri ?? '').trim() || '/';
  const decodedUri = safeDecodeUri(input);
  const qIdx = input.indexOf('?');
  if (qIdx === -1) {
    return { path: decodedUri, shape: decodedUri, decodedUri };
  }

  const path = safeDecodeUri(input.slice(0, qIdx)) || '/';
  const rawQuery = input.slice(qIdx + 1);
  if (!rawQuery) {
    return { path, shape: path, decodedUri };
  }

  const keptParts: string[] = [];
  for (const part of rawQuery.split('&')) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const rawKey = eqIdx === -1 ? part : part.slice(0, eqIdx);
    const key = safeDecodeUri(rawKey).trim().toLowerCase();
    if (VOLATILE_QUERY_PARAMS.has(key)) continue;
    keptParts.push(safeDecodeUri(part));
  }

  const shape = keptParts.length > 0 ? `${path}?${keptParts.join('&')}` : path;
  return { path, shape, decodedUri };
}

export function computePercentile(values: number[], percentile: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const p = Math.min(100, Math.max(0, percentile));
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export interface ActorActivityStat {
  actor: string;
  count: number;
  errorCount: number;
  avgLatencyMs: number | null;
}

export interface QueryShapeStat {
  shape: string;
  method: string;
  count: number;
  errorCount: number;
  p95LatencyMs: number | null;
}

export interface FailedAuditRequest {
  timestamp: string;
  actor: string;
  method: string;
  uri: string;
  decodedUri: string;
  shape: string;
  status: number;
  latencyMs: number | null;
}

export interface QueryActivitySummary {
  totalQueries: number;
  activeActors: number;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  failedCount: number;
  failureRatePct: number;
  topActors: ActorActivityStat[];
  topQueryShapes: QueryShapeStat[];
  recentFailedRequests: FailedAuditRequest[];
}

function parseLatencyMs(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 1000 * 100) / 100;
}

function parseStatus(raw: unknown): number {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.trunc(num) : 0;
}

export function aggregateQueryActivity(entries: VictoriaLogEntry[]): QueryActivitySummary {
  const allLatenciesMs: number[] = [];
  const actorMap = new Map<string, { count: number; errorCount: number; latenciesMs: number[] }>();
  const shapeMap = new Map<string, { method: string; shape: string; count: number; errorCount: number; latenciesMs: number[] }>();
  const failedRequests: FailedAuditRequest[] = [];

  let failedCount = 0;

  for (const entry of entries) {
    const actor = (typeof entry.actor === 'string' ? entry.actor.trim() : '') || 'anonymous';
    const method = (typeof entry.method === 'string' ? entry.method.trim().toUpperCase() : '') || 'GET';
    const rawUri = typeof entry.uri === 'string' ? entry.uri : '/';
    const { shape, decodedUri } = normalizeAuditUri(rawUri);
    const status = parseStatus(entry.status);
    const isError = status >= 400;
    const latencyMs = parseLatencyMs(entry.request_time);
    const timestamp = (entry._time || entry.timestamp || '').trim();

    if (latencyMs !== null) {
      allLatenciesMs.push(latencyMs);
    }

    if (isError) {
      failedCount += 1;
      failedRequests.push({
        timestamp,
        actor,
        method,
        uri: rawUri,
        decodedUri,
        shape,
        status,
        latencyMs,
      });
    }

    let actorStat = actorMap.get(actor);
    if (!actorStat) {
      actorStat = { count: 0, errorCount: 0, latenciesMs: [] };
      actorMap.set(actor, actorStat);
    }
    actorStat.count += 1;
    if (isError) actorStat.errorCount += 1;
    if (latencyMs !== null) actorStat.latenciesMs.push(latencyMs);

    const shapeKey = `${method} ${shape}`;
    let shapeStat = shapeMap.get(shapeKey);
    if (!shapeStat) {
      shapeStat = { method, shape, count: 0, errorCount: 0, latenciesMs: [] };
      shapeMap.set(shapeKey, shapeStat);
    }
    shapeStat.count += 1;
    if (isError) shapeStat.errorCount += 1;
    if (latencyMs !== null) shapeStat.latenciesMs.push(latencyMs);
  }

  const totalQueries = entries.length;
  const topActors: ActorActivityStat[] = Array.from(actorMap.entries())
    .map(([actor, stat]) => {
      const avgLatencyMs =
        stat.latenciesMs.length > 0
          ? Math.round((stat.latenciesMs.reduce((sum, n) => sum + n, 0) / stat.latenciesMs.length) * 100) / 100
          : null;
      return {
        actor,
        count: stat.count,
        errorCount: stat.errorCount,
        avgLatencyMs,
      };
    })
    .sort((a, b) => b.count - a.count || a.actor.localeCompare(b.actor));

  const topQueryShapes: QueryShapeStat[] = Array.from(shapeMap.values())
    .map((stat) => ({
      shape: stat.shape,
      method: stat.method,
      count: stat.count,
      errorCount: stat.errorCount,
      p95LatencyMs: computePercentile(stat.latenciesMs, 95),
    }))
    .sort((a, b) => b.count - a.count || a.shape.localeCompare(b.shape));

  failedRequests.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return {
    totalQueries,
    activeActors: actorMap.size,
    p50LatencyMs: computePercentile(allLatenciesMs, 50),
    p95LatencyMs: computePercentile(allLatenciesMs, 95),
    failedCount,
    failureRatePct: totalQueries > 0 ? Math.round((failedCount / totalQueries) * 1000) / 10 : 0,
    topActors,
    topQueryShapes,
    recentFailedRequests: failedRequests,
  };
}

export interface VictoriaLogsStatsRows {
  overviewRows: Array<Record<string, unknown>>;
  actorRows: Array<Record<string, unknown>>;
  shapeRows: Array<Record<string, unknown>>;
  failedEntries: VictoriaLogEntry[];
}

function parseIntMetric(raw: unknown): number {
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : 0;
}

export function buildQueryActivityFromStats({
  overviewRows,
  actorRows,
  shapeRows,
  failedEntries,
}: VictoriaLogsStatsRows): QueryActivitySummary {
  const overview = overviewRows[0] ?? {};
  const totalQueries = parseIntMetric(overview.total);
  const failedCount = parseIntMetric(overview.errors);
  const activeActors = parseIntMetric(overview.actors);
  const p50LatencyMs = parseLatencyMs(overview.p50_s);
  const p95LatencyMs = parseLatencyMs(overview.p95_s);

  const topActors: ActorActivityStat[] = actorRows
    .map((row) => ({
      actor: (typeof row.actor === 'string' ? row.actor.trim() : '') || 'anonymous',
      count: parseIntMetric(row.count),
      errorCount: parseIntMetric(row.error_count),
      avgLatencyMs: parseLatencyMs(row.avg_s),
    }))
    .filter((a) => a.count > 0)
    .sort((a, b) => b.count - a.count || a.actor.localeCompare(b.actor));

  const mergedShapes = new Map<
    string,
    { method: string; shape: string; count: number; errorCount: number; maxP95Ms: number | null }
  >();
  for (const row of shapeRows) {
    const method = (typeof row.method === 'string' ? row.method.trim().toUpperCase() : '') || 'GET';
    const rawUri = typeof row.uri === 'string' ? row.uri : '/';
    const { shape } = normalizeAuditUri(rawUri);
    const count = parseIntMetric(row.count);
    const errorCount = parseIntMetric(row.error_count);
    const p95Ms = parseLatencyMs(row.p95_s);
    if (count <= 0) continue;

    const key = `${method} ${shape}`;
    const existing = mergedShapes.get(key);
    if (!existing) {
      mergedShapes.set(key, { method, shape, count, errorCount, maxP95Ms: p95Ms });
    } else {
      existing.count += count;
      existing.errorCount += errorCount;
      if (p95Ms !== null && (existing.maxP95Ms === null || p95Ms > existing.maxP95Ms)) {
        existing.maxP95Ms = p95Ms;
      }
    }
  }

  const topQueryShapes: QueryShapeStat[] = Array.from(mergedShapes.values())
    .map((s) => ({
      shape: s.shape,
      method: s.method,
      count: s.count,
      errorCount: s.errorCount,
      p95LatencyMs: s.maxP95Ms,
    }))
    .sort((a, b) => b.count - a.count || a.shape.localeCompare(b.shape));

  const recentFailedRequests: FailedAuditRequest[] = failedEntries
    .map((entry) => {
      const actor = (typeof entry.actor === 'string' ? entry.actor.trim() : '') || 'anonymous';
      const method = (typeof entry.method === 'string' ? entry.method.trim().toUpperCase() : '') || 'GET';
      const rawUri = typeof entry.uri === 'string' ? entry.uri : '/';
      const { shape, decodedUri } = normalizeAuditUri(rawUri);
      const status = parseStatus(entry.status);
      const latencyMs = parseLatencyMs(entry.request_time);
      const timestamp = (entry._time || entry.timestamp || '').trim();
      return {
        timestamp,
        actor,
        method,
        uri: rawUri,
        decodedUri,
        shape,
        status,
        latencyMs,
      };
    })
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return {
    totalQueries,
    activeActors: activeActors || topActors.length,
    p50LatencyMs,
    p95LatencyMs,
    failedCount,
    failureRatePct: totalQueries > 0 ? Math.round((failedCount / totalQueries) * 1000) / 10 : 0,
    topActors,
    topQueryShapes,
    recentFailedRequests,
  };
}
