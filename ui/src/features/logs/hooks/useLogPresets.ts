import { useQuery, useQueryClient } from '@tanstack/react-query';
import type React from 'react';
import { useMemo, useState } from 'react';

import { ForbiddenError } from '@/lib/api/http';
import type { LogPresetItem } from '@/lib/api/logs';
import {
  DEFAULT_LOG_PRESETS,
  fetchLogPresetsConfig,
  saveLogPresetsConfig,
  setLocalLogPresets,
} from '@/lib/api/logs';
import { queryKeys } from '@/lib/api/queryKeys';

export function useLogPresets({
  activeTabQuery,
  setFeedback,
}: {
  activeTabQuery: string;
  setFeedback: (fb: { kind: 'success' | 'warning' | 'error'; text: string } | null) => void;
}) {
  const queryClient = useQueryClient();

  const [presetDialogOpen, setPresetDialogOpen] = useState(false);
  const [presetMode, setPresetMode] = useState<'create' | 'edit'>('create');
  const [editingPresetId, setEditingPresetId] = useState<string>('');
  const [presetLabel, setPresetLabel] = useState('');
  const [presetQuery, setPresetQuery] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [presetCollection, setPresetCollection] = useState('');
  const [presetTags, setPresetTags] = useState('');
  const [selectedCollection, setSelectedCollection] = useState<string>('__all__');
  const [presetSaving, setPresetSaving] = useState(false);
  const [presetError, setPresetError] = useState<string | null>(null);
  const [managePresetsOpen, setManagePresetsOpen] = useState(false);

  const { data: presets = DEFAULT_LOG_PRESETS } = useQuery<LogPresetItem[], Error>({
    queryKey: queryKeys.logPresetsConfig,
    queryFn: fetchLogPresetsConfig,
  });

  const presetCollections = useMemo(() => {
    const set = new Set<string>();
    for (const p of presets) {
      if (p.collection?.trim()) set.add(p.collection.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [presets]);

  const hasUncategorizedPresets = useMemo(() => presets.some((p) => !p.collection?.trim()), [presets]);

  const effectiveSelectedCollection =
    selectedCollection === '__all__' ||
    (selectedCollection === '__uncategorized__' && hasUncategorizedPresets) ||
    presetCollections.includes(selectedCollection)
      ? selectedCollection
      : '__all__';

  const visiblePresets = useMemo(() => {
    if (effectiveSelectedCollection === '__all__') return presets;
    if (effectiveSelectedCollection === '__uncategorized__') {
      return presets.filter((p) => !p.collection?.trim());
    }
    return presets.filter((p) => (p.collection?.trim() ?? '') === effectiveSelectedCollection);
  }, [presets, effectiveSelectedCollection]);

  const openCreatePreset = () => {
    setPresetError(null);
    setPresetMode('create');
    setEditingPresetId('');
    setPresetLabel('');
    setPresetQuery(activeTabQuery || '*');
    setPresetDesc('');
    setPresetCollection(
      effectiveSelectedCollection !== '__all__' && effectiveSelectedCollection !== '__uncategorized__'
        ? effectiveSelectedCollection
        : '',
    );
    setPresetTags('');
    setPresetDialogOpen(true);
  };

  const openEditPreset = (preset: LogPresetItem) => {
    setPresetError(null);
    setPresetMode('edit');
    setEditingPresetId(preset.id);
    setPresetLabel(preset.label);
    setPresetQuery(preset.query);
    setPresetDesc(preset.description ?? '');
    setPresetCollection(preset.collection ?? '');
    setPresetTags((preset.tags ?? []).join(', '));
    setPresetDialogOpen(true);
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetLabel.trim() || !presetQuery.trim()) {
      setPresetError('Preset name and LogsQL query are required.');
      return;
    }
    setPresetSaving(true);
    setPresetError(null);
    const id =
      presetMode === 'edit'
        ? editingPresetId
        : presetLabel
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || `preset-${Date.now()}`;
    const uniqueId =
      presetMode === 'create' && presets.some((p) => p.id === id) ? `${id}-${Date.now().toString(36)}` : id;

    const parsedCollection = presetCollection.trim() || undefined;
    const parsedTags = Array.from(
      new Set(
        presetTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    );

    const item: LogPresetItem = {
      id: uniqueId,
      label: presetLabel.trim(),
      query: presetQuery.trim(),
      description: presetDesc.trim() || undefined,
      ...(parsedCollection ? { collection: parsedCollection } : {}),
      ...(parsedTags.length > 0 ? { tags: parsedTags } : {}),
    };

    const next =
      presetMode === 'create'
        ? [...presets, item]
        : presets.map((p) => (p.id === editingPresetId ? item : p));

    try {
      const saved = await saveLogPresetsConfig(next);
      queryClient.setQueryData(queryKeys.logPresetsConfig, saved);
      setPresetDialogOpen(false);
      setFeedback({ kind: 'success', text: `Saved shared preset "${item.label}".` });
    } catch (err) {
      if (err instanceof ForbiddenError) {
        setLocalLogPresets(next);
        queryClient.setQueryData(queryKeys.logPresetsConfig, next);
        setPresetDialogOpen(false);
        setFeedback({
          kind: 'warning',
          text: `Saved preset "${item.label}" locally in browser (cluster-wide sync requires admin/editor GlobalVariable permission).`,
        });
      } else {
        setPresetError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setPresetSaving(false);
    }
  };

  const handleDeletePreset = async (preset: LogPresetItem) => {
    if (presets.length <= 1) return;
    const next = presets.filter((p) => p.id !== preset.id);
    try {
      const saved = await saveLogPresetsConfig(next);
      queryClient.setQueryData(queryKeys.logPresetsConfig, saved);
      setFeedback({ kind: 'success', text: `Removed preset "${preset.label}".` });
    } catch (err) {
      if (err instanceof ForbiddenError) {
        setLocalLogPresets(next);
        queryClient.setQueryData(queryKeys.logPresetsConfig, next);
        setFeedback({
          kind: 'warning',
          text: `Removed preset "${preset.label}" locally (cluster-wide sync requires GlobalVariable write permission).`,
        });
      } else {
        setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
      }
    }
  };

  return {
    presets,
    presetCollections,
    hasUncategorizedPresets,
    effectiveSelectedCollection,
    setSelectedCollection,
    visiblePresets,
    presetDialogOpen,
    setPresetDialogOpen,
    presetMode,
    presetLabel,
    setPresetLabel,
    presetQuery,
    setPresetQuery,
    presetDesc,
    setPresetDesc,
    presetCollection,
    setPresetCollection,
    presetTags,
    setPresetTags,
    presetSaving,
    presetError,
    managePresetsOpen,
    setManagePresetsOpen,
    openCreatePreset,
    openEditPreset,
    handleSavePreset,
    handleDeletePreset,
  };
}
