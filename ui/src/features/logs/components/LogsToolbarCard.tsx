import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControl,
  IconButton,
  MenuItem,
  Popover,
  Select,
  Stack,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import CalendarRange from 'mdi-material-ui/CalendarRange';
import Close from 'mdi-material-ui/Close';
import History from 'mdi-material-ui/History';
import LockOutline from 'mdi-material-ui/LockOutline';
import PencilOutline from 'mdi-material-ui/PencilOutline';
import Plus from 'mdi-material-ui/Plus';
import Tune from 'mdi-material-ui/Tune';
import { useRef, useState } from 'react';

import { VictoriaLogsBrandIcon } from '@/components/ui/BrandIcons';
import { type DatasourceTarget, datasourceTargetKey } from '@/lib/api/datasources';
import {
  ALL_LOG_LEVELS,
  type HistogramGroupBy,
  type LogLevel,
  type LogPresetItem,
  type VictoriaLogGroupHitBucket,
  type VictoriaLogHitBucket,
} from '@/lib/api/logs';
import type { describeActiveNamespaceScope } from '@/lib/api/workspace';
import { LogsHistogramChart } from '../LogsHistogramChart';
import {
  LEVEL_META,
  type QueryTabState,
  TIME_RANGES,
  formatCompactTs,
  formatFullTs,
  formatRangeLabel,
  toDatetimeLocalValue,
  validateCustomTimeRange,
} from '../logsExplorerHelpers';

export interface LogsToolbarCardProps {
  tabs: QueryTabState[];
  activeTab: QueryTabState;
  editingTabId: string | null;
  editingTabLabel: string;
  onSetEditingTabId: (id: string | null) => void;
  onSetEditingTabLabel: (label: string) => void;
  onCommitTabRename: (id: string) => void;
  onSelectTab: (tabId: string, nextQuery: string) => void;
  onAddTab: () => void;
  onCloseTab: (tabId: string) => void;
  updateActiveTab: (patch: Partial<QueryTabState>) => void;
  activeScope: ReturnType<typeof describeActiveNamespaceScope>;
  vlTargets: DatasourceTarget[];
  selectedTargetKey: string;
  onSelectTargetKey: (key: string) => void;
  presets: LogPresetItem[];
  presetCollections: string[];
  hasUncategorizedPresets: boolean;
  effectiveSelectedCollection: string;
  onSelectCollection: (collection: string) => void;
  visiblePresets: LogPresetItem[];
  onApplyPreset: (query: string) => void;
  onOpenCreatePreset: () => void;
  onOpenManagePresets: () => void;
  onSelectTimeRange: (minutes: number) => void;
  onApplyCustomRange: (startIso: string, endIso: string) => void;
  useUtc: boolean;
  onChangeUseUtc: (utc: boolean) => void;
  onClearCustomZoom: () => void;
  onTriggerQuery: () => void;
  fetchingLogs: boolean;
  liveMode: boolean;
  onToggleLiveMode: () => void;
  onOpenHistory: () => void;
  onOpenPrefs: () => void;
  levelTotals: Record<LogLevel, number>;
  onClearLevelFilters: () => void;
  onToggleLevelFilter: (lvl: LogLevel) => void;
  effectiveBuckets: VictoriaLogHitBucket[];
  groupHistogramData?: {
    buckets: VictoriaLogGroupHitBucket[];
    seriesKeys: string[];
  };
  histogramGroupBy: HistogramGroupBy;
  onChangeGroupBy: (next: HistogramGroupBy) => void;
  allDiscoveredFieldNames: string[];
  maxBucketCount: number;
  startDate: Date;
  endDate: Date;
  showChart: boolean;
  onToggleShowChart: () => void;
  onZoomToBucket: (bucket: { timestamp: string; endTimestamp: string }) => void;
  isFullscreen?: boolean;
}

export function LogsToolbarCard({
  tabs,
  activeTab,
  editingTabId,
  editingTabLabel,
  onSetEditingTabId,
  onSetEditingTabLabel,
  onCommitTabRename,
  onSelectTab,
  onAddTab,
  onCloseTab,
  updateActiveTab,
  activeScope,
  vlTargets,
  selectedTargetKey,
  onSelectTargetKey,
  presets,
  presetCollections,
  hasUncategorizedPresets,
  effectiveSelectedCollection,
  onSelectCollection,
  visiblePresets,
  onApplyPreset,
  onOpenCreatePreset,
  onOpenManagePresets,
  onSelectTimeRange,
  onApplyCustomRange,
  useUtc,
  onChangeUseUtc,
  onClearCustomZoom,
  onTriggerQuery,
  fetchingLogs,
  liveMode,
  onToggleLiveMode,
  onOpenHistory,
  onOpenPrefs,
  levelTotals,
  onClearLevelFilters,
  onToggleLevelFilter,
  effectiveBuckets,
  groupHistogramData,
  histogramGroupBy,
  onChangeGroupBy,
  allDiscoveredFieldNames,
  maxBucketCount,
  startDate,
  endDate,
  showChart,
  onToggleShowChart,
  onZoomToBucket,
  isFullscreen = false,
}: LogsToolbarCardProps) {
  const muiTheme = useTheme();
  const customRangeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [customRangeAnchorEl, setCustomRangeAnchorEl] = useState<HTMLElement | null>(null);
  const [draftStartLocal, setDraftStartLocal] = useState<string>('');
  const [draftEndLocal, setDraftEndLocal] = useState<string>('');

  const hasCustomRange = Boolean(activeTab.customStartIso && activeTab.customEndIso);
  const isPresetRange = TIME_RANGES.some((r) => r.minutes === activeTab.rangeMinutes);
  const timeRangeSelectValue: string | number = hasCustomRange ? '__custom__' : activeTab.rangeMinutes;
  const customValidation = validateCustomTimeRange(draftStartLocal, draftEndLocal, useUtc);

  const openCustomRangePopover = (anchor?: HTMLElement | null) => {
    setDraftStartLocal(toDatetimeLocalValue(activeTab.customStartIso ?? startDate, useUtc));
    setDraftEndLocal(toDatetimeLocalValue(activeTab.customEndIso ?? endDate, useUtc));
    setCustomRangeAnchorEl(anchor ?? customRangeBtnRef.current);
  };

  return (
    <Card
      sx={
        isFullscreen
          ? { flexShrink: 0, maxHeight: { xs: '30vh', md: '42vh' }, overflowY: 'auto' }
          : { flexShrink: 0 }
      }
    >
      <Box
        sx={{
          px: 2,
          borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          flexWrap: 'wrap',
        }}
      >
        <Tabs
          value={activeTab.id}
          onChange={(_, val: string) => {
            const nextTab = tabs.find((t) => t.id === val);
            onSelectTab(val, nextTab?.query ?? '*');
          }}
          sx={{ minHeight: 40, '& .MuiTab-root': { minHeight: 40, py: 0.5, px: 1.5, fontSize: 13 } }}
        >
          {tabs.map((tab) => (
            <Tab
              key={tab.id}
              value={tab.id}
              label={
                editingTabId === tab.id ? (
                  <TextField
                    size="small"
                    autoFocus
                    value={editingTabLabel}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => onSetEditingTabLabel(e.target.value)}
                    onBlur={() => onCommitTabRename(tab.id)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') onCommitTabRename(tab.id);
                      if (e.key === 'Escape') onSetEditingTabId(null);
                    }}
                    sx={{ width: 110, '& .MuiInputBase-input': { py: 0.25, px: 0.75, fontSize: 12 } }}
                  />
                ) : (
                  <Stack
                    direction="row"
                    spacing={0.5}
                    alignItems="center"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onSetEditingTabId(tab.id);
                      onSetEditingTabLabel(tab.label);
                    }}
                  >
                    <span>{tab.label}</span>
                    <Tooltip title="Rename tab (or double-click)">
                      <Box
                        component="span"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetEditingTabId(tab.id);
                          onSetEditingTabLabel(tab.label);
                        }}
                        sx={{ display: 'inline-flex', opacity: 0.65, '&:hover': { opacity: 1 }, cursor: 'pointer' }}
                      >
                        <PencilOutline sx={{ fontSize: 13 }} />
                      </Box>
                    </Tooltip>
                    {tabs.length > 1 && (
                      <Tooltip title="Close tab">
                        <Box
                          component="span"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCloseTab(tab.id);
                          }}
                          sx={{ display: 'inline-flex', opacity: 0.65, '&:hover': { opacity: 1 }, cursor: 'pointer' }}
                        >
                          <Close sx={{ fontSize: 13 }} />
                        </Box>
                      </Tooltip>
                    )}
                  </Stack>
                )
              }
            />
          ))}
        </Tabs>
        <Tooltip title="Add new query tab">
          <IconButton size="small" onClick={onAddTab} sx={{ ml: 0.5 }}>
            <Plus fontSize="small" />
          </IconButton>
        </Tooltip>
        <Box sx={{ flexGrow: 1 }} />
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ py: 0.5 }}>
          {activeScope.isScoped && (
            <Tooltip title={activeScope.description}>
              <Chip
                size="small"
                icon={<LockOutline sx={{ fontSize: 14 }} />}
                color={activeScope.mode === 'no-workspace' ? 'warning' : 'info'}
                variant="outlined"
                label={activeScope.label}
                sx={{ height: 26, fontSize: 11.5, fontWeight: 500 }}
              />
            </Tooltip>
          )}
          <VictoriaLogsBrandIcon size={16} />
          <FormControl size="small" sx={{ minWidth: 185 }}>
            <Select
              SelectDisplayProps={{ 'aria-label': 'VictoriaLogs datasource' }}
              value={selectedTargetKey}
              onChange={(e) => onSelectTargetKey(e.target.value)}
            >
              {vlTargets.map((t) => (
                <MenuItem key={datasourceTargetKey(t)} value={datasourceTargetKey(t)}>
                  {t.displayName} ({t.scope === 'global' ? 'Global' : t.project})
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </Stack>
      </Box>

      <CardContent sx={{ p: 1.75, '&:last-child': { pb: 1.75 } }}>
        {/* Shared Presets Bar */}
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.25 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={600}>
            Presets:
          </Typography>
          {presetCollections.length > 0 && (
            <FormControl size="small" sx={{ minWidth: 145 }}>
              <Select
                SelectDisplayProps={{ 'aria-label': 'Preset collection' }}
                value={effectiveSelectedCollection}
                onChange={(e) => onSelectCollection(e.target.value)}
                sx={{ height: 24, fontSize: 11.5, '& .MuiSelect-select': { py: 0 } }}
              >
                <MenuItem value="__all__" sx={{ fontSize: 12 }}>
                  All collections ({presets.length})
                </MenuItem>
                {presetCollections.map((col) => (
                  <MenuItem key={col} value={col} sx={{ fontSize: 12 }}>
                    {col}
                  </MenuItem>
                ))}
                {hasUncategorizedPresets && (
                  <MenuItem value="__uncategorized__" sx={{ fontSize: 12 }}>
                    Uncategorized
                  </MenuItem>
                )}
              </Select>
            </FormControl>
          )}
          {visiblePresets.map((preset) => {
            const tooltipParts = [
              preset.collection ? `Folder: ${preset.collection}` : '',
              preset.tags && preset.tags.length > 0 ? `Tags: ${preset.tags.join(', ')}` : '',
              preset.description ?? '',
            ].filter(Boolean);
            const chip = (
              <Chip
                key={preset.id}
                size="small"
                label={
                  effectiveSelectedCollection === '__all__' && preset.collection
                    ? `${preset.collection} / ${preset.label}`
                    : preset.label
                }
                variant={activeTab.query === preset.query ? 'filled' : 'outlined'}
                color={activeTab.query === preset.query ? 'primary' : 'default'}
                onClick={() => onApplyPreset(preset.query)}
                sx={{ height: 22, fontSize: 11.5 }}
              />
            );
            return tooltipParts.length > 0 ? (
              <Tooltip key={preset.id} title={tooltipParts.join(' · ')}>
                {chip}
              </Tooltip>
            ) : (
              chip
            );
          })}
          <Chip
            size="small"
            icon={<Plus sx={{ fontSize: 14 }} />}
            label="Save preset"
            variant="outlined"
            color="primary"
            onClick={onOpenCreatePreset}
            sx={{ height: 22, fontSize: 11.5, cursor: 'pointer' }}
          />
          <Button
            size="small"
            variant="text"
            onClick={onOpenManagePresets}
            sx={{ fontSize: 11.5, minWidth: 0, height: 24, px: 0.75, py: 0 }}
          >
            Manage presets
          </Button>
        </Stack>

        {/* Search Query Input Bar */}
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ xs: 'stretch', md: 'center' }} flexWrap="wrap" useFlexGap>
          <Box
            sx={{
              flex: '1 1 280px',
              minWidth: { md: 240 },
              height: 34,
              display: 'flex',
              alignItems: 'center',
              border: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
              borderRadius: 1.5,
              overflow: 'hidden',
              bgcolor: muiTheme.palette.surface.bgSurface,
            }}
          >
            <Box
              sx={{
                px: 1.5,
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                bgcolor: muiTheme.palette.surface.bgSubtle,
                borderRight: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
                fontSize: 12.5,
                fontWeight: 600,
                color: 'text.secondary',
                whiteSpace: 'nowrap',
              }}
            >
              Query conditions
            </Box>
            <TextField
              fullWidth
              size="small"
              variant="standard"
              placeholder='Enter LogsQL query (e.g. *, stream:="k8s_events", error)'
              value={activeTab.query}
              onChange={(e) => updateActiveTab({ query: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onTriggerQuery();
              }}
              InputProps={{
                disableUnderline: true,
                sx: { px: 1.5, fontFamily: 'monospace', fontSize: 13 },
              }}
            />
          </Box>

          <FormControl size="small" sx={{ minWidth: 160 }}>
            <Select
              SelectDisplayProps={{ 'aria-label': 'Time range' }}
              value={timeRangeSelectValue}
              onChange={(e) => {
                const rawVal = e.target.value;
                if (rawVal === '__custom__') {
                  openCustomRangePopover(customRangeBtnRef.current);
                  return;
                }
                onSelectTimeRange(Number(rawVal));
              }}
            >
              {TIME_RANGES.map((r) => (
                <MenuItem key={r.minutes} value={r.minutes}>
                  {r.label}
                </MenuItem>
              ))}
              {!isPresetRange && !hasCustomRange && (
                <MenuItem value={activeTab.rangeMinutes}>{formatRangeLabel(activeTab.rangeMinutes)}</MenuItem>
              )}
              <MenuItem
                value="__custom__"
                onClick={() => {
                  if (timeRangeSelectValue === '__custom__') {
                    openCustomRangePopover(customRangeBtnRef.current);
                  }
                }}
              >
                Custom range…
              </MenuItem>
            </Select>
          </FormControl>

          <Tooltip title="Select custom start & end date/time">
            <Button
              ref={customRangeBtnRef}
              size="small"
              variant={hasCustomRange ? 'contained' : 'outlined'}
              color={hasCustomRange ? 'primary' : 'inherit'}
              startIcon={<CalendarRange fontSize="small" />}
              onClick={(e) => openCustomRangePopover(e.currentTarget)}
              aria-label="Custom time range"
              sx={{ px: 1.25, whiteSpace: 'nowrap', fontSize: 12 }}
            >
              Custom
            </Button>
          </Tooltip>

          <Popover
            open={Boolean(customRangeAnchorEl)}
            anchorEl={customRangeAnchorEl}
            onClose={() => setCustomRangeAnchorEl(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
            PaperProps={{ sx: { p: 2, width: 320 } }}
          >
            <Stack spacing={1.5}>
              <Typography variant="subtitle2" fontWeight={700}>
                Custom Time Range ({useUtc ? 'UTC' : 'Local'})
              </Typography>
              <TextField
                label="Start"
                type="datetime-local"
                size="small"
                fullWidth
                value={draftStartLocal}
                onChange={(e) => setDraftStartLocal(e.target.value)}
                InputLabelProps={{ shrink: true }}
                inputProps={{ 'aria-label': 'Custom range start' }}
              />
              <TextField
                label="End"
                type="datetime-local"
                size="small"
                fullWidth
                value={draftEndLocal}
                onChange={(e) => setDraftEndLocal(e.target.value)}
                InputLabelProps={{ shrink: true }}
                inputProps={{ 'aria-label': 'Custom range end' }}
              />
              {!customValidation.valid && customValidation.error && (
                <Typography variant="caption" color="error">
                  {customValidation.error}
                </Typography>
              )}
              <Stack direction="row" spacing={1} justifyContent="flex-end">
                <Button size="small" color="inherit" onClick={() => setCustomRangeAnchorEl(null)}>
                  Cancel
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  disabled={!customValidation.valid}
                  onClick={() => {
                    if (!customValidation.valid || !customValidation.startIso || !customValidation.endIso) return;
                    onApplyCustomRange(customValidation.startIso, customValidation.endIso);
                    setCustomRangeAnchorEl(null);
                  }}
                >
                  Apply range
                </Button>
              </Stack>
            </Stack>
          </Popover>

          <ToggleButtonGroup
            size="small"
            exclusive
            value={useUtc ? 'utc' : 'local'}
            onChange={(_, val: 'local' | 'utc' | null) => {
              if (val) onChangeUseUtc(val === 'utc');
            }}
            aria-label="Timezone mode"
            sx={{
              flexShrink: 0,
              '& .MuiToggleButton-root': {
                px: 1.1,
                fontSize: 12,
                textTransform: 'none',
                fontWeight: 600,
              },
            }}
          >
            <ToggleButton value="local">Local</ToggleButton>
            <ToggleButton value="utc">UTC</ToggleButton>
          </ToggleButtonGroup>

          {activeTab.customStartIso && activeTab.customEndIso && (
            <Chip
              size="small"
              color="primary"
              onDelete={onClearCustomZoom}
              label={`Zoom: ${formatCompactTs(activeTab.customStartIso, useUtc)} ~ ${formatCompactTs(activeTab.customEndIso, useUtc)}`}
              sx={{ height: 26, alignSelf: 'center', fontFamily: 'monospace', fontSize: 11.5 }}
            />
          )}

          <Button
            size="small"
            variant="contained"
            color="primary"
            onClick={onTriggerQuery}
            disabled={fetchingLogs || liveMode}
            sx={{ px: 3 }}
          >
            {fetchingLogs ? 'Querying...' : 'Query'}
          </Button>

          <Button
            size="small"
            variant={liveMode ? 'contained' : 'outlined'}
            color={liveMode ? 'success' : 'inherit'}
            onClick={onToggleLiveMode}
            startIcon={
              <Box
                component="span"
                sx={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  bgcolor: liveMode ? muiTheme.palette.success.contrastText : muiTheme.palette.success.main,
                  ...(liveMode && {
                    '@keyframes livePulse': {
                      '0%, 100%': { opacity: 1, transform: 'scale(1)' },
                      '50%': { opacity: 0.4, transform: 'scale(1.35)' },
                    },
                    animation: 'livePulse 1.2s ease-in-out infinite',
                  }),
                }}
              />
            }
            sx={{ px: 2, whiteSpace: 'nowrap' }}
          >
            {liveMode ? 'Live (ON)' : 'Live'}
          </Button>

          <Tooltip title="Query History">
            <IconButton
              size="small"
              aria-label="Query History"
              onClick={onOpenHistory}
              sx={{
                border: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
                borderRadius: 1,
                p: 0.65,
              }}
            >
              <History fontSize="small" />
            </IconButton>
          </Tooltip>

          <Tooltip title="Logs Explorer Preferences">
            <IconButton
              size="small"
              aria-label="Logs Explorer Preferences"
              onClick={onOpenPrefs}
              sx={{
                border: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
                borderRadius: 1,
                p: 0.65,
              }}
            >
              <Tune fontSize="small" />
            </IconButton>
          </Tooltip>
        </Stack>

        {/* Server-Side Level Filter Chips */}
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={600}>
            Level filter:
          </Typography>
          <Chip
            size="small"
            label="All"
            variant={activeTab.selectedLevels.length === 0 ? 'filled' : 'outlined'}
            color={activeTab.selectedLevels.length === 0 ? 'primary' : 'default'}
            onClick={onClearLevelFilters}
            sx={{ height: 22, fontSize: 11.5 }}
          />
          {ALL_LOG_LEVELS.map((lvl) => {
            const meta = LEVEL_META[lvl];
            const active = activeTab.selectedLevels.includes(lvl);
            return (
              <Chip
                key={lvl}
                size="small"
                label={`${meta.label} (${levelTotals[lvl]})`}
                variant={active ? 'filled' : 'outlined'}
                onClick={() => onToggleLevelFilter(lvl)}
                icon={
                  <Box
                    sx={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      bgcolor: active ? meta.contrastText : meta.color,
                      ml: 0.75,
                    }}
                  />
                }
                sx={{
                  height: 22,
                  fontSize: 11.5,
                  bgcolor: active ? meta.color : undefined,
                  color: active ? meta.contrastText : undefined,
                  borderColor: active ? meta.color : undefined,
                  '&:hover': active ? { bgcolor: meta.color } : undefined,
                }}
              />
            );
          })}
        </Stack>

        {/* Stacked Level Log Statistics Histogram */}
        <LogsHistogramChart
          buckets={effectiveBuckets}
          groupBuckets={groupHistogramData?.buckets}
          groupSeriesKeys={groupHistogramData?.seriesKeys}
          groupBy={histogramGroupBy}
          onChangeGroupBy={onChangeGroupBy}
          discoveredFields={allDiscoveredFieldNames}
          levelTotals={levelTotals}
          maxBucketCount={maxBucketCount}
          startLabel={formatFullTs(startDate, useUtc)}
          endLabel={formatFullTs(endDate, useUtc)}
          spanSeconds={Math.max(1, Math.round((endDate.getTime() - startDate.getTime()) / 1000))}
          useUtc={useUtc}
          showChart={showChart}
          onToggleShowChart={onToggleShowChart}
          onZoomToBucket={onZoomToBucket}
        />
      </CardContent>
    </Card>
  );
}
