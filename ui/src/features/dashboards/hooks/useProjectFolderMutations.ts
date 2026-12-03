import type { FolderResource } from '@perses-dev/client';
import { useQueryClient } from '@tanstack/react-query';
import type React from 'react';
import { useState } from 'react';

import { addDashboardToFolderItems, createFolder, deleteFolder, updateFolder } from '@/lib/api/folders';
import { createProject, deleteProject } from '@/lib/api/projects';
import { queryKeys } from '@/lib/api/queryKeys';

export function useProjectFolderMutations({
  selectedProject,
  setSelectedProject,
  setSelectedDashboardName,
  setViewMode,
  setExpandedProjects,
  setExpandedFolders,
  allFoldersByProject,
  setFeedback,
}: {
  selectedProject: string;
  setSelectedProject: (project: string) => void;
  setSelectedDashboardName: (name: string) => void;
  setViewMode: (mode: 'list' | 'detail') => void;
  setExpandedProjects: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  setExpandedFolders: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  allFoldersByProject: Record<string, FolderResource[]>;
  setFeedback: (fb: { kind: 'success' | 'warning' | 'error'; text: string } | null) => void;
}) {
  const queryClient = useQueryClient();

  const [createProjOpen, setCreateProjOpen] = useState(false);
  const [projName, setProjName] = useState('');
  const [projDisplayName, setProjDisplayName] = useState('');
  const [projError, setProjError] = useState<string | null>(null);
  const [projSaving, setProjSaving] = useState(false);
  const [deleteProjOpen, setDeleteProjOpen] = useState(false);

  const [selectedFolder, setSelectedFolder] = useState<string>('');
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [folderDisplayName, setFolderDisplayName] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [folderSaving, setFolderSaving] = useState(false);
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<{ project: string; folder: FolderResource } | null>(null);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = projName.trim();
    if (!slug) {
      setProjError('Project ID is required.');
      return;
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(slug)) {
      setProjError('Project ID can only contain letters, numbers, ".", "_", and "-".');
      return;
    }
    setProjSaving(true);
    setProjError(null);
    setFeedback(null);
    try {
      const created = await createProject({
        kind: 'Project',
        metadata: { name: slug },
        spec: {
          display: {
            name: projDisplayName.trim() || slug,
          },
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['perses', 'projects'] });
      setSelectedProject(created.metadata.name);
      setSelectedDashboardName('');
      setCreateProjOpen(false);
      setProjName('');
      setProjDisplayName('');
      setFeedback({ kind: 'success', text: `Created project "${created.metadata.name}".` });
    } catch (err) {
      setProjError(err instanceof Error ? err.message : String(err));
    } finally {
      setProjSaving(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!selectedProject) return;
    setProjSaving(true);
    setFeedback(null);
    try {
      const deleted = selectedProject;
      await deleteProject(deleted);
      await queryClient.invalidateQueries({ queryKey: ['perses', 'projects'] });
      await queryClient.invalidateQueries({ queryKey: ['perses', 'all-dashboards'] });
      setDeleteProjOpen(false);
      setSelectedProject('');
      setSelectedDashboardName('');
      setViewMode('list');
      setFeedback({ kind: 'success', text: `Deleted project "${deleted}".` });
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
      setDeleteProjOpen(false);
    } finally {
      setProjSaving(false);
    }
  };

  const openCreateFolderInProject = (projectName: string) => {
    setSelectedProject(projectName);
    setFolderName('');
    setFolderDisplayName('');
    setFolderError(null);
    setCreateFolderOpen(true);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    const slug = folderName.trim();
    if (!slug) {
      setFolderError('Folder ID is required.');
      return;
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(slug)) {
      setFolderError('Folder ID can only contain letters, numbers, ".", "_", and "-".');
      return;
    }
    setFolderSaving(true);
    setFolderError(null);
    setFeedback(null);
    try {
      const created = await createFolder(selectedProject, {
        kind: 'Folder',
        metadata: { name: slug, project: selectedProject },
        spec: {
          display: { name: folderDisplayName.trim() || slug },
          items: [],
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['perses', 'all-folders'] });
      await queryClient.invalidateQueries({ queryKey: queryKeys.projectFolders(selectedProject) });
      setExpandedProjects((prev) => ({ ...prev, [selectedProject]: true }));
      setExpandedFolders((prev) => ({ ...prev, [`${selectedProject}/${created.metadata.name}`]: true }));
      setCreateFolderOpen(false);
      setFeedback({
        kind: 'success',
        text: `Created folder "${created.spec?.display?.name || created.metadata.name}" in "${selectedProject}".`,
      });
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : String(err));
    } finally {
      setFolderSaving(false);
    }
  };

  const handleDeleteFolder = async () => {
    if (!deleteFolderTarget) return;
    setFolderSaving(true);
    setFeedback(null);
    try {
      const { project, folder } = deleteFolderTarget;
      await deleteFolder(project, folder.metadata.name);
      await queryClient.invalidateQueries({ queryKey: ['perses', 'all-folders'] });
      await queryClient.invalidateQueries({ queryKey: queryKeys.projectFolders(project) });
      setDeleteFolderTarget(null);
      setFeedback({
        kind: 'success',
        text: `Deleted folder "${folder.spec?.display?.name || folder.metadata.name}".`,
      });
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
      setDeleteFolderTarget(null);
    } finally {
      setFolderSaving(false);
    }
  };

  const attachDashboardToSelectedFolder = async (
    project: string,
    dashboardName: string,
  ): Promise<string | null> => {
    if (!selectedFolder) return null;
    const folders = allFoldersByProject[project] ?? [];
    const targetFolder = folders.find((f) => f.metadata.name === selectedFolder);
    if (!targetFolder) return null;
    try {
      const nextItems = addDashboardToFolderItems(targetFolder.spec?.items, dashboardName);
      await updateFolder(project, {
        ...targetFolder,
        spec: {
          ...targetFolder.spec,
          items: nextItems,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['perses', 'all-folders'] });
      await queryClient.invalidateQueries({ queryKey: queryKeys.projectFolders(project) });
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };

  return {
    createProjOpen,
    setCreateProjOpen,
    projName,
    setProjName,
    projDisplayName,
    setProjDisplayName,
    projError,
    setProjError,
    projSaving,
    deleteProjOpen,
    setDeleteProjOpen,
    selectedFolder,
    setSelectedFolder,
    createFolderOpen,
    setCreateFolderOpen,
    folderName,
    setFolderName,
    folderDisplayName,
    setFolderDisplayName,
    folderError,
    folderSaving,
    deleteFolderTarget,
    setDeleteFolderTarget,
    handleCreateProject,
    handleDeleteProject,
    openCreateFolderInProject,
    handleCreateFolder,
    handleDeleteFolder,
    attachDashboardToSelectedFolder,
  };
}
