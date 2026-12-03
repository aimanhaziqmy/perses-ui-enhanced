import { createTheme } from '@mui/material';
import type { Theme } from '@mui/material';
import type { PersesChartsTheme } from '@perses-dev/components';
import { generateChartsTheme, getTheme } from '@perses-dev/components';
import {
  PALETTE_TOKENS,
  buildAppThemeOptions,
  type ThemeMode,
} from './appTheme';

export {
  CATEGORICAL_CHART_PALETTE,
  PALETTE_TOKENS,
  SEVERITY_TOKENS,
  THEME_STORAGE_KEY,
  THRESHOLD_TOKENS,
  TRACE_SERVICE_PALETTE,
  buildAppThemeOptions,
  createAppTheme,
  getThresholdTokens,
  readStoredThemeMode,
  type SeverityLevel,
  type SeverityToken,
  type ThemeMode,
} from './appTheme';

export function createPersesTheme(mode: ThemeMode): Theme {
  const base = getTheme(mode);
  const appOpts = buildAppThemeOptions(mode);

  return createTheme(base, {
    ...appOpts,
    palette: {
      ...base.palette,
      ...appOpts.palette,
      designSystem: base.palette.designSystem,
    },
  });
}

export function createPersesChartsTheme(muiTheme: Theme, mode: ThemeMode): PersesChartsTheme {
  const tokens = PALETTE_TOKENS[mode];
  return generateChartsTheme(muiTheme, {
    echartsTheme: {
      color:
        mode === 'light'
          ? ['#16A34A', '#0EA5E9', '#5B4FE9', '#F59E0B', '#EC4899', '#14B8A6', '#F97316', '#8B5CF6']
          : ['#34D399', '#38BDF8', '#818CF8', '#FBBF24', '#F472B6', '#2DD4BF', '#FB923C', '#A78BFA'],
      backgroundColor: 'transparent',
      textStyle: {
        color: tokens.textSecondary,
      },
      title: {
        textStyle: {
          color: tokens.textPrimary,
        },
      },
      legend: {
        textStyle: {
          color: tokens.textSecondary,
        },
      },
      tooltip: {
        backgroundColor: mode === 'light' ? '#FFFFFF' : '#0F172A',
        borderColor: tokens.borderSubtle,
        textStyle: {
          color: tokens.textPrimary,
        },
      },
      categoryAxis: {
        axisLine: { lineStyle: { color: tokens.borderSubtle } },
        splitLine: {
          lineStyle: {
            color: mode === 'light' ? 'rgba(15, 23, 42, 0.06)' : 'rgba(148, 163, 184, 0.08)',
          },
        },
      },
      valueAxis: {
        axisLine: { lineStyle: { color: tokens.borderSubtle } },
        splitLine: {
          lineStyle: {
            color: mode === 'light' ? 'rgba(15, 23, 42, 0.06)' : 'rgba(148, 163, 184, 0.08)',
          },
        },
      },
    },
  });
}
