import {
  Box,
  Button,
  CircularProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { Virtualizer } from '@tanstack/react-virtual';
import ArrowDown from 'mdi-material-ui/ArrowDown';
import ArrowUp from 'mdi-material-ui/ArrowUp';
import type React from 'react';

import type { LiveLogOrder } from '@/lib/api/explorerDefaults';
import type { NormalizedLogEntry } from '../api/logDatasource';
import { toFlatLogRecord } from '../api/logDatasource';
import { readEntryFieldValue } from '../fieldDiscovery';
import { computeLiveLineNumber } from '../hooks/useLiveTail';
import { LevelBadge, formatCompactTs } from '../logsExplorerHelpers';

export interface LogsTableWindowState {
  containerRef: (el: HTMLDivElement | null) => void;
  onScroll: (e: React.UIEvent<HTMLDivElement>) => void;
  startIndex: number;
  endIndex: number;
  paddingTop: number;
  paddingBottom: number;
}

export interface LogsStreamViewsProps {
  liveMode: boolean;
  liveOrder?: LiveLogOrder;
  queuedCount?: number;
  isFullscreen?: boolean;
  loadingLogs: boolean;
  activeTargetName: string;
  effectiveQuery: string;
  entries: NormalizedLogEntry[];
  pagedEntries: NormalizedLogEntry[];
  page: number;
  rowsPerPage: number;
  displayMode: 'original' | 'table';
  tableColumns: string[];
  lineBreak: boolean;
  showLineNum: boolean;
  showLogTime: boolean;
  useUtc: boolean;
  selectedLogIndex: number | null;
  onSelectLogIndex: (index: number) => void;
  autoScroll: boolean;
  liveScrollContainerRef: React.RefObject<HTMLDivElement>;
  liveVirtualizer: Virtualizer<HTMLDivElement, Element>;
  onLiveScroll: () => void;
  onResumeLiveScroll: () => void;
  logsTableWindow: LogsTableWindowState;
}

export function LogsStreamViews({
  liveMode,
  liveOrder = 'newest-first',
  queuedCount = 0,
  isFullscreen = false,
  loadingLogs,
  activeTargetName,
  effectiveQuery,
  entries,
  pagedEntries,
  page,
  rowsPerPage,
  displayMode,
  tableColumns,
  lineBreak,
  showLineNum,
  showLogTime,
  useUtc,
  selectedLogIndex,
  onSelectLogIndex,
  autoScroll,
  liveScrollContainerRef,
  liveVirtualizer,
  onLiveScroll,
  onResumeLiveScroll,
  logsTableWindow,
}: LogsStreamViewsProps) {
  const muiTheme = useTheme();

  if (!liveMode && loadingLogs) {
    return (
      <Stack
        alignItems="center"
        justifyContent="center"
        spacing={1}
        sx={{ py: 8, ...(isFullscreen ? { flex: 1, minHeight: 0 } : {}) }}
      >
        <CircularProgress size={26} />
        <Typography variant="caption" color="text.secondary">
          Streaming LogsQL records from {activeTargetName}...
        </Typography>
      </Stack>
    );
  }

  if (entries.length === 0) {
    return (
      <Box sx={{ p: 4, textAlign: 'center', ...(isFullscreen ? { flex: 1, minHeight: 0, overflowY: 'auto' } : {}) }}>
        <Typography variant="body2" color="text.secondary">
          {liveMode ? (
            `Waiting for live logs matching "${effectiveQuery}"...`
          ) : (
            <>
              No logs matched query <code>{effectiveQuery}</code> in the selected time range.
            </>
          )}
        </Typography>
      </Box>
    );
  }

  if (liveMode) {
    return (
      <Box
        sx={{
          position: 'relative',
          ...(isFullscreen ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' } : {}),
        }}
      >
        <Box
          ref={liveScrollContainerRef}
          onScroll={onLiveScroll}
          data-testid="logs-live-scroll"
          sx={{
            ...(isFullscreen ? { flex: 1, minHeight: 0 } : { height: 560 }),
            overflowY: 'auto',
            overflowX: 'hidden',
            fontFamily: 'monospace',
          }}
        >
          <Box
            sx={{
              height: `${liveVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {liveVirtualizer.getVirtualItems().map((virtualRow) => {
              const idx = virtualRow.index;
              const entry = entries[idx];
              if (!entry) return null;
              const isSelected = selectedLogIndex === idx;
              return (
                <Box
                  key={virtualRow.key}
                  data-index={idx}
                  ref={liveVirtualizer.measureElement}
                  onClick={() => onSelectLogIndex(idx)}
                  sx={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualRow.start}px)`,
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 1.25,
                    px: 1.5,
                    py: 0.6,
                    cursor: 'pointer',
                    borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
                    bgcolor: isSelected ? muiTheme.palette.surface.bgActiveNav : 'transparent',
                    '&:hover': {
                      bgcolor: isSelected ? muiTheme.palette.surface.bgActiveNav : muiTheme.palette.surface.bgHover,
                    },
                  }}
                >
                  {showLineNum && (
                    <Typography
                      variant="caption"
                      sx={{ width: 44, flexShrink: 0, color: 'text.secondary', fontFamily: 'monospace', pt: 0.15 }}
                    >
                      {computeLiveLineNumber(entries.length, idx, liveOrder)}
                    </Typography>
                  )}
                  <Box sx={{ width: 58, flexShrink: 0, pt: 0.1 }}>
                    <LevelBadge level={entry.severity} />
                  </Box>
                  {showLogTime && (
                    <Typography
                      variant="caption"
                      sx={{
                        width: 138,
                        flexShrink: 0,
                        fontFamily: 'monospace',
                        color: 'text.secondary',
                        whiteSpace: 'nowrap',
                        pt: 0.15,
                      }}
                    >
                      {formatCompactTs(entry.timestamp, useUtc)}
                    </Typography>
                  )}
                  {displayMode === 'table' ? (
                    tableColumns.map((col) => {
                      const val = readEntryFieldValue(entry, col);
                      const isMessageCol = col === '_msg' || col === 'msg';
                      return (
                        <Typography
                          key={col}
                          variant="caption"
                          sx={{
                            ...(isMessageCol
                              ? { flex: 1, minWidth: 180 }
                              : { width: col === '_stream' ? 200 : 150, flexShrink: 0 }),
                            fontFamily: 'monospace',
                            fontSize: col === '_stream' ? 11 : 12,
                            color: col === '_stream' ? 'text.secondary' : 'text.primary',
                            whiteSpace: lineBreak ? 'pre-wrap' : 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            wordBreak: 'break-word',
                            pt: 0.1,
                          }}
                        >
                          {val || '-'}
                        </Typography>
                      );
                    })
                  ) : (
                    <Typography
                      variant="caption"
                      sx={{
                        flex: 1,
                        minWidth: 0,
                        fontFamily: 'monospace',
                        fontSize: 12,
                        color: 'text.primary',
                        whiteSpace: lineBreak ? 'pre-wrap' : 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        wordBreak: 'break-word',
                        pt: 0.1,
                      }}
                    >
                      {entry.message || JSON.stringify(entry.labels)}
                    </Typography>
                  )}
                </Box>
              );
            })}
          </Box>
        </Box>

        {!autoScroll && (
          <Box
            sx={{
              position: 'absolute',
              ...(liveOrder === 'newest-first' ? { top: 14 } : { bottom: 14 }),
              right: 20,
              zIndex: 4,
            }}
          >
            <Button
              size="small"
              variant="contained"
              color="warning"
              startIcon={liveOrder === 'newest-first' ? <ArrowUp fontSize="small" /> : <ArrowDown fontSize="small" />}
              onClick={onResumeLiveScroll}
              sx={{ boxShadow: 4 }}
            >
              {liveOrder === 'newest-first'
                ? queuedCount > 0
                  ? `Jump to Latest (+${queuedCount.toLocaleString()} new)`
                  : 'Jump to Latest'
                : 'Resume Live Scroll'}
            </Button>
          </Box>
        )}
      </Box>
    );
  }

  if (displayMode === 'original') {
    return (
      <TableContainer
        ref={logsTableWindow.containerRef}
        onScroll={logsTableWindow.onScroll}
        data-testid="logs-stream-scroll"
        sx={{
          ...(isFullscreen ? { flex: 1, minHeight: 0, maxHeight: 'none' } : { maxHeight: 580 }),
          flex: 1,
          overflowY: 'auto',
          overflowX: 'hidden',
        }}
      >
        <Table size="small" stickyHeader sx={{ tableLayout: 'fixed', width: '100%' }}>
          <TableHead>
            <TableRow>
              {showLineNum && <TableCell width={56}>Lines</TableCell>}
              <TableCell width={70}>Level</TableCell>
              {showLogTime && <TableCell width={160}>Log time</TableCell>}
              <TableCell>Log data</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {logsTableWindow.paddingTop > 0 && (
              <TableRow aria-hidden="true">
                <TableCell
                  colSpan={2 + (showLineNum ? 1 : 0) + (showLogTime ? 1 : 0)}
                  sx={{ height: logsTableWindow.paddingTop, p: 0, border: 0 }}
                />
              </TableRow>
            )}
            {pagedEntries.slice(logsTableWindow.startIndex, logsTableWindow.endIndex).map((entry, localIdx) => {
              const idx = logsTableWindow.startIndex + localIdx;
              const globalIndex = page * rowsPerPage + idx;
              const rowNumber = globalIndex + 1;
              const isSelected = selectedLogIndex === globalIndex;
              const flatRecord = toFlatLogRecord(entry);
              const extraFields = Object.entries(flatRecord)
                .filter(([k, v]) => k !== '_time' && k !== '_stream_id' && v !== '')
                .sort(([a], [b]) => a.localeCompare(b));

              return (
                <TableRow
                  key={`${entry.timestamp}-${rowNumber}`}
                  hover
                  selected={isSelected}
                  onClick={() => onSelectLogIndex(globalIndex)}
                  sx={{
                    cursor: 'pointer',
                    '&.Mui-selected': { bgcolor: muiTheme.palette.surface.bgActiveNav },
                  }}
                >
                  {showLineNum && (
                    <TableCell sx={{ fontFamily: 'monospace', color: 'text.secondary', verticalAlign: 'top', pt: 1 }}>
                      {rowNumber}
                    </TableCell>
                  )}
                  <TableCell sx={{ verticalAlign: 'top', pt: 0.9 }}>
                    <LevelBadge level={entry.severity} />
                  </TableCell>
                  {showLogTime && (
                    <TableCell
                      sx={{
                        fontFamily: 'monospace',
                        whiteSpace: 'nowrap',
                        verticalAlign: 'top',
                        pt: 1,
                        fontSize: 12,
                      }}
                    >
                      {formatCompactTs(entry.timestamp, useUtc)}
                    </TableCell>
                  )}
                  <TableCell sx={{ py: 0.65, overflow: 'hidden' }}>
                    <Box
                      sx={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 0.6,
                        alignItems: 'center',
                        maxHeight: lineBreak ? 'none' : 50,
                        overflow: 'hidden',
                      }}
                    >
                      {extraFields.map(([k, v]) => (
                        <Box
                          key={k}
                          sx={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            border: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
                            borderRadius: 1,
                            overflow: 'hidden',
                            fontSize: 11.5,
                            fontFamily: 'monospace',
                            maxWidth: lineBreak ? '100%' : 360,
                          }}
                        >
                          <Box
                            component="span"
                            sx={{
                              px: 0.65,
                              py: 0.1,
                              bgcolor: muiTheme.palette.surface.bgSubtle,
                              color: 'text.secondary',
                              borderRight: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
                              fontWeight: 600,
                              flexShrink: 0,
                            }}
                          >
                            {k}
                          </Box>
                          <Box
                            component="span"
                            sx={{
                              px: 0.65,
                              py: 0.1,
                              color: 'text.primary',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: lineBreak ? 'pre-wrap' : 'nowrap',
                              wordBreak: 'break-word',
                            }}
                          >
                            {String(v)}
                          </Box>
                        </Box>
                      ))}
                    </Box>
                  </TableCell>
                </TableRow>
              );
            })}
            {logsTableWindow.paddingBottom > 0 && (
              <TableRow aria-hidden="true">
                <TableCell
                  colSpan={2 + (showLineNum ? 1 : 0) + (showLogTime ? 1 : 0)}
                  sx={{ height: logsTableWindow.paddingBottom, p: 0, border: 0 }}
                />
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
    );
  }

  return (
    <TableContainer
      ref={logsTableWindow.containerRef}
      onScroll={logsTableWindow.onScroll}
      tabIndex={0}
      aria-label="Log records table"
      data-testid="logs-stream-scroll"
      sx={{
        ...(isFullscreen ? { flex: 1, minHeight: 0, maxHeight: 'none' } : { maxHeight: 580 }),
        flex: 1,
        overflowY: 'auto',
        overflowX: 'auto',
      }}
    >
      <Table size="small" stickyHeader sx={{ tableLayout: 'fixed', minWidth: '100%' }}>
        <TableHead>
          <TableRow>
            {showLineNum && <TableCell width={56}>Lines</TableCell>}
            <TableCell width={70}>Level</TableCell>
            {showLogTime && <TableCell width={160}>Log time</TableCell>}
            {tableColumns.map((col) => (
              <TableCell
                key={col}
                width={col === '_msg' || col === 'msg' ? 320 : col === '_stream' ? 210 : 170}
                sx={{ fontFamily: 'monospace', fontSize: 12 }}
              >
                {col}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {logsTableWindow.paddingTop > 0 && (
            <TableRow aria-hidden="true">
              <TableCell
                colSpan={1 + (showLineNum ? 1 : 0) + (showLogTime ? 1 : 0) + tableColumns.length}
                sx={{ height: logsTableWindow.paddingTop, p: 0, border: 0 }}
              />
            </TableRow>
          )}
          {pagedEntries.slice(logsTableWindow.startIndex, logsTableWindow.endIndex).map((entry, localIdx) => {
            const idx = logsTableWindow.startIndex + localIdx;
            const globalIndex = page * rowsPerPage + idx;
            const rowNumber = globalIndex + 1;
            const cellWrapSx = {
              whiteSpace: lineBreak ? 'pre-wrap' : 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              wordBreak: 'break-word',
              verticalAlign: 'top',
            } as const;
            return (
              <TableRow
                key={`${entry.timestamp}-${rowNumber}`}
                hover
                selected={selectedLogIndex === globalIndex}
                onClick={() => onSelectLogIndex(globalIndex)}
                sx={{
                  cursor: 'pointer',
                  '&.Mui-selected': { bgcolor: muiTheme.palette.surface.bgActiveNav },
                }}
              >
                {showLineNum && (
                  <TableCell sx={{ fontFamily: 'monospace', color: 'text.secondary', verticalAlign: 'top' }}>
                    {rowNumber}
                  </TableCell>
                )}
                <TableCell sx={{ verticalAlign: 'top' }}>
                  <LevelBadge level={entry.severity} />
                </TableCell>
                {showLogTime && (
                  <TableCell sx={{ fontFamily: 'monospace', whiteSpace: 'nowrap', verticalAlign: 'top', fontSize: 12 }}>
                    {formatCompactTs(entry.timestamp, useUtc)}
                  </TableCell>
                )}
                {tableColumns.map((col) => {
                  const val = readEntryFieldValue(entry, col);
                  return (
                    <TableCell
                      key={col}
                      sx={{
                        fontFamily: 'monospace',
                        fontSize: col === '_stream' ? 11 : 12,
                        color: col === '_stream' ? 'text.secondary' : 'text.primary',
                        ...cellWrapSx,
                      }}
                    >
                      {val || '-'}
                    </TableCell>
                  );
                })}
              </TableRow>
            );
          })}
          {logsTableWindow.paddingBottom > 0 && (
            <TableRow aria-hidden="true">
              <TableCell
                colSpan={1 + (showLineNum ? 1 : 0) + (showLogTime ? 1 : 0) + tableColumns.length}
                sx={{ height: logsTableWindow.paddingBottom, p: 0, border: 0 }}
              />
            </TableRow>
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
