import {
  Box,
  Chip,
  CircularProgress,
  Collapse,
  Divider,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useQuery } from '@tanstack/react-query';
import ChevronDown from 'mdi-material-ui/ChevronDown';
import ChevronLeft from 'mdi-material-ui/ChevronLeft';
import ChevronRight from 'mdi-material-ui/ChevronRight';
import Magnify from 'mdi-material-ui/Magnify';
import Minus from 'mdi-material-ui/Minus';
import Pin from 'mdi-material-ui/Pin';
import PinOutline from 'mdi-material-ui/PinOutline';
import Plus from 'mdi-material-ui/Plus';
import TableColumn from 'mdi-material-ui/TableColumn';
import { useMemo, useState } from 'react';

import type { DatasourceTarget } from '@/lib/api/datasources';
import { queryVictoriaLogsFieldValues } from '@/lib/api/logs';
import { queryKeys } from '@/lib/api/queryKeys';
import type { NormalizedLogEntry } from '../api/logDatasource';
import type { DiscoveredFieldInfo } from '../fieldDiscovery';
import { computeBatchFieldValues, mergeFieldValues } from '../fieldDiscovery';

export interface LogsFieldsSidebarProps {
  open: boolean;
  isFullscreen?: boolean;
  onToggleOpen: () => void;
  coreFields: DiscoveredFieldInfo[];
  contextFields: DiscoveredFieldInfo[];
  loadingFieldNames?: boolean;
  entries: NormalizedLogEntry[];
  activeTarget: DatasourceTarget | null;
  targetKey: string;
  effectiveQuery: string;
  startIso: string;
  endIso: string;
  executedNonce: number;
  selectedColumns: string[];
  onToggleColumn: (field: string) => void;
  onIncludeFilter: (field: string, value: string) => void;
  onExcludeFilter: (field: string, value: string) => void;
}

interface FieldRowProps {
  field: DiscoveredFieldInfo;
  isPinned: boolean;
  entries: NormalizedLogEntry[];
  activeTarget: DatasourceTarget | null;
  targetKey: string;
  effectiveQuery: string;
  startIso: string;
  endIso: string;
  executedNonce: number;
  onToggleColumn: (field: string) => void;
  onIncludeFilter: (field: string, value: string) => void;
  onExcludeFilter: (field: string, value: string) => void;
}

function FieldRow({
  field,
  isPinned,
  entries,
  activeTarget,
  targetKey,
  effectiveQuery,
  startIso,
  endIso,
  executedNonce,
  onToggleColumn,
  onIncludeFilter,
  onExcludeFilter,
}: FieldRowProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);

  const batchValues = useMemo(
    () => (expanded ? computeBatchFieldValues(entries, field.name) : []),
    [expanded, entries, field.name],
  );

  const { data: remoteValues = [], isFetching } = useQuery({
    queryKey: queryKeys.logsFieldValues(
      targetKey,
      field.name,
      effectiveQuery,
      startIso,
      endIso,
      executedNonce,
    ),
    queryFn: ({ signal }) =>
      queryVictoriaLogsFieldValues(effectiveQuery, field.name, startIso, endIso, activeTarget!, 15, signal),
    enabled: expanded && Boolean(activeTarget) && field.name !== '_time',
    staleTime: 15_000,
    retry: false,
  });

  const topValues = useMemo(
    () => mergeFieldValues(remoteValues, batchValues, 12),
    [remoteValues, batchValues],
  );

  return (
    <Box
      sx={{
        borderRadius: 1,
        border: `1px solid ${expanded ? theme.palette.surface.borderSubtle : 'transparent'}`,
        bgcolor: expanded ? theme.palette.surface.bgSubtle : 'transparent',
        mb: 0.25,
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.5}
        sx={{
          px: 0.75,
          py: 0.45,
          borderRadius: 1,
          cursor: 'pointer',
          '&:hover': { bgcolor: theme.palette.surface.bgHover },
        }}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <Box sx={{ display: 'inline-flex', color: 'text.secondary', flexShrink: 0 }}>
          {expanded ? <ChevronDown sx={{ fontSize: 15 }} /> : <ChevronRight sx={{ fontSize: 15 }} />}
        </Box>
        <Typography
          variant="caption"
          sx={{
            flex: 1,
            minWidth: 0,
            fontFamily: 'monospace',
            fontSize: 11.5,
            fontWeight: isPinned ? 700 : 500,
            color: isPinned ? 'primary.main' : 'text.primary',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={field.name}
        >
          {field.name}
        </Typography>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ fontFamily: 'monospace', fontSize: 10.5, flexShrink: 0 }}
        >
          {field.hits > 0 ? field.hits.toLocaleString() : field.batchCount}
        </Typography>
        {field.name !== '_time' && field.name !== 'level' && (
          <Tooltip title={isPinned ? `Unpin "${field.name}" column` : `Pin "${field.name}" as table column`}>
            <IconButton
              size="small"
              aria-label={isPinned ? `Unpin ${field.name}` : `Pin ${field.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleColumn(field.name);
              }}
              sx={{
                p: 0.25,
                color: isPinned ? 'primary.main' : 'text.secondary',
                opacity: isPinned ? 1 : 0.7,
                '&:hover': { opacity: 1 },
              }}
            >
              {isPinned ? <Pin sx={{ fontSize: 14 }} /> : <PinOutline sx={{ fontSize: 14 }} />}
            </IconButton>
          </Tooltip>
        )}
      </Stack>

      <Collapse in={expanded} unmountOnExit>
        <Box sx={{ px: 1, pb: 0.75, pt: 0.25 }}>
          {isFetching && topValues.length === 0 ? (
            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ py: 0.5 }}>
              <CircularProgress size={12} />
              <Typography variant="caption" color="text.secondary" fontSize={11}>
                Loading top values...
              </Typography>
            </Stack>
          ) : topValues.length === 0 ? (
            <Typography variant="caption" color="text.secondary" fontSize={11}>
              No values in range
            </Typography>
          ) : (
            <Stack spacing={0.35}>
              {topValues.map((item) => (
                <Stack
                  key={item.value}
                  direction="row"
                  alignItems="center"
                  spacing={0.5}
                  sx={{
                    px: 0.5,
                    py: 0.25,
                    borderRadius: 0.75,
                    bgcolor: theme.palette.surface.bgSurface,
                    border: `1px solid ${theme.palette.surface.borderSubtle}`,
                  }}
                >
                  <Typography
                    variant="caption"
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      fontFamily: 'monospace',
                      fontSize: 11,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={item.value}
                  >
                    {item.value}
                  </Typography>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ fontFamily: 'monospace', fontSize: 10, flexShrink: 0 }}
                  >
                    {item.hits.toLocaleString()}
                  </Typography>
                  <Tooltip title={`Include ${field.name}:="${item.value}"`}>
                    <IconButton
                      size="small"
                      aria-label={`Include ${field.name} ${item.value}`}
                      onClick={() => onIncludeFilter(field.name, item.value)}
                      sx={{ p: 0.2, color: 'success.main' }}
                    >
                      <Plus sx={{ fontSize: 13 }} />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={`Exclude NOT ${field.name}:="${item.value}"`}>
                    <IconButton
                      size="small"
                      aria-label={`Exclude ${field.name} ${item.value}`}
                      onClick={() => onExcludeFilter(field.name, item.value)}
                      sx={{ p: 0.2, color: 'error.main' }}
                    >
                      <Minus sx={{ fontSize: 13 }} />
                    </IconButton>
                  </Tooltip>
                </Stack>
              ))}
            </Stack>
          )}
        </Box>
      </Collapse>
    </Box>
  );
}

export function LogsFieldsSidebar({
  open,
  isFullscreen = false,
  onToggleOpen,
  coreFields,
  contextFields,
  loadingFieldNames = false,
  entries,
  activeTarget,
  targetKey,
  effectiveQuery,
  startIso,
  endIso,
  executedNonce,
  selectedColumns,
  onToggleColumn,
  onIncludeFilter,
  onExcludeFilter,
}: LogsFieldsSidebarProps) {
  const theme = useTheme();
  const [search, setSearch] = useState('');

  const normalizedSearch = search.trim().toLowerCase();
  const filteredCore = useMemo(
    () =>
      normalizedSearch
        ? coreFields.filter((f) => f.name.toLowerCase().includes(normalizedSearch))
        : coreFields,
    [coreFields, normalizedSearch],
  );
  const filteredContext = useMemo(
    () =>
      normalizedSearch
        ? contextFields.filter((f) => f.name.toLowerCase().includes(normalizedSearch))
        : contextFields,
    [contextFields, normalizedSearch],
  );

  const selectedSet = useMemo(() => new Set(selectedColumns), [selectedColumns]);

  if (!open) {
    return (
      <Box
        sx={{
          width: { xs: '100%', md: 38 },
          flexShrink: 0,
          borderRight: { md: `1px solid ${theme.palette.surface.borderSubtle}` },
          borderBottom: { xs: `1px solid ${theme.palette.surface.borderSubtle}`, md: 'none' },
          bgcolor: theme.palette.surface.bgSubtle,
          display: 'flex',
          flexDirection: { xs: 'row', md: 'column' },
          alignItems: 'center',
          py: 1,
          px: { xs: 1.5, md: 0.5 },
          gap: 1,
        }}
      >
        <Tooltip title="Show Fields sidebar">
          <IconButton size="small" onClick={onToggleOpen} aria-label="Expand fields sidebar">
            <ChevronRight fontSize="small" />
          </IconButton>
        </Tooltip>
        <Typography
          variant="caption"
          fontWeight={600}
          color="text.secondary"
          sx={{
            writingMode: { md: 'vertical-rl' },
            textOrientation: { md: 'mixed' },
            cursor: 'pointer',
            userSelect: 'none',
          }}
          onClick={onToggleOpen}
        >
          Fields ({coreFields.length + contextFields.length})
        </Typography>
      </Box>
    );
  }

  return (
    <Box
      sx={{
        width: { xs: '100%', md: 272 },
        flexShrink: 0,
        minHeight: 0,
        overflow: 'hidden',
        borderRight: { md: `1px solid ${theme.palette.surface.borderSubtle}` },
        borderBottom: { xs: `1px solid ${theme.palette.surface.borderSubtle}`, md: 'none' },
        bgcolor: theme.palette.surface.bgSurface,
        display: 'flex',
        flexDirection: 'column',
        maxHeight: isFullscreen ? { xs: 'min(220px, 44%)', md: 'none' } : { xs: 320, md: 580 },
        ...(isFullscreen ? { height: { md: '100%' } } : {}),
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{
          flexShrink: 0,
          px: 1.25,
          py: isFullscreen ? { xs: 0.5, md: 0.9 } : 0.9,
          borderBottom: `1px solid ${theme.palette.surface.borderSubtle}`,
          bgcolor: theme.palette.surface.bgSubtle,
        }}
      >
        <Stack direction="row" spacing={0.75} alignItems="center">
          <TableColumn sx={{ fontSize: 15, color: 'text.secondary' }} />
          <Typography variant="caption" fontWeight={700}>
            Fields
          </Typography>
          <Chip
            size="small"
            label={coreFields.length + contextFields.length}
            sx={{ height: 18, fontSize: 10, fontFamily: 'monospace' }}
          />
          {loadingFieldNames && <CircularProgress size={12} />}
        </Stack>
        <Tooltip title="Collapse Fields sidebar">
          <IconButton size="small" onClick={onToggleOpen} aria-label="Collapse fields sidebar">
            <ChevronLeft fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>

      <Box
        sx={{
          flexShrink: 0,
          p: isFullscreen ? { xs: 0.6, md: 1 } : 1,
          borderBottom: `1px solid ${theme.palette.surface.borderSubtle}`,
        }}
      >
        <TextField
          fullWidth
          size="small"
          placeholder="Search fields..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <Magnify sx={{ fontSize: 15, color: 'text.secondary' }} />
              </InputAdornment>
            ),
            sx: { fontSize: 12, '& input': { py: 0.55 } },
          }}
        />
      </Box>

      <Box data-testid="logs-fields-scroll" sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 0.75 }}>
        {filteredCore.length > 0 && (
          <Box sx={{ mb: 1 }}>
            <Typography
              variant="overline"
              color="text.secondary"
              sx={{ px: 0.75, fontSize: 10, fontWeight: 700, letterSpacing: '0.06em' }}
            >
              Core Fields ({filteredCore.length})
            </Typography>
            {filteredCore.map((field) => (
              <FieldRow
                key={field.name}
                field={field}
                isPinned={selectedSet.has(field.name)}
                entries={entries}
                activeTarget={activeTarget}
                targetKey={targetKey}
                effectiveQuery={effectiveQuery}
                startIso={startIso}
                endIso={endIso}
                executedNonce={executedNonce}
                onToggleColumn={onToggleColumn}
                onIncludeFilter={onIncludeFilter}
                onExcludeFilter={onExcludeFilter}
              />
            ))}
          </Box>
        )}

        {filteredCore.length > 0 && filteredContext.length > 0 && <Divider sx={{ my: 0.75 }} />}

        <Box>
          <Typography
            variant="overline"
            color="text.secondary"
            sx={{ px: 0.75, fontSize: 10, fontWeight: 700, letterSpacing: '0.06em' }}
          >
            Context / Discovered ({filteredContext.length})
          </Typography>
          {filteredContext.length === 0 ? (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 0.75, py: 0.5 }}>
              No matching fields
            </Typography>
          ) : (
            filteredContext.map((field) => (
              <FieldRow
                key={field.name}
                field={field}
                isPinned={selectedSet.has(field.name)}
                entries={entries}
                activeTarget={activeTarget}
                targetKey={targetKey}
                effectiveQuery={effectiveQuery}
                startIso={startIso}
                endIso={endIso}
                executedNonce={executedNonce}
                onToggleColumn={onToggleColumn}
                onIncludeFilter={onIncludeFilter}
                onExcludeFilter={onExcludeFilter}
              />
            ))
          )}
        </Box>
      </Box>
    </Box>
  );
}
