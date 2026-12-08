import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  FormControl,
  IconButton,
  ListSubheader,
  Menu,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import Download from 'mdi-material-ui/Download';
import Refresh from 'mdi-material-ui/Refresh';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { datasourceTargetKey, useDatasourceTargets } from '@/lib/api/datasources';
import type { VictoriaLogsQueryResult } from '@/lib/api/logs';
import { queryVictoriaLogs } from '@/lib/api/logs';
import { queryKeys } from '@/lib/api/queryKeys';
import type { ExportFormat } from '@/lib/export/exportRecords';
import { exportRecordsToFile } from '@/lib/export/exportRecords';

function formatTs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

export function ClusterEventsTab({
  onFeedback,
}: {
  onFeedback: (msg: { kind: 'success' | 'error'; text: string } | null) => void;
}) {
  const muiTheme = useTheme();
  const navigate = useNavigate();

  const [eventsQuery, setEventsQuery] = useState<string>('stream:="k8s_events"');
  const [selectedVlKey, setSelectedVlKey] = useState<string>('');
  const [searchText, setSearchText] = useState<string>('');
  const [eventsExportAnchorEl, setEventsExportAnchorEl] = useState<HTMLElement | null>(null);
  const [exportingEvents, setExportingEvents] = useState(false);

  const { targets: vlTargets, isLoading: loadingTargets } = useDatasourceTargets('VictoriaLogsDatasource');

  useEffect(() => {
    if (vlTargets.length === 0) {
      setSelectedVlKey('');
      return;
    }
    if (!selectedVlKey || !vlTargets.some((t) => datasourceTargetKey(t) === selectedVlKey)) {
      const def = vlTargets.find((t) => t.isDefault) ?? vlTargets[0];
      setSelectedVlKey(datasourceTargetKey(def));
    }
  }, [vlTargets, selectedVlKey]);

  const activeVlTarget = useMemo(
    () => vlTargets.find((t) => datasourceTargetKey(t) === selectedVlKey) ?? vlTargets[0] ?? null,
    [vlTargets, selectedVlKey],
  );

  const {
    data: eventsResult,
    isInitialLoading: loadingEvents,
    isFetching: fetchingEvents,
    error: eventsError,
    refetch: refetchEvents,
  } = useQuery<VictoriaLogsQueryResult, Error>({
    queryKey: queryKeys.k8sEventsTab(selectedVlKey, eventsQuery),
    queryFn: () => {
      const startIso = new Date(Date.now() - 6 * 3600 * 1000).toISOString();
      const endIso = new Date().toISOString();
      return queryVictoriaLogs(eventsQuery, 150, startIso, endIso, activeVlTarget!);
    },
    refetchInterval: 30000,
    enabled: Boolean(activeVlTarget),
  });

  const events = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = eventsResult?.entries ?? [];
    if (!q) return list;
    return list.filter((e) => JSON.stringify(e).toLowerCase().includes(q));
  }, [eventsResult, searchText]);

  const handleExportEvents = async (format: ExportFormat, scope: 'loaded' | 'full') => {
    setEventsExportAnchorEl(null);
    if (!activeVlTarget) return;
    setExportingEvents(true);
    try {
      let records = events;
      if (scope === 'full') {
        const startIso = new Date(Date.now() - 6 * 3600 * 1000).toISOString();
        const endIso = new Date().toISOString();
        const res = await queryVictoriaLogs(eventsQuery, 5000, startIso, endIso, activeVlTarget);
        const q = searchText.trim().toLowerCase();
        records = q
          ? res.entries.filter((e) => JSON.stringify(e).toLowerCase().includes(q))
          : res.entries;
      }
      const count = exportRecordsToFile(records as Record<string, unknown>[], format, 'cluster-events-export');
      onFeedback({
        kind: 'success',
        text: `Exported ${count.toLocaleString()} cluster event${count === 1 ? '' : 's'} as ${format.toUpperCase()}.`,
      });
    } catch (err) {
      onFeedback({
        kind: 'error',
        text: `Events export failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setExportingEvents(false);
    }
  };

  return (
    <Card
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: { xs: 'auto', md: 'calc(100vh - 96px)' },
        minHeight: 420,
      }}
    >
      <Box
        sx={{
          p: 1.5,
          borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 1.25,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" sx={{ flex: 1 }}>
          <IconButton
            size="small"
            aria-label="Refresh cluster events"
            onClick={() => void refetchEvents()}
            disabled={fetchingEvents || !activeVlTarget}
            sx={{ border: `1px solid ${muiTheme.palette.surface.borderSubtle}`, borderRadius: 1 }}
          >
            <Refresh fontSize="small" />
          </IconButton>

          {vlTargets.length > 0 && (
            <FormControl size="small" sx={{ minWidth: 180 }}>
              <Select
                SelectDisplayProps={{ 'aria-label': 'VictoriaLogs datasource' }}
                value={selectedVlKey}
                onChange={(e) => setSelectedVlKey(e.target.value)}
              >
                {vlTargets.map((t) => (
                  <MenuItem key={datasourceTargetKey(t)} value={datasourceTargetKey(t)}>
                    {t.displayName} ({t.scope === 'global' ? 'Global' : t.project})
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}

          <TextField
            size="small"
            label="Event LogsQL query"
            value={eventsQuery}
            onChange={(e) => setEventsQuery(e.target.value)}
            sx={{ width: { xs: '100%', sm: 240 }, '& .MuiInputBase-input': { fontFamily: 'monospace', fontSize: 12.5 } }}
          />

          <TextField
            size="small"
            placeholder="Filter results (pod, reason, message)..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            sx={{ width: { xs: '100%', sm: 260 }, '& .MuiInputBase-input': { fontSize: 13 } }}
          />
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <Chip
            size="small"
            variant="outlined"
            color="primary"
            label={`Events (6h): ${events.length}`}
            sx={{ height: 26, fontSize: 11.5 }}
          />
          <Button
            size="small"
            variant="outlined"
            startIcon={exportingEvents ? <CircularProgress size={14} color="inherit" /> : <Download fontSize="small" />}
            disabled={exportingEvents || !activeVlTarget}
            onClick={(e) => setEventsExportAnchorEl(e.currentTarget)}
          >
            {exportingEvents ? 'Exporting...' : 'Export'}
          </Button>
          <Menu
            anchorEl={eventsExportAnchorEl}
            open={Boolean(eventsExportAnchorEl)}
            onClose={() => setEventsExportAnchorEl(null)}
          >
            <ListSubheader sx={{ lineHeight: '28px', fontSize: 11 }}>
              Current results ({events.length} rows)
            </ListSubheader>
            <MenuItem disabled={events.length === 0} onClick={() => void handleExportEvents('csv', 'loaded')}>
              Export current as CSV
            </MenuItem>
            <MenuItem disabled={events.length === 0} onClick={() => void handleExportEvents('json', 'loaded')}>
              Export current as JSON
            </MenuItem>
            <MenuItem disabled={events.length === 0} onClick={() => void handleExportEvents('jsonl', 'loaded')}>
              Export current as JSONL (NDJSON)
            </MenuItem>
            <ListSubheader sx={{ lineHeight: '28px', fontSize: 11 }}>
              Full 6h range (up to 5,000 events)
            </ListSubheader>
            <MenuItem onClick={() => void handleExportEvents('csv', 'full')}>
              Export 6h range as CSV
            </MenuItem>
            <MenuItem onClick={() => void handleExportEvents('json', 'full')}>
              Export 6h range as JSON
            </MenuItem>
            <MenuItem onClick={() => void handleExportEvents('jsonl', 'full')}>
              Export 6h range as JSONL (NDJSON)
            </MenuItem>
          </Menu>
        </Stack>
      </Box>

      {vlTargets.length === 0 && !loadingTargets ? (
        <Box sx={{ p: 4, textAlign: 'center', flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Alert
            severity="info"
            action={
              <Button size="small" color="inherit" onClick={() => navigate('/datasources')}>
                Add data source
              </Button>
            }
          >
            No VictoriaLogs data source is configured. Add one in Integrations → Data sources to inspect cluster
            events.
          </Alert>
        </Box>
      ) : (
        <>
          {eventsError && (
            <Box sx={{ p: 2 }}>
              <Alert severity="error">Failed to load events: {eventsError.message}</Alert>
            </Box>
          )}

          {loadingEvents ? (
            <Stack alignItems="center" justifyContent="center" sx={{ flex: 1, py: 8 }}>
              <CircularProgress size={28} />
            </Stack>
          ) : (
            <TableContainer
              tabIndex={0}
              aria-label="Cluster events table"
              sx={{ flex: 1, minHeight: 0, maxHeight: { xs: 560, md: 'none' }, overflow: 'auto' }}
            >
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell width={170}>Time</TableCell>
                    <TableCell width={100}>Severity</TableCell>
                    <TableCell width={160}>Namespace / Object</TableCell>
                    <TableCell>Message</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {events.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} align="center" sx={{ py: 4 }}>
                        <Typography variant="body2" color="text.secondary">
                          No events matched <code>{eventsQuery}</code> in the last 6 hours.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ) : (
                    events.map((ev, idx) => {
                      const isWarn =
                        String(ev.type || ev._msg || '')
                          .toLowerCase()
                          .includes('warn') || String(ev._msg || '').toLowerCase().includes('error');
                      return (
                        <TableRow key={`${ev._time}-${idx}`} hover>
                          <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>
                            {formatTs(ev._time)}
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              label={ev.type || (isWarn ? 'Warning' : 'Normal')}
                              color={isWarn ? 'warning' : 'success'}
                              variant="outlined"
                              sx={{ height: 22, fontSize: 11 }}
                            />
                          </TableCell>
                          <TableCell sx={{ fontFamily: 'monospace', fontSize: 11.5 }}>
                            {[
                              ev['involvedObject.namespace'] || ev['kubernetes.pod_namespace'],
                              ev['involvedObject.name'],
                            ]
                              .filter(Boolean)
                              .join(' / ') || ev._stream}
                          </TableCell>
                          <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{ev._msg}</TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
    </Card>
  );
}
