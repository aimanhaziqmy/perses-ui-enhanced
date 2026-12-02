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
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import DeleteOutline from 'mdi-material-ui/DeleteOutline';
import FolderOutline from 'mdi-material-ui/FolderOutline';
import PencilOutline from 'mdi-material-ui/PencilOutline';
import Plus from 'mdi-material-ui/Plus';
import React, { useMemo, useState } from 'react';

import type { LogPresetItem } from '@/lib/api/logs';

export interface LogsPresetDialogsProps {
  presetDialogOpen: boolean;
  onClosePresetDialog: () => void;
  presetMode: 'create' | 'edit';
  presetLabel: string;
  onChangePresetLabel: (v: string) => void;
  presetQuery: string;
  onChangePresetQuery: (v: string) => void;
  presetDesc: string;
  onChangePresetDesc: (v: string) => void;
  presetCollection: string;
  onChangePresetCollection: (v: string) => void;
  presetTags: string;
  onChangePresetTags: (v: string) => void;
  presetSaving: boolean;
  presetError: string | null;
  onSavePreset: (e: React.FormEvent) => void;
  managePresetsOpen: boolean;
  onCloseManagePresets: () => void;
  presets: LogPresetItem[];
  onEditPreset: (preset: LogPresetItem) => void;
  onDeletePreset: (preset: LogPresetItem) => void;
  onAddPreset: () => void;
}

export function LogsPresetDialogs({
  presetDialogOpen,
  onClosePresetDialog,
  presetMode,
  presetLabel,
  onChangePresetLabel,
  presetQuery,
  onChangePresetQuery,
  presetDesc,
  onChangePresetDesc,
  presetCollection,
  onChangePresetCollection,
  presetTags,
  onChangePresetTags,
  presetSaving,
  presetError,
  onSavePreset,
  managePresetsOpen,
  onCloseManagePresets,
  presets,
  onEditPreset,
  onDeletePreset,
  onAddPreset,
}: LogsPresetDialogsProps) {
  const [manageCollectionFilter, setManageCollectionFilter] = useState<string>('__all__');

  const existingCollections = useMemo(() => {
    const set = new Set<string>();
    for (const p of presets) {
      if (p.collection?.trim()) set.add(p.collection.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [presets]);

  const hasUncategorized = useMemo(() => presets.some((p) => !p.collection?.trim()), [presets]);

  const effectiveManageCollectionFilter =
    manageCollectionFilter === '__all__' ||
    (manageCollectionFilter === '__uncategorized__' && hasUncategorized) ||
    existingCollections.includes(manageCollectionFilter)
      ? manageCollectionFilter
      : '__all__';

  const filteredManagePresets = useMemo(() => {
    if (effectiveManageCollectionFilter === '__all__') return presets;
    if (effectiveManageCollectionFilter === '__uncategorized__') {
      return presets.filter((p) => !p.collection?.trim());
    }
    return presets.filter((p) => (p.collection?.trim() ?? '') === effectiveManageCollectionFilter);
  }, [presets, effectiveManageCollectionFilter]);

  return (
    <>
      {/* Create / Edit Log Preset Dialog */}
      <Dialog open={presetDialogOpen} onClose={onClosePresetDialog} maxWidth="sm" fullWidth>
        <Box component="form" onSubmit={onSavePreset}>
          <DialogTitle>{presetMode === 'create' ? 'Save Shared Log Preset' : 'Edit Log Preset'}</DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2}>
              {presetError && <Alert severity="error">{presetError}</Alert>}
              <TextField
                label="Preset Name"
                placeholder="e.g. Ingress 5xx Errors"
                value={presetLabel}
                onChange={(e) => onChangePresetLabel(e.target.value)}
                required
                fullWidth
                size="small"
              />
              <TextField
                label="LogsQL Query"
                value={presetQuery}
                onChange={(e) => onChangePresetQuery(e.target.value)}
                required
                fullWidth
                multiline
                minRows={2}
                size="small"
                InputProps={{ sx: { fontFamily: 'monospace', fontSize: 12.5 } }}
              />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField
                  label="Collection / Folder (optional)"
                  placeholder="e.g. Kubernetes, Security"
                  value={presetCollection}
                  onChange={(e) => onChangePresetCollection(e.target.value)}
                  fullWidth
                  size="small"
                />
                <TextField
                  label="Tags (optional, comma-separated)"
                  placeholder="e.g. 5xx, ingress, prod"
                  value={presetTags}
                  onChange={(e) => onChangePresetTags(e.target.value)}
                  fullWidth
                  size="small"
                />
              </Stack>
              {existingCollections.length > 0 && (
                <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="caption" color="text.secondary">
                    Existing folders:
                  </Typography>
                  {existingCollections.map((col) => (
                    <Chip
                      key={col}
                      size="small"
                      icon={<FolderOutline sx={{ fontSize: 14 }} />}
                      label={col}
                      variant={presetCollection.trim() === col ? 'filled' : 'outlined'}
                      color={presetCollection.trim() === col ? 'primary' : 'default'}
                      onClick={() => onChangePresetCollection(col)}
                      sx={{ height: 22, fontSize: 11 }}
                    />
                  ))}
                </Stack>
              )}
              <TextField
                label="Description (optional)"
                value={presetDesc}
                onChange={(e) => onChangePresetDesc(e.target.value)}
                fullWidth
                size="small"
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClosePresetDialog} disabled={presetSaving}>
              Cancel
            </Button>
            <Button type="submit" variant="contained" disabled={presetSaving}>
              {presetSaving ? 'Saving...' : 'Save Preset'}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      {/* Manage Presets Dialog */}
      <Dialog open={managePresetsOpen} onClose={onCloseManagePresets} maxWidth="md" fullWidth>
        <DialogTitle>Manage Shared Log Presets</DialogTitle>
        <DialogContent dividers>
          {existingCollections.length > 0 && (
            <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1.5 }}>
              <FormControl size="small" sx={{ minWidth: 200 }}>
                <InputLabel id="manage-presets-collection-label">Filter by Collection</InputLabel>
                <Select
                  labelId="manage-presets-collection-label"
                  label="Filter by Collection"
                  value={effectiveManageCollectionFilter}
                  onChange={(e) => setManageCollectionFilter(e.target.value)}
                >
                  <MenuItem value="__all__">All collections ({presets.length})</MenuItem>
                  {existingCollections.map((col) => (
                    <MenuItem key={col} value={col}>
                      {col}
                    </MenuItem>
                  ))}
                  <MenuItem value="__uncategorized__">Uncategorized</MenuItem>
                </Select>
              </FormControl>
            </Stack>
          )}
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Label &amp; Tags</TableCell>
                <TableCell>Collection</TableCell>
                <TableCell>LogsQL Query</TableCell>
                <TableCell align="right" width={96}>
                  Actions
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredManagePresets.map((preset) => (
                <TableRow key={preset.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>
                      {preset.label}
                    </Typography>
                    {preset.tags && preset.tags.length > 0 && (
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                        {preset.tags.map((tag) => (
                          <Chip key={tag} size="small" label={tag} variant="outlined" sx={{ height: 18, fontSize: 10.5 }} />
                        ))}
                      </Stack>
                    )}
                  </TableCell>
                  <TableCell>
                    {preset.collection ? (
                      <Chip
                        size="small"
                        icon={<FolderOutline sx={{ fontSize: 13 }} />}
                        label={preset.collection}
                        variant="outlined"
                        sx={{ height: 22, fontSize: 11 }}
                      />
                    ) : (
                      <Typography variant="caption" color="text.secondary">
                        Uncategorized
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: 11.5 }}>{preset.query}</TableCell>
                  <TableCell align="right">
                    <IconButton
                      size="small"
                      aria-label={`Edit preset ${preset.label}`}
                      onClick={() => {
                        onCloseManagePresets();
                        onEditPreset(preset);
                      }}
                    >
                      <PencilOutline fontSize="small" />
                    </IconButton>
                    <Tooltip title={presets.length <= 1 ? 'At least one preset is required' : 'Delete preset'}>
                      <span>
                        <IconButton
                          size="small"
                          color="error"
                          aria-label={`Delete preset ${preset.label}`}
                          disabled={presets.length <= 1}
                          onClick={() => onDeletePreset(preset)}
                        >
                          <DeleteOutline fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
              {filteredManagePresets.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                    No presets in this collection.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </DialogContent>
        <DialogActions>
          <Button
            variant="outlined"
            startIcon={<Plus />}
            onClick={() => {
              onCloseManagePresets();
              onAddPreset();
            }}
          >
            Add Preset
          </Button>
          <Button onClick={onCloseManagePresets}>Close</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
