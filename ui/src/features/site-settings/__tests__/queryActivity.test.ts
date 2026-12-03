import { describe, expect, it } from 'vitest';

import type { VictoriaLogEntry } from '@/lib/api/logs';
import {
  aggregateQueryActivity,
  buildQueryActivityFromStats,
  computePercentile,
  normalizeAuditUri,
  safeDecodeUri,
} from '../queryActivity';

describe('queryActivity URL decoding and aggregation', () => {
  it('decodes encoded $request_uri and strips volatile start/end/limit/timeout parameters', () => {
    const raw =
      '/proxy/globaldatasources/vl/select/logsql/query?query=level%3A%22error%22&start=2026-11-30T00%3A00%3A00Z&end=2026-11-30T01%3A00%3A00Z&limit=500&timeout=30s';
    const normalized = normalizeAuditUri(raw);
    expect(normalized.path).toBe('/proxy/globaldatasources/vl/select/logsql/query');
    expect(normalized.shape).toBe('/proxy/globaldatasources/vl/select/logsql/query?query=level:"error"');

    // Strips all params when only volatile params are present
    expect(normalizeAuditUri('/api/v1/dashboards?start=1&end=2&LIMIT=10&Timeout=5s').shape).toBe('/api/v1/dashboards');

    // Preserves encoded & and = inside non-volatile query parameters
    expect(
      normalizeAuditUri(
        '/proxy/globaldatasources/vl/select/logsql/query?query=a%26start%3D1&start=100&end=200',
      ).shape,
    ).toBe('/proxy/globaldatasources/vl/select/logsql/query?query=a&start=1');

    // Handles malformed percent-encoding without throwing
    expect(safeDecodeUri('/api/v1/%E0%A4%A')).toBe('/api/v1/%E0%A4%A');
  });

  it('computes percentiles and handles empty audit datasets gracefully', () => {
    expect(computePercentile([], 50)).toBeNull();
    expect(computePercentile([10, 50, 20, 40, 30], 50)).toBe(30);
    expect(computePercentile([10, 50, 20, 40, 30], 95)).toBe(50);

    const empty = aggregateQueryActivity([]);
    expect(empty).toEqual({
      totalQueries: 0,
      activeActors: 0,
      p50LatencyMs: null,
      p95LatencyMs: null,
      failedCount: 0,
      failureRatePct: 0,
      topActors: [],
      topQueryShapes: [],
      recentFailedRequests: [],
    });
  });

  it('aggregates actors, query shapes, latency percentiles, and recent failed requests', () => {
    const entries: VictoriaLogEntry[] = [
      {
        _time: '2026-11-30T01:00:00Z',
        _msg: '',
        _stream: '{}',
        actor: 'alice',
        method: 'GET',
        uri: '/proxy/globaldatasources/vl/select/logsql/query?query=error&start=1&end=2&limit=200',
        status: '200',
        request_time: '0.020',
      },
      {
        _time: '2026-11-30T01:01:00Z',
        _msg: '',
        _stream: '{}',
        actor: 'alice',
        method: 'GET',
        uri: '/proxy/globaldatasources/vl/select/logsql/query?query=error&start=3&end=4&limit=200',
        status: '502',
        request_time: '0.120',
      },
      {
        _time: '2026-11-30T01:02:00Z',
        _msg: '',
        _stream: '{}',
        actor: 'bob',
        method: 'POST',
        uri: '/api/v1/globalvariables/log_presets_config',
        status: '403',
        request_time: '0.010',
      },
      {
        _time: '2026-11-30T01:03:00Z',
        _msg: '',
        _stream: '{}',
        actor: '',
        method: 'get',
        uri: '/proxy/globaldatasources/vl/select/logsql/hits?query=*&start=1&end=2',
        status: '200',
        request_time: '0.040',
      },
    ];

    const summary = aggregateQueryActivity(entries);
    expect(summary.totalQueries).toBe(4);
    expect(summary.activeActors).toBe(3); // alice, bob, anonymous
    expect(summary.failedCount).toBe(2);
    expect(summary.failureRatePct).toBe(50);
    // sorted latencies in ms: [10, 20, 40, 120] -> p50 = 20, p95 = 120
    expect(summary.p50LatencyMs).toBe(20);
    expect(summary.p95LatencyMs).toBe(120);

    expect(summary.topActors[0]).toEqual({
      actor: 'alice',
      count: 2,
      errorCount: 1,
      avgLatencyMs: 70,
    });

    expect(summary.topQueryShapes[0]).toMatchObject({
      method: 'GET',
      shape: '/proxy/globaldatasources/vl/select/logsql/query?query=error',
      count: 2,
      errorCount: 1,
      p95LatencyMs: 120,
    });

    // Sorted newest first
    expect(summary.recentFailedRequests).toHaveLength(2);
    expect(summary.recentFailedRequests[0].actor).toBe('bob');
    expect(summary.recentFailedRequests[0].status).toBe(403);
    expect(summary.recentFailedRequests[1].actor).toBe('alice');
    expect(summary.recentFailedRequests[1].status).toBe(502);
  });

  it('builds query activity summary from VictoriaLogs server-side | stats rows', () => {
    const summary = buildQueryActivityFromStats({
      overviewRows: [{ total: '120', errors: '6', actors: '4', p50_s: '0.025', p95_s: '0.180' }],
      actorRows: [
        { actor: 'bob', count: '20', error_count: '1', avg_s: '0.015' },
        { actor: 'alice', count: '100', error_count: '5', avg_s: '0.045' },
      ],
      shapeRows: [
        {
          method: 'get',
          uri: '/proxy/globaldatasources/vl/select/logsql/query?query=error&start=1&end=2',
          count: '40',
          error_count: '2',
          p95_s: '0.100',
        },
        {
          method: 'GET',
          uri: '/proxy/globaldatasources/vl/select/logsql/query?query=error&start=3&end=4&limit=100',
          count: '60',
          error_count: '3',
          p95_s: '0.250',
        },
      ],
      failedEntries: [
        {
          _time: '2026-12-03T01:00:00Z',
          _msg: '',
          _stream: '{}',
          actor: 'alice',
          method: 'GET',
          uri: '/proxy/globaldatasources/vl/select/logsql/query?query=error&start=3&end=4',
          status: '502',
          request_time: '0.250',
        },
      ],
    });

    expect(summary.totalQueries).toBe(120);
    expect(summary.failedCount).toBe(6);
    expect(summary.failureRatePct).toBe(5);
    expect(summary.activeActors).toBe(4);
    expect(summary.p50LatencyMs).toBe(25);
    expect(summary.p95LatencyMs).toBe(180);

    expect(summary.topActors[0]).toEqual({
      actor: 'alice',
      count: 100,
      errorCount: 5,
      avgLatencyMs: 45,
    });

    // Volatile params stripped so both GET shape rows merge into one normalized shape
    expect(summary.topQueryShapes).toHaveLength(1);
    expect(summary.topQueryShapes[0]).toEqual({
      method: 'GET',
      shape: '/proxy/globaldatasources/vl/select/logsql/query?query=error',
      count: 100,
      errorCount: 5,
      p95LatencyMs: 250,
    });

    expect(summary.recentFailedRequests).toHaveLength(1);
    expect(summary.recentFailedRequests[0].status).toBe(502);
  });
});
