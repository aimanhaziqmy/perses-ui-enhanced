import { createTheme } from '@mui/material';
import type { AlertProps, Theme, ThemeOptions } from '@mui/material';
import { alpha } from '@mui/material/styles';
import type { SurfacePalette, ThresholdPalette } from './surface';

export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'perses-theme-mode';

export type SeverityLevel = 'error' | 'warning' | 'info' | 'debug' | 'other';

export interface SeverityToken {
  color: string;
  contrastText: string;
}

export const SEVERITY_TOKENS: Record<SeverityLevel, SeverityToken> = {
  error: { color: '#DC2626', contrastText: '#FFFFFF' },
  warning: { color: '#F59E0B', contrastText: '#0F172A' },
  info: { color: '#2563EB', contrastText: '#FFFFFF' },
  debug: { color: '#7C3AED', contrastText: '#FFFFFF' },
  other: { color: '#64748B', contrastText: '#FFFFFF' },
};

export const THRESHOLD_TOKENS: Record<ThemeMode, ThresholdPalette> = {
  light: {
    unknown: '#64748B',
    low: '#86EFAC',
    moderate: '#4ADE80',
    healthy: '#15803D',
    warning: '#F59E0B',
    critical: '#DC2626',
  },
  dark: {
    unknown: '#94A3B8',
    low: '#059669',
    moderate: '#10B981',
    healthy: '#34D399',
    warning: '#FBBF24',
    critical: '#F87171',
  },
};

export function getThresholdTokens(mode: ThemeMode): ThresholdPalette {
  return THRESHOLD_TOKENS[mode];
}

export const CATEGORICAL_CHART_PALETTE = [
  '#38BDF8',
  '#34D399',
  '#FBBF24',
  '#A78BFA',
  '#FB7185',
  '#2DD4BF',
  '#F97316',
  '#60A5FA',
  '#EC4899',
  '#94A3B8',
] as const;

export const TRACE_SERVICE_PALETTE = [
  '#6366F1',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#06B6D4',
  '#8B5CF6',
  '#14B8A6',
] as const;

interface PaletteColorTokens {
  main: string;
  light: string;
  dark: string;
  contrastText: string;
}

export interface ThemeTokenSet extends SurfacePalette {
  primary: PaletteColorTokens;
  secondary: PaletteColorTokens;
  info: PaletteColorTokens;
  success: PaletteColorTokens;
  warning: PaletteColorTokens;
  error: PaletteColorTokens;
  textPrimary: string;
  textSecondary: string;
}

export const PALETTE_TOKENS: Record<ThemeMode, ThemeTokenSet> = {
  light: {
    bgCanvas: '#F5F6FA',
    bgSurface: '#FFFFFF',
    bgSidebar: '#FFFFFF',
    bgHeader: '#FFFFFF',
    bgSubtle: '#F8FAFC',
    bgHover: '#F1F5F9',
    bgActiveNav: '#F0EEFF',
    borderSubtle: '#E5E7EB',
    primary: {
      main: '#5B4FE9',
      light: '#7C72F2',
      dark: '#4338CA',
      contrastText: '#FFFFFF',
    },
    secondary: {
      main: '#0369A1',
      light: '#0EA5E9',
      dark: '#075985',
      contrastText: '#FFFFFF',
    },
    info: {
      main: '#2563EB',
      light: '#60A5FA',
      dark: '#1D4ED8',
      contrastText: '#FFFFFF',
    },
    success: {
      main: '#15803D',
      light: '#22C55E',
      dark: '#166534',
      contrastText: '#FFFFFF',
    },
    warning: {
      main: '#F59E0B',
      light: '#FBBF24',
      dark: '#B45309',
      contrastText: '#0F172A',
    },
    error: {
      main: '#DC2626',
      light: '#EF4444',
      dark: '#B91C1C',
      contrastText: '#FFFFFF',
    },
    textPrimary: '#1E293B',
    textSecondary: '#475569',
    chartBarPurple: '#6B5CE7',
    tableHeaderBg: '#F9FAFB',
  },
  dark: {
    bgCanvas: '#0B0F19',
    bgSurface: '#111827',
    bgSidebar: '#0F172A',
    bgHeader: '#111827',
    bgSubtle: '#1A2234',
    bgHover: '#1E293B',
    bgActiveNav: 'rgba(129, 140, 248, 0.16)',
    borderSubtle: 'rgba(148, 163, 184, 0.16)',
    primary: {
      main: '#818CF8',
      light: '#A5B4FC',
      dark: '#4F46E5',
      contrastText: '#0B0F19',
    },
    secondary: {
      main: '#38BDF8',
      light: '#7DD3FC',
      dark: '#0284C7',
      contrastText: '#0B0F19',
    },
    info: {
      main: '#60A5FA',
      light: '#93C5FD',
      dark: '#2563EB',
      contrastText: '#0B0F19',
    },
    success: {
      main: '#34D399',
      light: '#6EE7B7',
      dark: '#059669',
      contrastText: '#0B0F19',
    },
    warning: {
      main: '#FBBF24',
      light: '#FDE68A',
      dark: '#D97706',
      contrastText: '#0B0F19',
    },
    error: {
      main: '#F87171',
      light: '#FCA5A5',
      dark: '#DC2626',
      contrastText: '#0B0F19',
    },
    textPrimary: '#F1F5F9',
    textSecondary: '#94A3B8',
    chartBarPurple: '#818CF8',
    tableHeaderBg: '#161F30',
  },
};

export function readStoredThemeMode(): ThemeMode {
  try {
    const val = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'dark' || val === 'light') {
      return val;
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }
  return 'light';
}

export function buildAppThemeOptions(mode: ThemeMode): ThemeOptions {
  const tokens = PALETTE_TOKENS[mode];
  const thresholds = THRESHOLD_TOKENS[mode];

  return {
    palette: {
      mode,
      primary: tokens.primary,
      secondary: tokens.secondary,
      info: tokens.info,
      success: tokens.success,
      warning: tokens.warning,
      error: tokens.error,
      background: {
        default: tokens.bgCanvas,
        paper: tokens.bgSurface,
      },
      divider: tokens.borderSubtle,
      text: {
        primary: tokens.textPrimary,
        secondary: tokens.textSecondary,
      },
      surface: {
        bgCanvas: tokens.bgCanvas,
        bgSurface: tokens.bgSurface,
        bgSidebar: tokens.bgSidebar,
        bgHeader: tokens.bgHeader,
        bgSubtle: tokens.bgSubtle,
        bgHover: tokens.bgHover,
        bgActiveNav: tokens.bgActiveNav,
        borderSubtle: tokens.borderSubtle,
        chartBarPurple: tokens.chartBarPurple,
        tableHeaderBg: tokens.tableHeaderBg,
      },
      thresholds,
    },
    typography: {
      fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      h5: {
        fontSize: '1.125rem',
        fontWeight: 600,
        lineHeight: '26px',
        textTransform: 'none',
      },
      h6: {
        fontSize: '1rem',
        fontWeight: 600,
        lineHeight: '22px',
        textTransform: 'none',
      },
      subtitle2: {
        fontSize: '0.875rem',
        fontWeight: 600,
        lineHeight: '22px',
        letterSpacing: 'normal',
        textTransform: 'none',
      },
    },
    shape: {
      borderRadius: 8,
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: {
            backgroundColor: tokens.bgCanvas,
            color: tokens.textPrimary,
          },
        },
      },
      MuiPaper: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
            border: `1px solid ${tokens.borderSubtle}`,
            boxShadow: mode === 'light' ? '0 1px 2px rgba(15, 23, 42, 0.04)' : 'none',
          },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            backgroundColor: tokens.bgSurface,
            backgroundImage: 'none',
            border: `1px solid ${tokens.borderSubtle}`,
            boxShadow: mode === 'light' ? '0 1px 2px rgba(15, 23, 42, 0.04)' : 'none',
          },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: {
            backgroundColor: tokens.bgSurface,
            backgroundImage: 'none',
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            backgroundColor: tokens.bgSurface,
            backgroundImage: 'none',
          },
        },
      },
      MuiPopover: {
        styleOverrides: {
          paper: {
            backgroundColor: tokens.bgSurface,
            backgroundImage: 'none',
          },
        },
      },
      MuiMenu: {
        styleOverrides: {
          paper: {
            backgroundColor: tokens.bgSurface,
            backgroundImage: 'none',
          },
        },
      },
      MuiAlert: {
        styleOverrides: {
          root: {
            border: 'none',
            boxShadow: 'none',
            backgroundImage: 'none',
            borderRadius: 8,
            '& .MuiLink-root': {
              textDecoration: 'underline',
            },
          },
          outlined: ({ ownerState }: { ownerState: AlertProps }) => {
            const severityKey = ownerState.color ?? ownerState.severity ?? 'success';
            const colorToken =
              severityKey === 'info' ||
              severityKey === 'success' ||
              severityKey === 'warning' ||
              severityKey === 'error'
                ? tokens[severityKey]
                : tokens.success;
            return {
              border: `1px solid ${colorToken.main}`,
              color: tokens.textPrimary,
              '& .MuiAlert-icon': {
                color: colorToken.main,
              },
            };
          },
          standardInfo: {
            backgroundColor: alpha(tokens.info.main, mode === 'light' ? 0.08 : 0.14),
            color: tokens.textPrimary,
            '& .MuiAlert-icon': {
              color: tokens.info.main,
            },
          },
          standardSuccess: {
            backgroundColor: alpha(tokens.success.main, mode === 'light' ? 0.08 : 0.14),
            color: tokens.textPrimary,
            '& .MuiAlert-icon': {
              color: tokens.success.main,
            },
          },
          standardWarning: {
            backgroundColor: alpha(tokens.warning.main, mode === 'light' ? 0.12 : 0.14),
            color: tokens.textPrimary,
            '& .MuiAlert-icon': {
              color: tokens.warning.main,
            },
          },
          standardError: {
            backgroundColor: alpha(tokens.error.main, mode === 'light' ? 0.08 : 0.14),
            color: tokens.textPrimary,
            '& .MuiAlert-icon': {
              color: tokens.error.main,
            },
          },
        },
      },
      MuiTableCell: {
        styleOverrides: {
          head: {
            backgroundColor: tokens.tableHeaderBg,
            color: tokens.textSecondary,
            fontWeight: 600,
            fontSize: '0.75rem',
            borderBottom: `1px solid ${tokens.borderSubtle}`,
            paddingTop: 10,
            paddingBottom: 10,
          },
          body: {
            borderBottom: `1px solid ${tokens.borderSubtle}`,
            fontSize: '0.8125rem',
            paddingTop: 10,
            paddingBottom: 10,
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: ({ ownerState }) =>
            ownerState.size === 'small' && !ownerState.multiline
              ? {
                  height: 34,
                }
              : {},
          inputSizeSmall: ({ ownerState }) =>
            !ownerState.multiline
              ? {
                  paddingTop: 5,
                  paddingBottom: 5,
                }
              : {},
        },
      },
      MuiInputLabel: {
        styleOverrides: {
          sizeSmall: {
            '&:not(.MuiInputLabel-shrink)': {
              transform: 'translate(14px, 7px) scale(1)',
            },
          },
        },
      },
      MuiSelect: {
        styleOverrides: {
          select: ({ ownerState }) =>
            ownerState.size === 'small'
              ? {
                  minHeight: 'unset',
                  paddingTop: 5,
                  paddingBottom: 5,
                }
              : {},
        },
      },
      MuiButton: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontWeight: 600,
            borderRadius: 6,
            transition: 'none',
          },
          sizeSmall: {
            height: 34,
            paddingTop: 5,
            paddingBottom: 5,
          },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          sizeSmall: {
            width: 34,
            height: 34,
            padding: 5,
          },
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          sizeSmall: {
            height: 34,
            paddingTop: 5,
            paddingBottom: 5,
            textTransform: 'none',
            fontWeight: 600,
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            fontWeight: 500,
          },
          outlined: ({ ownerState }) =>
            mode === 'light' && ownerState.color === 'warning'
              ? {
                  color: tokens.warning.dark,
                  borderColor: tokens.warning.main,
                  '& .MuiChip-icon': {
                    color: tokens.warning.dark,
                  },
                }
              : {},
        },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            backgroundColor: mode === 'light' ? '#0F172A' : '#0B1220',
            color: '#F8FAFC',
            border: '1px solid rgba(148, 163, 184, 0.28)',
            borderRadius: 8,
            fontSize: '0.75rem',
            lineHeight: 1.45,
            padding: '6px 10px',
            boxShadow:
              mode === 'light'
                ? '0 10px 25px -5px rgba(15, 23, 42, 0.22)'
                : '0 12px 28px -4px rgba(0, 0, 0, 0.65)',
          },
          arrow: {
            color: mode === 'light' ? '#0F172A' : '#0B1220',
          },
        },
      },
    },
  };
}

export function createAppTheme(mode: ThemeMode): Theme {
  return createTheme(buildAppThemeOptions(mode));
}
