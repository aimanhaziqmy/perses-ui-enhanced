import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  FormControl,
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
  TablePagination,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AlertCircle from 'mdi-material-ui/AlertCircle';
import CheckCircle from 'mdi-material-ui/CheckCircle';
import DeleteOutline from 'mdi-material-ui/DeleteOutline';
import MinusCircleOutline from 'mdi-material-ui/MinusCircleOutline';
import PencilOutline from 'mdi-material-ui/PencilOutline';
import Plus from 'mdi-material-ui/Plus';
import Refresh from 'mdi-material-ui/Refresh';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { getCurrentPersesUsername } from '@/lib/api/auth';
import { useDatasourceTargets } from '@/lib/api/datasources';
import { ForbiddenError } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/queryKeys';
import type { AlertRuleDefinition, LiveAlertRuleEvaluation } from './api/alerts';
import {
  DEFAULT_ALERT_RULES,
  evaluateLiveAlertRules,
  fetchAlertRulesConfig,
  saveAlertRulesConfig,
} from './api/alerts';
import { AlertRuleDialogs, type RuleFormState } from './AlertRuleDialogs';
import { BackendAlertsPanel } from './BackendAlertsPanel';
import { ClusterEventsTab } from './ClusterEventsTab';
import { CollapsibleSidebarCard } from '@/components/ui/CollapsibleSidebarCard';

const SUGGESTED_GROUPS = ['Core Infrastructure', 'GPU & AI Compute', 'Workloads', 'Storage', 'Observability', 'Custom'];

function formatTs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

const DEFAULT_FORM: RuleFormState = {
  mode: 'create',
  id: '',
  name: '',
  group: 'Core Infrastructure',
  datasourceType: 'prometheus',
  datasourceName: '',
  query: '',
  conditionOp: '>',
  threshold: '80',
  thresholdLabel: '> 80',
  severity: 'warning',
  lookbackMinutes: '15',
  enabled: true,
};

export function AlertRulesView({
  defaultSubTab = 'rules',
  canEdit = true,
}: {
  defaultSubTab?: 'rules' | 'backend' | 'events';
  canEdit?: boolean;
}) {
  const muiTheme = useTheme();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const subTab = defaultSubTab;
  useEffect(() => {
    setPage(0);
  }, [defaultSubTab]);
  const [selectedGroup, setSelectedGroup] = useState<string>('All');
  const [groupFilterText, setGroupFilterText] = useState<string>('');
  const [datasourceFilter, setDatasourceFilter] = useState<string>('ALL');
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [searchText, setSearchText] = useState<string>('');
  const [selectedRule, setSelectedRule] = useState<LiveAlertRuleEvaluation | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<RuleFormState>(DEFAULT_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AlertRuleDefinition | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [page, setPage] = useState<number>(0);
  const [rowsPerPage, setRowsPerPage] = useState<number>(10);

  const { targets: allTargets, isLoading: loadingTargets } = useDatasourceTargets();
  const promTargets = useMemo(() => allTargets.filter((t) => t.pluginKind === 'PrometheusDatasource'), [allTargets]);
  const vlTargets = useMemo(() => allTargets.filter((t) => t.pluginKind === 'VictoriaLogsDatasource'), [allTargets]);

  const { data: rulesConfig = DEFAULT_ALERT_RULES, isLoading: loadingConfig } = useQuery<AlertRuleDefinition[], Error>({
    queryKey: queryKeys.alertRulesConfig,
    queryFn: fetchAlertRulesConfig,
  });

  const {
    data: evaluatedRules = [],
    isInitialLoading: loadingEval,
    isFetching: fetchingRules,
    error: rulesError,
    refetch: refetchRules,
  } = useQuery<LiveAlertRuleEvaluation[], Error>({
    queryKey: queryKeys.liveAlertRules(
      JSON.stringify(rulesConfig),
      allTargets.map((t) => `${t.scope}:${t.project ?? ''}:${t.name}`).join(','),
    ),
    queryFn: () => evaluateLiveAlertRules(rulesConfig, allTargets),
    refetchInterval: 30000,
    enabled: subTab === 'rules' && !loadingConfig && !loadingTargets,
  });

  const persistRules = async (nextRules: AlertRuleDefinition[], successMsg: string) => {
    setFeedback(null);
    const saved = await saveAlertRulesConfig(nextRules);
    await queryClient.setQueryData(queryKeys.alertRulesConfig, saved);
    setFeedback({ kind: 'success', text: successMsg });
  };

  const handleToggleRule = async (rule: AlertRuleDefinition, enabled: boolean) => {
    const username = getCurrentPersesUsername();
    const next = rulesConfig.map((r) =>
      r.id === rule.id
        ? { ...r, enabled, updatedBy: username, updatedAt: new Date().toISOString() }
        : r,
    );
    try {
      await persistRules(next, `Rule "${rule.name}" ${enabled ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const openCreateRule = () => {
    setFormError(null);
    setForm(DEFAULT_FORM);
    setFormOpen(true);
  };

  const openEditRule = (rule: AlertRuleDefinition) => {
    setFormError(null);
    setForm({
      mode: 'edit',
      id: rule.id,
      name: rule.name,
      group: rule.group,
      datasourceType: rule.datasourceType,
      datasourceName: rule.datasourceName ?? '',
      query: rule.query,
      conditionOp: rule.conditionOp,
      threshold: String(rule.threshold),
      thresholdLabel: rule.thresholdLabel,
      severity: rule.severity,
      lookbackMinutes: String(rule.lookbackMinutes ?? 15),
      enabled: rule.enabled,
    });
    setFormOpen(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setFormError('Rule name is required.');
      return;
    }
    if (!form.query.trim()) {
      setFormError('Query expression is required.');
      return;
    }
    const thresholdNum = Number(form.threshold);
    if (!['nonempty', 'empty'].includes(form.conditionOp) && !Number.isFinite(thresholdNum)) {
      setFormError('Threshold must be a valid number.');
      return;
    }

    setSaving(true);
    setFormError(null);
    const username = getCurrentPersesUsername();
    const ruleId =
      form.mode === 'edit'
        ? form.id
        : form.name
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || `rule-${Date.now()}`;

    const uniqueId =
      form.mode === 'create' && rulesConfig.some((r) => r.id === ruleId)
        ? `${ruleId}-${Date.now().toString(36)}`
        : ruleId;

    const newRule: AlertRuleDefinition = {
      id: uniqueId,
      name: form.name.trim(),
      group: form.group.trim() || 'General',
      datasourceType: form.datasourceType,
      datasourceName: form.datasourceName.trim() || undefined,
      query: form.query.trim(),
      conditionOp: form.conditionOp,
      threshold: Number.isFinite(thresholdNum) ? thresholdNum : 0,
      thresholdLabel:
        form.thresholdLabel.trim() ||
        (form.conditionOp === 'nonempty'
          ? 'non-empty'
          : form.conditionOp === 'empty'
            ? 'empty'
            : `${form.conditionOp} ${thresholdNum}`),
      severity: form.severity,
      enabled: form.enabled,
      lookbackMinutes: Math.max(1, Number(form.lookbackMinutes) || 15),
      updatedBy: username,
      updatedAt: new Date().toISOString(),
    };

    try {
      const next =
        form.mode === 'create'
          ? [...rulesConfig, newRule]
          : rulesConfig.map((r) => (r.id === form.id ? newRule : r));
      await persistRules(next, `${form.mode === 'create' ? 'Created' : 'Updated'} rule "${newRule.name}".`);
      setFormOpen(false);
    } catch (err) {
      setFormError(
        err instanceof ForbiddenError
          ? err.message
          : err instanceof Error
            ? err.message
            : String(err),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRule = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      const next = rulesConfig.filter((r) => r.id !== deleteTarget.id);
      await persistRules(next, `Deleted rule "${deleteTarget.name}".`);
      setDeleteTarget(null);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  };

  const ruleGroups = useMemo(() => {
    const set = new Set<string>();
    for (const r of rulesConfig) {
      if (r.group) set.add(r.group);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rulesConfig]);

  const filteredRules = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return evaluatedRules.filter((r) => {
      if (selectedGroup !== 'All' && r.group !== selectedGroup) return false;
      if (datasourceFilter !== 'ALL' && r.datasourceType !== datasourceFilter) return false;
      if (severityFilter !== 'ALL' && r.severity !== severityFilter) return false;
      if (!q) return true;
      return `${r.name} ${r.query} ${r.group} ${r.detail} ${r.resolvedDatasource}`.toLowerCase().includes(q);
    });
  }, [evaluatedRules, selectedGroup, datasourceFilter, severityFilter, searchText]);

  const pagedRules = useMemo(() => {
    const start = page * rowsPerPage;
    return filteredRules.slice(start, start + rowsPerPage);
  }, [filteredRules, page, rowsPerPage]);

  const targetOptionsForForm = form.datasourceType === 'prometheus' ? promTargets : vlTargets;

  return (
    <Stack spacing={1.5}>
      {feedback && (
        <Alert severity={feedback.kind} onClose={() => setFeedback(null)}>
          {feedback.text}
        </Alert>
      )}

      {subTab === 'backend' ? (
        <BackendAlertsPanel />
      ) : subTab === 'rules' ? (
        <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 2, alignItems: 'stretch' }}>
          {/* Mobile Rule Group Filter Bar (when CollapsibleSidebarCard is hidden < 900px) */}
          <Card
            sx={{
              display: { xs: 'flex', md: 'none' },
              alignItems: 'center',
              gap: 0.75,
              p: 1,
              overflowX: 'auto',
              flexShrink: 0,
            }}
          >
            <Chip
              size="small"
              label={`All (${rulesConfig.length})`}
              clickable
              color={selectedGroup === 'All' ? 'primary' : 'default'}
              variant={selectedGroup === 'All' ? 'filled' : 'outlined'}
              onClick={() => {
                setSelectedGroup('All');
                setPage(0);
              }}
              sx={{ flexShrink: 0, fontWeight: selectedGroup === 'All' ? 600 : 500 }}
            />
            {ruleGroups.map((group) => {
              const selected = selectedGroup === group;
              return (
                <Chip
                  key={group}
                  size="small"
                  label={group}
                  clickable
                  color={selected ? 'primary' : 'default'}
                  variant={selected ? 'filled' : 'outlined'}
                  onClick={() => {
                    setSelectedGroup(group);
                    setPage(0);
                  }}
                  sx={{ flexShrink: 0, fontWeight: selected ? 600 : 500 }}
                />
              );
            })}
          </Card>

          {/* Left Preset Filters & Groups */}
          <CollapsibleSidebarCard
            title="Rule filters"
            collapsedLabel={`Filters (${rulesConfig.length})`}
            storageKey="perses.sidebar.alert-rules.open"
          >
            <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
              Preset filters
            </Typography>
            <Box
              onClick={() => {
                setSelectedGroup('All');
                setPage(0);
              }}
              sx={{
                px: 1.25,
                py: 0.75,
                mb: 2,
                borderRadius: 1,
                cursor: 'pointer',
                fontSize: 13,
                fontWeight: selectedGroup === 'All' ? 600 : 400,
                bgcolor: selectedGroup === 'All' ? muiTheme.palette.surface.bgActiveNav : 'transparent',
                color: selectedGroup === 'All' ? 'primary.main' : 'text.primary',
              }}
            >
              All ({rulesConfig.length})
            </Box>

            <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
              Rule groups
            </Typography>
            <TextField
              size="small"
              fullWidth
              placeholder="Search groups..."
              value={groupFilterText}
              onChange={(e) => setGroupFilterText(e.target.value)}
              sx={{ mb: 1.25, '& .MuiInputBase-input': { fontSize: 12.5, py: 0.75 } }}
            />
            <Stack spacing={0.4}>
              {ruleGroups
                .filter((g) => g.toLowerCase().includes(groupFilterText.trim().toLowerCase()))
                .map((group) => {
                  const selected = selectedGroup === group;
                  return (
                    <Box
                      key={group}
                      onClick={() => {
                        setSelectedGroup(group);
                        setPage(0);
                      }}
                      sx={{
                        px: 1.25,
                        py: 0.75,
                        borderRadius: 1,
                        cursor: 'pointer',
                        fontSize: 13,
                        fontWeight: selected ? 600 : 400,
                        bgcolor: selected ? muiTheme.palette.surface.bgActiveNav : 'transparent',
                        color: selected ? 'primary.main' : 'text.secondary',
                        '&:hover': { bgcolor: muiTheme.palette.surface.bgHover },
                      }}
                    >
                      {group}
                    </Box>
                  );
                })}
            </Stack>
          </CollapsibleSidebarCard>

          {/* Right Rules Table */}
          <Card sx={{ flex: 1, minWidth: 0 }}>
            <Box
              sx={{
                p: 1.5,
                borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
                display: 'flex',
                flexWrap: 'wrap',
                gap: 1.25,
                alignItems: 'center',
              }}
            >
              <IconButton
                size="small"
                aria-label="Refresh alert rules"
                onClick={() => void refetchRules()}
                disabled={fetchingRules}
                sx={{ border: `1px solid ${muiTheme.palette.surface.borderSubtle}`, borderRadius: 1 }}
              >
                <Refresh fontSize="small" />
              </IconButton>

              <FormControl size="small" sx={{ minWidth: 160 }}>
                <Select
                  SelectDisplayProps={{ 'aria-label': 'Filter by datasource' }}
                  value={datasourceFilter}
                  onChange={(e) => {
                    setDatasourceFilter(e.target.value);
                    setPage(0);
                  }}
                >
                  <MenuItem value="ALL">All engine types</MenuItem>
                  <MenuItem value="prometheus">Prometheus / Metrics</MenuItem>
                  <MenuItem value="victorialogs">VictoriaLogs / Logs</MenuItem>
                </Select>
              </FormControl>

              <FormControl size="small" sx={{ minWidth: 130 }}>
                <Select
                  SelectDisplayProps={{ 'aria-label': 'Filter by severity' }}
                  value={severityFilter}
                  onChange={(e) => {
                    setSeverityFilter(e.target.value);
                    setPage(0);
                  }}
                >
                  <MenuItem value="ALL">All severities</MenuItem>
                  <MenuItem value="critical">Critical</MenuItem>
                  <MenuItem value="warning">Warning</MenuItem>
                  <MenuItem value="info">Info</MenuItem>
                </Select>
              </FormControl>

              <TextField
                size="small"
                placeholder="Name, group or query..."
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  setPage(0);
                }}
                sx={{ minWidth: 200, flex: 1, '& .MuiInputBase-input': { fontSize: 13, py: 0.75 } }}
              />

              <Tooltip title="On-demand checks evaluate live PromQL and LogsQL queries in your browser session.">
                <Chip
                  size="small"
                  variant="outlined"
                  label="On-Demand Checks (Client-Evaluated)"
                  sx={{ fontSize: 11, height: 26 }}
                />
              </Tooltip>

              {canEdit && (
                <Button size="small" variant="contained" startIcon={<Plus />} onClick={openCreateRule}>
                  Add rule
                </Button>
              )}
            </Box>

            {allTargets.length === 0 && !loadingTargets && (
              <Box sx={{ p: 2 }}>
                <Alert
                  severity="info"
                  action={
                    <Button size="small" color="inherit" onClick={() => navigate('/datasources')}>
                      Add data source
                    </Button>
                  }
                >
                  No metrics or log data sources are configured yet. Rules will evaluate once a data source is added.
                </Alert>
              </Box>
            )}

            {rulesError && (
              <Box sx={{ p: 2 }}>
                <Alert severity="error">Failed to evaluate live alert rules: {rulesError.message}</Alert>
              </Box>
            )}

            {loadingConfig || loadingEval ? (
              <Stack alignItems="center" justifyContent="center" sx={{ py: 8 }}>
                <CircularProgress size={28} />
              </Stack>
            ) : (
              <>
                <TableContainer tabIndex={0} aria-label="Alert rules table">
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell width={64}>Status</TableCell>
                        <TableCell>Name</TableCell>
                        <TableCell>Live reading</TableCell>
                        <TableCell>Datasource</TableCell>
                        <TableCell>Evaluated</TableCell>
                        <TableCell>Updated by</TableCell>
                        <TableCell>Enable</TableCell>
                        <TableCell align="right" width={150}>
                          Operations
                        </TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {pagedRules.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={8} align="center" sx={{ py: 5 }}>
                            <Typography variant="body2" color="text.secondary">
                              No alert rules match your filter. Click &ldquo;Add rule&rdquo; to create one.
                            </Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        pagedRules.map((rule) => (
                          <TableRow key={rule.id} hover sx={{ opacity: rule.enabled ? 1 : 0.7 }}>
                            <TableCell>
                              {rule.status === 'disabled' ? (
                                <MinusCircleOutline fontSize="small" color="disabled" />
                              ) : rule.status === 'normal' ? (
                                <CheckCircle fontSize="small" color="success" />
                              ) : (
                                <AlertCircle fontSize="small" color={rule.status === 'firing' ? 'warning' : 'error'} />
                              )}
                            </TableCell>
                            <TableCell>
                              <Typography
                                variant="body2"
                                fontWeight={500}
                                color="primary.main"
                                sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                                onClick={() => setSelectedRule(rule)}
                              >
                                {rule.name}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                {rule.group} · {rule.severity} · Threshold: {rule.thresholdLabel}
                              </Typography>
                            </TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                label={rule.measuredValue}
                                color={
                                  rule.status === 'disabled'
                                    ? 'default'
                                    : rule.status === 'normal'
                                      ? 'success'
                                      : rule.status === 'firing'
                                        ? 'warning'
                                        : 'error'
                                }
                                variant="outlined"
                                sx={{ height: 22, fontSize: 11.5 }}
                              />
                            </TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                label={rule.resolvedDatasource}
                                variant="outlined"
                                sx={{ height: 22, fontSize: 11 }}
                              />
                            </TableCell>
                            <TableCell sx={{ fontFamily: 'monospace', fontSize: 12, color: 'text.secondary' }}>
                              {formatTs(rule.evaluatedAt)}
                            </TableCell>
                            <TableCell>
                              <Typography variant="caption">{rule.updatedBy}</Typography>
                            </TableCell>
                            <TableCell>
                              <Switch
                                size="small"
                                color="primary"
                                disabled={!canEdit}
                                checked={rule.enabled}
                                inputProps={{ 'aria-label': `Enable rule ${rule.name}` }}
                                onChange={(e) => void handleToggleRule(rule.rule, e.target.checked)}
                              />
                            </TableCell>
                            <TableCell align="right">
                              <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                                <Button
                                  size="small"
                                  variant="text"
                                  onClick={() => setSelectedRule(rule)}
                                  sx={{ minWidth: 0, px: 1, fontSize: 12 }}
                                >
                                  Inspect
                                </Button>
                                {canEdit && (
                                  <>
                                    <Tooltip title="Edit rule">
                                      <IconButton size="small" onClick={() => openEditRule(rule.rule)}>
                                        <PencilOutline fontSize="small" />
                                      </IconButton>
                                    </Tooltip>
                                    <Tooltip title="Delete rule">
                                      <IconButton
                                        size="small"
                                        color="error"
                                        onClick={() => setDeleteTarget(rule.rule)}
                                      >
                                        <DeleteOutline fontSize="small" />
                                      </IconButton>
                                    </Tooltip>
                                  </>
                                )}
                              </Stack>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>

                <TablePagination
                  component="div"
                  count={filteredRules.length}
                  page={page}
                  onPageChange={(_, p) => setPage(p)}
                  rowsPerPage={rowsPerPage}
                  onRowsPerPageChange={(e) => {
                    setRowsPerPage(parseInt(e.target.value, 10));
                    setPage(0);
                  }}
                  rowsPerPageOptions={[10, 25]}
                />
              </>
            )}
          </Card>
        </Box>
      ) : (
        <ClusterEventsTab onFeedback={setFeedback} />
      )}

      <AlertRuleDialogs
        suggestedGroups={SUGGESTED_GROUPS}
        targetOptionsForForm={targetOptionsForForm}
        formOpen={formOpen}
        form={form}
        formError={formError}
        saving={saving}
        onCloseForm={() => setFormOpen(false)}
        onChangeForm={setForm}
        onSaveRule={handleSaveRule}
        deleteTarget={deleteTarget}
        onCloseDelete={() => setDeleteTarget(null)}
        onConfirmDelete={handleDeleteRule}
        selectedRule={selectedRule}
        onCloseInspect={() => setSelectedRule(null)}
      />
    </Stack>
  );
}
