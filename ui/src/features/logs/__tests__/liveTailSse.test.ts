import { afterEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/http')>();
  return {
    ...actual,
    persesFetchFn: (input: RequestInfo | URL, init?: RequestInit) => fetchMock(input, init),
  };
});

import { createLogDatasourceAdapter } from '../api/logDatasource';

describe('VictoriaLogsDatasourceAdapter SSE live tail', () => {
  afterEach(() => {
    fetchMock.mockReset();
    vi.restoreAllMocks();
  });

  it('streams SSE data lines, ignores : keepalive comments, and stops cleanly', async () => {
    const encoder = new TextEncoder();
    const t1 = new Date().toISOString();
    const t2 = new Date(Date.now() + 10).toISOString();

    fetchMock.mockImplementation(async () => {
      const sseBody = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(': keepalive\n\n'));
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ _time: t1, _msg: 'first sse line', level: 'info' })}\n\n`,
            ),
          );
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ _time: t2, _msg: 'second sse line', level: 'error' })}\n\n`,
            ),
          );
          controller.close();
        },
      });
      return new Response(sseBody, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const received: string[] = [];
    const adapter = createLogDatasourceAdapter('VictoriaLogs');
    const handle = adapter.startLiveTail({
      query: 'level:error | limit 50',
      initialLookbackSeconds: 60,
      onEntries: (entries) => {
        received.push(...entries.map((e) => e.message));
      },
      onError: (err) => {
        throw err;
      },
    });

    await vi.waitFor(() => {
      expect(received).toEqual(['first sse line', 'second sse line']);
    });
    handle.stop();

    const [requestedUrl, reqInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(requestedUrl).toContain('/proxy/globaldatasources/VictoriaLogs/select/logsql/tail?query=level%3Aerror');
    expect((reqInit.headers as Record<string, string>)?.Accept).toBe('text/event-stream');
  });

  it('falls back to /select/logsql/query polling on 404/405', async () => {
    const nowIso = new Date().toISOString();
    fetchMock
      .mockResolvedValueOnce(new Response('Not Found', { status: 404 }))
      .mockResolvedValue(
        new Response(JSON.stringify({ _time: nowIso, _msg: 'fallback poll line', level: 'warn' }) + '\n', {
          status: 200,
        }),
      );

    const received: string[] = [];
    const adapter = createLogDatasourceAdapter('VictoriaLogs');
    const handle = adapter.startLiveTail({
      query: '*',
      pollIntervalMs: 5000,
      initialLookbackSeconds: 60,
      onEntries: (entries) => {
        received.push(...entries.map((e) => e.message));
      },
    });

    await vi.waitFor(() => {
      expect(received).toEqual(['fallback poll line']);
    });
    handle.stop();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('/select/logsql/query');
  });
});
