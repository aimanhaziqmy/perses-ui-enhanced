import {
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  FormControlLabel,
  InputAdornment,
  ListSubheader,
  Menu,
  MenuItem,
  Popover,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ArrowDown from 'mdi-material-ui/ArrowDown';
import ArrowUp from 'mdi-material-ui/ArrowUp';
import ChevronDown from 'mdi-material-ui/ChevronDown';
import ChevronUp from 'mdi-material-ui/ChevronUp';
import DeleteSweep from 'mdi-material-ui/DeleteSweep';
import Download from 'mdi-material-ui/Download';
import Fullscreen from 'mdi-material-ui/Fullscreen';
import FullscreenExit from 'mdi-material-ui/FullscreenExit';
import Magnify from 'mdi-material-ui/Magnify';
import TableColumn from 'mdi-material-ui/TableColumn';
import type React from 'react';
import { useState } from 'react';

import type { LiveLogOrder } from '@/lib/api/explorerDefaults';
import type { ExportFormat } from '@/lib/export/exportRecords';
import { MAX_LIVE_BUFFER_LINES } from '../hooks/useLiveTail';

export interface LogsResultsToolbarProps {
  fieldsSidebarOpen: boolean;
  onToggleFieldsSidebar: () => void;
  allDiscoveredFieldNames: string[];
  displayMode: 'original' | 'table';
  onChangeDisplayMode: (mode: 'original' | 'table') => void;
  tableColumns: string[];
  onToggleTableColumn: (field: string) => void;
  onResetTableColumns: () => void;
  lineBreak: boolean;
  onChangeLineBreak: (checked: boolean) => void;
  showLineNum: boolean;
  onChangeShowLineNum: (checked: boolean) => void;
  showLogTime: boolean;
  onChangeShowLogTime: (checked: boolean) => void;
  liveMode: boolean;
  liveOrder?: LiveLogOrder;
  onChangeLiveOrder?: (order: LiveLogOrder) => void;
  queuedCount?: number;
  entriesCount: number;
  autoScroll: boolean;
  onResumeLiveScroll: () => void;
  onClearLiveLogs: () => void;
  durationMs: number;
  hasActiveTarget: boolean;
  exportingLogs: boolean;
  exportProgressCount: number;
  exportAnchorEl: HTMLElement | null;
  onOpenExportMenu: (el: HTMLElement) => void;
  onCloseExportMenu: () => void;
  onCancelExport: () => void;
  onExportLogs: (format: ExportFormat, scope: 'loaded' | 'stream20k' | 'stream50k') => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  showQueryBarInFullscreen?: boolean;
  onToggleQueryBarInFullscreen?: () => void;
}

export function LogsResultsToolbar({
  fieldsSidebarOpen,
  onToggleFieldsSidebar,
  allDiscoveredFieldNames,
  displayMode,
  onChangeDisplayMode,
  tableColumns,
  onToggleTableColumn,
  onResetTableColumns,
  lineBreak,
  onChangeLineBreak,
  showLineNum,
  onChangeShowLineNum,
  showLogTime,
  onChangeShowLogTime,
  liveMode,
  liveOrder = 'newest-first',
  onChangeLiveOrder,
  queuedCount = 0,
  entriesCount,
  autoScroll,
  onResumeLiveScroll,
  onClearLiveLogs,
  durationMs,
  hasActiveTarget,
  exportingLogs,
  exportProgressCount,
  exportAnchorEl,
  onOpenExportMenu,
  onCloseExportMenu,
  onCancelExport,
  onExportLogs,
  isFullscreen = false,
  onToggleFullscreen,
  showQueryBarInFullscreen = false,
  onToggleQueryBarInFullscreen,
}: LogsResultsToolbarProps) {
  const muiTheme = useTheme();
  const [columnsAnchorEl, setColumnsAnchorEl] = useState<HTMLElement | null>(null);
  const [columnsSearch, setColumnsSearch] = useState<string>('');

  return (
    <Box
      sx={{
        flexShrink: 0,
        px: isFullscreen ? { xs: 1.25, md: 2 } : 2,
        py: isFullscreen ? { xs: 0.75, md: 1 } : 1,
        borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
        display: 'flex',
        flexWrap: 'wrap',
        gap: isFullscreen ? { xs: 0.75, md: 1.5 } : 1.5,
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap">
        <Button
          size="small"
          variant={fieldsSidebarOpen ? 'contained' : 'outlined'}
          color={fieldsSidebarOpen ? 'primary' : 'inherit'}
          onClick={onToggleFieldsSidebar}
          sx={{ px: 1.25, fontSize: 12 }}
        >
          Fields ({allDiscoveredFieldNames.length})
        </Button>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={displayMode}
          onChange={(_, val: 'original' | 'table' | null) => {
            if (val) onChangeDisplayMode(val);
          }}
        >
          <ToggleButton value="original" sx={{ px: 1.5, fontSize: 12 }}>
            Original
          </ToggleButton>
          <ToggleButton value="table" sx={{ px: 1.5, fontSize: 12 }}>
            Table
          </ToggleButton>
        </ToggleButtonGroup>

        {displayMode === 'table' && (
          <>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              startIcon={<TableColumn fontSize="small" />}
              onClick={(e: React.MouseEvent<HTMLElement>) => setColumnsAnchorEl(e.currentTarget)}
              sx={{ px: 1.25, fontSize: 12 }}
            >
              Columns ({tableColumns.length})
            </Button>
            <Popover
              open={Boolean(columnsAnchorEl)}
              anchorEl={columnsAnchorEl}
              onClose={() => setColumnsAnchorEl(null)}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
              PaperProps={{ sx: { width: 290, maxHeight: 380, display: 'flex', flexDirection: 'column' } }}
            >
              <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                sx={{ px: 1.25, py: 0.9, borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}` }}
              >
                <Typography variant="caption" fontWeight={700}>
                  Table columns
                </Typography>
                <Button
                  size="small"
                  variant="text"
                  onClick={onResetTableColumns}
                  sx={{ fontSize: 11, minWidth: 0, height: 24, py: 0, px: 0.75 }}
                >
                  Reset default
                </Button>
              </Stack>
              <Box sx={{ p: 1, borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}` }}>
                <TextField
                  fullWidth
                  size="small"
                  placeholder="Search columns..."
                  value={columnsSearch}
                  onChange={(e) => setColumnsSearch(e.target.value)}
                  InputProps={{
                    startAdornment: (
                      <InputAdornment position="start">
                        <Magnify sx={{ fontSize: 15, color: 'text.secondary' }} />
                      </InputAdornment>
                    ),
                    sx: { fontSize: 12, '& input': { py: 0.45 } },
                  }}
                />
              </Box>
              <Box sx={{ flex: 1, overflowY: 'auto', p: 0.5 }}>
                {Array.from(new Set([...tableColumns, ...allDiscoveredFieldNames]))
                  .filter((f) => f !== '_time' && f !== 'level')
                  .filter((f) =>
                    columnsSearch.trim() ? f.toLowerCase().includes(columnsSearch.trim().toLowerCase()) : true,
                  )
                  .map((field) => {
                    const checked = tableColumns.includes(field);
                    return (
                      <MenuItem
                        key={field}
                        dense
                        onClick={() => onToggleTableColumn(field)}
                        sx={{ px: 0.75, py: 0.25, borderRadius: 0.75 }}
                      >
                        <Checkbox size="small" checked={checked} sx={{ p: 0.35, mr: 0.75 }} />
                        <Typography
                          variant="caption"
                          sx={{
                            fontFamily: 'monospace',
                            fontSize: 11.5,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {field}
                        </Typography>
                      </MenuItem>
                    );
                  })}
              </Box>
            </Popover>
          </>
        )}

        <FormControlLabel
          control={<Switch size="small" checked={lineBreak} onChange={(e) => onChangeLineBreak(e.target.checked)} />}
          label={<Typography variant="caption">Line break</Typography>}
        />
        <FormControlLabel
          control={<Switch size="small" checked={showLineNum} onChange={(e) => onChangeShowLineNum(e.target.checked)} />}
          label={<Typography variant="caption">Lines</Typography>}
        />
        <FormControlLabel
          control={<Switch size="small" checked={showLogTime} onChange={(e) => onChangeShowLogTime(e.target.checked)} />}
          label={<Typography variant="caption">Log time</Typography>}
        />
      </Stack>

      <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap">
        {liveMode && (
          <>
            <Chip
              size="small"
              color="success"
              variant="outlined"
              label={`Live Tail · ${entriesCount.toLocaleString()} / ${MAX_LIVE_BUFFER_LINES.toLocaleString()} FIFO`}
              sx={{ height: 24, fontSize: 11, fontFamily: 'monospace' }}
            />
            {onChangeLiveOrder && (
              <ToggleButtonGroup
                size="small"
                exclusive
                value={liveOrder}
                onChange={(_, val: LiveLogOrder | null) => {
                  if (val) onChangeLiveOrder(val);
                }}
                aria-label="Live log order"
              >
                <ToggleButton value="newest-first" sx={{ px: 1.25, fontSize: 12, textTransform: 'none' }}>
                  Newest first
                </ToggleButton>
                <ToggleButton value="oldest-first" sx={{ px: 1.25, fontSize: 12, textTransform: 'none' }}>
                  Oldest first
                </ToggleButton>
              </ToggleButtonGroup>
            )}
            {!autoScroll && (
              <Button
                size="small"
                variant="contained"
                color="warning"
                startIcon={liveOrder === 'newest-first' ? <ArrowUp fontSize="small" /> : <ArrowDown fontSize="small" />}
                onClick={onResumeLiveScroll}
                sx={{ fontSize: 12 }}
              >
                {liveOrder === 'newest-first'
                  ? queuedCount > 0
                    ? `Jump to Latest (+${queuedCount.toLocaleString()} new)`
                    : 'Jump to Latest'
                  : 'Resume Live Scroll'}
              </Button>
            )}
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              startIcon={<DeleteSweep fontSize="small" />}
              onClick={onClearLiveLogs}
              disabled={entriesCount === 0}
              sx={{ fontSize: 12 }}
            >
              Clear
            </Button>
          </>
        )}
        {!liveMode && (
          <Typography variant="caption" color="text.secondary">
            Duration : <strong>{durationMs} ms</strong>
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary">
          Count : <strong>{entriesCount}</strong>
        </Typography>
        <Button
          size="small"
          variant="outlined"
          startIcon={exportingLogs ? <CircularProgress size={14} color="inherit" /> : <Download fontSize="small" />}
          disabled={exportingLogs || !hasActiveTarget}
          onClick={(e) => onOpenExportMenu(e.currentTarget)}
          sx={{ fontSize: 12 }}
        >
          {exportingLogs
            ? `Exporting${exportProgressCount > 0 ? ` (${exportProgressCount.toLocaleString()})` : '...'}`
            : 'Export'}
        </Button>
        {exportingLogs && (
          <Button
            size="small"
            color="error"
            variant="text"
            onClick={onCancelExport}
            sx={{ fontSize: 11.5, minWidth: 0 }}
          >
            Cancel
          </Button>
        )}
        <Menu
          anchorEl={exportAnchorEl}
          open={Boolean(exportAnchorEl)}
          onClose={onCloseExportMenu}
        >
          <ListSubheader sx={{ lineHeight: '28px', fontSize: 11 }}>
            Current batch ({entriesCount} rows)
          </ListSubheader>
          <MenuItem disabled={entriesCount === 0} onClick={() => onExportLogs('csv', 'loaded')}>
            Export current as CSV
          </MenuItem>
          <MenuItem disabled={entriesCount === 0} onClick={() => onExportLogs('json', 'loaded')}>
            Export current as JSON
          </MenuItem>
          <MenuItem disabled={entriesCount === 0} onClick={() => onExportLogs('jsonl', 'loaded')}>
            Export current as JSONL (NDJSON)
          </MenuItem>
          <ListSubheader sx={{ lineHeight: '28px', fontSize: 11 }}>
            Chunked stream (1,000/batch {'\u2014'} zero timeout)
          </ListSubheader>
          <MenuItem onClick={() => onExportLogs('csv', 'stream20k')}>
            Stream up to 20,000 logs as CSV
          </MenuItem>
          <MenuItem onClick={() => onExportLogs('json', 'stream20k')}>
            Stream up to 20,000 logs as JSON
          </MenuItem>
          <MenuItem onClick={() => onExportLogs('jsonl', 'stream50k')}>
            Stream up to 50,000 logs as JSONL (low RAM)
          </MenuItem>
        </Menu>
        {isFullscreen && onToggleQueryBarInFullscreen && (
          <Button
            size="small"
            variant={showQueryBarInFullscreen ? 'contained' : 'outlined'}
            color="inherit"
            startIcon={showQueryBarInFullscreen ? <ChevronUp fontSize="small" /> : <ChevronDown fontSize="small" />}
            onClick={onToggleQueryBarInFullscreen}
            sx={{ fontSize: 12, whiteSpace: 'nowrap' }}
          >
            {showQueryBarInFullscreen ? 'Hide query bar' : 'Show query bar'}
          </Button>
        )}
        {onToggleFullscreen && (
          <Tooltip title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Expand to Fullscreen'}>
            <Button
              size="small"
              variant={isFullscreen ? 'contained' : 'outlined'}
              color={isFullscreen ? 'primary' : 'inherit'}
              startIcon={isFullscreen ? <FullscreenExit fontSize="small" /> : <Fullscreen fontSize="small" />}
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Expand to fullscreen'}
              sx={{ fontSize: 12, whiteSpace: 'nowrap' }}
            >
              {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            </Button>
          </Tooltip>
        )}
      </Stack>
    </Box>
  );
}
