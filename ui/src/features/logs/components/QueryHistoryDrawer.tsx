import {
  Box,
  Button,
  Chip,
  Drawer,
  IconButton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import Close from 'mdi-material-ui/Close';
import { useMemo, useState } from 'react';

import { TIME_RANGES, formatCompactTs } from '../logsExplorerHelpers';
import type { QueryHistoryEntry } from '../queryHistory';
import { filterQueryHistory } from '../queryHistory';

function formatRangeLabel(minutes: number): string {
  const preset = TIME_RANGES.find((r) => r.minutes === minutes);
  if (preset) return preset.label;
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

export interface QueryHistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  entries: QueryHistoryEntry[];
  useUtc: boolean;
  resolveTargetLabel?: (targetKey: string) => string;
  onLoadInActiveTab: (entry: QueryHistoryEntry) => void;
  onOpenInNewTab: (entry: QueryHistoryEntry) => void;
  onClearHistory: () => void;
}

export function QueryHistoryDrawer({
  open,
  onClose,
  entries,
  useUtc,
  resolveTargetLabel,
  onLoadInActiveTab,
  onOpenInNewTab,
  onClearHistory,
}: QueryHistoryDrawerProps) {
  const theme = useTheme();
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => filterQueryHistory(entries, search), [entries, search]);

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      PaperProps={{
        sx: {
          width: { xs: '100vw', sm: 500 },
          maxWidth: '100vw',
          bgcolor: theme.palette.surface.bgSurface,
          display: 'flex',
          flexDirection: 'column',
        },
      }}
    >
      <Box
        sx={{
          px: 2.5,
          py: 1.5,
          borderBottom: `1px solid ${theme.palette.surface.borderSubtle}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1.5,
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="subtitle1" fontWeight={700}>
            Query History
          </Typography>
          <Chip
            size="small"
            variant="outlined"
            label={`${entries.length} / 100`}
            sx={{ height: 20, fontSize: 11, fontFamily: 'monospace' }}
          />
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <Button
            size="small"
            color="error"
            variant="text"
            disabled={entries.length === 0}
            onClick={onClearHistory}
            sx={{ fontSize: 12 }}
          >
            Clear history
          </Button>
          <IconButton size="small" onClick={onClose} aria-label="Close query history drawer">
            <Close fontSize="small" />
          </IconButton>
        </Stack>
      </Box>

      <Box sx={{ px: 2.5, py: 1.25, borderBottom: `1px solid ${theme.palette.surface.borderSubtle}` }}>
        <TextField
          fullWidth
          size="small"
          placeholder="Search query or datasource..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </Box>

      <Box sx={{ flex: 1, overflowY: 'auto', p: 2 }}>
        {filtered.length === 0 ? (
          <Box sx={{ py: 6, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              {entries.length === 0
                ? 'No query runs recorded yet.'
                : 'No history entries match your search.'}
            </Typography>
          </Box>
        ) : (
          <Stack spacing={1.25}>
            {filtered.map((item) => {
              const targetLabel = resolveTargetLabel ? resolveTargetLabel(item.targetKey) : item.targetKey;
              return (
                <Box
                  key={item.id}
                  sx={{
                    p: 1.25,
                    borderRadius: 1.25,
                    border: `1px solid ${theme.palette.surface.borderSubtle}`,
                    bgcolor: theme.palette.surface.bgSubtle,
                  }}
                >
                  <Stack
                    direction="row"
                    justifyContent="space-between"
                    alignItems="center"
                    spacing={1}
                    sx={{ mb: 0.75 }}
                    flexWrap="wrap"
                  >
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ fontFamily: 'monospace', fontSize: 11 }}
                    >
                      {formatCompactTs(item.timestamp, useUtc)}
                    </Typography>
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                      <Chip
                        size="small"
                        variant="outlined"
                        label={formatRangeLabel(item.rangeMinutes)}
                        sx={{ height: 18, fontSize: 10.5 }}
                      />
                      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>
                        {item.durationMs} ms · {item.count.toLocaleString()} logs
                      </Typography>
                    </Stack>
                  </Stack>

                  <Typography
                    variant="body2"
                    sx={{
                      fontFamily: 'monospace',
                      fontSize: 12,
                      wordBreak: 'break-word',
                      whiteSpace: 'pre-wrap',
                      mb: 1,
                    }}
                  >
                    {item.query}
                  </Typography>

                  <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      noWrap
                      title={item.targetKey}
                      sx={{ fontSize: 11, maxWidth: 220 }}
                    >
                      {targetLabel || 'Default datasource'}
                    </Typography>
                    <Stack direction="row" spacing={0.75}>
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={() => onOpenInNewTab(item)}
                        sx={{ py: 0.2, px: 1, fontSize: 11.5 }}
                      >
                        New tab
                      </Button>
                      <Button
                        size="small"
                        variant="contained"
                        onClick={() => onLoadInActiveTab(item)}
                        sx={{ py: 0.2, px: 1.25, fontSize: 11.5 }}
                      >
                        Load
                      </Button>
                    </Stack>
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>
    </Drawer>
  );
}
