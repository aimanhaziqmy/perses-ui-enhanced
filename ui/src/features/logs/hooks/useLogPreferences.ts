import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import {
  DEFAULT_EXPLORER_DEFAULTS,
  type LiveLogOrder,
  fetchExplorerDefaultsConfig,
  getLocalExplorerDefaults,
} from '@/lib/api/explorerDefaults';
import type { HistogramGroupBy } from '@/lib/api/logs';
import { queryKeys } from '@/lib/api/queryKeys';
import {
  LOGS_PREFS_UPDATED_EVENT,
  explorerDefaultsToPrefs,
  hasPersonalLogsExplorerPrefs,
  loadLogsExplorerPrefs,
  saveLogsExplorerPrefs,
} from '../logsExplorerHelpers';

export function useLogPreferences() {
  const initialPrefs = useMemo(() => loadLogsExplorerPrefs(undefined, getLocalExplorerDefaults()), []);

  const [useUtc, setUseUtc] = useState<boolean>(initialPrefs.useUtc);
  const [showChart, setShowChart] = useState<boolean>(initialPrefs.showChart);
  const [fieldsSidebarOpen, setFieldsSidebarOpen] = useState<boolean>(initialPrefs.fieldsSidebarOpen ?? true);
  const [displayMode, setDisplayMode] = useState<'original' | 'table'>(initialPrefs.displayMode);
  const [lineBreak, setLineBreak] = useState<boolean>(initialPrefs.lineBreak);
  const [showLineNum, setShowLineNum] = useState<boolean>(initialPrefs.showLineNum);
  const [showLogTime, setShowLogTime] = useState<boolean>(initialPrefs.showLogTime);
  const [rowsPerPage, setRowsPerPage] = useState<number>(initialPrefs.rowsPerPage);
  const [drawerSize, setDrawerSize] = useState<'small' | 'medium' | 'large'>(initialPrefs.drawerSize);
  const [histogramGroupBy, setHistogramGroupBy] = useState<HistogramGroupBy>(initialPrefs.histogramGroupBy);
  const [liveOrder, setLiveOrder] = useState<LiveLogOrder>(initialPrefs.liveOrder ?? 'newest-first');

  const { data: clusterDefaults = DEFAULT_EXPLORER_DEFAULTS } = useQuery({
    queryKey: queryKeys.explorerDefaultsConfig,
    queryFn: fetchExplorerDefaultsConfig,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!hasPersonalLogsExplorerPrefs()) {
      const merged = explorerDefaultsToPrefs(clusterDefaults);
      setUseUtc(merged.useUtc);
      setDisplayMode(merged.displayMode);
      setLineBreak(merged.lineBreak);
      setRowsPerPage(merged.rowsPerPage);
      setShowChart(merged.showChart);
      setFieldsSidebarOpen(merged.fieldsSidebarOpen ?? true);
    }
  }, [clusterDefaults]);

  useEffect(() => {
    const syncPrefs = () => {
      const next = loadLogsExplorerPrefs(undefined, clusterDefaults);
      setUseUtc(next.useUtc);
      setDisplayMode(next.displayMode);
      setLineBreak(next.lineBreak);
      setShowLineNum(next.showLineNum);
      setShowLogTime(next.showLogTime);
      setRowsPerPage(next.rowsPerPage);
      setDrawerSize(next.drawerSize);
      setShowChart(next.showChart);
      setHistogramGroupBy(next.histogramGroupBy);
      setFieldsSidebarOpen(next.fieldsSidebarOpen ?? true);
      setLiveOrder(next.liveOrder ?? 'newest-first');
    };
    window.addEventListener(LOGS_PREFS_UPDATED_EVENT, syncPrefs);
    return () => window.removeEventListener(LOGS_PREFS_UPDATED_EVENT, syncPrefs);
  }, [clusterDefaults]);

  useEffect(() => {
    if (!hasPersonalLogsExplorerPrefs()) {
      const base = explorerDefaultsToPrefs(clusterDefaults);
      const matchesClusterDefaults =
        useUtc === base.useUtc &&
        displayMode === base.displayMode &&
        lineBreak === base.lineBreak &&
        showLineNum === base.showLineNum &&
        showLogTime === base.showLogTime &&
        rowsPerPage === base.rowsPerPage &&
        drawerSize === base.drawerSize &&
        showChart === base.showChart &&
        histogramGroupBy === base.histogramGroupBy &&
        fieldsSidebarOpen === (base.fieldsSidebarOpen ?? true) &&
        liveOrder === (base.liveOrder ?? 'newest-first');
      if (matchesClusterDefaults) {
        return;
      }
    }
    saveLogsExplorerPrefs({
      useUtc,
      displayMode,
      lineBreak,
      showLineNum,
      showLogTime,
      rowsPerPage,
      drawerSize,
      showChart,
      histogramGroupBy,
      fieldsSidebarOpen,
      liveOrder,
    });
  }, [
    clusterDefaults,
    useUtc,
    displayMode,
    lineBreak,
    showLineNum,
    showLogTime,
    rowsPerPage,
    drawerSize,
    showChart,
    histogramGroupBy,
    fieldsSidebarOpen,
    liveOrder,
  ]);

  return {
    useUtc,
    setUseUtc,
    showChart,
    setShowChart,
    fieldsSidebarOpen,
    setFieldsSidebarOpen,
    displayMode,
    setDisplayMode,
    lineBreak,
    setLineBreak,
    showLineNum,
    setShowLineNum,
    showLogTime,
    setShowLogTime,
    rowsPerPage,
    setRowsPerPage,
    drawerSize,
    setDrawerSize,
    histogramGroupBy,
    setHistogramGroupBy,
    liveOrder,
    setLiveOrder,
  };
}
