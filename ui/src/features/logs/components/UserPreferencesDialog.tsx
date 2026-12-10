import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';

import {
  DEFAULT_EXPLORER_DEFAULTS,
  type LogsExplorerPrefs,
  explorerDefaultsToPrefs,
  fetchExplorerDefaultsConfig,
  hasPersonalLogsExplorerPrefs,
  loadLogsExplorerPrefs,
  resetLogsExplorerPrefs,
  saveLogsExplorerPrefs,
} from '@/lib/api/explorerDefaults';
import { queryKeys } from '@/lib/api/queryKeys';

export interface UserPreferencesDialogProps {
  open: boolean;
  onClose: () => void;
}

export function UserPreferencesDialog({ open, onClose }: UserPreferencesDialogProps) {
  const { data: clusterDefaults = DEFAULT_EXPLORER_DEFAULTS } = useQuery({
    queryKey: queryKeys.explorerDefaultsConfig,
    queryFn: fetchExplorerDefaultsConfig,
    enabled: open,
    staleTime: 60_000,
  });

  const [draft, setDraft] = useState<LogsExplorerPrefs>(() => loadLogsExplorerPrefs(undefined, clusterDefaults));
  const [hasOverrides, setHasOverrides] = useState<boolean>(() => hasPersonalLogsExplorerPrefs());

  useEffect(() => {
    if (!open) return;
    setDraft(loadLogsExplorerPrefs(undefined, clusterDefaults));
    setHasOverrides(hasPersonalLogsExplorerPrefs());
  }, [open, clusterDefaults]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveLogsExplorerPrefs(draft);
    setHasOverrides(true);
    onClose();
  };

  const handleResetToClusterDefaults = () => {
    resetLogsExplorerPrefs();
    setDraft(explorerDefaultsToPrefs(clusterDefaults));
    setHasOverrides(false);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <Box component="form" onSubmit={handleSave}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <span>User Preferences</span>
          <Chip
            size="small"
            color={hasOverrides ? 'primary' : 'default'}
            variant="outlined"
            label={hasOverrides ? 'Personal overrides active' : 'Using cluster defaults'}
          />
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2.25}>
            <Alert severity="info">
              Personal preferences are stored in your browser (<code>localStorage</code>) and override cluster-wide
              explorer defaults.
            </Alert>

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between">
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  Timestamp Timezone
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Display log timestamps in Local time or UTC
                </Typography>
              </Box>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={draft.useUtc ? 'utc' : 'local'}
                onChange={(_, val: 'local' | 'utc' | null) => {
                  if (val) setDraft((prev) => ({ ...prev, useUtc: val === 'utc' }));
                }}
              >
                <ToggleButton value="local">Local</ToggleButton>
                <ToggleButton value="utc">UTC</ToggleButton>
              </ToggleButtonGroup>
            </Stack>

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between">
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  Default Log Display Mode
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Choose between Original log stream or structured Table view
                </Typography>
              </Box>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={draft.displayMode}
                onChange={(_, val: 'original' | 'table' | null) => {
                  if (val) setDraft((prev) => ({ ...prev, displayMode: val }));
                }}
              >
                <ToggleButton value="original">Original</ToggleButton>
                <ToggleButton value="table">Table</ToggleButton>
              </ToggleButtonGroup>
            </Stack>

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between">
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  Live Tail Order
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Choose whether new live log lines appear at the top or bottom
                </Typography>
              </Box>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={draft.liveOrder ?? 'newest-first'}
                onChange={(_, val: 'newest-first' | 'oldest-first' | null) => {
                  if (val) setDraft((prev) => ({ ...prev, liveOrder: val }));
                }}
              >
                <ToggleButton value="newest-first">Newest first</ToggleButton>
                <ToggleButton value="oldest-first">Oldest first</ToggleButton>
              </ToggleButtonGroup>
            </Stack>

            <FormControl size="small" fullWidth>
              <InputLabel id="user-prefs-rows-label">Rows per page</InputLabel>
              <Select
                labelId="user-prefs-rows-label"
                label="Rows per page"
                value={draft.rowsPerPage}
                onChange={(e) => setDraft((prev) => ({ ...prev, rowsPerPage: Number(e.target.value) }))}
              >
                <MenuItem value={15}>15 rows</MenuItem>
                <MenuItem value={30}>30 rows</MenuItem>
                <MenuItem value={50}>50 rows</MenuItem>
                <MenuItem value={100}>100 rows</MenuItem>
              </Select>
            </FormControl>

            <Stack spacing={0.5}>
              <FormControlLabel
                control={
                  <Switch
                    checked={draft.lineBreak}
                    onChange={(e) => setDraft((prev) => ({ ...prev, lineBreak: e.target.checked }))}
                  />
                }
                label="Wrap lines"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={draft.fieldsSidebarOpen ?? true}
                    onChange={(e) => setDraft((prev) => ({ ...prev, fieldsSidebarOpen: e.target.checked }))}
                  />
                }
                label="Show Fields sidebar by default"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={draft.showChart}
                    onChange={(e) => setDraft((prev) => ({ ...prev, showChart: e.target.checked }))}
                  />
                }
                label="Show histogram chart by default"
              />
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'space-between', px: 2.5 }}>
          <Button color="inherit" onClick={handleResetToClusterDefaults} disabled={!hasOverrides}>
            Reset to Cluster Defaults
          </Button>
          <Stack direction="row" spacing={1}>
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="contained">
              Save Preferences
            </Button>
          </Stack>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
