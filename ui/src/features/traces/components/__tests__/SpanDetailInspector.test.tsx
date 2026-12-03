import { ThemeProvider } from '@mui/material/styles';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { createAppTheme } from '@/theme/appTheme';
import { SpanDetailInspector } from '../SpanDetailInspector';

type InspectorProps = ComponentProps<typeof SpanDetailInspector>;

describe('SpanDetailInspector', () => {
  const theme = createAppTheme('dark');

  it('renders span attributes and tabs', () => {
    const span: NonNullable<InspectorProps['selectedSpan']> = {
      spanId: 'span-1',
      operationName: 'HTTP GET /api/v1/health',
      serviceName: 'observability-bff',
      startTimeUs: 1_000_000,
      durationUs: 12_500,
      relativeStartUs: 0,
      depth: 0,
      hasError: false,
      tags: [{ key: 'http.status_code', value: '200' }],
      processTags: [{ key: 'k8s.namespace.name', value: 'monitoring' }],
      logs: [],
    };
    const detail: InspectorProps['activeTraceDetail'] = {
      traceId: 'trace-1',
      rootService: 'observability-bff',
      rootOperation: 'HTTP GET /api/v1/health',
      startTimeUs: 1_000_000,
      durationUs: 12_500,
      spanCount: 1,
      errorCount: 0,
      services: ['observability-bff'],
      spans: [span],
    };

    const html = renderToStaticMarkup(
      <ThemeProvider theme={theme}>
        <SpanDetailInspector
          selectedSpan={span}
          activeTraceDetail={detail}
          inspectorTab="attributes"
          formatDurationUs={(us) => `${(us / 1000).toFixed(1)} ms`}
          onChangeTab={vi.fn()}
        />
      </ThemeProvider>,
    );

    expect(html).toContain('observability-bff');
    expect(html).toContain('HTTP GET /api/v1/health');
    expect(html).toContain('http.status_code');
    expect(html).toContain('12.5 ms');
  });
});
