import {
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  FormControl,
  FormControlLabel,
  IconButton,
  MenuItem,
  Select,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { ProjectResource } from '@perses-dev/client';
import { getResourceDisplayName } from '@perses-dev/components';
import DeleteOutline from 'mdi-material-ui/DeleteOutline';
import PencilOutline from 'mdi-material-ui/PencilOutline';
import Plus from 'mdi-material-ui/Plus';

import { isSystemGlobalVariable } from '@/lib/api/variables';
import type { UnifiedSecretItem } from './SecretDialogs';
import type { UnifiedVariableItem } from './VariableDialogs';

export function SecretsTabCard({
  secretSearch,
  onChangeSecretSearch,
  secretScopeFilter,
  onChangeSecretScopeFilter,
  allSecrets,
  globalSecretsCount,
  filteredSecrets,
  projects,
  canCreateAnySecret,
  loading,
  canManageSecrets,
  canManageGlobalSecrets,
  onOpenCreate,
  onOpenEdit,
  onDelete,
}: {
  secretSearch: string;
  onChangeSecretSearch: (val: string) => void;
  secretScopeFilter: string;
  onChangeSecretScopeFilter: (val: string) => void;
  allSecrets: UnifiedSecretItem[];
  globalSecretsCount: number;
  filteredSecrets: UnifiedSecretItem[];
  projects: ProjectResource[];
  canCreateAnySecret: boolean;
  loading: boolean;
  canManageSecrets: (project?: string) => boolean;
  canManageGlobalSecrets: boolean;
  onOpenCreate: () => void;
  onOpenEdit: (item: UnifiedSecretItem) => void;
  onDelete: (item: UnifiedSecretItem) => void;
}) {
  const muiTheme = useTheme();

  return (
    <Card>
      <Box
        sx={{
          p: 1.75,
          borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 1.5,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
          <TextField
            size="small"
            placeholder="Search secret name or scope..."
            value={secretSearch}
            onChange={(e) => onChangeSecretSearch(e.target.value)}
            sx={{ width: { xs: '100%', sm: 270 }, '& .MuiInputBase-input': { fontSize: 13, py: 0.75 } }}
          />
          <FormControl size="small" sx={{ minWidth: 180 }}>
            <Select
              SelectDisplayProps={{ 'aria-label': 'Filter secrets by scope' }}
              value={secretScopeFilter}
              onChange={(e) => onChangeSecretScopeFilter(e.target.value)}
            >
              <MenuItem value="ALL">All scopes ({allSecrets.length})</MenuItem>
              <MenuItem value="global">Global ({globalSecretsCount})</MenuItem>
              {projects.map((p) => (
                <MenuItem key={p.metadata.name} value={`project:${p.metadata.name}`}>
                  Project: {getResourceDisplayName(p)}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </Stack>

        {canCreateAnySecret && (
          <Button size="small" variant="contained" startIcon={<Plus />} onClick={onOpenCreate}>
            Add secret
          </Button>
        )}
      </Box>

      {loading ? (
        <Stack alignItems="center" justifyContent="center" sx={{ py: 6 }}>
          <CircularProgress size={26} />
        </Stack>
      ) : (
        <TableContainer tabIndex={0} aria-label="Secrets table">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Secret name</TableCell>
                <TableCell width={170}>Scope</TableCell>
                <TableCell>Configured credentials</TableCell>
                <TableCell align="right" width={130}>
                  Operations
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredSecrets.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} align="center" sx={{ py: 6 }}>
                    <Typography variant="body2" color="text.secondary">
                      No secrets found. Create a GlobalSecret or Project Secret to attach authentication to proxy datasources.
                    </Typography>
                  </TableCell>
                </TableRow>
              ) : (
                filteredSecrets.map((item) => {
                  const spec = item.resource.spec;
                  const badges: string[] = [];
                  if (spec.basicAuth) badges.push(`BasicAuth (${spec.basicAuth.username || 'file'})`);
                  if (spec.authorization) badges.push(`Authorization (${spec.authorization.type || 'Bearer'})`);
                  if (spec.tlsConfig) badges.push(spec.tlsConfig.insecureSkipVerify ? 'TLS (skip verify)' : 'TLS');
                  if (spec.oauth) badges.push('OAuth');
                  const canEditItem =
                    item.scope === 'project' ? canManageSecrets(item.project) : canManageGlobalSecrets;
                  return (
                    <TableRow key={item.key} hover>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600} sx={{ fontFamily: 'monospace' }}>
                          {item.resource.metadata.name}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          variant="outlined"
                          color={item.scope === 'global' ? 'primary' : 'default'}
                          label={item.scope === 'global' ? 'GlobalSecret' : `Project: ${item.project}`}
                          sx={{ height: 22, fontSize: 11 }}
                        />
                      </TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                          {badges.length > 0 ? (
                            badges.map((b) => (
                              <Chip key={b} size="small" variant="outlined" label={b} sx={{ height: 20, fontSize: 11 }} />
                            ))
                          ) : (
                            <Typography variant="caption" color="text.secondary">
                              Empty spec
                            </Typography>
                          )}
                        </Stack>
                      </TableCell>
                      <TableCell align="right">
                        {canEditItem && (
                          <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                            <Tooltip title="Edit secret">
                              <IconButton size="small" onClick={() => onOpenEdit(item)}>
                                <PencilOutline fontSize="small" />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete secret">
                              <IconButton size="small" color="error" onClick={() => onDelete(item)}>
                                <DeleteOutline fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </Stack>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Card>
  );
}

export function VariablesTabCard({
  varSearch,
  onChangeVarSearch,
  varScopeFilter,
  onChangeVarScopeFilter,
  visibleVariables,
  filteredVariables,
  projects,
  isSiteAdmin,
  showSystemVariables,
  onChangeShowSystemVariables,
  canCreateAnyVariable,
  loading,
  canManageVariables,
  canManageGlobalVariables,
  onOpenCreate,
  onOpenEdit,
  onDelete,
}: {
  varSearch: string;
  onChangeVarSearch: (val: string) => void;
  varScopeFilter: string;
  onChangeVarScopeFilter: (val: string) => void;
  visibleVariables: UnifiedVariableItem[];
  filteredVariables: UnifiedVariableItem[];
  projects: ProjectResource[];
  isSiteAdmin: boolean;
  showSystemVariables: boolean;
  onChangeShowSystemVariables: (val: boolean) => void;
  canCreateAnyVariable: boolean;
  loading: boolean;
  canManageVariables: (project?: string) => boolean;
  canManageGlobalVariables: boolean;
  onOpenCreate: () => void;
  onOpenEdit: (item: UnifiedVariableItem) => void;
  onDelete: (item: UnifiedVariableItem) => void;
}) {
  const muiTheme = useTheme();

  return (
    <Card>
      <Box
        sx={{
          p: 1.75,
          borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 1.5,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
          <TextField
            size="small"
            placeholder="Search variable name, kind, or scope..."
            value={varSearch}
            onChange={(e) => onChangeVarSearch(e.target.value)}
            sx={{ width: { xs: '100%', sm: 270 }, '& .MuiInputBase-input': { fontSize: 13, py: 0.75 } }}
          />
          <FormControl size="small" sx={{ minWidth: 180 }}>
            <Select
              SelectDisplayProps={{ 'aria-label': 'Filter variables by scope' }}
              value={varScopeFilter}
              onChange={(e) => onChangeVarScopeFilter(e.target.value)}
            >
              <MenuItem value="ALL">All scopes ({visibleVariables.length})</MenuItem>
              <MenuItem value="global">
                Global ({visibleVariables.filter((v) => v.scope === 'global').length})
              </MenuItem>
              {projects.map((p) => (
                <MenuItem key={p.metadata.name} value={`project:${p.metadata.name}`}>
                  Project: {getResourceDisplayName(p)}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          {isSiteAdmin && (
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={showSystemVariables}
                  onChange={(e) => onChangeShowSystemVariables(e.target.checked)}
                />
              }
              label={<Typography variant="caption">Show system variables</Typography>}
            />
          )}
        </Stack>

        {canCreateAnyVariable && (
          <Button size="small" variant="contained" startIcon={<Plus />} onClick={onOpenCreate}>
            Add variable
          </Button>
        )}
      </Box>

      {loading ? (
        <Stack alignItems="center" justifyContent="center" sx={{ py: 6 }}>
          <CircularProgress size={26} />
        </Stack>
      ) : (
        <TableContainer tabIndex={0} aria-label="Variables table">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Variable name</TableCell>
                <TableCell width={160}>Kind</TableCell>
                <TableCell width={170}>Scope</TableCell>
                <TableCell>Summary / Value</TableCell>
                <TableCell align="right" width={130}>
                  Operations
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredVariables.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} align="center" sx={{ py: 6 }}>
                    <Typography variant="body2" color="text.secondary">
                      No variables found. Create a GlobalVariable or Project Variable to reuse across dashboards.
                    </Typography>
                  </TableCell>
                </TableRow>
              ) : (
                filteredVariables.map((item) => {
                  const v = item.resource;
                  const isSys = isSystemGlobalVariable(v);
                  const canEditItem =
                    item.scope === 'project' ? canManageVariables(item.project) : canManageGlobalVariables;
                  const summary =
                    v.spec.kind === 'TextVariable'
                      ? v.spec.spec.value
                      : `${v.spec.spec.plugin?.kind ?? 'List'}${
                          v.spec.spec.allowMultiple ? ' · multi' : ''
                        }${v.spec.spec.allowAllValue ? ' · all' : ''}`;
                  return (
                    <TableRow key={item.key} hover>
                      <TableCell>
                        <Stack direction="row" spacing={0.75} alignItems="center">
                          <Typography variant="body2" fontWeight={600} sx={{ fontFamily: 'monospace' }}>
                            {v.metadata.name}
                          </Typography>
                          {isSys && (
                            <Chip size="small" color="warning" variant="outlined" label="System" sx={{ height: 18, fontSize: 10 }} />
                          )}
                        </Stack>
                        {v.spec.spec.display?.name && v.spec.spec.display.name !== v.metadata.name && (
                          <Typography variant="caption" color="text.secondary">
                            {v.spec.spec.display.name}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        <Chip size="small" variant="outlined" label={v.spec.kind} sx={{ height: 20, fontSize: 11 }} />
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          variant="outlined"
                          color={item.scope === 'global' ? 'primary' : 'default'}
                          label={item.scope === 'global' ? 'GlobalVariable' : `Project: ${item.project}`}
                          sx={{ height: 22, fontSize: 11 }}
                        />
                      </TableCell>
                      <TableCell
                        sx={{
                          fontFamily: 'monospace',
                          fontSize: 12,
                          color: 'text.secondary',
                          maxWidth: 280,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {summary || '—'}
                      </TableCell>
                      <TableCell align="right">
                        {canEditItem && !isSys && (
                          <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                            <Tooltip title="Edit variable">
                              <IconButton size="small" onClick={() => onOpenEdit(item)}>
                                <PencilOutline fontSize="small" />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete variable">
                              <IconButton size="small" color="error" onClick={() => onDelete(item)}>
                                <DeleteOutline fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </Stack>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Card>
  );
}
