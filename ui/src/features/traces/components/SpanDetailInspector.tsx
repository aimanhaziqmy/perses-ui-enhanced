import { Box, Chip, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';

import { JsonViewer } from '@/components/ui/JsonViewer';
import type { TraceDetail, TraceSpan, TraceTag } from '../api/traces';

export type InspectorTab = 'attributes' | 'resource' | 'events' | 'json';

function TagKeyValueTable({ tags, emptyMessage }: { tags: TraceTag[]; emptyMessage: string }) {
  if (tags.length === 0) {
    return (
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', py: 1.5 }}>
        {emptyMessage}
      </Typography>
    );
  }
  return (
    <Table size="small" sx={{ '& td, & th': { py: 0.65, px: 1 } }}>
      <TableHead>
        <TableRow>
          <TableCell sx={{ width: '42%', fontSize: 11, fontWeight: 700 }}>Key</TableCell>
          <TableCell sx={{ fontSize: 11, fontWeight: 700 }}>Value</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {tags.map((tag, idx) => (
          <TableRow key={`${tag.key}-${idx}`} hover>
            <TableCell sx={{ fontFamily: 'monospace', fontSize: 11.5, color: 'text.secondary', wordBreak: 'break-word' }}>
              {tag.key}
            </TableCell>
            <TableCell sx={{ fontFamily: 'monospace', fontSize: 11.5, wordBreak: 'break-word' }}>
              {tag.value}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function SpanDetailInspector({
  selectedSpan,
  activeTraceDetail,
  inspectorTab,
  formatDurationUs,
  onChangeTab,
}: {
  selectedSpan: TraceSpan | null;
  activeTraceDetail: TraceDetail;
  inspectorTab: InspectorTab;
  formatDurationUs: (us: number) => string;
  onChangeTab: (tab: InspectorTab) => void;
}) {
  const muiTheme = useTheme();

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, bgcolor: muiTheme.palette.background.paper }}>
      {!selectedSpan ? (
        <Box sx={{ p: 3 }}>
          <Typography variant="body2" color="text.secondary">
            Select any span in the waterfall to inspect its attributes, resource tags, events, and raw JSON.
          </Typography>
        </Box>
      ) : (
        <>
          <Box sx={{ p: 2, borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}` }}>
            <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
              <Typography variant="subtitle2" fontWeight={700} noWrap>
                {selectedSpan.serviceName} · {selectedSpan.operationName}
              </Typography>
              <Chip
                size="small"
                color={selectedSpan.hasError ? 'error' : 'success'}
                variant="outlined"
                label={selectedSpan.hasError ? 'Error' : 'OK'}
                sx={{ height: 20, fontSize: 10.5 }}
              />
            </Stack>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              <Chip size="small" label={`Span: ${selectedSpan.spanId}`} sx={{ fontFamily: 'monospace', fontSize: 10.5 }} />
              {selectedSpan.parentSpanId && (
                <Chip
                  size="small"
                  label={`Parent: ${selectedSpan.parentSpanId}`}
                  sx={{ fontFamily: 'monospace', fontSize: 10.5 }}
                />
              )}
              <Chip size="small" label={`Start: +${formatDurationUs(selectedSpan.relativeStartUs)}`} sx={{ fontSize: 10.5 }} />
              <Chip size="small" label={`Duration: ${formatDurationUs(selectedSpan.durationUs)}`} sx={{ fontSize: 10.5 }} />
            </Stack>
          </Box>

          <Tabs
            value={inspectorTab}
            onChange={(_e, val) => onChangeTab(val as InspectorTab)}
            variant="scrollable"
            scrollButtons="auto"
            sx={{
              minHeight: 38,
              px: 1.5,
              borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
              '& .MuiTab-root': { minHeight: 38, py: 0.5, fontSize: 12, textTransform: 'none' },
            }}
          >
            <Tab value="attributes" label={`Attributes (${selectedSpan.tags.length})`} />
            <Tab value="resource" label={`Resource (${selectedSpan.processTags.length})`} />
            <Tab value="events" label={`Events (${selectedSpan.logs?.length ?? 0})`} />
            <Tab value="json" label="Raw JSON" />
          </Tabs>

          <Box sx={{ flex: 1, overflowY: 'auto', p: 2 }}>
            {inspectorTab === 'attributes' && (
              <TagKeyValueTable
                tags={selectedSpan.tags}
                emptyMessage="No span attributes recorded on this span."
              />
            )}

            {inspectorTab === 'resource' && (
              <TagKeyValueTable
                tags={selectedSpan.processTags}
                emptyMessage="No process/resource attributes recorded on this span."
              />
            )}

            {inspectorTab === 'events' &&
              (!selectedSpan.logs || selectedSpan.logs.length === 0 ? (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', py: 1.5 }}>
                  No span events or logs attached to this span.
                </Typography>
              ) : (
                <Stack spacing={1.5}>
                  {selectedSpan.logs.map((ev, idx) => {
                    const offsetUs = Math.max(0, ev.timestampUs - (activeTraceDetail.startTimeUs || ev.timestampUs));
                    return (
                      <Box
                        key={idx}
                        sx={{
                          p: 1.25,
                          borderRadius: 1,
                          border: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
                          bgcolor: muiTheme.palette.surface.bgSubtle,
                        }}
                      >
                        <Typography variant="caption" fontWeight={700} sx={{ fontFamily: 'monospace', display: 'block', mb: 0.75 }}>
                          Event #{idx + 1} · +{formatDurationUs(offsetUs)}
                        </Typography>
                        <TagKeyValueTable tags={ev.fields} emptyMessage="Empty event payload." />
                      </Box>
                    );
                  })}
                </Stack>
              ))}

            {inspectorTab === 'json' && (
              <JsonViewer value={selectedSpan} title="Span Raw JSON" maxHeight="100%" />
            )}
          </Box>
        </>
      )}
    </Box>
  );
}
