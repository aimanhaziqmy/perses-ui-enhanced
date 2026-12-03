import { Box, Chip, Divider, Popover, Stack, Tooltip, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import DatabaseOutline from 'mdi-material-ui/DatabaseOutline';
import { useState } from 'react';

import type { ResolvedDashboardDatasource } from './resolveDashboardDatasources';

function scopeShortLabel(ds: ResolvedDashboardDatasource): string {
  switch (ds.scope) {
    case 'global':
      return 'Global';
    case 'project':
      return 'Project';
    case 'dashboard':
      return 'Dashboard';
    case 'unresolved':
      return 'Unresolved';
  }
}

function scopeDetailLabel(ds: ResolvedDashboardDatasource): string {
  switch (ds.scope) {
    case 'global':
      return 'Global';
    case 'project':
      return ds.project ? `Project: ${ds.project}` : 'Project';
    case 'dashboard':
      return 'Dashboard-local';
    case 'unresolved':
      return 'Unresolved';
  }
}

function formatPanelSummary(ds: ResolvedDashboardDatasource): string {
  const names = ds.panels.map((p) => p.title).join(', ');
  return `Used by ${ds.panels.length} panel${ds.panels.length === 1 ? '' : 's'}: ${names}`;
}

export function DashboardDatasourcesIndicator({
  datasources,
}: {
  datasources: ResolvedDashboardDatasource[];
}) {
  const theme = useTheme();
  const [anchorState, setAnchorState] = useState<{ el: HTMLElement; id: string } | null>(null);

  if (datasources.length === 0) {
    return null;
  }

  const open = Boolean(anchorState);
  const hasUnresolved = datasources.some((ds) => !ds.resolved);

  return (
    <>
      {datasources.length <= 2 ? (
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          {datasources.map((ds) => {
            const tooltipText = `${ds.pluginKind}${ds.viaDefaultFallback ? ' (default fallback)' : ''} · ${scopeDetailLabel(ds)} · ${formatPanelSummary(ds)}`;
            return (
              <Tooltip key={ds.id} title={tooltipText}>
                <Chip
                  size="small"
                  variant="outlined"
                  color={ds.resolved ? 'default' : 'warning'}
                  icon={<DatabaseOutline sx={{ fontSize: 14 }} />}
                  label={`${ds.displayName} (${scopeShortLabel(ds)})`}
                  aria-label={`Datasource ${ds.displayName} (${scopeShortLabel(ds)})`}
                  aria-haspopup="dialog"
                  aria-expanded={open && anchorState?.id === ds.id}
                  onClick={(e) => setAnchorState({ el: e.currentTarget, id: ds.id })}
                  sx={{ height: 24, fontSize: 11.5 }}
                />
              </Tooltip>
            );
          })}
        </Stack>
      ) : (
        <Tooltip title={`Click to inspect all ${datasources.length} datasources and panel usage`}>
          <Chip
            size="small"
            variant="outlined"
            color={hasUnresolved ? 'warning' : 'primary'}
            icon={<DatabaseOutline sx={{ fontSize: 14 }} />}
            label={`Datasources (${datasources.length})`}
            aria-label={`Inspect ${datasources.length} dashboard datasources`}
            aria-haspopup="dialog"
            aria-expanded={open && anchorState?.id === 'summary'}
            onClick={(e) => setAnchorState({ el: e.currentTarget, id: 'summary' })}
            sx={{ height: 24, fontSize: 11.5 }}
          />
        </Tooltip>
      )}

      <Popover
        open={open}
        anchorEl={anchorState?.el ?? null}
        onClose={() => setAnchorState(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{
          paper: {
            'aria-label': 'Dashboard datasources',
            sx: {
              width: 380,
              maxWidth: '90vw',
              p: 1.5,
              border: `1px solid ${theme.palette.surface.borderSubtle}`,
            },
          },
        }}
      >
        <Typography variant="subtitle2" fontWeight={700}>
          Dashboard Datasources ({datasources.length})
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          Resolved from dashboard, project, and global defaults
        </Typography>
        <Divider sx={{ my: 1 }} />
        <Stack spacing={1} sx={{ maxHeight: 320, overflowY: 'auto', pr: 0.5 }}>
          {datasources.map((ds) => (
            <Box
              key={ds.id}
              sx={{
                p: 1,
                borderRadius: 1,
                border: `1px solid ${theme.palette.surface.borderSubtle}`,
              }}
            >
              <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap>
                <Typography variant="body2" fontWeight={600} sx={{ wordBreak: 'break-word' }}>
                  {ds.displayName}
                </Typography>
                <Stack direction="row" spacing={0.5} alignItems="center">
                  {ds.viaDefaultFallback && (
                    <Chip size="small" variant="outlined" label="default" sx={{ height: 20, fontSize: 10.5 }} />
                  )}
                  <Chip
                    size="small"
                    variant="outlined"
                    color={ds.resolved ? 'default' : 'warning'}
                    label={scopeDetailLabel(ds)}
                    sx={{ height: 20, fontSize: 10.5 }}
                  />
                </Stack>
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, fontFamily: 'monospace' }}>
                {ds.pluginKind}
                {ds.name !== ds.displayName ? ` · ${ds.name}` : ''}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                Panels ({ds.panels.length}): {ds.panels.map((p) => p.title).join(', ')}
              </Typography>
            </Box>
          ))}
        </Stack>
      </Popover>
    </>
  );
}
