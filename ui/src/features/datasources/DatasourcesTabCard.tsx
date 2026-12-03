import {
  Box,
  Button,
  Card,
  Chip,
  FormControl,
  IconButton,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { DatasourceResource, GlobalDatasourceResource, ProjectResource } from '@perses-dev/client';
import AlertCircle from 'mdi-material-ui/AlertCircle';
import CheckCircle from 'mdi-material-ui/CheckCircle';
import DeleteOutline from 'mdi-material-ui/DeleteOutline';
import LockOutline from 'mdi-material-ui/LockOutline';
import PencilOutline from 'mdi-material-ui/PencilOutline';
import Plus from 'mdi-material-ui/Plus';
import Refresh from 'mdi-material-ui/Refresh';
import ShieldCheck from 'mdi-material-ui/ShieldCheck';

import { JaegerBrandIcon, PrometheusBrandIcon, VictoriaLogsBrandIcon } from '@/components/ui/BrandIcons';
import type { DatasourceProbeResult } from '@/lib/api/datasources';
import { getResourceDisplayName } from '@/lib/api/http';
import type { UnifiedDatasourceItem } from './DatasourceDialogs';

export function extractPluginInfo(ds: GlobalDatasourceResource | DatasourceResource): {
  accessMode: 'proxy' | 'direct';
  url: string;
  secretName: string;
} {
  const spec = ds.spec.plugin.spec as {
    directUrl?: string;
    proxy?: { spec?: { url?: string; secret?: string } };
  };
  if (spec?.directUrl) {
    return { accessMode: 'direct', url: spec.directUrl, secretName: '' };
  }
  return {
    accessMode: 'proxy',
    url: spec?.proxy?.spec?.url ?? '',
    secretName: spec?.proxy?.spec?.secret ?? '',
  };
}

export interface DatasourcesTabCardProps {
  searchText: string;
  onChangeSearchText: (value: string) => void;
  scopeFilter: string;
  onChangeScopeFilter: (value: string) => void;
  allItems: UnifiedDatasourceItem[];
  globalDatasourcesCount: number;
  projects: ProjectResource[];
  activeScope: {
    mode: string;
    isScoped: boolean;
    label: string;
    description: string;
  };
  probing: boolean;
  onTestConnectivity: () => void;
  canCreateAny: boolean;
  onOpenCreate: () => void;
  paged: UnifiedDatasourceItem[];
  filteredCount: number;
  page: number;
  rowsPerPage: number;
  onChangePage: (page: number) => void;
  onChangeRowsPerPage: (rowsPerPage: number) => void;
  probes: Record<string, DatasourceProbeResult>;
  onInspectProbe: (probe: DatasourceProbeResult) => void;
  canManage: (project?: string) => boolean;
  canManageGlobalDatasources: boolean;
  onOpenEdit: (item: UnifiedDatasourceItem) => void;
  onDelete: (item: UnifiedDatasourceItem) => void;
}

export function DatasourcesTabCard({
  searchText,
  onChangeSearchText,
  scopeFilter,
  onChangeScopeFilter,
  allItems,
  globalDatasourcesCount,
  projects,
  activeScope,
  probing,
  onTestConnectivity,
  canCreateAny,
  onOpenCreate,
  paged,
  filteredCount,
  page,
  rowsPerPage,
  onChangePage,
  onChangeRowsPerPage,
  probes,
  onInspectProbe,
  canManage,
  canManageGlobalDatasources,
  onOpenEdit,
  onDelete,
}: DatasourcesTabCardProps) {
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
            placeholder="Search name, plugin, or scope..."
            value={searchText}
            onChange={(e) => {
              onChangeSearchText(e.target.value);
              onChangePage(0);
            }}
            sx={{ width: { xs: '100%', sm: 270 }, '& .MuiInputBase-input': { fontSize: 13, py: 0.75 } }}
          />

          <FormControl size="small" sx={{ minWidth: 180 }}>
            <Select
              SelectDisplayProps={{ 'aria-label': 'Filter datasources by scope' }}
              value={scopeFilter}
              onChange={(e) => {
                onChangeScopeFilter(e.target.value);
                onChangePage(0);
              }}
            >
              <MenuItem value="ALL">All scopes ({allItems.length})</MenuItem>
              <MenuItem value="global">Global ({globalDatasourcesCount})</MenuItem>
              {projects.map((p) => (
                <MenuItem key={p.metadata.name} value={`project:${p.metadata.name}`}>
                  Project: {getResourceDisplayName(p)}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <Tooltip title={activeScope.description}>
            <Chip
              size="small"
              icon={
                activeScope.isScoped ? (
                  <LockOutline sx={{ fontSize: 14 }} />
                ) : (
                  <ShieldCheck sx={{ fontSize: 14 }} />
                )
              }
              color={
                activeScope.mode === 'no-workspace'
                  ? 'warning'
                  : activeScope.isScoped
                    ? 'info'
                    : 'default'
              }
              variant="outlined"
              label={activeScope.label}
              sx={{ height: 26, fontSize: 11.5, fontWeight: 500 }}
            />
          </Tooltip>
        </Stack>

        <Stack direction="row" spacing={1} alignItems="center">
          <Button
            size="small"
            variant="outlined"
            startIcon={<Refresh />}
            disabled={probing || allItems.length === 0}
            onClick={onTestConnectivity}
          >
            {probing ? 'Probing...' : 'Test connectivity'}
          </Button>

          {canCreateAny && (
            <Button size="small" variant="contained" startIcon={<Plus />} onClick={onOpenCreate}>
              Add data source
            </Button>
          )}
        </Stack>
      </Box>

      <TableContainer tabIndex={0} aria-label="Data sources table">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell width={170}>Type</TableCell>
              <TableCell>Data source name</TableCell>
              <TableCell width={160}>Scope</TableCell>
              <TableCell>Endpoint / Proxy URL</TableCell>
              <TableCell width={150}>Live probe</TableCell>
              <TableCell align="right" width={170}>
                Operations
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {paged.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} align="center" sx={{ py: 6 }}>
                  <Stack spacing={1.5} alignItems="center">
                    <Typography variant="body2" color="text.secondary">
                      No data sources configured yet. Add a Prometheus, VictoriaMetrics, or VictoriaLogs data source
                      directly from the UI.
                    </Typography>
                    {canCreateAny && (
                      <Button size="small" variant="contained" startIcon={<Plus />} onClick={onOpenCreate}>
                        Add first data source
                      </Button>
                    )}
                  </Stack>
                </TableCell>
              </TableRow>
            ) : (
              paged.map((item) => {
                const ds = item.resource;
                const probe = probes[item.key];
                const isProm = ds.spec.plugin.kind === 'PrometheusDatasource';
                const isTrace =
                  ds.spec.plugin.kind === 'JaegerDatasource' || ds.spec.plugin.kind === 'TempoDatasource';
                const typeLabel = isProm ? 'Prometheus' : ds.spec.plugin.kind.replace('Datasource', '');
                const { url } = extractPluginInfo(ds);

                return (
                  <TableRow key={item.key} hover>
                    <TableCell>
                      <Stack direction="row" spacing={1} alignItems="center">
                        {isProm ? (
                          <PrometheusBrandIcon size={18} />
                        ) : isTrace ? (
                          <JaegerBrandIcon size={18} />
                        ) : (
                          <VictoriaLogsBrandIcon size={18} />
                        )}
                        <Typography variant="body2" fontWeight={500}>
                          {typeLabel}
                        </Typography>
                      </Stack>
                    </TableCell>

                    <TableCell>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <Typography
                          variant="body2"
                          fontWeight={600}
                          color="primary.main"
                          sx={{ cursor: probe ? 'pointer' : 'default', '&:hover': probe ? { textDecoration: 'underline' } : undefined }}
                          onClick={() => probe && onInspectProbe(probe)}
                        >
                          {ds.metadata.name}
                        </Typography>
                        {ds.spec.default && (
                          <Tooltip title="Default datasource for this plugin kind">
                            <CheckCircle sx={{ fontSize: 15, color: 'primary.main' }} />
                          </Tooltip>
                        )}
                      </Stack>
                      <Typography variant="caption" color="text.secondary">
                        {getResourceDisplayName(ds)}
                      </Typography>
                    </TableCell>

                    <TableCell>
                      <Chip
                        size="small"
                        variant="outlined"
                        color={item.scope === 'global' ? 'primary' : 'default'}
                        label={item.scope === 'global' ? 'Global' : `Project: ${item.project}`}
                        sx={{ height: 22, fontSize: 11 }}
                      />
                    </TableCell>

                    <TableCell sx={{ fontFamily: 'monospace', fontSize: 12, color: 'text.secondary' }}>
                      {url || 'Direct / Unspecified'}
                    </TableCell>

                    <TableCell>
                      {probe ? (
                        <Chip
                          size="small"
                          icon={probe.ok ? <CheckCircle fontSize="small" /> : <AlertCircle fontSize="small" />}
                          color={probe.ok ? 'success' : probe.statusCode === 0 ? 'default' : 'error'}
                          variant="outlined"
                          label={
                            probe.ok
                              ? `OK · ${probe.latencyMs} ms`
                              : probe.statusCode === 0
                                ? 'Custom'
                                : `HTTP ${probe.statusCode}`
                          }
                          onClick={() => onInspectProbe(probe)}
                          sx={{ height: 22, fontSize: 11.5, cursor: 'pointer' }}
                        />
                      ) : (
                        <Typography variant="caption" color="text.secondary">
                          Probing...
                        </Typography>
                      )}
                    </TableCell>

                    <TableCell align="right">
                      <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                        <Tooltip title="Inspect proxy probe">
                          <span>
                            <Button
                              size="small"
                              variant="text"
                              disabled={!probe}
                              onClick={() => probe && onInspectProbe(probe)}
                              sx={{ minWidth: 0, px: 1, fontSize: 12 }}
                            >
                              Inspect
                            </Button>
                          </span>
                        </Tooltip>
                        {(item.scope === 'project' ? canManage(item.project) : canManageGlobalDatasources) && (
                          <>
                            <Tooltip title="Edit data source">
                              <IconButton size="small" onClick={() => onOpenEdit(item)}>
                                <PencilOutline fontSize="small" />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete data source">
                              <IconButton size="small" color="error" onClick={() => onDelete(item)}>
                                <DeleteOutline fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </>
                        )}
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <TablePagination
        component="div"
        count={filteredCount}
        page={page}
        onPageChange={(_, p) => onChangePage(p)}
        rowsPerPage={rowsPerPage}
        onRowsPerPageChange={(e) => {
          onChangeRowsPerPage(parseInt(e.target.value, 10));
          onChangePage(0);
        }}
        rowsPerPageOptions={[10, 20, 50]}
      />
    </Card>
  );
}
