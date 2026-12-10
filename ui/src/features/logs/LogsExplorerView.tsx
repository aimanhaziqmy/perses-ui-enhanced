import { Alert, Button, CircularProgress, Stack } from '@mui/material';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';

import { datasourceTargetKey, useDatasourceTargets } from '@/lib/api/datasources';
import type { LogLevel } from '@/lib/api/logs';
import { buildFieldFilterExpr, buildLogsQLLevelFilter, injectLogsQLFilter } from '@/lib/api/logs';
import {
  describeActiveNamespaceScope,
  getEnforcedNamespaces,
  subscribeEnforcedNamespaces,
} from '@/lib/api/workspace';
import { useVirtualWindow } from '@/lib/virtual/virtualWindow';
import { LogDetailDrawer } from './LogDetailDrawer';
import type { LogDatasourceAdapter } from './api/logDatasource';
import { createLogDatasourceAdapter, toFlatLogRecord } from './api/logDatasource';
import { LogsPresetDialogs } from './components/LogsPresetDialogs';
import { LogsResultsCard } from './components/LogsResultsCard';
import { LogsToolbarCard } from './components/LogsToolbarCard';
import { QueryHistoryDrawer } from './components/QueryHistoryDrawer';
import { UserPreferencesDialog } from './components/UserPreferencesDialog';
import {
  loadTableColumns,
  resetTableColumns,
  saveTableColumns,
  toggleTableColumn,
} from './fieldDiscovery';
import { useLiveTail } from './hooks/useLiveTail';
import { useLogExport } from './hooks/useLogExport';
import { useLogPreferences } from './hooks/useLogPreferences';
import { useLogPresets } from './hooks/useLogPresets';
import { useLogTabs } from './hooks/useLogTabs';
import { useLogsQueryState } from './hooks/useLogsQueryState';
import { LOG_BATCH_SIZE } from './logsExplorerHelpers';
import type { QueryHistoryEntry } from './queryHistory';
import { clearQueryHistory, loadQueryHistory } from './queryHistory';

export function LogsExplorerView({
  initialQuery = '*',
  lockedNamespace,
  isFullscreen = false,
  onToggleFullscreen,
}: {
  initialQuery?: string;
  lockedNamespace?: string;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}) {
  const navigate = useNavigate();
  const enforcedNamespaces = useSyncExternalStore(subscribeEnforcedNamespaces, getEnforcedNamespaces);
  const activeScope = useMemo(
    () => describeActiveNamespaceScope(enforcedNamespaces, lockedNamespace),
    [enforcedNamespaces, lockedNamespace],
  );

  const { targets: vlTargets, isLoading: loadingDatasources } = useDatasourceTargets('VictoriaLogsDatasource');
  const [selectedTargetKey, setSelectedTargetKey] = useState<string>('');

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

  const prefs = useLogPreferences();
  const [executedNonce, setExecutedNonce] = useState<number>(1);
  const [tableColumns, setTableColumns] = useState<string[]>(() => loadTableColumns(''));
  const [page, setPage] = useState<number>(0);
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [selectedLogIndex, setSelectedLogIndex] = useState<number | null>(null);
  const [selectedLiveEntryId, setSelectedLiveEntryId] = useState<string | null>(null);
  const [showQueryBarInFullscreen, setShowQueryBarInFullscreen] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<'table' | 'json'>('table');
  const [copiedJson, setCopiedJson] = useState<boolean>(false);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [prefsDialogOpen, setPrefsDialogOpen] = useState<boolean>(false);
  const [historyEntries, setHistoryEntries] = useState<QueryHistoryEntry[]>(() => loadQueryHistory());
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (isFullscreen) {
      setShowQueryBarInFullscreen(false);
    }
  }, [isFullscreen]);

  useEffect(() => {
    setTableColumns(loadTableColumns(selectedTargetKey));
  }, [selectedTargetKey]);

  const resetPaginationAndSelection = useCallback(() => {
    setCursorStack([]);
    setPage(0);
    setSelectedLogIndex(null);
    setSelectedLiveEntryId(null);
  }, []);

  const {
    tabs,
    setActiveTabId,
    activeTab,
    editingTabId,
    setEditingTabId,
    editingTabLabel,
    setEditingTabLabel,
    debouncedQuery,
    setDebouncedQuery,
    updateActiveTab,
    addTab,
    closeTab,
    commitTabRename,
  } = useLogTabs(initialQuery, resetPaginationAndSelection);

  const presetsState = useLogPresets({
    activeTabQuery: activeTab.query,
    setFeedback,
  });

  const logAdapter: LogDatasourceAdapter | null = useMemo(
    () => (activeTarget ? createLogDatasourceAdapter(activeTarget) : null),
    [activeTarget],
  );

  const effectiveQuery = useMemo(() => {
    const levelExpr = buildLogsQLLevelFilter(activeTab.selectedLevels);
    let q = injectLogsQLFilter(debouncedQuery, levelExpr);
    if (lockedNamespace) {
      const escapedNs = lockedNamespace.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      q = injectLogsQLFilter(
        q,
        `(kubernetes.pod_namespace:="${escapedNs}" OR kubernetes.namespace_name:="${escapedNs}")`,
      );
    }
    return q;
  }, [debouncedQuery, activeTab.selectedLevels, lockedNamespace]);

  const handleClearLiveSelection = useCallback(() => {
    setSelectedLogIndex(null);
    setSelectedLiveEntryId(null);
  }, []);

  const {
    liveMode,
    setLiveMode,
    liveEntries,
    queuedCount,
    liveError,
    setLiveError,
    autoScroll,
    setAutoScroll,
    liveScrollContainerRef,
    liveVirtualizer,
    handleLiveScroll,
    handleResumeLiveScroll,
    handleClearLiveLogs,
  } = useLiveTail({
    logAdapter,
    effectiveQuery,
    lineBreak: prefs.lineBreak,
    liveOrder: prefs.liveOrder,
    onClearSelection: handleClearLiveSelection,
  });

  const qState = useLogsQueryState({
    activeTarget,
    selectedTargetKey,
    logAdapter,
    activeTabId: activeTab.id,
    rangeMinutes: activeTab.rangeMinutes,
    customStartIso: activeTab.customStartIso,
    customEndIso: activeTab.customEndIso,
    selectedLevels: activeTab.selectedLevels,
    effectiveQuery,
    debouncedQuery,
    cursorStack,
    executedNonce,
    liveMode,
    liveEntries,
    useUtc: prefs.useUtc,
    histogramGroupBy: prefs.histogramGroupBy,
    setHistoryEntries,
  });

  const pagedEntries = useMemo(() => {
    if (liveMode) return qState.entries;
    const start = page * prefs.rowsPerPage;
    return qState.entries.slice(start, start + prefs.rowsPerPage);
  }, [qState.entries, page, prefs.rowsPerPage, liveMode]);

  const logsTableWindow = useVirtualWindow<HTMLDivElement>({
    totalCount: liveMode ? 0 : pagedEntries.length,
    rowHeight: prefs.displayMode === 'original' ? (prefs.lineBreak ? 72 : 44) : prefs.lineBreak ? 52 : 36,
    overscan: 10,
    defaultViewportHeight: 580,
  });

  const { resetScroll: resetLogsScroll } = logsTableWindow;
  useEffect(() => {
    resetLogsScroll();
  }, [page, prefs.displayMode, resetLogsScroll]);

  const effectiveSelectedLogIndex = useMemo(() => {
    if (liveMode) {
      if (!selectedLiveEntryId) return null;
      const idx = qState.entries.findIndex((e) => e.id === selectedLiveEntryId);
      return idx >= 0 ? idx : null;
    }
    return selectedLogIndex;
  }, [liveMode, selectedLiveEntryId, qState.entries, selectedLogIndex]);

  const handleSelectLogIndex = useCallback(
    (idx: number | null) => {
      if (idx === null) {
        setSelectedLogIndex(null);
        setSelectedLiveEntryId(null);
        return;
      }
      if (liveMode) {
        setSelectedLiveEntryId(qState.entries[idx]?.id ?? null);
      } else {
        setSelectedLogIndex(idx);
      }
    },
    [liveMode, qState.entries],
  );

  const selectedEntry = useMemo(
    () =>
      effectiveSelectedLogIndex !== null && qState.entries[effectiveSelectedLogIndex]
        ? toFlatLogRecord(qState.entries[effectiveSelectedLogIndex])
        : null,
    [effectiveSelectedLogIndex, qState.entries],
  );

  useEffect(() => {
    if (effectiveSelectedLogIndex === null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleSelectLogIndex(null);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleSelectLogIndex(Math.max(0, effectiveSelectedLogIndex - 1));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleSelectLogIndex(Math.min(qState.entries.length - 1, effectiveSelectedLogIndex + 1));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [effectiveSelectedLogIndex, qState.entries.length, handleSelectLogIndex]);

  const exportState = useLogExport({
    activeTarget,
    entries: qState.entries,
    effectiveQuery,
    startDate: qState.startDate,
    endDate: qState.endDate,
    setFeedback,
  });

  const triggerQuery = () => {
    setDebouncedQuery(activeTab.query);
    resetPaginationAndSelection();
    setExecutedNonce((n) => n + 1);
  };

  const toggleLevelFilter = (lvl: LogLevel) => {
    const current = activeTab.selectedLevels;
    const next = current.includes(lvl) ? current.filter((l) => l !== lvl) : [...current, lvl];
    updateActiveTab({ selectedLevels: next });
    resetPaginationAndSelection();
    setExecutedNonce((n) => n + 1);
  };

  const clearLevelFilters = () => {
    updateActiveTab({ selectedLevels: [] });
    resetPaginationAndSelection();
    setExecutedNonce((n) => n + 1);
  };

  const handleZoomToBucket = (bucket: { timestamp: string; endTimestamp: string }) => {
    updateActiveTab({ customStartIso: bucket.timestamp, customEndIso: bucket.endTimestamp });
    resetPaginationAndSelection();
    setExecutedNonce((n) => n + 1);
  };

  const clearCustomZoom = () => {
    updateActiveTab({ customStartIso: undefined, customEndIso: undefined });
    resetPaginationAndSelection();
    setExecutedNonce((n) => n + 1);
  };

  const handleLoadHistoryInActiveTab = (item: QueryHistoryEntry) => {
    if (item.targetKey && vlTargets.some((t) => datasourceTargetKey(t) === item.targetKey)) {
      setSelectedTargetKey(item.targetKey);
    }
    updateActiveTab({
      query: item.query,
      rangeMinutes: item.rangeMinutes,
      customStartIso: item.customStartIso,
      customEndIso: item.customEndIso,
    });
    setDebouncedQuery(item.query);
    resetPaginationAndSelection();
    setExecutedNonce((n) => n + 1);
    setHistoryOpen(false);
  };

  const handleOpenHistoryInNewTab = (item: QueryHistoryEntry) => {
    if (item.targetKey && vlTargets.some((t) => datasourceTargetKey(t) === item.targetKey)) {
      setSelectedTargetKey(item.targetKey);
    }
    addTab({
      query: item.query,
      rangeMinutes: item.rangeMinutes,
      customStartIso: item.customStartIso,
      customEndIso: item.customEndIso,
    });
    setExecutedNonce((n) => n + 1);
    setHistoryOpen(false);
  };

  const applyFieldFilter = (field: string, value: string, exclude: boolean) => {
    const expr = buildFieldFilterExpr(field, value, exclude);
    if (!expr) return;
    const nextQuery = injectLogsQLFilter(activeTab.query, expr);
    updateActiveTab({ query: nextQuery });
    setDebouncedQuery(nextQuery);
    resetPaginationAndSelection();
    setExecutedNonce((n) => n + 1);
  };

  const appendFieldFilter = (field: string, value: string) => applyFieldFilter(field, value, false);
  const excludeFieldFilter = (field: string, value: string) => applyFieldFilter(field, value, true);

  const handleToggleTableColumn = (field: string) => {
    setTableColumns((prev) => saveTableColumns(selectedTargetKey, toggleTableColumn(prev, field)));
  };

  const handleResetTableColumns = () => {
    setTableColumns(resetTableColumns(selectedTargetKey));
  };

  const oldestEntryTs =
    qState.entries.length > 0 ? String(qState.entries[qState.entries.length - 1].timestamp ?? '').trim() : '';
  const hasOlderBatch =
    qState.canCursorPage &&
    qState.entries.length >= LOG_BATCH_SIZE &&
    Boolean(oldestEntryTs) &&
    oldestEntryTs > qState.startDate.toISOString();

  const handleLoadOlderBatch = () => {
    if (!hasOlderBatch) return;
    setCursorStack((prev) => [...prev, oldestEntryTs]);
    setPage(0);
    setSelectedLogIndex(null);
  };

  const handleLoadNewerBatch = () => {
    if (cursorStack.length === 0) return;
    setCursorStack((prev) => prev.slice(0, -1));
    setPage(0);
    setSelectedLogIndex(null);
  };

  const handleResetToLatestBatch = () => {
    if (cursorStack.length === 0) return;
    resetPaginationAndSelection();
  };

  const handleCopyJson = async () => {
    if (!selectedEntry) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(selectedEntry, null, 2));
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  if (loadingDatasources) {
    return (
      <Stack alignItems="center" justifyContent="center" sx={{ py: 8 }}>
        <CircularProgress />
      </Stack>
    );
  }

  if (!activeTarget) {
    return (
      <Alert
        severity="info"
        action={
          <Button size="small" color="inherit" onClick={() => navigate('/datasources')}>
            Add data source
          </Button>
        }
      >
        No VictoriaLogs data source configured yet. Add a VictoriaLogsDatasource in Integrations → Data sources to
        query logs, filter levels, and save shared presets.
      </Alert>
    );
  }

  return (
    <Stack
      spacing={isFullscreen ? 1 : 1.5}
      sx={isFullscreen ? { flex: 1, minHeight: 0, height: '100%', p: { xs: 0.75, md: 1 }, overflow: 'hidden' } : undefined}
    >
      {feedback && (
        <Alert severity={feedback.kind} onClose={() => setFeedback(null)} sx={{ flexShrink: 0 }}>
          {feedback.text}
        </Alert>
      )}

      {(!isFullscreen || showQueryBarInFullscreen) && (
        <LogsToolbarCard
          isFullscreen={isFullscreen}
          tabs={tabs}
          activeTab={activeTab}
          editingTabId={editingTabId}
          editingTabLabel={editingTabLabel}
          onSetEditingTabId={setEditingTabId}
          onSetEditingTabLabel={setEditingTabLabel}
          onCommitTabRename={commitTabRename}
          onSelectTab={(val, nextQuery) => {
            setActiveTabId(val);
            setDebouncedQuery(nextQuery);
            resetPaginationAndSelection();
          }}
          onAddTab={() => addTab()}
          onCloseTab={closeTab}
          updateActiveTab={updateActiveTab}
          activeScope={activeScope}
          vlTargets={vlTargets}
          selectedTargetKey={selectedTargetKey}
          onSelectTargetKey={(key) => {
            setSelectedTargetKey(key);
            setCursorStack([]);
            setPage(0);
            setExecutedNonce((n) => n + 1);
          }}
          presets={presetsState.presets}
          presetCollections={presetsState.presetCollections}
          hasUncategorizedPresets={presetsState.hasUncategorizedPresets}
          effectiveSelectedCollection={presetsState.effectiveSelectedCollection}
          onSelectCollection={presetsState.setSelectedCollection}
          visiblePresets={presetsState.visiblePresets}
          onApplyPreset={(query) => {
            updateActiveTab({ query });
            setDebouncedQuery(query);
            setCursorStack([]);
            setPage(0);
            setExecutedNonce((n) => n + 1);
          }}
          onOpenCreatePreset={presetsState.openCreatePreset}
          onOpenManagePresets={() => presetsState.setManagePresetsOpen(true)}
          onSelectTimeRange={(minutes) => {
            updateActiveTab({
              rangeMinutes: minutes,
              customStartIso: undefined,
              customEndIso: undefined,
            });
            resetPaginationAndSelection();
            setExecutedNonce((n) => n + 1);
          }}
          onApplyCustomRange={(startIso, endIso) => {
            updateActiveTab({
              customStartIso: startIso,
              customEndIso: endIso,
            });
            resetPaginationAndSelection();
            setExecutedNonce((n) => n + 1);
          }}
          useUtc={prefs.useUtc}
          onChangeUseUtc={prefs.setUseUtc}
          onClearCustomZoom={clearCustomZoom}
          onTriggerQuery={triggerQuery}
          fetchingLogs={qState.fetchingLogs}
          liveMode={liveMode}
          onToggleLiveMode={() => {
            setLiveMode((prev) => {
              const next = !prev;
              if (next) {
                setAutoScroll(true);
                setLiveError(null);
                setSelectedLogIndex(null);
                setSelectedLiveEntryId(null);
              }
              return next;
            });
          }}
          onOpenHistory={() => setHistoryOpen(true)}
          onOpenPrefs={() => setPrefsDialogOpen(true)}
          levelTotals={qState.levelTotals}
          onClearLevelFilters={clearLevelFilters}
          onToggleLevelFilter={toggleLevelFilter}
          effectiveBuckets={qState.effectiveBuckets}
          groupHistogramData={qState.groupHistogramData}
          histogramGroupBy={prefs.histogramGroupBy}
          onChangeGroupBy={prefs.setHistogramGroupBy}
          allDiscoveredFieldNames={qState.allDiscoveredFieldNames}
          maxBucketCount={qState.maxBucketCount}
          startDate={qState.startDate}
          endDate={qState.endDate}
          showChart={prefs.showChart}
          onToggleShowChart={() => prefs.setShowChart((prev) => !prev)}
          onZoomToBucket={handleZoomToBucket}
        />
      )}

      {qState.logsError && !liveMode && (
        <Alert severity="error" sx={{ flexShrink: 0 }}>
          Log query failed: {qState.logsError.message}
        </Alert>
      )}
      {liveError && liveMode && (
        <Alert severity="warning" sx={{ flexShrink: 0 }}>
          Live tail poll warning: {liveError}
        </Alert>
      )}

      <LogsResultsCard
        fieldsSidebarOpen={prefs.fieldsSidebarOpen}
        onToggleFieldsSidebar={() => prefs.setFieldsSidebarOpen((prev) => !prev)}
        allDiscoveredFieldNames={qState.allDiscoveredFieldNames}
        coreFields={qState.coreFields}
        contextFields={qState.contextFields}
        loadingFieldNames={qState.loadingFieldNames}
        entries={qState.entries}
        pagedEntries={pagedEntries}
        activeTarget={activeTarget}
        selectedTargetKey={selectedTargetKey}
        effectiveQuery={effectiveQuery}
        startIso={qState.startDate.toISOString()}
        endIso={qState.endDate.toISOString()}
        executedNonce={executedNonce}
        tableColumns={tableColumns}
        onToggleTableColumn={handleToggleTableColumn}
        onResetTableColumns={handleResetTableColumns}
        onIncludeFilter={appendFieldFilter}
        onExcludeFilter={excludeFieldFilter}
        displayMode={prefs.displayMode}
        onChangeDisplayMode={prefs.setDisplayMode}
        lineBreak={prefs.lineBreak}
        onChangeLineBreak={prefs.setLineBreak}
        showLineNum={prefs.showLineNum}
        onChangeShowLineNum={prefs.setShowLineNum}
        showLogTime={prefs.showLogTime}
        onChangeShowLogTime={prefs.setShowLogTime}
        useUtc={prefs.useUtc}
        liveMode={liveMode}
        liveOrder={prefs.liveOrder}
        onChangeLiveOrder={prefs.setLiveOrder}
        queuedCount={queuedCount}
        loadingLogs={qState.loadingLogs}
        fetchingLogs={qState.fetchingLogs}
        durationMs={qState.logsResult?.durationMs ?? 0}
        autoScroll={autoScroll}
        onResumeLiveScroll={handleResumeLiveScroll}
        onClearLiveLogs={handleClearLiveLogs}
        liveScrollContainerRef={liveScrollContainerRef}
        liveVirtualizer={liveVirtualizer}
        onLiveScroll={handleLiveScroll}
        selectedLogIndex={effectiveSelectedLogIndex}
        onSelectLogIndex={handleSelectLogIndex}
        logsTableWindow={logsTableWindow}
        exportingLogs={exportState.exportingLogs}
        exportProgressCount={exportState.exportProgressCount}
        exportAnchorEl={exportState.exportAnchorEl}
        onOpenExportMenu={exportState.setExportAnchorEl}
        onCloseExportMenu={() => exportState.setExportAnchorEl(null)}
        onCancelExport={() => exportState.exportAbortRef.current?.abort()}
        onExportLogs={(format, scope) => void exportState.handleExportLogs(format, scope)}
        canCursorPage={qState.canCursorPage}
        cursorStackLength={cursorStack.length}
        hasOlderBatch={hasOlderBatch}
        onResetToLatestBatch={handleResetToLatestBatch}
        onLoadNewerBatch={handleLoadNewerBatch}
        onLoadOlderBatch={handleLoadOlderBatch}
        page={page}
        onChangePage={setPage}
        rowsPerPage={prefs.rowsPerPage}
        onChangeRowsPerPage={prefs.setRowsPerPage}
        isFullscreen={isFullscreen}
        onToggleFullscreen={onToggleFullscreen}
        showQueryBarInFullscreen={showQueryBarInFullscreen}
        onToggleQueryBarInFullscreen={() => setShowQueryBarInFullscreen((prev) => !prev)}
      />

      <LogsPresetDialogs
        presetDialogOpen={presetsState.presetDialogOpen}
        onClosePresetDialog={() => presetsState.setPresetDialogOpen(false)}
        presetMode={presetsState.presetMode}
        presetLabel={presetsState.presetLabel}
        onChangePresetLabel={presetsState.setPresetLabel}
        presetQuery={presetsState.presetQuery}
        onChangePresetQuery={presetsState.setPresetQuery}
        presetDesc={presetsState.presetDesc}
        onChangePresetDesc={presetsState.setPresetDesc}
        presetCollection={presetsState.presetCollection}
        onChangePresetCollection={presetsState.setPresetCollection}
        presetTags={presetsState.presetTags}
        onChangePresetTags={presetsState.setPresetTags}
        presetSaving={presetsState.presetSaving}
        presetError={presetsState.presetError}
        onSavePreset={presetsState.handleSavePreset}
        managePresetsOpen={presetsState.managePresetsOpen}
        onCloseManagePresets={() => presetsState.setManagePresetsOpen(false)}
        presets={presetsState.presets}
        onEditPreset={presetsState.openEditPreset}
        onDeletePreset={(preset) => void presetsState.handleDeletePreset(preset)}
        onAddPreset={presetsState.openCreatePreset}
      />

      <LogDetailDrawer
        selectedEntry={selectedEntry}
        selectedIndex={effectiveSelectedLogIndex}
        totalCount={qState.entries.length}
        drawerSize={prefs.drawerSize}
        drawerTab={drawerTab}
        copiedJson={copiedJson}
        useUtc={prefs.useUtc}
        onClose={() => handleSelectLogIndex(null)}
        onChangeSize={prefs.setDrawerSize}
        onChangeTab={setDrawerTab}
        onCopyJson={() => void handleCopyJson()}
        onAppendFieldFilter={appendFieldFilter}
        onExcludeFilter={excludeFieldFilter}
      />

      <QueryHistoryDrawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        entries={historyEntries}
        useUtc={prefs.useUtc}
        resolveTargetLabel={(key) => {
          const match = vlTargets.find((t) => datasourceTargetKey(t) === key);
          return match ? `${match.displayName} (${match.scope === 'global' ? 'Global' : match.project})` : key;
        }}
        onLoadInActiveTab={handleLoadHistoryInActiveTab}
        onOpenInNewTab={handleOpenHistoryInNewTab}
        onClearHistory={() => setHistoryEntries(clearQueryHistory())}
      />

      <UserPreferencesDialog open={prefsDialogOpen} onClose={() => setPrefsDialogOpen(false)} />
    </Stack>
  );
}
