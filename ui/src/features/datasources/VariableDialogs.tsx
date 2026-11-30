import {
  Alert,
  Box,
  Button,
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
  TextField,
  Typography,
} from '@mui/material';
import type { GlobalVariableResource, ProjectResource, VariableResource } from '@perses-dev/client';
import { getResourceDisplayName } from '@perses-dev/components';
import React from 'react';

import type { VariableFormInput, VariableKindOption } from '@/lib/api/variables';

export type UnifiedVariableItem =
  | { scope: 'global'; key: string; resource: GlobalVariableResource }
  | { scope: 'project'; project: string; key: string; resource: VariableResource };

export interface VariableFormState extends VariableFormInput {
  mode: 'create' | 'edit';
  scope: 'global' | 'project';
  project: string;
}

export interface VariableDialogsProps {
  projects: ProjectResource[];
  canManageGlobal?: boolean;
  formOpen: boolean;
  form: VariableFormState;
  formError: string | null;
  submitting: boolean;
  onCloseForm: () => void;
  onChangeForm: React.Dispatch<React.SetStateAction<VariableFormState>>;
  onSaveVariable: (e: React.FormEvent) => void;
  deleteTarget: UnifiedVariableItem | null;
  deleting: boolean;
  onCloseDelete: () => void;
  onConfirmDelete: () => void;
}

export function VariableDialogs({
  projects,
  canManageGlobal = true,
  formOpen,
  form,
  formError,
  submitting,
  onCloseForm,
  onChangeForm,
  onSaveVariable,
  deleteTarget,
  deleting,
  onCloseDelete,
  onConfirmDelete,
}: VariableDialogsProps) {
  const isEdit = form.mode === 'edit';

  return (
    <>
      <Dialog open={formOpen} onClose={onCloseForm} maxWidth="sm" fullWidth>
        <Box component="form" onSubmit={onSaveVariable}>
          <DialogTitle>{isEdit ? `Edit Variable: ${form.name}` : 'Add Perses Variable'}</DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2}>
              {formError && <Alert severity="error">{formError}</Alert>}

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <FormControl size="small" fullWidth disabled={isEdit}>
                  <InputLabel id="var-scope-label">Scope</InputLabel>
                  <Select
                    labelId="var-scope-label"
                    label="Scope"
                    value={form.scope}
                    onChange={(e) =>
                      onChangeForm((prev) => ({
                        ...prev,
                        scope: e.target.value as 'global' | 'project',
                        project: prev.project || projects[0]?.metadata.name || '',
                      }))
                    }
                  >
                    <MenuItem value="global" disabled={!canManageGlobal}>
                      GlobalVariable (All projects){!canManageGlobal ? ' — No permission' : ''}
                    </MenuItem>
                    <MenuItem value="project" disabled={projects.length === 0}>
                      Project Variable {projects.length === 0 ? '(Create a project first)' : ''}
                    </MenuItem>
                  </Select>
                </FormControl>

                {form.scope === 'project' && (
                  <FormControl size="small" fullWidth disabled={isEdit}>
                    <InputLabel id="var-project-label">Project</InputLabel>
                    <Select
                      labelId="var-project-label"
                      label="Project"
                      value={form.project}
                      onChange={(e) => onChangeForm((prev) => ({ ...prev, project: e.target.value }))}
                    >
                      {projects.map((p) => (
                        <MenuItem key={p.metadata.name} value={p.metadata.name}>
                          {getResourceDisplayName(p)} ({p.metadata.name})
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}
              </Stack>

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Variable Name (metadata.name)"
                  placeholder="e.g. cluster_env"
                  value={form.name}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, name: e.target.value }))}
                  disabled={isEdit}
                  required
                  fullWidth
                  size="small"
                />
                <TextField
                  label="Display Name (optional)"
                  placeholder="e.g. Environment"
                  value={form.displayName}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, displayName: e.target.value }))}
                  fullWidth
                  size="small"
                />
              </Stack>

              <TextField
                label="Description (optional)"
                value={form.description}
                onChange={(e) => onChangeForm((prev) => ({ ...prev, description: e.target.value }))}
                fullWidth
                size="small"
              />

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
                <FormControl size="small" fullWidth>
                  <InputLabel id="var-kind-label">Variable Kind</InputLabel>
                  <Select
                    labelId="var-kind-label"
                    label="Variable Kind"
                    value={form.variableKind}
                    onChange={(e) =>
                      onChangeForm((prev) => ({ ...prev, variableKind: e.target.value as VariableKindOption }))
                    }
                  >
                    <MenuItem value="TextVariable">TextVariable</MenuItem>
                    <MenuItem value="ListVariable">ListVariable</MenuItem>
                  </Select>
                </FormControl>

                <FormControlLabel
                  control={
                    <Switch
                      checked={form.hidden}
                      onChange={(e) => onChangeForm((prev) => ({ ...prev, hidden: e.target.checked }))}
                    />
                  }
                  label="Hidden"
                />
              </Stack>

              {form.variableKind === 'TextVariable' ? (
                <>
                  <TextField
                    label="Value"
                    value={form.textValue}
                    onChange={(e) => onChangeForm((prev) => ({ ...prev, textValue: e.target.value }))}
                    fullWidth
                    size="small"
                    required
                  />
                  <FormControlLabel
                    control={
                      <Switch
                        checked={form.constant}
                        onChange={(e) => onChangeForm((prev) => ({ ...prev, constant: e.target.checked }))}
                      />
                    }
                    label="Constant (read-only in dashboards)"
                  />
                </>
              ) : (
                <>
                  <FormControl size="small" fullWidth>
                    <InputLabel id="var-plugin-label">List Plugin Kind</InputLabel>
                    <Select
                      labelId="var-plugin-label"
                      label="List Plugin Kind"
                      value={form.listPluginKind}
                      onChange={(e) => onChangeForm((prev) => ({ ...prev, listPluginKind: e.target.value }))}
                    >
                      <MenuItem value="StaticListVariable">StaticListVariable</MenuItem>
                      <MenuItem value="PrometheusLabelValuesVariable">PrometheusLabelValuesVariable</MenuItem>
                      <MenuItem value="PrometheusLabelNamesVariable">PrometheusLabelNamesVariable</MenuItem>
                      <MenuItem value="PrometheusPromQLVariable">PrometheusPromQLVariable</MenuItem>
                      {![
                        'StaticListVariable',
                        'PrometheusLabelValuesVariable',
                        'PrometheusLabelNamesVariable',
                        'PrometheusPromQLVariable',
                      ].includes(form.listPluginKind) && (
                        <MenuItem value={form.listPluginKind}>{form.listPluginKind}</MenuItem>
                      )}
                    </Select>
                  </FormControl>

                  {form.listPluginKind === 'StaticListVariable' ? (
                    <TextField
                      label="Values (comma or newline separated)"
                      placeholder="prod, staging, dev"
                      value={form.staticValuesText}
                      onChange={(e) => onChangeForm((prev) => ({ ...prev, staticValuesText: e.target.value }))}
                      fullWidth
                      size="small"
                      multiline
                      minRows={2}
                    />
                  ) : form.listPluginKind === 'PrometheusLabelValuesVariable' ? (
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                      <TextField
                        label="Label Name"
                        placeholder="e.g. namespace"
                        value={form.promLabelName}
                        onChange={(e) => onChangeForm((prev) => ({ ...prev, promLabelName: e.target.value }))}
                        fullWidth
                        size="small"
                        required
                      />
                      <TextField
                        label="Prometheus Datasource (optional)"
                        placeholder="Leave blank for default"
                        value={form.promDatasourceName}
                        onChange={(e) => onChangeForm((prev) => ({ ...prev, promDatasourceName: e.target.value }))}
                        fullWidth
                        size="small"
                      />
                    </Stack>
                  ) : form.listPluginKind === 'PrometheusLabelNamesVariable' ? (
                    <TextField
                      label="Prometheus Datasource (optional)"
                      placeholder="Leave blank for default"
                      value={form.promDatasourceName}
                      onChange={(e) => onChangeForm((prev) => ({ ...prev, promDatasourceName: e.target.value }))}
                      fullWidth
                      size="small"
                    />
                  ) : form.listPluginKind === 'PrometheusPromQLVariable' ? (
                    <Stack spacing={2}>
                      <TextField
                        label="PromQL Expression"
                        placeholder="e.g. up"
                        value={form.promExpr}
                        onChange={(e) => onChangeForm((prev) => ({ ...prev, promExpr: e.target.value }))}
                        fullWidth
                        size="small"
                        required
                      />
                      <TextField
                        label="Prometheus Datasource (optional)"
                        placeholder="Leave blank for default"
                        value={form.promDatasourceName}
                        onChange={(e) => onChangeForm((prev) => ({ ...prev, promDatasourceName: e.target.value }))}
                        fullWidth
                        size="small"
                      />
                    </Stack>
                  ) : (
                    <TextField
                      label="Plugin Spec JSON"
                      value={form.customPluginSpecJson}
                      onChange={(e) => onChangeForm((prev) => ({ ...prev, customPluginSpecJson: e.target.value }))}
                      fullWidth
                      size="small"
                      multiline
                      minRows={3}
                      InputProps={{ sx: { fontFamily: 'monospace', fontSize: 12 } }}
                    />
                  )}

                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                    <FormControlLabel
                      control={
                        <Switch
                          checked={form.allowMultiple}
                          onChange={(e) => onChangeForm((prev) => ({ ...prev, allowMultiple: e.target.checked }))}
                        />
                      }
                      label="Allow Multiple"
                    />
                    <FormControlLabel
                      control={
                        <Switch
                          checked={form.allowAllValue}
                          onChange={(e) => onChangeForm((prev) => ({ ...prev, allowAllValue: e.target.checked }))}
                        />
                      }
                      label="Allow All Value"
                    />
                  </Stack>

                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                    <TextField
                      label="Default Value (optional)"
                      placeholder={form.allowMultiple ? 'val1, val2' : 'val1'}
                      value={form.defaultValueText}
                      onChange={(e) => onChangeForm((prev) => ({ ...prev, defaultValueText: e.target.value }))}
                      fullWidth
                      size="small"
                    />
                    {form.allowAllValue && (
                      <TextField
                        label="Custom All Value (optional)"
                        placeholder="$__all"
                        value={form.customAllValue}
                        onChange={(e) => onChangeForm((prev) => ({ ...prev, customAllValue: e.target.value }))}
                        fullWidth
                        size="small"
                      />
                    )}
                  </Stack>
                </>
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={onCloseForm} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" variant="contained" disabled={submitting}>
              {submitting ? 'Saving...' : isEdit ? 'Save Changes' : 'Create Variable'}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog open={Boolean(deleteTarget)} onClose={onCloseDelete} maxWidth="xs" fullWidth>
        <DialogTitle>Delete Variable</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2">
            Are you sure you want to delete variable <strong>{deleteTarget?.resource.metadata.name}</strong> (
            {deleteTarget?.scope === 'global' ? 'GlobalVariable' : `Project: ${deleteTarget?.project}`})?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={onCloseDelete} disabled={deleting}>
            Cancel
          </Button>
          <Button color="error" variant="contained" onClick={onConfirmDelete} disabled={deleting}>
            {deleting ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
