import { Box, Button, Card, Chip, Stack, TablePagination, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { Virtualizer } from '@tanstack/react-virtual';
import ArrowLeft from 'mdi-material-ui/ArrowLeft';
import ArrowRight from 'mdi-material-ui/ArrowRight';
import type React from 'react';

import type { DatasourceTarget } from '@/lib/api/datasources';
import type { LiveLogOrder } from '@/lib/api/explorerDefaults';
import type { ExportFormat } from '@/lib/export/exportRecords';
import type { NormalizedLogEntry } from '../api/logDatasource';
import type { DiscoveredFieldInfo } from '../fieldDiscovery';
import { LOG_BATCH_SIZE } from '../logsExplorerHelpers';
import { LogsFieldsSidebar } from './LogsFieldsSidebar';
import { LogsResultsToolbar } from './LogsResultsToolbar';
import { LogsStreamViews, type LogsTableWindowState } from './LogsStreamViews';

export interface LogsResultsCardProps {
  fieldsSidebarOpen: boolean;
  onToggleFieldsSidebar: () => void;
  allDiscoveredFieldNames: string[];
  coreFields: DiscoveredFieldInfo[];
  contextFields: DiscoveredFieldInfo[];
  loadingFieldNames: boolean;
  entries: NormalizedLogEntry[];
  pagedEntries: NormalizedLogEntry[];
  activeTarget: DatasourceTarget;
  selectedTargetKey: string;
  effectiveQuery: string;
  startIso: string;
  endIso: string;
  executedNonce: number;
  tableColumns: string[];
  onToggleTableColumn: (field: string) => void;
  onResetTableColumns: () => void;
  onIncludeFilter: (field: string, value: string) => void;
  onExcludeFilter: (field: string, value: string) => void;
  displayMode: 'original' | 'table';
  onChangeDisplayMode: (mode: 'original' | 'table') => void;
  lineBreak: boolean;
  onChangeLineBreak: (checked: boolean) => void;
  showLineNum: boolean;
  onChangeShowLineNum: (checked: boolean) => void;
  showLogTime: boolean;
  onChangeShowLogTime: (checked: boolean) => void;
  useUtc: boolean;
  liveMode: boolean;
  liveOrder: LiveLogOrder;
  onChangeLiveOrder: (order: LiveLogOrder) => void;
  queuedCount: number;
  loadingLogs: boolean;
  fetchingLogs: boolean;
  durationMs: number;
  autoScroll: boolean;
  onResumeLiveScroll: () => void;
  onClearLiveLogs: () => void;
  liveScrollContainerRef: React.RefObject<HTMLDivElement>;
  liveVirtualizer: Virtualizer<HTMLDivElement, Element>;
  onLiveScroll: () => void;
  selectedLogIndex: number | null;
  onSelectLogIndex: (index: number) => void;
  logsTableWindow: LogsTableWindowState;
  exportingLogs: boolean;
  exportProgressCount: number;
  exportAnchorEl: HTMLElement | null;
  onOpenExportMenu: (el: HTMLElement) => void;
  onCloseExportMenu: () => void;
  onCancelExport: () => void;
  onExportLogs: (format: ExportFormat, scope: 'loaded' | 'stream20k' | 'stream50k') => void;
  canCursorPage: boolean;
  cursorStackLength: number;
  hasOlderBatch: boolean;
  onResetToLatestBatch: () => void;
  onLoadNewerBatch: () => void;
  onLoadOlderBatch: () => void;
  page: number;
  onChangePage: (page: number) => void;
  rowsPerPage: number;
  onChangeRowsPerPage: (rowsPerPage: number) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  showQueryBarInFullscreen?: boolean;
  onToggleQueryBarInFullscreen?: () => void;
}

export function LogsResultsCard(props: LogsResultsCardProps) {
  const muiTheme = useTheme();
  const {
    fieldsSidebarOpen,
    onToggleFieldsSidebar,
    allDiscoveredFieldNames,
    coreFields,
    contextFields,
    loadingFieldNames,
    entries,
    pagedEntries,
    activeTarget,
    selectedTargetKey,
    effectiveQuery,
    startIso,
    endIso,
    executedNonce,
    tableColumns,
    onToggleTableColumn,
    onResetTableColumns,
    onIncludeFilter,
    onExcludeFilter,
    displayMode,
    onChangeDisplayMode,
    lineBreak,
    onChangeLineBreak,
    showLineNum,
    onChangeShowLineNum,
    showLogTime,
    onChangeShowLogTime,
    useUtc,
    liveMode,
    liveOrder,
    onChangeLiveOrder,
    queuedCount,
    loadingLogs,
    fetchingLogs,
    durationMs,
    autoScroll,
    onResumeLiveScroll,
    onClearLiveLogs,
    liveScrollContainerRef,
    liveVirtualizer,
    onLiveScroll,
    selectedLogIndex,
    onSelectLogIndex,
    logsTableWindow,
    exportingLogs,
    exportProgressCount,
    exportAnchorEl,
    onOpenExportMenu,
    onCloseExportMenu,
    onCancelExport,
    onExportLogs,
    canCursorPage,
    cursorStackLength,
    hasOlderBatch,
    onResetToLatestBatch,
    onLoadNewerBatch,
    onLoadOlderBatch,
    page,
    onChangePage,
    rowsPerPage,
    onChangeRowsPerPage,
    isFullscreen = false,
    onToggleFullscreen,
    showQueryBarInFullscreen = false,
    onToggleQueryBarInFullscreen,
  } = props;

  return (
    <Card
      sx={
        isFullscreen
          ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }
          : undefined
      }
    >
      <LogsResultsToolbar
        fieldsSidebarOpen={fieldsSidebarOpen}
        onToggleFieldsSidebar={onToggleFieldsSidebar}
        allDiscoveredFieldNames={allDiscoveredFieldNames}
        displayMode={displayMode}
        onChangeDisplayMode={onChangeDisplayMode}
        tableColumns={tableColumns}
        onToggleTableColumn={onToggleTableColumn}
        onResetTableColumns={onResetTableColumns}
        lineBreak={lineBreak}
        onChangeLineBreak={onChangeLineBreak}
        showLineNum={showLineNum}
        onChangeShowLineNum={onChangeShowLineNum}
        showLogTime={showLogTime}
        onChangeShowLogTime={onChangeShowLogTime}
        liveMode={liveMode}
        liveOrder={liveOrder}
        onChangeLiveOrder={onChangeLiveOrder}
        queuedCount={queuedCount}
        entriesCount={entries.length}
        autoScroll={autoScroll}
        onResumeLiveScroll={onResumeLiveScroll}
        onClearLiveLogs={onClearLiveLogs}
        durationMs={durationMs}
        hasActiveTarget={Boolean(activeTarget)}
        exportingLogs={exportingLogs}
        exportProgressCount={exportProgressCount}
        exportAnchorEl={exportAnchorEl}
        onOpenExportMenu={onOpenExportMenu}
        onCloseExportMenu={onCloseExportMenu}
        onCancelExport={onCancelExport}
        onExportLogs={onExportLogs}
        isFullscreen={isFullscreen}
        onToggleFullscreen={onToggleFullscreen}
        showQueryBarInFullscreen={showQueryBarInFullscreen}
        onToggleQueryBarInFullscreen={onToggleQueryBarInFullscreen}
      />

      <Stack
        direction={{ xs: 'column', md: 'row' }}
        alignItems="stretch"
        sx={isFullscreen ? { flex: 1, minHeight: 0, overflow: 'hidden' } : undefined}
      >
        <LogsFieldsSidebar
          open={fieldsSidebarOpen}
          isFullscreen={isFullscreen}
          onToggleOpen={onToggleFieldsSidebar}
          coreFields={coreFields}
          contextFields={contextFields}
          loadingFieldNames={loadingFieldNames}
          entries={entries}
          activeTarget={activeTarget}
          targetKey={selectedTargetKey}
          effectiveQuery={effectiveQuery}
          startIso={startIso}
          endIso={endIso}
          executedNonce={executedNonce}
          selectedColumns={tableColumns}
          onToggleColumn={onToggleTableColumn}
          onIncludeFilter={onIncludeFilter}
          onExcludeFilter={onExcludeFilter}
        />
        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            ...(isFullscreen ? { overflow: 'hidden' } : {}),
          }}
        >
          <LogsStreamViews
            liveMode={liveMode}
            liveOrder={liveOrder}
            queuedCount={queuedCount}
            isFullscreen={isFullscreen}
            loadingLogs={loadingLogs}
            activeTargetName={activeTarget.name}
            effectiveQuery={effectiveQuery}
            entries={entries}
            pagedEntries={pagedEntries}
            page={page}
            rowsPerPage={rowsPerPage}
            displayMode={displayMode}
            tableColumns={tableColumns}
            lineBreak={lineBreak}
            showLineNum={showLineNum}
            showLogTime={showLogTime}
            useUtc={useUtc}
            selectedLogIndex={selectedLogIndex}
            onSelectLogIndex={onSelectLogIndex}
            autoScroll={autoScroll}
            liveScrollContainerRef={liveScrollContainerRef}
            liveVirtualizer={liveVirtualizer}
            onLiveScroll={onLiveScroll}
            onResumeLiveScroll={onResumeLiveScroll}
            logsTableWindow={logsTableWindow}
          />
        </Box>
      </Stack>

      {!liveMode && (
        <Box
          sx={{
            flexShrink: 0,
            px: 2,
            py: 0.5,
            borderTop: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
          }}
        >
          {canCursorPage ? (
            <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
              <Chip
                size="small"
                variant="outlined"
                label={`Batch #${cursorStackLength + 1} \u00B7 up to ${LOG_BATCH_SIZE}/slice`}
                sx={{ fontFamily: 'monospace', fontSize: 11 }}
              />
              <Button
                size="small"
                variant="text"
                disabled={cursorStackLength === 0 || fetchingLogs}
                onClick={onResetToLatestBatch}
              >
                Latest
              </Button>
              <Button
                size="small"
                variant="outlined"
                disabled={cursorStackLength === 0 || fetchingLogs}
                onClick={onLoadNewerBatch}
                startIcon={<ArrowLeft fontSize="small" />}
              >
                Newer
              </Button>
              <Button
                size="small"
                variant="outlined"
                disabled={!hasOlderBatch || fetchingLogs}
                onClick={onLoadOlderBatch}
                endIcon={<ArrowRight fontSize="small" />}
              >
                Older
              </Button>
            </Stack>
          ) : (
            <Typography variant="caption" color="text.secondary">
              Custom pipe query active (cursor stepping disabled)
            </Typography>
          )}

          <TablePagination
            component="div"
            count={entries.length}
            page={page}
            onPageChange={(_, p) => onChangePage(p)}
            rowsPerPage={rowsPerPage}
            onRowsPerPageChange={(e) => {
              onChangeRowsPerPage(parseInt(e.target.value, 10));
              onChangePage(0);
            }}
            rowsPerPageOptions={[15, 30, 50, 100]}
          />
        </Box>
      )}
    </Card>
  );
}
