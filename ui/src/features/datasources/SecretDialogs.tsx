import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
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
import type { GlobalSecretResource, ProjectResource, SecretResource } from '@perses-dev/client';
import { getResourceDisplayName } from '@perses-dev/components';
import React from 'react';

import type { SecretFormInput } from '@/lib/api/secrets';

export type UnifiedSecretItem =
  | { scope: 'global'; key: string; resource: GlobalSecretResource }
  | { scope: 'project'; project: string; key: string; resource: SecretResource };

export interface SecretFormState extends SecretFormInput {
  mode: 'create' | 'edit';
  scope: 'global' | 'project';
  project: string;
  name: string;
}

export interface SecretDialogsProps {
  projects: ProjectResource[];
  canManageGlobal?: boolean;
  formOpen: boolean;
  form: SecretFormState;
  formError: string | null;
  submitting: boolean;
  onCloseForm: () => void;
  onChangeForm: React.Dispatch<React.SetStateAction<SecretFormState>>;
  onSaveSecret: (e: React.FormEvent) => void;
  deleteTarget: UnifiedSecretItem | null;
  deleting: boolean;
  onCloseDelete: () => void;
  onConfirmDelete: () => void;
}

export function SecretDialogs({
  projects,
  canManageGlobal = true,
  formOpen,
  form,
  formError,
  submitting,
  onCloseForm,
  onChangeForm,
  onSaveSecret,
  deleteTarget,
  deleting,
  onCloseDelete,
  onConfirmDelete,
}: SecretDialogsProps) {
  const isEdit = form.mode === 'edit';
  const secretPlaceholder = isEdit ? 'Leave blank to keep existing secret' : 'Enter secret value';

  return (
    <>
      <Dialog open={formOpen} onClose={onCloseForm} maxWidth="sm" fullWidth>
        <Box component="form" onSubmit={onSaveSecret}>
          <DialogTitle>{isEdit ? `Edit Secret: ${form.name}` : 'Add Perses Secret'}</DialogTitle>
          <DialogContent dividers>
            <Stack spacing={2}>
              {formError && <Alert severity="error">{formError}</Alert>}

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <FormControl size="small" fullWidth disabled={isEdit}>
                  <InputLabel id="secret-scope-label">Scope</InputLabel>
                  <Select
                    labelId="secret-scope-label"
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
                      GlobalSecret (All projects){!canManageGlobal ? ' — No permission' : ''}
                    </MenuItem>
                    <MenuItem value="project" disabled={projects.length === 0}>
                      Project Secret {projects.length === 0 ? '(Create a project first)' : ''}
                    </MenuItem>
                  </Select>
                </FormControl>

                {form.scope === 'project' && (
                  <FormControl size="small" fullWidth disabled={isEdit}>
                    <InputLabel id="secret-project-label">Project</InputLabel>
                    <Select
                      labelId="secret-project-label"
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

              <TextField
                label="Secret Name (metadata.name)"
                placeholder="e.g. prom-basic-auth"
                value={form.name}
                onChange={(e) => onChangeForm((prev) => ({ ...prev, name: e.target.value }))}
                disabled={isEdit}
                required
                fullWidth
                size="small"
                helperText="Referenced by Datasource HTTPProxy spec.secret"
              />

              <Divider />
              <Typography variant="subtitle2" fontWeight={600}>
                Basic Auth (optional)
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Username"
                  value={form.basicAuthUsername}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, basicAuthUsername: e.target.value }))}
                  fullWidth
                  size="small"
                />
                <TextField
                  label="Password"
                  type="password"
                  placeholder={secretPlaceholder}
                  value={form.basicAuthPassword}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, basicAuthPassword: e.target.value }))}
                  fullWidth
                  size="small"
                  autoComplete="new-password"
                />
              </Stack>
              <TextField
                label="Password File Path (optional)"
                placeholder="/etc/perses/secrets/password"
                value={form.basicAuthPasswordFile}
                onChange={(e) => onChangeForm((prev) => ({ ...prev, basicAuthPasswordFile: e.target.value }))}
                fullWidth
                size="small"
              />

              <Divider />
              <Typography variant="subtitle2" fontWeight={600}>
                Authorization Header (optional)
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Type (e.g. Bearer)"
                  placeholder="Bearer"
                  value={form.authType}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, authType: e.target.value }))}
                  fullWidth
                  size="small"
                />
                <TextField
                  label="Credentials / Token"
                  type="password"
                  placeholder={secretPlaceholder}
                  value={form.authCredentials}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, authCredentials: e.target.value }))}
                  fullWidth
                  size="small"
                  autoComplete="new-password"
                />
              </Stack>
              <TextField
                label="Credentials File Path (optional)"
                placeholder="/var/run/secrets/kubernetes.io/serviceaccount/token"
                value={form.authCredentialsFile}
                onChange={(e) => onChangeForm((prev) => ({ ...prev, authCredentialsFile: e.target.value }))}
                fullWidth
                size="small"
              />

              <Divider />
              <Typography variant="subtitle2" fontWeight={600}>
                TLS Config (optional)
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Server Name (SNI)"
                  value={form.tlsServerName}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, tlsServerName: e.target.value }))}
                  fullWidth
                  size="small"
                />
                <FormControlLabel
                  control={
                    <Switch
                      checked={form.tlsInsecureSkipVerify}
                      onChange={(e) =>
                        onChangeForm((prev) => ({ ...prev, tlsInsecureSkipVerify: e.target.checked }))
                      }
                    />
                  }
                  label="Insecure Skip Verify"
                />
              </Stack>
              <TextField
                label="CA Certificate (PEM)"
                placeholder={secretPlaceholder}
                value={form.tlsCa}
                onChange={(e) => onChangeForm((prev) => ({ ...prev, tlsCa: e.target.value }))}
                fullWidth
                size="small"
                multiline
                minRows={2}
              />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Client Cert (PEM)"
                  placeholder={secretPlaceholder}
                  value={form.tlsCert}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, tlsCert: e.target.value }))}
                  fullWidth
                  size="small"
                  multiline
                  minRows={2}
                />
                <TextField
                  label="Client Key (PEM)"
                  placeholder={secretPlaceholder}
                  value={form.tlsKey}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, tlsKey: e.target.value }))}
                  fullWidth
                  size="small"
                  multiline
                  minRows={2}
                />
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="CA File Path"
                  value={form.tlsCaFile}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, tlsCaFile: e.target.value }))}
                  fullWidth
                  size="small"
                />
                <TextField
                  label="Cert File Path"
                  value={form.tlsCertFile}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, tlsCertFile: e.target.value }))}
                  fullWidth
                  size="small"
                />
                <TextField
                  label="Key File Path"
                  value={form.tlsKeyFile}
                  onChange={(e) => onChangeForm((prev) => ({ ...prev, tlsKeyFile: e.target.value }))}
                  fullWidth
                  size="small"
                />
              </Stack>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={onCloseForm} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" variant="contained" disabled={submitting}>
              {submitting ? 'Saving...' : isEdit ? 'Save Changes' : 'Create Secret'}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog open={Boolean(deleteTarget)} onClose={onCloseDelete} maxWidth="xs" fullWidth>
        <DialogTitle>Delete Secret</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2">
            Are you sure you want to delete secret <strong>{deleteTarget?.resource.metadata.name}</strong> (
            {deleteTarget?.scope === 'global' ? 'GlobalSecret' : `Project: ${deleteTarget?.project}`})?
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
