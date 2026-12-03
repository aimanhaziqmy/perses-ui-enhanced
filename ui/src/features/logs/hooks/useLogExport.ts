import { useRef, useState } from 'react';

import type { DatasourceTarget } from '@/lib/api/datasources';
import { fetchVictoriaLogsChunked } from '@/lib/api/logs';
import type { ExportFormat } from '@/lib/export/exportRecords';
import { exportRawJsonlLinesToFile, exportRecordsToFile } from '@/lib/export/exportRecords';
import type { NormalizedLogEntry } from '../api/logDatasource';
import { toFlatLogRecord } from '../api/logDatasource';

export function useLogExport({
  activeTarget,
  entries,
  effectiveQuery,
  startDate,
  endDate,
  setFeedback,
}: {
  activeTarget: DatasourceTarget | null;
  entries: NormalizedLogEntry[];
  effectiveQuery: string;
  startDate: Date;
  endDate: Date;
  setFeedback: (fb: { kind: 'success' | 'warning' | 'error'; text: string } | null) => void;
}) {
  const [exportAnchorEl, setExportAnchorEl] = useState<HTMLElement | null>(null);
  const [exportingLogs, setExportingLogs] = useState(false);
  const [exportProgressCount, setExportProgressCount] = useState(0);
  const exportAbortRef = useRef<AbortController | null>(null);

  const handleExportLogs = async (
    format: ExportFormat,
    scope: 'loaded' | 'stream20k' | 'stream50k',
  ) => {
    setExportAnchorEl(null);
    if (!activeTarget) return;

    if (scope === 'loaded') {
      const flatRecords = entries.map((e) => toFlatLogRecord(e));
      const count = exportRecordsToFile(flatRecords as Record<string, unknown>[], format, 'victorialogs-batch');
      setFeedback({
        kind: 'success',
        text: `Exported ${count.toLocaleString()} log record${count === 1 ? '' : 's'} as ${format.toUpperCase()}.`,
      });
      return;
    }

    const maxRows = scope === 'stream50k' ? 50000 : 20000;
    const rawLinesOnly = format === 'jsonl';
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportingLogs(true);
    setExportProgressCount(0);

    try {
      const result = await fetchVictoriaLogsChunked({
        query: effectiveQuery,
        startIso: startDate.toISOString(),
        endIso: endDate.toISOString(),
        target: activeTarget,
        maxRows,
        chunkSize: 1000,
        rawLinesOnly,
        signal: controller.signal,
        onProgress: (count) => setExportProgressCount(count),
      });

      const exportedCount = rawLinesOnly
        ? exportRawJsonlLinesToFile(result.rawLines ?? [], 'victorialogs-export')
        : exportRecordsToFile((result.entries ?? []) as Record<string, unknown>[], format, 'victorialogs-export');

      setFeedback({
        kind: result.truncatedByMax ? 'warning' : 'success',
        text: result.truncatedByMax
          ? `Exported ${exportedCount.toLocaleString()} logs (safety cap ${maxRows.toLocaleString()} reached). Narrow the time window or query to download older logs.`
          : `Stream-exported ${exportedCount.toLocaleString()} log record${exportedCount === 1 ? '' : 's'} as ${format.toUpperCase()}.`,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setFeedback({ kind: 'warning', text: 'Log export cancelled.' });
      } else {
        setFeedback({
          kind: 'error',
          text: `Export failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    } finally {
      exportAbortRef.current = null;
      setExportingLogs(false);
      setExportProgressCount(0);
    }
  };

  return {
    exportAnchorEl,
    setExportAnchorEl,
    exportingLogs,
    exportProgressCount,
    exportAbortRef,
    handleExportLogs,
  };
}
