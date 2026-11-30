import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LOG_PRESETS,
  buildFieldFilterExpr,
  buildLogsQLLevelFilter,
  classifyLogLevel,
  normalizeLogPresets,
  resolveHistogramGroupField,
  sanitizeLogsQLFieldName,
} from '../logs';

describe('logs structured-field level classification & histogram parity', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('classifies logs strictly from structured level fields and routes unstructured logs to other', () => {
    expect(classifyLogLevel({ _time: '2026-11-18T17:01:41Z', _stream: '{}', level: 'error', _msg: 'boom' })).toBe('error');
    expect(classifyLogLevel({ _time: '2026-11-18T17:01:41Z', _stream: '{}', severity: 'WARN', _msg: 'careful' })).toBe('warning');
    expect(classifyLogLevel({ _time: '2026-11-18T17:01:41Z', _stream: '{}', _msg: 'Pod terminated due to OOMKilled' })).toBe('other');
  });

  it('uses identical structured-field predicates in histogram and level filter without full-text _msg scans', async () => {
    const capturedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        capturedUrls.push(String(input));
        return Promise.resolve(new Response('', { status: 200 }));
      }),
    );
    vi.resetModules();

    const { queryVictoriaLogsLevelHistogram } = await import('../logs');
    await queryVictoriaLogsLevelHistogram(
      '*',
      '2026-11-18T17:01:41.000Z',
      '2026-11-18T17:01:42.000Z',
      1,
      { scope: 'global', name: 'victorialogs', pluginKind: 'VictoriaLogsDatasource', displayName: 'VictoriaLogs', isDefault: true },
    );

    expect(capturedUrls.length).toBe(1);
    const parsedUrl = new URL(capturedUrls[0], 'http://localhost');
    const histQuery = parsedUrl.searchParams.get('query') ?? '';
    expect(histQuery).toContain('level:~"(?i)(err|fatal|crit|panic)"');
    expect(histQuery).not.toContain('_msg:i(');

    const otherFilter = buildLogsQLLevelFilter(['other']);
    expect(otherFilter).toContain('level:~"(?i)(err|fatal|crit|panic)"');
    expect(otherFilter).not.toContain('_msg:i(');
    expect(otherFilter?.startsWith('NOT ')).toBe(true);
  });

  it('sanitizes field names and builds include/exclude LogsQL filter expressions', () => {
    expect(sanitizeLogsQLFieldName('kubernetes.pod_namespace')).toBe('kubernetes.pod_namespace');
    expect(sanitizeLogsQLFieldName('kubernetes.labels.app.kubernetes.io/name')).toBe(
      'kubernetes.labels.app.kubernetes.io/name',
    );
    expect(sanitizeLogsQLFieldName('bad field; | drop')).toBe('');

    expect(buildFieldFilterExpr('level', 'error')).toBe('level:="error"');
    expect(buildFieldFilterExpr('level', 'a"b', true)).toBe('NOT level:="a\\"b"');
    expect(buildFieldFilterExpr('bad field', 'x')).toBe('');

    expect(resolveHistogramGroupField('level')).toBeNull();
    expect(resolveHistogramGroupField('container')).toBe('kubernetes.container_name');
    expect(resolveHistogramGroupField('stream')).toBe('_stream');
    expect(resolveHistogramGroupField('kubernetes.pod_namespace')).toBe('kubernetes.pod_namespace');
  });

  it('supports arbitrary sanitized fields in queryVictoriaLogsFieldHistogram and field discovery APIs', async () => {
    const capturedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        capturedUrls.push(url);
        if (url.includes('/select/logsql/field_names')) {
          return Promise.resolve(
            new Response(JSON.stringify({ values: [{ value: 'kubernetes.pod_namespace', hits: 42 }] }), {
              status: 200,
            }),
          );
        }
        if (url.includes('/select/logsql/field_values')) {
          return Promise.resolve(
            new Response(JSON.stringify({ values: [{ value: 'team-a', hits: 30 }] }), { status: 200 }),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              hits: [
                {
                  fields: { 'kubernetes.pod_namespace': 'team-a' },
                  timestamps: ['2026-11-18T17:01:41Z'],
                  values: [12],
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }),
    );
    vi.resetModules();

    const target = {
      scope: 'global' as const,
      name: 'victorialogs',
      pluginKind: 'VictoriaLogsDatasource',
      displayName: 'VictoriaLogs',
      isDefault: true,
    };
    const {
      queryVictoriaLogsFieldHistogram,
      queryVictoriaLogsFieldNames,
      queryVictoriaLogsFieldValues,
    } = await import('../logs');

    const hist = await queryVictoriaLogsFieldHistogram(
      '*',
      '2026-11-18T17:01:41.000Z',
      '2026-11-18T17:01:42.000Z',
      1,
      target,
      'kubernetes.pod_namespace',
    );
    expect(hist.seriesKeys).toEqual(['team-a']);
    expect(hist.buckets[0].groups['team-a']).toBe(12);

    await expect(
      queryVictoriaLogsFieldHistogram(
        '*',
        '2026-11-18T17:01:41.000Z',
        '2026-11-18T17:01:42.000Z',
        1,
        target,
        'bad field; drop',
      ),
    ).rejects.toThrow(/Invalid VictoriaLogs field name/);

    const names = await queryVictoriaLogsFieldNames('*', '2026-11-18T17:01:41.000Z', '2026-11-18T17:01:42.000Z', target);
    expect(names).toEqual([{ value: 'kubernetes.pod_namespace', hits: 42 }]);

    const values = await queryVictoriaLogsFieldValues(
      '*',
      'kubernetes.pod_namespace',
      '2026-11-18T17:01:41.000Z',
      '2026-11-18T17:01:42.000Z',
      target,
    );
    expect(values).toEqual([{ value: 'team-a', hits: 30 }]);
  });

  it('normalizes log presets with optional collection and deduplicated tags while preserving legacy presets', () => {
    expect(normalizeLogPresets(null)).toEqual(DEFAULT_LOG_PRESETS);
    expect(normalizeLogPresets([])).toEqual(DEFAULT_LOG_PRESETS);

    const normalized = normalizeLogPresets([
      { id: 'legacy', label: 'Legacy Preset', query: 'error' },
      {
        id: 'k8s-5xx',
        label: 'Ingress 5xx',
        query: 'status:>=500',
        description: '  5xx responses  ',
        collection: '  Kubernetes  ',
        tags: [' 5xx ', 'ingress', '5xx', '', 42],
      },
      {
        id: 'empty-meta',
        label: 'Empty Meta',
        query: '*',
        collection: '   ',
        tags: ['   '],
      },
    ]);

    expect(normalized).toEqual([
      { id: 'legacy', label: 'Legacy Preset', query: 'error', description: undefined },
      {
        id: 'k8s-5xx',
        label: 'Ingress 5xx',
        query: 'status:>=500',
        description: '5xx responses',
        collection: 'Kubernetes',
        tags: ['5xx', 'ingress'],
      },
      { id: 'empty-meta', label: 'Empty Meta', query: '*', description: undefined },
    ]);
  });
});
