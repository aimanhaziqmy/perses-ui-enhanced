import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockFetch } = vi.hoisted(() => {
  const fn = vi.fn();
  globalThis.fetch = fn as unknown as typeof fetch;
  return { mockFetch: fn };
});

import type { DatasourceTarget } from '@/lib/api/datasources';
import { NO_WORKSPACE_SENTINEL, setEnforcedNamespaces } from '@/lib/api/workspace';
import {
  fetchTraceById,
  fetchTraceOperations,
  fetchTraceServices,
  normalizeJaegerTrace,
  normalizeOtlpResourceSpans,
  parseJaegerV3TracesResponse,
  parseUserTraceTags,
  searchTraces,
  traceMatchesNamespaces,
} from '../api/traces';

const JAEGER_TARGET: DatasourceTarget = {
  scope: 'global',
  name: 'jaeger-main',
  displayName: 'Jaeger Main',
  pluginKind: 'JaegerDatasource',
  isDefault: true,
};

const TEMPO_TARGET: DatasourceTarget = {
  scope: 'project',
  project: 'observability',
  name: 'tempo-main',
  displayName: 'Tempo Main',
  pluginKind: 'TempoDatasource',
  isDefault: false,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, { status });
}

describe('traces API & normalization', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    setEnforcedNamespaces(null);
  });

  afterEach(() => {
    setEnforcedNamespaces(null);
  });

  it('traceMatchesNamespaces checks span tags and processTags across all supported namespace keys', () => {
    const baseTrace = normalizeJaegerTrace({
      traceID: 'trace-1',
      processes: {
        p1: { serviceName: 'api', tags: [{ key: 'k8s.namespace.name', value: 'team-a' }] },
      },
      spans: [
        {
          spanID: 's1',
          operationName: 'GET /items',
          startTime: 1_000_000,
          duration: 50_000,
          processID: 'p1',
          tags: [{ key: 'http.status_code', value: 200 }],
        },
      ],
    });

    expect(traceMatchesNamespaces(baseTrace, ['team-a'])).toBe(true);
    expect(traceMatchesNamespaces(baseTrace, ['team-b', 'team-a'])).toBe(true);
    expect(traceMatchesNamespaces(baseTrace, ['team-b'])).toBe(false);
    expect(traceMatchesNamespaces(baseTrace, [])).toBe(false);
    expect(traceMatchesNamespaces(baseTrace, [NO_WORKSPACE_SENTINEL])).toBe(false);

    const spanTagTrace = normalizeJaegerTrace({
      traceID: 'trace-2',
      processes: { p1: { serviceName: 'worker' } },
      spans: [
        {
          spanID: 's1',
          operationName: 'job',
          startTime: 2_000_000,
          duration: 10_000,
          processID: 'p1',
          tags: [{ key: 'kubernetes.pod_namespace', value: 'team-b' }],
        },
      ],
    });
    expect(traceMatchesNamespaces(spanTagTrace, ['team-b'])).toBe(true);
    expect(traceMatchesNamespaces(spanTagTrace, ['team-a'])).toBe(false);
  });

  it('fetchTraceById supports Jaeger v1/v2, Jaeger v3 (/api/v3), and Tempo OTLP batches with workspace scoping', async () => {
    // 1. Jaeger v1/v2 payload
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: [
          {
            traceID: 'jaeger-1',
            processes: { p1: { serviceName: 'frontend', tags: [{ key: 'namespace', value: 'team-a' }] } },
            spans: [{ spanID: 'sp-1', operationName: 'home', startTime: 1000, duration: 500, processID: 'p1', tags: [] }],
          },
        ],
      }),
    );
    setEnforcedNamespaces(['team-a']);
    const j1 = await fetchTraceById(JAEGER_TARGET, 'jaeger-1');
    expect(j1.traceId).toBe('jaeger-1');
    expect(j1.rootService).toBe('frontend');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0][0])).toContain('/proxy/globaldatasources/jaeger-main/api/traces/jaeger-1');

    // Out-of-scope Jaeger v1 trace must throw
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: [
          {
            traceID: 'jaeger-other',
            processes: { p1: { serviceName: 'secret', tags: [{ key: 'k8s.namespace.name', value: 'kube-system' }] } },
            spans: [{ spanID: 'sp-2', operationName: 'op', startTime: 1000, duration: 100, processID: 'p1', tags: [] }],
          },
        ],
      }),
    );
    await expect(fetchTraceById(JAEGER_TARGET, 'jaeger-other')).rejects.toThrow(/outside your workspace namespace scope/i);

    // 2. Jaeger v3 fallback on 404 (/api/v3/traces/<id>)
    mockFetch.mockResolvedValueOnce(textResponse('not found', 404));
    const v3Ndjson = JSON.stringify({
      result: {
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'checkout' } },
                { key: 'k8s.namespace.name', value: { stringValue: 'team-a' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 'jaeger-v3-id',
                    spanId: 'span-v3-1',
                    name: 'POST /pay',
                    startTimeUnixNano: '1700000000000000000',
                    endTimeUnixNano: '1700000000050000000',
                    attributes: [{ key: 'http.status_code', value: { intValue: 200 } }],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    mockFetch.mockResolvedValueOnce(textResponse(v3Ndjson, 200));
    const v3Trace = await fetchTraceById(JAEGER_TARGET, 'jaeger-v3-id');
    expect(v3Trace.traceId).toBe('jaeger-v3-id');
    expect(v3Trace.rootService).toBe('checkout');
    expect(v3Trace.durationUs).toBe(50_000);
    expect(String(mockFetch.mock.calls[3][0])).toContain('/proxy/globaldatasources/jaeger-main/api/v3/traces/jaeger-v3-id');

    // 3. Tempo OTLP `{ batches: RawOtlpResourceSpans[] }`
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        batches: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'tempo-api' } },
                { key: 'k8s.namespace.name', value: { stringValue: 'team-a' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: 'tempo-trace-1',
                    spanId: 'tempo-span-1',
                    name: 'GET /orders',
                    startTimeUnixNano: '1700000000000000000',
                    endTimeUnixNano: '1700000000120000000',
                    status: { code: 2 },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    const tempoTrace = await fetchTraceById(TEMPO_TARGET, 'tempo-trace-1');
    expect(tempoTrace.traceId).toBe('tempo-trace-1');
    expect(tempoTrace.rootService).toBe('tempo-api');
    expect(tempoTrace.rootOperation).toBe('GET /orders');
    expect(tempoTrace.durationUs).toBe(120_000);
    expect(tempoTrace.errorCount).toBe(1);
    expect(String(mockFetch.mock.calls[4][0])).toContain(
      '/proxy/projects/observability/datasources/tempo-main/api/traces/tempo-trace-1',
    );

    // Tempo 404 should NOT fall back to Jaeger /api/v3/traces
    mockFetch.mockResolvedValueOnce(textResponse('trace not found', 404));
    await expect(fetchTraceById(TEMPO_TARGET, 'missing-tempo')).rejects.toThrow(/not found/i);
    expect(mockFetch).toHaveBeenCalledTimes(6);

    // Unassigned user is blocked immediately
    setEnforcedNamespaces([NO_WORKSPACE_SENTINEL]);
    await expect(fetchTraceById(TEMPO_TARGET, 'tempo-trace-1')).rejects.toThrow(/outside your workspace namespace scope/i);
    expect(mockFetch).toHaveBeenCalledTimes(6);
  });

  it('fetchTraceById maps VictoriaTraces 404 -> v3 400 unsupported path and v3 404 to clean not-found error while preserving v3 200', async () => {
    // 1. VictoriaTraces v0.13.0: /api/traces/<id> returns 404, /api/v3/traces/<id> returns 400 unsupported path requested
    mockFetch.mockResolvedValueOnce(textResponse('trace not found', 404));
    mockFetch.mockResolvedValueOnce(
      textResponse('unsupported path requested: "/select/jaeger/api/v3/traces/deadbeef"', 400),
    );
    await expect(fetchTraceById(JAEGER_TARGET, 'deadbeef')).rejects.toThrow('Trace "deadbeef" not found.');

    // 2. Jaeger v3 returning 404 for an unknown trace ID also yields clean not-found error
    mockFetch.mockResolvedValueOnce(textResponse('not found', 404));
    mockFetch.mockResolvedValueOnce(textResponse('trace not found', 404));
    await expect(fetchTraceById(JAEGER_TARGET, '0000000000000000')).rejects.toThrow(
      'Trace "0000000000000000" not found.',
    );

    // 3. Genuine Jaeger v3 400 error (not unsupported path) still surfaces the HTTP 400 error
    mockFetch.mockResolvedValueOnce(textResponse('not found', 404));
    mockFetch.mockResolvedValueOnce(textResponse('malformed trace ID', 400));
    await expect(fetchTraceById(JAEGER_TARGET, 'bad-id')).rejects.toThrow(
      'Jaeger v3 trace fetch HTTP 400: malformed trace ID',
    );

    // 4. Real Jaeger v3 200 fallback still works
    mockFetch.mockResolvedValueOnce(textResponse('not found', 404));
    mockFetch.mockResolvedValueOnce(
      textResponse(
        JSON.stringify({
          result: {
            resourceSpans: [
              {
                resource: {
                  attributes: [{ key: 'service.name', value: { stringValue: 'v3-svc' } }],
                },
                scopeSpans: [
                  {
                    spans: [
                      {
                        traceId: 'v3-ok-trace',
                        spanId: 'sp-1',
                        name: 'GET /ok',
                        startTimeUnixNano: '1700000000000000000',
                        endTimeUnixNano: '1700000000010000000',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        }),
        200,
      ),
    );
    const trace = await fetchTraceById(JAEGER_TARGET, 'v3-ok-trace');
    expect(trace.traceId).toBe('v3-ok-trace');
    expect(trace.rootService).toBe('v3-svc');
  });

  it('fetchTraceServices scopes TempoDatasource by enforcedNs and handles v2 fallback', async () => {
    setEnforcedNamespaces(['team-a', 'team-b']);
    mockFetch.mockResolvedValueOnce(jsonResponse({ tagValues: ['orders', 'auth'] }));
    const services = await fetchTraceServices(TEMPO_TARGET);
    expect(services).toEqual(['auth', 'orders']);
    const reqUrl = new URL(String(mockFetch.mock.calls[0][0]), 'http://localhost');
    expect(reqUrl.pathname).toBe('/proxy/projects/observability/datasources/tempo-main/api/search/tag/service.name/values');
    expect(reqUrl.searchParams.get('q')).toBe('{k8s.namespace.name=~"^(team-a|team-b)$"}');

    // v2 fallback when /api/search/tag/service.name/values returns 404
    setEnforcedNamespaces(['team-a']);
    mockFetch.mockResolvedValueOnce(textResponse('not found', 404));
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        tagValues: [
          { type: 'string', value: 'payments' },
          { type: 'string', value: 'checkout' },
        ],
      }),
    );
    const v2Services = await fetchTraceServices(TEMPO_TARGET);
    expect(v2Services).toEqual(['checkout', 'payments']);
    const v2Url = new URL(String(mockFetch.mock.calls[2][0]), 'http://localhost');
    expect(v2Url.pathname).toBe('/proxy/projects/observability/datasources/tempo-main/api/v2/search/tag/service.name/values');
    expect(v2Url.searchParams.get('q')).toBe('{k8s.namespace.name="team-a"}');

    setEnforcedNamespaces([NO_WORKSPACE_SENTINEL]);
    expect(await fetchTraceServices(TEMPO_TARGET)).toEqual([]);
  });

  it('searchTraces forwards user-entered Tags for TempoDatasource without duplicating k8s.namespace.name', async () => {
    setEnforcedNamespaces(['team-a']);
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        traces: [
          {
            traceID: 't-100',
            rootServiceName: 'api',
            rootTraceName: 'GET /health',
            startTimeUnixNano: '1700000000000000000',
            durationMs: 42,
          },
        ],
      }),
    );

    const results = await searchTraces(TEMPO_TARGET, {
      service: 'api',
      startIso: '2026-01-01T00:00:00Z',
      endIso: '2026-01-01T01:00:00Z',
      tags: 'http.status_code=500 error=true k8s.namespace.name=spoofed route="/v1/my items"',
      limit: 20,
    });
    expect(results).toHaveLength(1);
    expect(results[0].traceId).toBe('t-100');
    expect(results[0].durationUs).toBe(42_000);

    const reqUrl = new URL(String(mockFetch.mock.calls[0][0]), 'http://localhost');
    const sentTags = reqUrl.searchParams.get('tags') ?? '';
    expect(sentTags).toContain('service.name="api"');
    expect(sentTags).toContain('http.status_code="500"');
    expect(sentTags).toContain('error="true"');
    expect(sentTags).toContain('route="/v1/my items"');
    expect(sentTags).not.toContain('spoofed');
    // Must appear exactly once (neither duplicated by searchTraces nor by persesFetchFn)
    expect(sentTags.match(/k8s\.namespace\.name=/g)).toHaveLength(1);
    expect(sentTags).toContain('k8s.namespace.name="team-a"');

    // Unscoped user can pass k8s.namespace.name in Tags freely
    setEnforcedNamespaces(null);
    mockFetch.mockResolvedValueOnce(jsonResponse({ traces: [] }));
    await searchTraces(TEMPO_TARGET, {
      startIso: '2026-01-01T00:00:00Z',
      endIso: '2026-01-01T01:00:00Z',
      tags: 'k8s.namespace.name=team-b env=prod',
    });
    const unscopedUrl = new URL(String(mockFetch.mock.calls[1][0]), 'http://localhost');
    expect(unscopedUrl.searchParams.get('tags')).toBe('k8s.namespace.name="team-b" env="prod"');
  });

  it('searchTraces supports Jaeger v1 and Jaeger v3 fallback and multi-workspace fanout', async () => {
    setEnforcedNamespaces(['team-a', 'team-b']);
    // team-a -> v1 succeeds, team-b -> v1 404 -> v3 succeeds
    mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname.endsWith('/api/traces')) {
        const tags = JSON.parse(url.searchParams.get('tags') || '{}') as Record<string, string>;
        if (tags['k8s.namespace.name'] === 'team-a') {
          return jsonResponse({
            data: [
              {
                traceID: 'tr-a',
                processes: { p1: { serviceName: 'svc-a', tags: [{ key: 'k8s.namespace.name', value: 'team-a' }] } },
                spans: [{ spanID: 's1', operationName: 'op-a', startTime: 1000, duration: 100, processID: 'p1', tags: [] }],
              },
            ],
          });
        }
        return textResponse('not found', 404);
      }
      if (url.pathname.endsWith('/api/v3/traces')) {
        return textResponse(
          JSON.stringify({
            result: {
              resourceSpans: [
                {
                  resource: {
                    attributes: [
                      { key: 'service.name', value: { stringValue: 'svc-b' } },
                      { key: 'k8s.namespace.name', value: { stringValue: 'team-b' } },
                    ],
                  },
                  scopeSpans: [
                    {
                      spans: [
                        {
                          traceId: 'tr-b',
                          spanId: 's2',
                          name: 'op-b',
                          startTimeUnixNano: '2000000',
                          endTimeUnixNano: '3000000',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          }),
          200,
        );
      }
      return textResponse('unexpected', 500);
    });

    const traces = await searchTraces(JAEGER_TARGET, {
      service: 'svc-a',
      startIso: '2026-01-01T00:00:00Z',
      endIso: '2026-01-01T01:00:00Z',
    });
    expect(traces.map((t) => t.traceId)).toEqual(['tr-b', 'tr-a']);
  });

  it('parseUserTraceTags, parseJaegerV3TracesResponse, normalizeOtlpResourceSpans, and fetchTraceOperations handle edge cases', async () => {
    expect(parseUserTraceTags('a=1 b="hello world" c=\'single\' invalid')).toEqual([
      { key: 'a', value: '1' },
      { key: 'b', value: 'hello world' },
      { key: 'c', value: 'single' },
    ]);
    expect(parseJaegerV3TracesResponse('invalid-json\n\n')).toEqual([]);
    expect(normalizeOtlpResourceSpans([])).toEqual([]);
    expect(await fetchTraceOperations(TEMPO_TARGET, 'api')).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('normalizeOtlpResourceSpans maps OTLP span events to TraceSpan.logs', () => {
    const traces = normalizeOtlpResourceSpans([
      {
        resource: {
          attributes: [{ key: 'service.name', value: { stringValue: 'checkout' } }],
        },
        scopeSpans: [
          {
            spans: [
              {
                traceId: 'otlp-ev-1',
                spanId: 'span-1',
                name: 'POST /checkout',
                startTimeUnixNano: '1700000000000000000',
                endTimeUnixNano: '1700000000100000000',
                events: [
                  {
                    timeUnixNano: '1700000000025000000',
                    name: 'exception',
                    attributes: [
                      { key: 'exception.type', value: { stringValue: 'TimeoutError' } },
                      { key: 'retry.attempt', value: { intValue: 2 } },
                    ],
                  },
                  {
                    attributes: [{ key: 'note', value: { boolValue: true } }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ]);

    expect(traces).toHaveLength(1);
    expect(traces[0].spans[0].logs).toEqual([
      {
        timestampUs: 1700000000025000,
        fields: [
          { key: 'event', value: 'exception' },
          { key: 'exception.type', value: 'TimeoutError' },
          { key: 'retry.attempt', value: '2' },
        ],
      },
      {
        timestampUs: 1700000000000000,
        fields: [{ key: 'note', value: 'true' }],
      },
    ]);
  });
});
