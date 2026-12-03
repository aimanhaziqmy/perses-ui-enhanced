import { CssBaseline, ThemeProvider } from '@mui/material';
import { QueryClientProvider } from '@tanstack/react-query';
import React, { useMemo } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { QueryParamProvider } from 'use-query-params';
import { ReactRouter6Adapter } from 'use-query-params/adapters/react-router-6';

import { AppErrorBoundary } from '@/components/ui/AppErrorBoundary';
import { createAppTheme, type ThemeMode } from '@/theme/appTheme';
import { queryClient } from './query-client';

export function AppProviders({
  themeMode,
  children,
}: {
  themeMode: ThemeMode;
  children: React.ReactNode;
}) {
  const muiTheme = useMemo(() => createAppTheme(themeMode), [themeMode]);

  return (
    <AppErrorBoundary>
      <BrowserRouter>
        <QueryClientProvider client={queryClient}>
          <QueryParamProvider adapter={ReactRouter6Adapter}>
            <ThemeProvider theme={muiTheme}>
              <CssBaseline enableColorScheme={true} />
              {children}
            </ThemeProvider>
          </QueryParamProvider>
        </QueryClientProvider>
      </BrowserRouter>
    </AppErrorBoundary>
  );
}
