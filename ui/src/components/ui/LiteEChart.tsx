import { useTheme } from '@mui/material/styles';
import type { EChartsCoreOption, EChartsType } from 'echarts/core';
import * as echarts from 'echarts/core';
import type React from 'react';
import { useEffect, useMemo, useRef } from 'react';

export interface LiteEChartProps {
  option: EChartsCoreOption;
  style?: React.CSSProperties;
}

export function LiteEChart({ option, style }: LiteEChartProps) {
  const theme = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<EChartsType | null>(null);

  const chartTheme = useMemo(
    () => ({
      backgroundColor: 'transparent',
      textStyle: {
        color: theme.palette.text.secondary,
      },
      tooltip: {
        backgroundColor: theme.palette.mode === 'light' ? '#FFFFFF' : '#0F172A',
        borderColor: theme.palette.surface.borderSubtle,
        textStyle: {
          color: theme.palette.text.primary,
        },
      },
    }),
    [theme.palette.mode, theme.palette.surface.borderSubtle, theme.palette.text.primary, theme.palette.text.secondary],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el, chartTheme);
    chartRef.current = instance;

    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        instance.resize();
      });
      observer.observe(el);
    }

    return () => {
      observer?.disconnect();
      instance.dispose();
      chartRef.current = null;
    };
  }, [chartTheme]);

  useEffect(() => {
    chartRef.current?.setOption(option, { notMerge: true });
  }, [option, chartTheme]);

  return <div ref={containerRef} style={style} />;
}
