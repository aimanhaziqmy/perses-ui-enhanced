import { Alert, AlertTitle, Box, Button } from '@mui/material';
import React from 'react';

export function AppErrorAlert({ error, onReset }: { error: Error; onReset?: () => void }) {
  return (
    <Box sx={{ p: 2 }}>
      <Alert
        severity="error"
        action={
          onReset ? (
            <Button color="inherit" size="small" onClick={onReset}>
              Retry
            </Button>
          ) : undefined
        }
      >
        <AlertTitle>Something went wrong</AlertTitle>
        {error?.message || 'An unexpected rendering error occurred.'}
      </Alert>
    </Box>
  );
}

interface AppErrorBoundaryState {
  error: Error | null;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  private handleReset = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return <AppErrorAlert error={this.state.error} onReset={this.handleReset} />;
    }
    return this.props.children;
  }
}
