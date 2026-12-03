import { ThemeProvider, useTheme } from '@mui/material/styles';
import { FetchProvider } from '@perses-dev/client';
import { ChartsProvider, SnackbarProvider } from '@perses-dev/components';
import { HotkeysProvider } from '@perses-dev/dashboards';
import { PluginRegistry, ValidationProvider } from '@perses-dev/plugin-system';
import React, { useEffect, useMemo } from 'react';

import { acquireScopedProxyFetchInterceptor, persesFetchFn } from '@/lib/api/http';
import { createPersesChartsTheme, createPersesTheme, type ThemeMode } from '@/theme/persesTheme';
import { registerPersesHostModules } from './interop';
import { pluginLoader } from './plugin-registry';

let hostModulesRegistered = false;
function ensurePersesHostModulesRegistered(): void {
  if (hostModulesRegistered) return;
  hostModulesRegistered = true;
  registerPersesHostModules();
}

ensurePersesHostModulesRegistered();

export function PersesRuntimeBoundary({ children }: { children: React.ReactNode }) {
  const outerTheme = useTheme();
  const mode: ThemeMode = outerTheme.palette.mode === 'dark' ? 'dark' : 'light';

  const persesTheme = useMemo(() => createPersesTheme(mode), [mode]);
  const chartsTheme = useMemo(() => createPersesChartsTheme(persesTheme, mode), [persesTheme, mode]);

  useEffect(() => {
    return acquireScopedProxyFetchInterceptor();
  }, []);

  return (
    <FetchProvider fetchFn={persesFetchFn}>
      <ThemeProvider theme={persesTheme}>
        <ChartsProvider chartsTheme={chartsTheme} enablePinning={true}>
          <SnackbarProvider anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}>
            <HotkeysProvider>
              <PluginRegistry
                pluginLoader={pluginLoader}
                defaultPluginKinds={{
                  Panel: 'TimeSeriesChart',
                  TimeSeriesQuery: 'PrometheusTimeSeriesQuery',
                }}
              >
                <ValidationProvider>{children}</ValidationProvider>
              </PluginRegistry>
            </HotkeysProvider>
          </SnackbarProvider>
        </ChartsProvider>
      </ThemeProvider>
    </FetchProvider>
  );
}

export default PersesRuntimeBoundary;
