import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  InputLabel,
  ListItemText,
  MenuItem,
  Select,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { DashboardResource, FolderResource, ProjectResource } from '@perses-dev/client';
import { getResourceDisplayName } from '@perses-dev/components';
import Check from 'mdi-material-ui/Check';
import ContentCopy from 'mdi-material-ui/ContentCopy';
import React from 'react';

import { type PublicShareEntry, isPublicShareFeatureEnabled } from '@/lib/api/publicShares';
import type { ShareExpirationPreset } from './hooks/useDashboardSharing';

export interface DashboardDialogsProps {
  // Project create/delete
  createProjOpen: boolean;
  onCloseCreateProj: () => void;
  onCreateProject: (e: React.FormEvent) => void;
  projError: string | null;
  projName: string;
  onChangeProjName: (val: string) => void;
  projDisplayName: string;
  onChangeProjDisplayName: (val: string) => void;
  projSaving: boolean;

  deleteProjOpen: boolean;
  onCloseDeleteProj: () => void;
  onDeleteProject: () => void;
  selectedProject: string;

  // Dashboard create/delete
  createDashOpen: boolean;
  onCloseCreateDash: () => void;
  onCreateDashboard: (e: React.FormEvent) => void;
  createMode: 'blank' | 'clone' | 'import';
  onChangeCreateMode: (mode: 'blank' | 'clone' | 'import') => void;
  dashError: string | null;
  onClearDashError: () => void;
  dashName: string;
  onChangeDashName: (val: string) => void;
  dashDisplayName: string;
  onChangeDashDisplayName: (val: string) => void;
  projects: ProjectResource[];
  cloneSourceProject: string;
  onChangeCloneSourceProject: (val: string) => void;
  cloneSourceDashboard: string;
  onChangeCloneSourceDashboard: (val: string) => void;
  cloneProjectDashboards: DashboardResource[];
  detectedImportFormat: 'perses' | 'empty' | 'grafana' | 'invalid';
  onImportFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
  migratingGrafana: boolean;
  onPreviewMigrateGrafana: () => void;
  importJsonText: string;
  onChangeImportJsonText: (val: string) => void;
  useDefaultDatasource: boolean;
  onChangeUseDefaultDatasource: (val: boolean) => void;
  dashSaving: boolean;

  deleteDashOpen: boolean;
  onCloseDeleteDash: () => void;
  onDeleteDashboard: () => void;
  selectedDashboardName: string;

  // Folder create/delete & selector
  projectFolders?: FolderResource[];
  selectedFolder?: string;
  onChangeSelectedFolder?: (val: string) => void;
  createFolderOpen?: boolean;
  onCloseCreateFolder?: () => void;
  onCreateFolder?: (e: React.FormEvent) => void;
  folderError?: string | null;
  folderName?: string;
  onChangeFolderName?: (val: string) => void;
  folderDisplayName?: string;
  onChangeFolderDisplayName?: (val: string) => void;
  folderSaving?: boolean;
  deleteFolderTarget?: { project: string; folder: FolderResource } | null;
  onCloseDeleteFolder?: () => void;
  onDeleteFolder?: () => void;

  // Share & Embed
  shareTarget: { project: string; dashboard: DashboardResource } | null;
  onCloseShare: () => void;
  shareScope: 'dashboard' | 'panel';
  onChangeShareScope: (val: 'dashboard' | 'panel') => void;
  sharePanelKey: string;
  onChangeSharePanelKey: (val: string) => void;
  shareVisibility: 'private' | 'public';
  onChangeShareVisibility: (val: 'private' | 'public') => void;
  shareBare: boolean;
  onChangeShareBare: (val: boolean) => void;
  shareCopied: 'url' | 'iframe' | null;
  onSetShareCopied: React.Dispatch<React.SetStateAction<'url' | 'iframe' | null>>;
  isSiteAdmin: boolean;
  workspaceIsolationEnabled: boolean;
  availableNamespaces: string[];
  shareNamespaceScope: string[];
  onChangeShareNamespaceScope: (val: string[]) => void;
  shareLabel?: string;
  onChangeShareLabel?: (val: string) => void;
  shareExpirationPreset?: ShareExpirationPreset;
  onChangeShareExpirationPreset?: (val: ShareExpirationPreset) => void;
  availableDatasources?: string[];
  shareAllowedDatasources?: string[];
  onChangeShareAllowedDatasources?: (val: string[]) => void;
  activePublicShare: PublicShareEntry | undefined;
  createdShareToken: string | null;
  shareSaving: boolean;
  shareError: string | null;
  onPublishPublicShare: () => void;
  onRevokePublicShare: () => void;
}

const SELECT_ALL_NAMESPACES_VALUE = '__select_all__';

export function parseShareNamespaceInput(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  );
}

export interface ShareNamespaceScopeFieldProps {
  availableNamespaces: string[];
  shareNamespaceScope: string[];
  onChangeShareNamespaceScope: (val: string[]) => void;
  shareSaving: boolean;
  workspaceIsolationEnabled: boolean;
  shareTargetKey: string;
}

export function ShareNamespaceScopeField({
  availableNamespaces,
  shareNamespaceScope,
  onChangeShareNamespaceScope,
  shareSaving,
  workspaceIsolationEnabled,
  shareTargetKey,
}: ShareNamespaceScopeFieldProps) {
  const [namespaceInputText, setNamespaceInputText] = React.useState(() => shareNamespaceScope.join(', '));

  React.useEffect(() => {
    if (!shareTargetKey) {
      setNamespaceInputText('');
      return;
    }
    setNamespaceInputText((prev) => {
      const parsedPrev = parseShareNamespaceInput(prev);
      if (
        parsedPrev.length === shareNamespaceScope.length &&
        parsedPrev.every((item, idx) => item === shareNamespaceScope[idx])
      ) {
        return prev;
      }
      return shareNamespaceScope.join(', ');
    });
  }, [shareTargetKey, shareNamespaceScope]);

  if (availableNamespaces.length === 0) {
    const parsedInput = parseShareNamespaceInput(namespaceInputText);
    const hasInvalidInput = parsedInput.some((ns) => ns.includes('*') || ns === '__no_workspace__');
    return (
      <TextField
        label="Tenant Namespace Scope"
        size="small"
        fullWidth
        placeholder="e.g. payments-prod, observability"
        value={namespaceInputText}
        error={hasInvalidInput}
        onChange={(e) => {
          const nextText = e.target.value;
          setNamespaceInputText(nextText);
          onChangeShareNamespaceScope(parseShareNamespaceInput(nextText));
        }}
        disabled={shareSaving}
        helperText={
          hasInvalidInput
            ? 'Wildcard * is not allowed for public shares. Enter explicit comma-separated namespaces.'
            : workspaceIsolationEnabled
              ? 'Enter one or more comma-separated namespaces (e.g. payments-prod, observability). Wildcard * is disabled.'
              : 'No Kubernetes namespaces discovered. Enter one or more comma-separated explicit namespaces (wildcard * is not supported).'
        }
      />
    );
  }

  const selectedSet = new Set(shareNamespaceScope);
  const selectedAvailableCount = availableNamespaces.filter((ns) => selectedSet.has(ns)).length;
  const allSelected = availableNamespaces.length > 0 && selectedAvailableCount === availableNamespaces.length;
  const someSelected = selectedAvailableCount > 0 && !allSelected;

  return (
    <FormControl size="small" fullWidth>
      <InputLabel id="share-ns-scope-label">Tenant Namespace Scope</InputLabel>
      <Select
        multiple
        labelId="share-ns-scope-label"
        label="Tenant Namespace Scope"
        value={shareNamespaceScope}
        renderValue={(selected) => {
          if (selected.length === 0) return '';
          if (allSelected && selected.length === availableNamespaces.length) {
            return `All available namespaces (${availableNamespaces.length})`;
          }
          return selected.join(', ');
        }}
        onChange={(e) => {
          const rawValue = e.target.value;
          const next = typeof rawValue === 'string' ? rawValue.split(',') : rawValue;
          if (next.includes(SELECT_ALL_NAMESPACES_VALUE)) {
            onChangeShareNamespaceScope(allSelected ? [] : [...availableNamespaces]);
            return;
          }
          onChangeShareNamespaceScope(next);
        }}
        disabled={shareSaving}
      >
        <MenuItem value={SELECT_ALL_NAMESPACES_VALUE}>
          <Checkbox size="small" checked={allSelected} indeterminate={someSelected} />
          <ListItemText primary="Select all" />
        </MenuItem>
        {availableNamespaces.map((ns) => (
          <MenuItem key={ns} value={ns}>
            <Checkbox size="small" checked={selectedSet.has(ns)} />
            <ListItemText primary={ns} />
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}

export interface ShareAllowedDatasourcesFieldProps {
  availableDatasources: string[];
  shareAllowedDatasources: string[];
  onChangeShareAllowedDatasources: (val: string[]) => void;
  shareSaving: boolean;
}

export function ShareAllowedDatasourcesField({
  availableDatasources,
  shareAllowedDatasources,
  onChangeShareAllowedDatasources,
  shareSaving,
}: ShareAllowedDatasourcesFieldProps) {
  const options = Array.from(new Set([...availableDatasources, ...shareAllowedDatasources])).sort((a, b) =>
    a.localeCompare(b),
  );
  const selectedSet = new Set(shareAllowedDatasources);

  return (
    <FormControl size="small" fullWidth>
      <InputLabel id="share-ds-scope-label" shrink>
        Allowed Datasources (optional)
      </InputLabel>
      <Select
        multiple
        displayEmpty
        notched
        labelId="share-ds-scope-label"
        label="Allowed Datasources (optional)"
        value={shareAllowedDatasources}
        renderValue={(selected) => {
          if (selected.length === 0) return 'All project + global datasources';
          return selected.join(', ');
        }}
        onChange={(e) => {
          const rawValue = e.target.value;
          const next = typeof rawValue === 'string' ? rawValue.split(',') : rawValue;
          onChangeShareAllowedDatasources(next);
        }}
        disabled={shareSaving}
      >
        {options.length === 0 ? (
          <MenuItem disabled value="">
            No project or global datasources discovered
          </MenuItem>
        ) : (
          options.map((ds) => (
            <MenuItem key={ds} value={ds}>
              <Checkbox size="small" checked={selectedSet.has(ds)} />
              <ListItemText primary={ds} />
            </MenuItem>
          ))
        )}
      </Select>
    </FormControl>
  );
}

export function DashboardDialogs({
  createProjOpen,
  onCloseCreateProj,
  onCreateProject,
  projError,
  projName,
  onChangeProjName,
  projDisplayName,
  onChangeProjDisplayName,
  projSaving,
  deleteProjOpen,
  onCloseDeleteProj,
  onDeleteProject,
  selectedProject,
  createDashOpen,
  onCloseCreateDash,
  onCreateDashboard,
  createMode,
  onChangeCreateMode,
  dashError,
  onClearDashError,
  dashName,
  onChangeDashName,
  dashDisplayName,
  onChangeDashDisplayName,
  projects,
  cloneSourceProject,
  onChangeCloneSourceProject,
  cloneSourceDashboard,
  onChangeCloneSourceDashboard,
  cloneProjectDashboards,
  detectedImportFormat,
  onImportFile,
  migratingGrafana,
  onPreviewMigrateGrafana,
  importJsonText,
  onChangeImportJsonText,
  useDefaultDatasource,
  onChangeUseDefaultDatasource,
  dashSaving,
  deleteDashOpen,
  onCloseDeleteDash,
  onDeleteDashboard,
  selectedDashboardName,
  projectFolders = [],
  selectedFolder = '',
  onChangeSelectedFolder,
  createFolderOpen = false,
  onCloseCreateFolder,
  onCreateFolder,
  folderError = null,
  folderName = '',
  onChangeFolderName,
  folderDisplayName = '',
  onChangeFolderDisplayName,
  folderSaving = false,
  deleteFolderTarget = null,
  onCloseDeleteFolder,
  onDeleteFolder,
  shareTarget,
  onCloseShare,
  shareScope,
  onChangeShareScope,
  sharePanelKey,
  onChangeSharePanelKey,
  shareVisibility,
  onChangeShareVisibility,
  shareBare,
  onChangeShareBare,
  shareCopied,
  onSetShareCopied,
  isSiteAdmin,
  workspaceIsolationEnabled,
  availableNamespaces,
  shareNamespaceScope,
  onChangeShareNamespaceScope,
  shareLabel = '',
  onChangeShareLabel,
  shareExpirationPreset = 'never',
  onChangeShareExpirationPreset,
  availableDatasources = [],
  shareAllowedDatasources = [],
  onChangeShareAllowedDatasources,
  activePublicShare,
  createdShareToken,
  shareSaving,
  shareError,
  onPublishPublicShare,
  onRevokePublicShare,
}: DashboardDialogsProps) {
  const muiTheme = useTheme();
  const shareTargetKey = shareTarget ? `${shareTarget.project}/${shareTarget.dashboard.metadata.name}` : '';

  return (
    <>
      {/* Create Project Dialog */}
      <Dialog open={createProjOpen} onClose={onCloseCreateProj} maxWidth="xs" fullWidth>
        <Box component="form" onSubmit={onCreateProject}>
          <DialogTitle>Create Project</DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2}>
              {projError && <Alert severity="error">{projError}</Alert>}
              <TextField
                label="Project ID (metadata.name)"
                placeholder="e.g. platform-team"
                value={projName}
                onChange={(e) => onChangeProjName(e.target.value)}
                required
                fullWidth
                size="small"
              />
              <TextField
                label="Display Name (optional)"
                placeholder="e.g. Platform Engineering"
                value={projDisplayName}
                onChange={(e) => onChangeProjDisplayName(e.target.value)}
                fullWidth
                size="small"
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={onCloseCreateProj} disabled={projSaving}>
              Cancel
            </Button>
            <Button type="submit" variant="contained" disabled={projSaving}>
              {projSaving ? 'Creating...' : 'Create Project'}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      {/* Delete Project Confirmation */}
      <Dialog open={deleteProjOpen} onClose={onCloseDeleteProj} maxWidth="xs" fullWidth>
        <DialogTitle>Delete Project</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2">
            Are you sure you want to delete project <strong>{selectedProject}</strong> and all dashboards inside it?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={onCloseDeleteProj} disabled={projSaving}>
            Cancel
          </Button>
          <Button color="error" variant="contained" onClick={onDeleteProject} disabled={projSaving}>
            {projSaving ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Create Dashboard Dialog (Blank / Clone / Import JSON) */}
      <Dialog open={createDashOpen} onClose={onCloseCreateDash} maxWidth="sm" fullWidth>
        <Box component="form" onSubmit={onCreateDashboard}>
          <DialogTitle>New Dashboard in &ldquo;{selectedProject}&rdquo;</DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2}>
              <Tabs
                value={createMode}
                onChange={(_, v: 'blank' | 'clone' | 'import') => {
                  onChangeCreateMode(v);
                  onClearDashError();
                }}
                sx={{ borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}` }}
              >
                <Tab value="blank" label="Blank" />
                <Tab value="clone" label="Clone Existing" />
                <Tab value="import" label="Import JSON" />
              </Tabs>

              {dashError && <Alert severity="error">{dashError}</Alert>}

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Dashboard ID (metadata.name)"
                  placeholder="e.g. service-latency"
                  value={dashName}
                  onChange={(e) => onChangeDashName(e.target.value)}
                  required={createMode !== 'import'}
                  fullWidth
                  size="small"
                  helperText={createMode === 'import' ? 'Optional if metadata.name is inside JSON' : undefined}
                />
                <TextField
                  label="Display Name"
                  placeholder="e.g. Service Latency & Errors"
                  value={dashDisplayName}
                  onChange={(e) => onChangeDashDisplayName(e.target.value)}
                  fullWidth
                  size="small"
                />
              </Stack>

              {onChangeSelectedFolder && (
                <FormControl size="small" fullWidth>
                  <InputLabel id="dash-folder-label">Folder (optional)</InputLabel>
                  <Select
                    labelId="dash-folder-label"
                    label="Folder (optional)"
                    value={selectedFolder}
                    onChange={(e) => onChangeSelectedFolder(e.target.value)}
                  >
                    <MenuItem value="">
                      <em>None (Project root)</em>
                    </MenuItem>
                    {projectFolders.map((f) => (
                      <MenuItem key={f.metadata.name} value={f.metadata.name}>
                        {f.spec?.display?.name || f.metadata.name} ({f.metadata.name})
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              )}

              {createMode === 'clone' && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <FormControl size="small" fullWidth>
                    <InputLabel id="clone-source-project-label">Source Project</InputLabel>
                    <Select
                      labelId="clone-source-project-label"
                      label="Source Project"
                      value={cloneSourceProject}
                      onChange={(e) => {
                        onChangeCloneSourceProject(e.target.value);
                        onChangeCloneSourceDashboard('');
                      }}
                    >
                      {projects.map((p) => (
                        <MenuItem key={p.metadata.name} value={p.metadata.name}>
                          {getResourceDisplayName(p)}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>

                  <FormControl size="small" fullWidth>
                    <InputLabel id="clone-source-dashboard-label">Source Dashboard</InputLabel>
                    <Select
                      labelId="clone-source-dashboard-label"
                      label="Source Dashboard"
                      value={cloneSourceDashboard}
                      onChange={(e) => onChangeCloneSourceDashboard(e.target.value)}
                    >
                      {cloneProjectDashboards.map((d) => (
                        <MenuItem key={d.metadata.name} value={d.metadata.name}>
                          {getResourceDisplayName(d)}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Stack>
              )}

              {createMode === 'import' && (
                <Stack spacing={1.25}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
                    <Typography variant="caption" color="text.secondary">
                      Paste a <strong>Perses</strong> or <strong>Grafana</strong> Dashboard JSON document, or upload a{' '}
                      <code>.json</code> file.
                    </Typography>
                    <Stack direction="row" spacing={1} alignItems="center">
                      {detectedImportFormat === 'grafana' && (
                        <Chip size="small" color="info" variant="outlined" label="Grafana JSON detected" />
                      )}
                      {detectedImportFormat === 'perses' && (
                        <Chip size="small" color="success" variant="outlined" label="Perses JSON detected" />
                      )}
                      <Button size="small" variant="outlined" component="label">
                        Upload .json
                        <input type="file" hidden accept="application/json,.json" onChange={onImportFile} />
                      </Button>
                    </Stack>
                  </Stack>

                  {detectedImportFormat === 'grafana' && (
                    <Alert
                      severity="info"
                      action={
                        <Button
                          size="small"
                          color="inherit"
                          disabled={migratingGrafana || dashSaving}
                          onClick={onPreviewMigrateGrafana}
                        >
                          {migratingGrafana ? 'Converting...' : 'Convert & Preview'}
                        </Button>
                      }
                    >
                      Grafana JSON will be auto-converted via Perses <code>/api/migrate</code>.
                    </Alert>
                  )}

                  <TextField
                    multiline
                    minRows={6}
                    maxRows={12}
                    placeholder='Paste Perses JSON ({"kind": "Dashboard", ...}) or Grafana JSON ({"title": "...", "panels": [...]})'
                    value={importJsonText}
                    onChange={(e) => onChangeImportJsonText(e.target.value)}
                    fullWidth
                    inputProps={{ 'aria-label': 'Dashboard JSON definition' }}
                    InputProps={{ sx: { fontFamily: 'monospace', fontSize: 12 } }}
                  />

                  <FormControlLabel
                    control={
                      <Checkbox
                        size="small"
                        checked={useDefaultDatasource}
                        onChange={(e) => onChangeUseDefaultDatasource(e.target.checked)}
                      />
                    }
                    label={
                      <Typography variant="caption" color="text.secondary">
                        Map Grafana panel targets to cluster default Perses datasources when migrating
                      </Typography>
                    }
                  />
                </Stack>
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={onCloseCreateDash} disabled={dashSaving}>
              Cancel
            </Button>
            <Button type="submit" variant="contained" disabled={dashSaving}>
              {dashSaving ? 'Creating...' : 'Create Dashboard'}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      {/* Delete Dashboard Confirmation */}
      <Dialog open={deleteDashOpen} onClose={onCloseDeleteDash} maxWidth="xs" fullWidth>
        <DialogTitle>Delete Dashboard</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2">
            Are you sure you want to delete dashboard <strong>{selectedDashboardName}</strong> from project{' '}
            <strong>{selectedProject}</strong>?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={onCloseDeleteDash} disabled={dashSaving}>
            Cancel
          </Button>
          <Button color="error" variant="contained" onClick={onDeleteDashboard} disabled={dashSaving}>
            {dashSaving ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Create Folder Dialog */}
      {onCloseCreateFolder && onCreateFolder && (
        <Dialog open={createFolderOpen} onClose={onCloseCreateFolder} maxWidth="xs" fullWidth>
          <Box component="form" onSubmit={onCreateFolder}>
            <DialogTitle>New Folder in &ldquo;{selectedProject}&rdquo;</DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2}>
                {folderError && <Alert severity="error">{folderError}</Alert>}
                <TextField
                  label="Folder ID (metadata.name)"
                  placeholder="e.g. sre-overview"
                  value={folderName}
                  onChange={(e) => onChangeFolderName?.(e.target.value)}
                  required
                  fullWidth
                  size="small"
                />
                <TextField
                  label="Display Name (optional)"
                  placeholder="e.g. SRE Overview"
                  value={folderDisplayName}
                  onChange={(e) => onChangeFolderDisplayName?.(e.target.value)}
                  fullWidth
                  size="small"
                />
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={onCloseCreateFolder} disabled={folderSaving}>
                Cancel
              </Button>
              <Button type="submit" variant="contained" disabled={folderSaving}>
                {folderSaving ? 'Creating...' : 'Create Folder'}
              </Button>
            </DialogActions>
          </Box>
        </Dialog>
      )}

      {/* Delete Folder Confirmation */}
      {onCloseDeleteFolder && onDeleteFolder && (
        <Dialog open={Boolean(deleteFolderTarget)} onClose={onCloseDeleteFolder} maxWidth="xs" fullWidth>
          <DialogTitle>Delete Folder</DialogTitle>
          <DialogContent dividers>
            <Typography variant="body2">
              Are you sure you want to delete folder{' '}
              <strong>
                {deleteFolderTarget?.folder.spec?.display?.name || deleteFolderTarget?.folder.metadata.name}
              </strong>{' '}
              from project <strong>{deleteFolderTarget?.project}</strong>? Dashboards inside will remain at the project
              root.
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={onCloseDeleteFolder} disabled={folderSaving}>
              Cancel
            </Button>
            <Button color="error" variant="contained" onClick={onDeleteFolder} disabled={folderSaving}>
              {folderSaving ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogActions>
        </Dialog>
      )}

      {/* Share & Embed Modal */}
      <Dialog open={Boolean(shareTarget)} onClose={onCloseShare} maxWidth="sm" fullWidth>
        <DialogTitle>
          Share &amp; Embed: {shareTarget ? getResourceDisplayName(shareTarget.dashboard) : ''}
        </DialogTitle>
        <DialogContent dividers>
          {shareTarget && (() => {
            const panelEntries = Object.entries(shareTarget.dashboard.spec?.panels ?? {});
            const origin = typeof window !== 'undefined' ? window.location.origin : '';
            const params = new URLSearchParams();
            if (shareScope === 'panel' && sharePanelKey) {
              params.set('panel', sharePanelKey);
            }
            if (shareBare) {
              params.set('bare', '1');
            }
            if (shareVisibility === 'public' && createdShareToken) {
              params.set('share', createdShareToken);
            }
            const queryStr = params.toString();
            const canShowPublicUrl = shareVisibility === 'private' || Boolean(createdShareToken);
            const embedUrl = canShowPublicUrl
              ? `${origin}/embed/projects/${encodeURIComponent(shareTarget.project)}/dashboards/${encodeURIComponent(shareTarget.dashboard.metadata.name)}${queryStr ? `?${queryStr}` : ''}`
              : '';
            const iframeHtml = canShowPublicUrl
              ? `<iframe src="${embedUrl}" width="100%" height="${shareScope === 'panel' ? 420 : 680}" frameborder="0" allowfullscreen></iframe>`
              : '';

            const copyShare = async (kind: 'url' | 'iframe', text: string) => {
              if (!text) return;
              try {
                await navigator.clipboard.writeText(text);
                onSetShareCopied(kind);
                setTimeout(() => onSetShareCopied((prev) => (prev === kind ? null : prev)), 2000);
              } catch {
                // Ignore clipboard errors
              }
            };

            return (
              <Stack spacing={2}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <FormControl size="small" fullWidth>
                    <InputLabel id="share-scope-label">Share Scope</InputLabel>
                    <Select
                      labelId="share-scope-label"
                      label="Share Scope"
                      value={shareScope}
                      onChange={(e) => onChangeShareScope(e.target.value as 'dashboard' | 'panel')}
                    >
                      <MenuItem value="dashboard">Full Dashboard</MenuItem>
                      <MenuItem value="panel" disabled={panelEntries.length === 0}>
                        Single Panel {panelEntries.length === 0 ? '(none)' : ''}
                      </MenuItem>
                    </Select>
                  </FormControl>

                  <FormControl size="small" fullWidth>
                    <InputLabel id="share-vis-label">Access Mode</InputLabel>
                    <Select
                      labelId="share-vis-label"
                      label="Access Mode"
                      value={shareVisibility}
                      onChange={(e) => onChangeShareVisibility(e.target.value as 'private' | 'public')}
                    >
                      <MenuItem value="private">Private (Requires Login Session)</MenuItem>
                      <MenuItem value="public" disabled={!isSiteAdmin || !isPublicShareFeatureEnabled()}>
                        Public (Scoped Share Token)
                        {!isSiteAdmin ? ' — Admin only' : ''}
                      </MenuItem>
                    </Select>
                  </FormControl>
                </Stack>

                {shareScope === 'panel' && panelEntries.length > 0 && (
                  <FormControl size="small" fullWidth>
                    <InputLabel id="share-panel-label">Select Panel</InputLabel>
                    <Select
                      labelId="share-panel-label"
                      label="Select Panel"
                      value={sharePanelKey}
                      onChange={(e) => onChangeSharePanelKey(e.target.value)}
                    >
                      {panelEntries.map(([key, panel]) => (
                        <MenuItem key={key} value={key}>
                          {panel.spec?.display?.name || key} ({key})
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}

                <FormControl size="small" fullWidth>
                  <InputLabel id="share-display-label">Embed Layout</InputLabel>
                  <Select
                    labelId="share-display-label"
                    label="Embed Layout"
                    value={shareBare ? 'bare' : 'controls'}
                    onChange={(e) => onChangeShareBare(e.target.value === 'bare')}
                  >
                    <MenuItem value="controls">Standard (With Time Range &amp; Filter Controls)</MenuItem>
                    <MenuItem value="bare">Bare (Dashboard / Panel Only — No Toolbar)</MenuItem>
                  </Select>
                </FormControl>

                {shareVisibility === 'public' ? (
                  <Stack spacing={1.5}>
                    {activePublicShare && !createdShareToken && (
                      <Alert severity="info">
                        An active public share exists (scope:{' '}
                        <strong>{activePublicShare.allowedNamespaces.join(', ') || 'none'}</strong>, created by{' '}
                        {activePublicShare.createdBy || 'admin'}). Share tokens are shown once upon creation — click{' '}
                        <strong>Regenerate Link</strong> to issue a new token URL or <strong>Revoke Link</strong> to
                        disable access.
                      </Alert>
                    )}
                    {createdShareToken && (
                      <Alert severity="success">
                        Share token generated. Copy the Embed URL below now — for security, the Go BFF stores only a
                        SHA-256 hash and will not show this token again after closing this dialog.
                      </Alert>
                    )}
                    {shareError && <Alert severity="error">{shareError}</Alert>}
                    <ShareNamespaceScopeField
                      availableNamespaces={availableNamespaces}
                      shareNamespaceScope={shareNamespaceScope}
                      onChangeShareNamespaceScope={onChangeShareNamespaceScope}
                      shareSaving={shareSaving}
                      workspaceIsolationEnabled={workspaceIsolationEnabled}
                      shareTargetKey={shareTargetKey}
                    />
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                      <TextField
                        label="Label (optional)"
                        size="small"
                        fullWidth
                        placeholder="e.g. NOC Wallboard"
                        value={shareLabel}
                        onChange={(e) => onChangeShareLabel?.(e.target.value)}
                        disabled={shareSaving}
                      />
                      <FormControl size="small" fullWidth>
                        <InputLabel id="share-expiration-label">Expiration</InputLabel>
                        <Select
                          labelId="share-expiration-label"
                          label="Expiration"
                          value={
                            shareExpirationPreset === 'keep' && !activePublicShare?.expiresAt
                              ? 'never'
                              : shareExpirationPreset
                          }
                          onChange={(e) => onChangeShareExpirationPreset?.(e.target.value as ShareExpirationPreset)}
                          disabled={shareSaving}
                        >
                          {activePublicShare?.expiresAt && (
                            <MenuItem value="keep">
                              Keep existing ({new Date(activePublicShare.expiresAt).toLocaleString()})
                            </MenuItem>
                          )}
                          <MenuItem value="never">Never</MenuItem>
                          <MenuItem value="24h">24 hours</MenuItem>
                          <MenuItem value="7d">7 days</MenuItem>
                          <MenuItem value="30d">30 days</MenuItem>
                        </Select>
                      </FormControl>
                    </Stack>
                    {onChangeShareAllowedDatasources && (
                      <ShareAllowedDatasourcesField
                        availableDatasources={availableDatasources}
                        shareAllowedDatasources={shareAllowedDatasources}
                        onChangeShareAllowedDatasources={onChangeShareAllowedDatasources}
                        shareSaving={shareSaving}
                      />
                    )}
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Button
                        variant="contained"
                        size="small"
                        onClick={onPublishPublicShare}
                        disabled={shareSaving || !isSiteAdmin}
                      >
                        {shareSaving
                          ? 'Saving...'
                          : activePublicShare
                            ? 'Regenerate Link'
                            : 'Publish Public Link'}
                      </Button>
                      {activePublicShare && (
                        <Button
                          variant="outlined"
                          color="error"
                          size="small"
                          onClick={onRevokePublicShare}
                          disabled={shareSaving || !isSiteAdmin}
                        >
                          Revoke Link
                        </Button>
                      )}
                      {activePublicShare && (
                        <Chip
                          size="small"
                          color="success"
                          variant="outlined"
                          label={`Active (${activePublicShare.allowedNamespaces.join(', ')})`}
                        />
                      )}
                    </Stack>
                  </Stack>
                ) : (
                  <Alert severity="info">
                    Private embeds reuse the viewer&apos;s Perses/Keycloak browser session. For cross-domain{' '}
                    <code>&lt;iframe&gt;</code> embeds, set <code>perses.config.security.cookie.same_site: none</code>{' '}
                    (with HTTPS).
                  </Alert>
                )}

                {canShowPublicUrl ? (
                  <>
                    <TextField
                      label="Embed URL"
                      size="small"
                      value={embedUrl}
                      fullWidth
                      InputProps={{
                        readOnly: true,
                        sx: { fontFamily: 'monospace', fontSize: 12 },
                        endAdornment: (
                          <Button
                            size="small"
                            startIcon={
                              shareCopied === 'url' ? <Check fontSize="small" /> : <ContentCopy fontSize="small" />
                            }
                            onClick={() => void copyShare('url', embedUrl)}
                          >
                            {shareCopied === 'url' ? 'Copied' : 'Copy'}
                          </Button>
                        ),
                      }}
                    />

                    <TextField
                      label="HTML <iframe> Snippet"
                      size="small"
                      value={iframeHtml}
                      fullWidth
                      multiline
                      minRows={2}
                      InputProps={{
                        readOnly: true,
                        sx: { fontFamily: 'monospace', fontSize: 12 },
                        endAdornment: (
                          <Button
                            size="small"
                            startIcon={
                              shareCopied === 'iframe' ? <Check fontSize="small" /> : <ContentCopy fontSize="small" />
                            }
                            onClick={() => void copyShare('iframe', iframeHtml)}
                          >
                            {shareCopied === 'iframe' ? 'Copied' : 'Copy'}
                          </Button>
                        ),
                      }}
                    />
                  </>
                ) : (
                  <Alert severity="info">
                    Click <strong>Publish Public Link</strong> to generate an opaque share token scoped to the selected
                    namespace(s).
                  </Alert>
                )}
              </Stack>
            );
          })()}
        </DialogContent>
        <DialogActions>
          <Button onClick={onCloseShare}>Close</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
