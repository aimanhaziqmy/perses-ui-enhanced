import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  FormControl,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useQuery } from '@tanstack/react-query';
import OpenInNew from 'mdi-material-ui/OpenInNew';
import Refresh from 'mdi-material-ui/Refresh';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { datasourceTargetKey, useDatasourceTargets } from '@/lib/api/datasources';
import { escapeLogsQLValue, queryVictoriaLogs } from '@/lib/api/logs';
import { queryKeys } from '@/lib/api/queryKeys';
import {
  QUERY_ACTIVITY_WINDOWS,
  type QueryActivitySummary,
  type QueryActivityWindow,
  buildQueryActivityFromStats,
} from './queryActivity';

function formatLatency(ms: number | null): string {
  if (ms === null) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

export function QueryActivityTab() {
  const theme = useTheme();
  const navigate = useNavigate();

  const { targets: vlTargets, isLoading: loadingDatasources } = useDatasourceTargets('VictoriaLogsDatasource');
  const [selectedTargetKey, setSelectedTargetKey] = useState<string>('');
  const [windowId, setWindowId] = useState<QueryActivityWindow>('24h');
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  useEffect(() => {
    if (vlTargets.length === 0) {
      setSelectedTargetKey('');
      return;
    }
    if (!selectedTargetKey || !vlTargets.some((t) => datasourceTargetKey(t) === selectedTargetKey)) {
      const def = vlTargets.find((t) => t.isDefault) ?? vlTargets[0];
      setSelectedTargetKey(datasourceTargetKey(def));
    }
  }, [vlTargets, selectedTargetKey]);

  const activeTarget = useMemo(
    () => vlTargets.find((t) => datasourceTargetKey(t) === selectedTargetKey) ?? vlTargets[0] ?? null,
    [vlTargets, selectedTargetKey],
  );

  const windowConfig = useMemo(
    () => QUERY_ACTIVITY_WINDOWS.find((w) => w.id === windowId) ?? QUERY_ACTIVITY_WINDOWS[1],
    [windowId],
  );

  const {
    data: summaryData,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery<QueryActivitySummary, Error>({
    queryKey: [...queryKeys.queryActivity(selectedTargetKey, windowId), refreshNonce],
    queryFn: async ({ signal }) => {
      const end = new Date();
      const start = new Date(end.getTime() - windowConfig.minutes * 60 * 1000);
      const startIso = start.toISOString();
      const endIso = end.toISOString();
      const target = activeTarget!;

      const [overviewRes, actorsRes, shapesRes, failedRes] = await Promise.all([
        queryVictoriaLogs(
          'audit_type:="perses_api" | stats count() as total, count() if (status:>=400) as errors, count_uniq(actor) as actors, quantile(0.5, request_time) as p50_s, quantile(0.95, request_time) as p95_s',
          10,
          startIso,
          endIso,
          target,
          { sortDesc: false, signal },
        ),
        queryVictoriaLogs(
          'audit_type:="perses_api" | stats by (actor) count() as count, count() if (status:>=400) as error_count, avg(request_time) as avg_s | sort by (count desc) limit 25',
          25,
          startIso,
          endIso,
          target,
          { sortDesc: false, signal },
        ),
        queryVictoriaLogs(
          'audit_type:="perses_api" | stats by (method, uri) count() as count, count() if (status:>=400) as error_count, quantile(0.95, request_time) as p95_s | sort by (count desc) limit 200',
          200,
          startIso,
          endIso,
          target,
          { sortDesc: false, signal },
        ),
        queryVictoriaLogs(
          'audit_type:="perses_api" AND status:>=400 | sort by (_time desc) limit 50',
          50,
          startIso,
          endIso,
          target,
          { sortDesc: true, signal },
        ),
      ]);

      return buildQueryActivityFromStats({
        overviewRows: overviewRes.entries,
        actorRows: actorsRes.entries,
        shapeRows: shapesRes.entries,
        failedEntries: failedRes.entries,
      });
    },
    enabled: Boolean(activeTarget),
    retry: false,
  });

  const summary = useMemo(
    () =>
      summaryData ??
      buildQueryActivityFromStats({ overviewRows: [], actorRows: [], shapeRows: [], failedEntries: [] }),
    [summaryData],
  );

  const openInLogs = (query: string) => {
    navigate(`/explore/logs?query=${encodeURIComponent(query)}`);
  };

  if (loadingDatasources) {
    return (
      <Card>
        <CardContent sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress size={28} />
        </CardContent>
      </Card>
    );
  }

  if (!activeTarget) {
    return (
      <Card>
        <CardContent>
          <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 0.5 }}>
            Query Activity &amp; Audit Analytics
          </Typography>
          <Alert
            severity="info"
            sx={{ mt: 1.5 }}
            action={
              <Button size="small" color="inherit" onClick={() => navigate('/datasources')}>
                Add data source
              </Button>
            }
          >
            No VictoriaLogs data source is configured. Add a <code>VictoriaLogsDatasource</code> in Integrations → Data
            sources to inspect <code>perses_api</code> audit analytics.
          </Alert>
        </CardContent>
      </Card>
    );
  }

  return (
    <Stack spacing={2}>
      <Card>
        <CardContent>
          <Stack
            direction={{ xs: 'column', md: 'row' }}
            spacing={1.5}
            alignItems={{ md: 'center' }}
            justifyContent="space-between"
          >
            <Box>
              <Typography variant="subtitle1" fontWeight={700}>
                Query Activity &amp; Audit Analytics
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Server-side VictoriaLogs <code>| stats</code> aggregation of <code>audit_type:=&quot;perses_api&quot;</code>{' '}
                gateway audit logs.
              </Typography>
            </Box>

            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              {vlTargets.length > 1 && (
                <FormControl size="small" sx={{ minWidth: 180 }}>
                  <Select
                    SelectDisplayProps={{ 'aria-label': 'VictoriaLogs datasource' }}
                    value={selectedTargetKey}
                    onChange={(e) => setSelectedTargetKey(e.target.value)}
                    sx={{ height: 32, fontSize: 12.5 }}
                  >
                    {vlTargets.map((t) => (
                      <MenuItem key={datasourceTargetKey(t)} value={datasourceTargetKey(t)} sx={{ fontSize: 12.5 }}>
                        {t.displayName} ({t.scope === 'global' ? 'Global' : t.project})
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              )}

              <ToggleButtonGroup
                size="small"
                exclusive
                value={windowId}
                onChange={(_, val: QueryActivityWindow | null) => {
                  if (val) setWindowId(val);
                }}
              >
                {QUERY_ACTIVITY_WINDOWS.map((w) => (
                  <ToggleButton key={w.id} value={w.id} sx={{ px: 1.25, py: 0.4, fontSize: 12 }}>
                    {w.id}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>

              <Button
                size="small"
                variant="outlined"
                startIcon={<Refresh fontSize="small" />}
                disabled={isFetching}
                onClick={() => {
                  setRefreshNonce((n) => n + 1);
                  void refetch();
                }}
                sx={{ height: 32 }}
              >
                {isFetching ? 'Loading...' : 'Refresh'}
              </Button>
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      {error && (
        <Alert severity="error">
          Failed to query VictoriaLogs audit logs: {error instanceof Error ? error.message : String(error)}
        </Alert>
      )}

      {isLoading ? (
        <Card>
          <CardContent sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
            <CircularProgress size={28} />
          </CardContent>
        </Card>
      ) : summary.totalQueries === 0 ? (
        <Alert
          severity="info"
          action={
            <Button size="small" color="inherit" onClick={() => openInLogs('audit_type:="perses_api"')}>
              Open in Logs
            </Button>
          }
        >
          No <code>audit_type:=&quot;perses_api&quot;</code> audit records found in the {windowConfig.label.toLowerCase()}.
        </Alert>
      ) : (
        <>
          {/* KPI Summary Cards */}
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' },
              gap: 1.5,
            }}
          >
            <Card>
              <CardContent sx={{ py: 1.75 }}>
                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                  Active Actors
                </Typography>
                <Typography variant="h5" fontWeight={800} sx={{ mt: 0.5 }}>
                  {summary.activeActors.toLocaleString()}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Unique users / tokens in {windowId}
                </Typography>
              </CardContent>
            </Card>

            <Card>
              <CardContent sx={{ py: 1.75 }}>
                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                  Total Queries
                </Typography>
                <Typography variant="h5" fontWeight={800} sx={{ mt: 0.5 }}>
                  {summary.totalQueries.toLocaleString()}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {windowConfig.label}
                </Typography>
              </CardContent>
            </Card>

            <Card>
              <CardContent sx={{ py: 1.75 }}>
                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                  Latency (p50 / p95)
                </Typography>
                <Typography variant="h5" fontWeight={800} sx={{ mt: 0.5 }}>
                  {formatLatency(summary.p50LatencyMs)} / {formatLatency(summary.p95LatencyMs)}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Gateway <code>request_time</code>
                </Typography>
              </CardContent>
            </Card>

            <Card>
              <CardContent sx={{ py: 1.75 }}>
                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                  Failure Rate (status &gt;= 400)
                </Typography>
                <Typography
                  variant="h5"
                  fontWeight={800}
                  color={summary.failureRatePct > 5 ? 'error.main' : 'text.primary'}
                  sx={{ mt: 0.5 }}
                >
                  {summary.failureRatePct.toFixed(1)}%
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {summary.failedCount.toLocaleString()} failed request{summary.failedCount === 1 ? '' : 's'}
                </Typography>
              </CardContent>
            </Card>
          </Box>

          {/* Top Actors & Top Query Shapes */}
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', lg: '5fr 7fr' },
              gap: 1.5,
            }}
          >
            <Card>
              <CardContent>
                <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
                  Top Actors
                </Typography>
                <TableContainer tabIndex={0} aria-label="Top actors table" sx={{ maxHeight: 320 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell>Actor</TableCell>
                        <TableCell align="right">Queries</TableCell>
                        <TableCell align="right">Errors</TableCell>
                        <TableCell align="right">Avg Latency</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {summary.topActors.slice(0, 15).map((row) => (
                        <TableRow key={row.actor} hover>
                          <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{row.actor}</TableCell>
                          <TableCell align="right">{row.count}</TableCell>
                          <TableCell align="right">
                            {row.errorCount > 0 ? (
                              <Chip size="small" color="error" label={row.errorCount} sx={{ height: 20, fontSize: 11 }} />
                            ) : (
                              '0'
                            )}
                          </TableCell>
                          <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: 12 }}>
                            {formatLatency(row.avgLatencyMs)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </CardContent>
            </Card>

            <Card>
              <CardContent>
                <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
                  Top Query Shapes / Paths
                </Typography>
                <TableContainer tabIndex={0} aria-label="Top query shapes table" sx={{ maxHeight: 320 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell>Method &amp; Normalized Shape</TableCell>
                        <TableCell align="right">Count</TableCell>
                        <TableCell align="right">Errors</TableCell>
                        <TableCell align="right">p95</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {summary.topQueryShapes.slice(0, 15).map((row) => (
                        <TableRow key={`${row.method}:${row.shape}`} hover>
                          <TableCell sx={{ maxWidth: 360 }}>
                            <Stack direction="row" spacing={0.75} alignItems="center">
                              <Chip size="small" label={row.method} variant="outlined" sx={{ height: 20, fontSize: 10.5 }} />
                              <Tooltip title={row.shape}>
                                <Typography
                                  variant="caption"
                                  sx={{
                                    fontFamily: 'monospace',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    display: 'block',
                                  }}
                                >
                                  {row.shape}
                                </Typography>
                              </Tooltip>
                            </Stack>
                          </TableCell>
                          <TableCell align="right">{row.count}</TableCell>
                          <TableCell align="right">{row.errorCount}</TableCell>
                          <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: 12 }}>
                            {formatLatency(row.p95LatencyMs)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </CardContent>
            </Card>
          </Box>

          {/* Recent Failed Requests */}
          <Card>
            <CardContent>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                <Typography variant="subtitle2" fontWeight={700}>
                  Recent Failed Requests ({summary.failedCount})
                </Typography>
                <Button
                  size="small"
                  variant="text"
                  endIcon={<OpenInNew sx={{ fontSize: 14 }} />}
                  onClick={() => openInLogs('audit_type:="perses_api" status:>=400')}
                >
                  Open all failures in Logs
                </Button>
              </Stack>

              {summary.recentFailedRequests.length === 0 ? (
                <Box
                  sx={{
                    py: 2.5,
                    px: 2,
                    borderRadius: 1,
                    bgcolor: theme.palette.surface.bgSubtle,
                    border: `1px solid ${theme.palette.surface.borderSubtle}`,
                  }}
                >
                  <Typography variant="body2" color="text.secondary">
                    No failed requests (HTTP status &gt;= 400) in the selected window.
                  </Typography>
                </Box>
              ) : (
                <TableContainer tabIndex={0} aria-label="Recent failed requests table" sx={{ maxHeight: 340 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell>Timestamp</TableCell>
                        <TableCell>Actor</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell>Request</TableCell>
                        <TableCell align="right">Latency</TableCell>
                        <TableCell align="right">Investigate</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {summary.recentFailedRequests.slice(0, 25).map((req, idx) => {
                        const logsQuery = `audit_type:="perses_api" actor:="${escapeLogsQLValue(req.actor)}" status:=${req.status}`;
                        return (
                          <TableRow key={`${req.timestamp}-${req.actor}-${idx}`} hover>
                            <TableCell sx={{ fontFamily: 'monospace', fontSize: 11.5, whiteSpace: 'nowrap' }}>
                              {req.timestamp || '—'}
                            </TableCell>
                            <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{req.actor}</TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                color={req.status >= 500 ? 'error' : 'warning'}
                                label={req.status}
                                sx={{ height: 20, fontSize: 11, fontFamily: 'monospace' }}
                              />
                            </TableCell>
                            <TableCell sx={{ maxWidth: 380 }}>
                              <Tooltip title={req.decodedUri}>
                                <Typography
                                  variant="caption"
                                  sx={{
                                    fontFamily: 'monospace',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    display: 'block',
                                  }}
                                >
                                  {req.method} {req.shape}
                                </Typography>
                              </Tooltip>
                            </TableCell>
                            <TableCell align="right" sx={{ fontFamily: 'monospace', fontSize: 12 }}>
                              {formatLatency(req.latencyMs)}
                            </TableCell>
                            <TableCell align="right">
                              <Button
                                size="small"
                                variant="text"
                                endIcon={<OpenInNew sx={{ fontSize: 13 }} />}
                                onClick={() => openInLogs(logsQuery)}
                                sx={{ fontSize: 11.5, whiteSpace: 'nowrap' }}
                              >
                                Open in Logs
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </Stack>
  );
}
