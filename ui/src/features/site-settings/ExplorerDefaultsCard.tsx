import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Divider,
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
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';

import {
  DEFAULT_EXPLORER_DEFAULTS,
  type ExplorerDefaultsConfig,
  fetchExplorerDefaultsConfig,
  saveExplorerDefaultsConfig,
  setLocalExplorerDefaults,
} from '@/lib/api/explorerDefaults';
import { ForbiddenError } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/queryKeys';

export function ExplorerDefaultsCard({ canEdit = false }: { canEdit?: boolean }) {
  const queryClient = useQueryClient();

  const { data: defaults = DEFAULT_EXPLORER_DEFAULTS } = useQuery({
    queryKey: queryKeys.explorerDefaultsConfig,
    queryFn: fetchExplorerDefaultsConfig,
  });

  const [draft, setDraft] = useState<ExplorerDefaultsConfig>(defaults);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setDraft(defaults);
  }, [defaults]);

  const persistDefaults = async (next: ExplorerDefaultsConfig, successText: string) => {
    setSaving(true);
    setSaveMessage(null);
    try {
      const saved = await saveExplorerDefaultsConfig(next);
      queryClient.setQueryData(queryKeys.explorerDefaultsConfig, saved);
      setSaveMessage({ kind: 'success', text: successText });
    } catch (err) {
      if (err instanceof ForbiddenError) {
        const localSaved = setLocalExplorerDefaults(next);
        queryClient.setQueryData(queryKeys.explorerDefaultsConfig, localSaved);
        setSaveMessage({
          kind: 'warning',
          text: 'Saved defaults locally in browser (cluster-wide GlobalVariable sync requires admin write permission).',
        });
      } else {
        setSaveMessage({
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    await persistDefaults(
      draft,
      'Explorer defaults saved and synced to Perses backend (GlobalVariable: explorer_defaults_config).',
    );
  };

  const handleReset = async () => {
    if (!canEdit) return;
    setDraft(DEFAULT_EXPLORER_DEFAULTS);
    await persistDefaults(DEFAULT_EXPLORER_DEFAULTS, 'Explorer defaults reset to factory values.');
  };

  return (
    <Card>
      <CardContent>
        <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 0.5 }}>
          Explorer Defaults &amp; Preferences
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
          Configure cluster-wide default settings for the Logs Explorer (<code>GlobalVariable: explorer_defaults_config</code>
          ). Individual users can still override these in their personal Preferences dialog.
        </Typography>

        {!canEdit && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            <strong>403 — Admin Access Required:</strong> Only users with the <code>admin</code> GlobalRole (or{' '}
            <code>GlobalVariable</code> write permission) can modify cluster-wide Explorer defaults.
          </Alert>
        )}

        {saveMessage && (
          <Alert severity={saveMessage.kind} sx={{ mb: 2 }}>
            {saveMessage.text}
          </Alert>
        )}

        <Box component="form" onSubmit={handleSave}>
          <Stack spacing={2.25}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={2}
              alignItems={{ sm: 'center' }}
              justifyContent="space-between"
            >
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  Default Timezone
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Initial timestamp timezone for users without personal overrides
                </Typography>
              </Box>
              <ToggleButtonGroup
                size="small"
                exclusive
                disabled={!canEdit}
                value={draft.defaultUseUtc ? 'utc' : 'local'}
                onChange={(_, val: 'local' | 'utc' | null) => {
                  if (val) setDraft((prev) => ({ ...prev, defaultUseUtc: val === 'utc' }));
                }}
              >
                <ToggleButton value="local">Local</ToggleButton>
                <ToggleButton value="utc">UTC</ToggleButton>
              </ToggleButtonGroup>
            </Stack>

            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={2}
              alignItems={{ sm: 'center' }}
              justifyContent="space-between"
            >
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  Default Display Mode
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Initial log rendering mode (Original lines or structured Table)
                </Typography>
              </Box>
              <ToggleButtonGroup
                size="small"
                exclusive
                disabled={!canEdit}
                value={draft.defaultDisplayMode}
                onChange={(_, val: 'original' | 'table' | null) => {
                  if (val) setDraft((prev) => ({ ...prev, defaultDisplayMode: val }));
                }}
              >
                <ToggleButton value="original">Original</ToggleButton>
                <ToggleButton value="table">Table</ToggleButton>
              </ToggleButtonGroup>
            </Stack>

            <FormControl size="small" sx={{ maxWidth: 260 }} disabled={!canEdit}>
              <InputLabel id="admin-default-rows-label">Default Rows per Page</InputLabel>
              <Select
                labelId="admin-default-rows-label"
                label="Default Rows per Page"
                value={draft.defaultRowsPerPage}
                onChange={(e) => setDraft((prev) => ({ ...prev, defaultRowsPerPage: Number(e.target.value) }))}
              >
                <MenuItem value={15}>15 rows</MenuItem>
                <MenuItem value={30}>30 rows</MenuItem>
                <MenuItem value={50}>50 rows</MenuItem>
                <MenuItem value={100}>100 rows</MenuItem>
              </Select>
            </FormControl>

            <Divider />

            <Stack spacing={0.5}>
              <FormControlLabel
                control={
                  <Switch
                    checked={draft.defaultLineBreak}
                    disabled={!canEdit}
                    onChange={(e) => setDraft((prev) => ({ ...prev, defaultLineBreak: e.target.checked }))}
                  />
                }
                label="Wrap log lines by default"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={draft.defaultShowFieldsSidebar}
                    disabled={!canEdit}
                    onChange={(e) => setDraft((prev) => ({ ...prev, defaultShowFieldsSidebar: e.target.checked }))}
                  />
                }
                label="Show Fields sidebar by default"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={draft.defaultShowChart}
                    disabled={!canEdit}
                    onChange={(e) => setDraft((prev) => ({ ...prev, defaultShowChart: e.target.checked }))}
                  />
                }
                label="Show histogram chart by default"
              />
            </Stack>

            <Stack direction="row" spacing={1.5} justifyContent="flex-end" sx={{ pt: 1 }}>
              <Button variant="outlined" color="inherit" disabled={!canEdit || saving} onClick={handleReset}>
                Reset to Default
              </Button>
              <Button type="submit" variant="contained" color="primary" disabled={!canEdit || saving}>
                {saving ? 'Saving...' : 'Save Explorer Defaults'}
              </Button>
            </Stack>
          </Stack>
        </Box>
      </CardContent>
    </Card>
  );
}
