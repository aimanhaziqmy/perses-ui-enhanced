import {
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  IconButton,
  InputAdornment,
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
import type { DashboardResource, FolderResource, ProjectResource } from '@perses-dev/client';
import { getResourceDisplayName } from '@perses-dev/components';
import ChevronDown from 'mdi-material-ui/ChevronDown';
import ChevronRight from 'mdi-material-ui/ChevronRight';
import ContentCopy from 'mdi-material-ui/ContentCopy';
import DeleteOutline from 'mdi-material-ui/DeleteOutline';
import DownloadOutline from 'mdi-material-ui/DownloadOutline';
import EyeOutline from 'mdi-material-ui/EyeOutline';
import FolderOpenOutline from 'mdi-material-ui/FolderOpenOutline';
import FolderOutline from 'mdi-material-ui/FolderOutline';
import FolderPlusOutline from 'mdi-material-ui/FolderPlusOutline';
import Magnify from 'mdi-material-ui/Magnify';
import PencilOutline from 'mdi-material-ui/PencilOutline';
import Plus from 'mdi-material-ui/Plus';
import Refresh from 'mdi-material-ui/Refresh';
import ShareVariantOutline from 'mdi-material-ui/ShareVariantOutline';
import React from 'react';

import { groupProjectDashboardsByFolder } from '@/lib/api/folders';

export interface ProjectBrowserRow {
  project: ProjectResource;
  dashboards: DashboardResource[];
  autoExpand: boolean;
}

export interface DashboardBrowserCardProps {
  projects?: ProjectResource[];
  selectedProject: string;
  searchText: string;
  onSearchTextChange: (value: string) => void;
  filteredProjectRows: ProjectBrowserRow[];
  pagedProjectRows: ProjectBrowserRow[];
  allFoldersByProject: Record<string, FolderResource[]>;
  expandedProjects: Record<string, boolean>;
  expandedFolders: Record<string, boolean>;
  loadingAllDashboards: boolean;
  projectPage: number;
  projectsPerPage: number;
  onProjectPageChange: (page: number) => void;
  onProjectsPerPageChange: (rowsPerPage: number) => void;
  onRefresh: () => void;
  onSetAllExpanded: (expand: boolean) => void;
  onToggleProjectExpand: (projectName: string) => void;
  onToggleFolderExpand: (folderKey: string, currentExpanded: boolean) => void;
  canCreateProject: boolean;
  canManageDashboards: (project?: string) => boolean;
  canManageFolders: (project?: string) => boolean;
  canDeleteProject: (project?: string) => boolean;
  onOpenCreateProject: () => void;
  onOpenDeleteProject: (projectName: string) => void;
  onOpenCreateFolder: (projectName: string) => void;
  onOpenDeleteFolder: (projectName: string, folder: FolderResource) => void;
  onOpenCreateDashboard: (
    projectName: string,
    mode?: 'blank' | 'import' | 'clone',
    cloneSource?: string,
    folderName?: string,
  ) => void;
  onOpenDashboardDetail: (projectName: string, dashboardName: string, editMode: boolean) => void;
  onOpenShareModal: (projectName: string, dashboard: DashboardResource) => void;
  onExportDashboardJson: (dashboard: DashboardResource) => void;
  onOpenDeleteDashboard: (projectName: string, dashboardName: string) => void;
  formatShortDate: (iso?: string) => string;
}

export function DashboardBrowserCard({
  projects,
  selectedProject,
  searchText,
  onSearchTextChange,
  filteredProjectRows,
  pagedProjectRows,
  allFoldersByProject,
  expandedProjects,
  expandedFolders,
  loadingAllDashboards,
  projectPage,
  projectsPerPage,
  onProjectPageChange,
  onProjectsPerPageChange,
  onRefresh,
  onSetAllExpanded,
  onToggleProjectExpand,
  onToggleFolderExpand,
  canCreateProject,
  canManageDashboards,
  canManageFolders,
  canDeleteProject,
  onOpenCreateProject,
  onOpenDeleteProject,
  onOpenCreateFolder,
  onOpenDeleteFolder,
  onOpenCreateDashboard,
  onOpenDashboardDetail,
  onOpenShareModal,
  onExportDashboardJson,
  onOpenDeleteDashboard,
  formatShortDate,
}: DashboardBrowserCardProps) {
  const muiTheme = useTheme();

  return (
    <Card sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <Box
        sx={{
          px: 2,
          py: 1.5,
          borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 1.25,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Tooltip title="Refresh projects & dashboards">
            <IconButton
              size="small"
              onClick={onRefresh}
              sx={{ border: `1px solid ${muiTheme.palette.surface.borderSubtle}`, borderRadius: 1 }}
            >
              <Refresh fontSize="small" />
            </IconButton>
          </Tooltip>
          <TextField
            size="small"
            placeholder="Search projects or dashboards..."
            value={searchText}
            onChange={(e) => onSearchTextChange(e.target.value)}
            sx={{ width: { xs: '100%', sm: 290 } }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Magnify fontSize="small" />
                </InputAdornment>
              ),
            }}
          />
          <Button size="small" variant="text" onClick={() => onSetAllExpanded(true)}>
            Expand all
          </Button>
          <Button size="small" variant="text" onClick={() => onSetAllExpanded(false)}>
            Collapse all
          </Button>
        </Stack>

        <Stack direction="row" spacing={1} alignItems="center">
          {canCreateProject && (
            <Button size="small" variant="outlined" startIcon={<FolderPlusOutline />} onClick={onOpenCreateProject}>
              New project
            </Button>
          )}
          {canManageDashboards(selectedProject || undefined) && (
            <Button
              size="small"
              variant="contained"
              startIcon={<Plus />}
              disabled={!projects || projects.length === 0}
              onClick={() => onOpenCreateDashboard(selectedProject || projects?.[0]?.metadata.name || '')}
            >
              New dashboard
            </Button>
          )}
        </Stack>
      </Box>

      <TableContainer tabIndex={0} aria-label="Projects and dashboards table" sx={{ flex: 1, overflowX: 'auto' }}>
        <Table size="small" stickyHeader sx={{ minWidth: 860 }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: 42 }} />
              <TableCell sx={{ minWidth: 260 }}>Project / Dashboard</TableCell>
              <TableCell sx={{ minWidth: 180 }}>Details / Panels</TableCell>
              <TableCell sx={{ minWidth: 165, whiteSpace: 'nowrap' }}>Updated</TableCell>
              <TableCell align="right" sx={{ minWidth: 180, whiteSpace: 'nowrap' }}>
                Operations
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loadingAllDashboards && filteredProjectRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} align="center" sx={{ py: 6 }}>
                  <CircularProgress size={26} />
                </TableCell>
              </TableRow>
            ) : pagedProjectRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} align="center" sx={{ py: 6 }}>
                  <Typography variant="body2" color="text.secondary">
                    {projects && projects.length > 0
                      ? 'No projects or dashboards match your search.'
                      : 'No Perses projects exist yet. Click "New project" to create one.'}
                  </Typography>
                </TableCell>
              </TableRow>
            ) : (
              pagedProjectRows.map(({ project, dashboards: projDashboards, autoExpand }) => {
                const pName = project.metadata.name;
                const isExpanded = Boolean(expandedProjects[pName] ?? autoExpand);
                return (
                  <React.Fragment key={pName}>
                    <TableRow
                      hover
                      onClick={() => onToggleProjectExpand(pName)}
                      sx={{
                        cursor: 'pointer',
                        bgcolor: muiTheme.palette.surface.bgSubtle,
                        '& td': { fontWeight: 600 },
                      }}
                    >
                      <TableCell>
                        <IconButton
                          size="small"
                          aria-label={isExpanded ? `Collapse project ${pName}` : `Expand project ${pName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleProjectExpand(pName);
                          }}
                        >
                          {isExpanded ? <ChevronDown fontSize="small" /> : <ChevronRight fontSize="small" />}
                        </IconButton>
                      </TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Typography variant="body2" fontWeight={700}>
                            {getResourceDisplayName(project)}
                          </Typography>
                          <Chip
                            size="small"
                            label={pName}
                            variant="outlined"
                            sx={{ height: 20, fontSize: 11, fontFamily: 'monospace' }}
                          />
                        </Stack>
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          color={projDashboards.length > 0 ? 'primary' : 'default'}
                          variant="outlined"
                          label={`${projDashboards.length} dashboard${projDashboards.length === 1 ? '' : 's'}`}
                          sx={{ height: 22, fontSize: 11 }}
                        />
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                          {formatShortDate(project.metadata.updatedAt ?? project.metadata.createdAt)}
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                        <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                          {canManageFolders(pName) && (
                            <Tooltip title={`New folder in "${pName}"`}>
                              <IconButton size="small" onClick={() => onOpenCreateFolder(pName)}>
                                <FolderPlusOutline fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                          {canManageDashboards(pName) && (
                            <Tooltip title={`New dashboard in "${pName}"`}>
                              <IconButton size="small" color="primary" onClick={() => onOpenCreateDashboard(pName)}>
                                <Plus fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                          {canDeleteProject(pName) && (
                            <Tooltip title={`Delete project "${pName}"`}>
                              <IconButton size="small" color="error" onClick={() => onOpenDeleteProject(pName)}>
                                <DeleteOutline fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                        </Stack>
                      </TableCell>
                    </TableRow>

                    {isExpanded && (() => {
                      const projFolders = allFoldersByProject[pName] ?? [];
                      const { folderGroups, unfoldered } = groupProjectDashboardsByFolder(projDashboards, projFolders);
                      const renderDashboardRow = (dash: DashboardResource, indentPl: number) => {
                        const dName = dash.metadata.name;
                        const panelCount = Object.keys(dash.spec?.panels ?? {}).length;
                        const dsCount = Object.keys(dash.spec?.datasources ?? {}).length;
                        return (
                          <TableRow key={`${pName}/${dName}`} hover>
                            <TableCell />
                            <TableCell sx={{ pl: indentPl }}>
                              <Typography
                                variant="body2"
                                fontWeight={600}
                                color="primary.main"
                                sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                                onClick={() => onOpenDashboardDetail(pName, dName, false)}
                              >
                                {getResourceDisplayName(dash)}
                              </Typography>
                              <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                                {dName}
                                {dash.spec?.display?.description ? ` · ${dash.spec.display.description}` : ''}
                              </Typography>
                            </TableCell>
                            <TableCell>
                              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                                <Chip
                                  size="small"
                                  variant="outlined"
                                  label={`${panelCount} panel${panelCount === 1 ? '' : 's'}`}
                                  sx={{ height: 20, fontSize: 11 }}
                                />
                                {dsCount > 0 && (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    label={`${dsCount} ds`}
                                    sx={{ height: 20, fontSize: 11 }}
                                  />
                                )}
                              </Stack>
                            </TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>
                              <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                                {formatShortDate(dash.metadata.updatedAt ?? dash.metadata.createdAt)}
                              </Typography>
                            </TableCell>
                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                              <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                                <Tooltip title="View dashboard">
                                  <IconButton size="small" onClick={() => onOpenDashboardDetail(pName, dName, false)}>
                                    <EyeOutline fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                                {canManageDashboards(pName) && (
                                  <>
                                    <Tooltip title="Edit dashboard">
                                      <IconButton
                                        size="small"
                                        color="primary"
                                        onClick={() => onOpenDashboardDetail(pName, dName, true)}
                                      >
                                        <PencilOutline fontSize="small" />
                                      </IconButton>
                                    </Tooltip>
                                    <Tooltip title="Clone dashboard">
                                      <IconButton size="small" onClick={() => onOpenCreateDashboard(pName, 'clone', dName)}>
                                        <ContentCopy fontSize="small" />
                                      </IconButton>
                                    </Tooltip>
                                  </>
                                )}
                                <Tooltip title="Share / Embed iframe">
                                  <IconButton size="small" onClick={() => onOpenShareModal(pName, dash)}>
                                    <ShareVariantOutline fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                                <Tooltip title="Export JSON">
                                  <IconButton size="small" onClick={() => onExportDashboardJson(dash)}>
                                    <DownloadOutline fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                                {canManageDashboards(pName) && (
                                  <Tooltip title="Delete dashboard">
                                    <IconButton
                                      size="small"
                                      color="error"
                                      onClick={() => onOpenDeleteDashboard(pName, dName)}
                                    >
                                      <DeleteOutline fontSize="small" />
                                    </IconButton>
                                  </Tooltip>
                                )}
                              </Stack>
                            </TableCell>
                          </TableRow>
                        );
                      };

                      if (projDashboards.length === 0 && folderGroups.length === 0) {
                        return (
                          <TableRow>
                            <TableCell />
                            <TableCell colSpan={4}>
                              <Typography variant="caption" color="text.secondary" sx={{ pl: 2 }}>
                                No dashboards in this project yet. Click + on the right to create or import one.
                              </Typography>
                            </TableCell>
                          </TableRow>
                        );
                      }

                      return (
                        <>
                          {folderGroups.map(({ folder, dashboards: folderDashes }) => {
                            const fName = folder.metadata.name;
                            const fKey = `${pName}/${fName}`;
                            const fExpanded = Boolean(expandedFolders[fKey] ?? true);
                            return (
                              <React.Fragment key={`folder:${fKey}`}>
                                <TableRow
                                  hover
                                  onClick={() => onToggleFolderExpand(fKey, fExpanded)}
                                  sx={{ cursor: 'pointer' }}
                                >
                                  <TableCell />
                                  <TableCell sx={{ pl: 3 }}>
                                    <Stack direction="row" spacing={1} alignItems="center">
                                      <IconButton
                                        size="small"
                                        aria-label={fExpanded ? `Collapse folder ${fName}` : `Expand folder ${fName}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onToggleFolderExpand(fKey, fExpanded);
                                        }}
                                      >
                                        {fExpanded ? <ChevronDown fontSize="small" /> : <ChevronRight fontSize="small" />}
                                      </IconButton>
                                      {fExpanded ? (
                                        <FolderOpenOutline fontSize="small" color="action" />
                                      ) : (
                                        <FolderOutline fontSize="small" color="action" />
                                      )}
                                      <Typography variant="body2" fontWeight={600}>
                                        {folder.spec?.display?.name || fName}
                                      </Typography>
                                      <Chip
                                        size="small"
                                        label={fName}
                                        variant="outlined"
                                        sx={{ height: 18, fontSize: 10.5, fontFamily: 'monospace' }}
                                      />
                                    </Stack>
                                  </TableCell>
                                  <TableCell>
                                    <Chip
                                      size="small"
                                      variant="outlined"
                                      label={`${folderDashes.length} dashboard${folderDashes.length === 1 ? '' : 's'}`}
                                      sx={{ height: 20, fontSize: 11 }}
                                    />
                                  </TableCell>
                                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                                    <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                                      {formatShortDate(folder.metadata.updatedAt ?? folder.metadata.createdAt)}
                                    </Typography>
                                  </TableCell>
                                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                                    <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                                      {canManageDashboards(pName) && (
                                        <Tooltip title={`New dashboard in folder "${fName}"`}>
                                          <IconButton
                                            size="small"
                                            color="primary"
                                            onClick={() => onOpenCreateDashboard(pName, 'blank', '', fName)}
                                          >
                                            <Plus fontSize="small" />
                                          </IconButton>
                                        </Tooltip>
                                      )}
                                      {canManageFolders(pName) && (
                                        <Tooltip title={`Delete folder "${fName}"`}>
                                          <IconButton
                                            size="small"
                                            color="error"
                                            onClick={() => onOpenDeleteFolder(pName, folder)}
                                          >
                                            <DeleteOutline fontSize="small" />
                                          </IconButton>
                                        </Tooltip>
                                      )}
                                    </Stack>
                                  </TableCell>
                                </TableRow>
                                {fExpanded &&
                                  (folderDashes.length === 0 ? (
                                    <TableRow>
                                      <TableCell />
                                      <TableCell colSpan={4}>
                                        <Typography variant="caption" color="text.secondary" sx={{ pl: 6 }}>
                                          Empty folder.
                                        </Typography>
                                      </TableCell>
                                    </TableRow>
                                  ) : (
                                    folderDashes.map((dash) => renderDashboardRow(dash, 7))
                                  ))}
                              </React.Fragment>
                            );
                          })}
                          {unfoldered.map((dash) => renderDashboardRow(dash, 4))}
                        </>
                      );
                    })()}
                  </React.Fragment>
                );
              })
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <TablePagination
        component="div"
        count={filteredProjectRows.length}
        page={projectPage}
        onPageChange={(_, p) => onProjectPageChange(p)}
        rowsPerPage={projectsPerPage}
        onRowsPerPageChange={(e) => onProjectsPerPageChange(parseInt(e.target.value, 10))}
        rowsPerPageOptions={[10, 25, 50]}
      />
    </Card>
  );
}
