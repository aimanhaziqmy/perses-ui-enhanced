import type {
  GlobalVariableResource,
  ListVariableDefinition,
  TextVariableDefinition,
  VariableDefinition,
  VariableResource,
} from '@perses-dev/client';

import { apiDelete, apiGetJson, apiSendJson } from '@/lib/api/http';

export const SYSTEM_GLOBAL_VARIABLE_NAMES = new Set<string>([
  'site_branding_config',
  'log_presets_config',
  'alert_rules_config',
  'role_view_permissions_config',
  'perses_ui_public_shares',
  'explorer_defaults_config',
]);

export function isSystemGlobalVariable(
  resource: Pick<GlobalVariableResource | VariableResource, 'kind' | 'metadata'>,
): boolean {
  return resource.kind === 'GlobalVariable' && SYSTEM_GLOBAL_VARIABLE_NAMES.has(resource.metadata.name);
}

export function filterVisibleVariables<
  T extends { scope: 'global' | 'project'; resource: GlobalVariableResource | VariableResource },
>(
  items: T[],
  options: { showSystemVariables: boolean; isSiteAdmin: boolean },
): T[] {
  const allowSystem = options.isSiteAdmin && options.showSystemVariables;
  if (allowSystem) return items;
  return items.filter((item) => !isSystemGlobalVariable(item.resource));
}

export type VariableKindOption = 'TextVariable' | 'ListVariable';
export type ListVariablePluginKind =
  | 'StaticListVariable'
  | 'PrometheusLabelValuesVariable'
  | 'PrometheusLabelNamesVariable'
  | 'PrometheusPromQLVariable';

export interface VariableFormInput {
  name: string;
  displayName: string;
  description: string;
  hidden: boolean;
  variableKind: VariableKindOption;
  // TextVariable fields
  textValue: string;
  constant: boolean;
  // ListVariable fields
  listPluginKind: string;
  staticValuesText: string;
  promLabelName: string;
  promExpr: string;
  promDatasourceName: string;
  customPluginSpecJson: string;
  allowMultiple: boolean;
  allowAllValue: boolean;
  customAllValue: string;
  defaultValueText: string;
}

export const EMPTY_VARIABLE_FORM_INPUT: VariableFormInput = {
  name: '',
  displayName: '',
  description: '',
  hidden: false,
  variableKind: 'TextVariable',
  textValue: '',
  constant: false,
  listPluginKind: 'StaticListVariable',
  staticValuesText: '',
  promLabelName: '',
  promExpr: '',
  promDatasourceName: '',
  customPluginSpecJson: '{}',
  allowMultiple: false,
  allowAllValue: false,
  customAllValue: '',
  defaultValueText: '',
};

export function variableDefinitionToFormInput(name: string, def: VariableDefinition): VariableFormInput {
  const displayName = def.spec.display?.name ?? '';
  const description = def.spec.display?.description ?? '';
  const hidden = Boolean(def.spec.display?.hidden);

  if (def.kind === 'TextVariable') {
    return {
      ...EMPTY_VARIABLE_FORM_INPUT,
      name,
      displayName,
      description,
      hidden,
      variableKind: 'TextVariable',
      textValue: def.spec.value ?? '',
      constant: Boolean(def.spec.constant),
    };
  }

  const pluginKind = def.spec.plugin?.kind || 'StaticListVariable';
  const pluginSpec = (def.spec.plugin?.spec ?? {}) as Record<string, unknown>;
  const rawValues = Array.isArray(pluginSpec.values) ? pluginSpec.values : [];
  const staticValuesText = rawValues
    .map((v) => (typeof v === 'string' ? v : typeof v === 'object' && v && 'value' in v ? String((v as { value: unknown }).value) : ''))
    .filter(Boolean)
    .join(', ');
  const dsObj = pluginSpec.datasource as { name?: string } | undefined;
  const defaultVal = def.spec.defaultValue;
  const defaultValueText = Array.isArray(defaultVal)
    ? defaultVal.join(', ')
    : typeof defaultVal === 'string'
      ? defaultVal
      : '';

  return {
    ...EMPTY_VARIABLE_FORM_INPUT,
    name,
    displayName,
    description,
    hidden,
    variableKind: 'ListVariable',
    listPluginKind: pluginKind,
    staticValuesText,
    promLabelName: typeof pluginSpec.labelName === 'string' ? pluginSpec.labelName : '',
    promExpr: typeof pluginSpec.expr === 'string' ? pluginSpec.expr : '',
    promDatasourceName: typeof dsObj?.name === 'string' ? dsObj.name : '',
    customPluginSpecJson: JSON.stringify(pluginSpec, null, 2),
    allowMultiple: Boolean(def.spec.allowMultiple),
    allowAllValue: Boolean(def.spec.allowAllValue),
    customAllValue: def.spec.customAllValue ?? '',
    defaultValueText,
  };
}

export function buildVariableDefinition(form: VariableFormInput): VariableDefinition {
  const trimmedName = form.name.trim();
  const display =
    form.displayName.trim() || form.description.trim() || form.hidden
      ? {
          name: form.displayName.trim() || trimmedName,
          ...(form.description.trim() ? { description: form.description.trim() } : {}),
          ...(form.hidden ? { hidden: true } : {}),
        }
      : undefined;

  if (form.variableKind === 'TextVariable') {
    const def: TextVariableDefinition = {
      kind: 'TextVariable',
      spec: {
        name: trimmedName,
        value: form.textValue,
        ...(form.constant ? { constant: true } : {}),
        ...(display ? { display } : {}),
      },
    };
    return def;
  }

  let pluginSpec: Record<string, unknown>;
  if (form.listPluginKind === 'StaticListVariable') {
    const values = form.staticValuesText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    pluginSpec = { values };
  } else if (form.listPluginKind === 'PrometheusLabelValuesVariable') {
    pluginSpec = {
      labelName: form.promLabelName.trim(),
      ...(form.promDatasourceName.trim()
        ? { datasource: { kind: 'PrometheusDatasource', name: form.promDatasourceName.trim() } }
        : {}),
    };
  } else if (form.listPluginKind === 'PrometheusLabelNamesVariable') {
    pluginSpec = {
      ...(form.promDatasourceName.trim()
        ? { datasource: { kind: 'PrometheusDatasource', name: form.promDatasourceName.trim() } }
        : {}),
    };
  } else if (form.listPluginKind === 'PrometheusPromQLVariable') {
    pluginSpec = {
      expr: form.promExpr.trim(),
      ...(form.promDatasourceName.trim()
        ? { datasource: { kind: 'PrometheusDatasource', name: form.promDatasourceName.trim() } }
        : {}),
    };
  } else {
    const parsed = JSON.parse(form.customPluginSpecJson || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Custom plugin spec must be a JSON object.');
    }
    pluginSpec = parsed as Record<string, unknown>;
  }

  let defaultValue: string | string[] | undefined;
  const trimmedDefault = form.defaultValueText.trim();
  if (trimmedDefault) {
    if (form.allowMultiple) {
      defaultValue = trimmedDefault
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      defaultValue = trimmedDefault;
    }
  }

  const def: ListVariableDefinition = {
    kind: 'ListVariable',
    spec: {
      name: trimmedName,
      allowMultiple: form.allowMultiple,
      allowAllValue: form.allowAllValue,
      ...(form.customAllValue.trim() ? { customAllValue: form.customAllValue.trim() } : {}),
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      ...(display ? { display } : {}),
      plugin: {
        kind: form.listPluginKind,
        spec: pluginSpec,
      },
    },
  };
  return def;
}

export function buildVariableResource(
  scope: 'global',
  project: undefined,
  form: VariableFormInput,
): GlobalVariableResource;
export function buildVariableResource(
  scope: 'project',
  project: string,
  form: VariableFormInput,
): VariableResource;
export function buildVariableResource(
  scope: 'global' | 'project',
  project: string | undefined,
  form: VariableFormInput,
): GlobalVariableResource | VariableResource;
export function buildVariableResource(
  scope: 'global' | 'project',
  project: string | undefined,
  form: VariableFormInput,
): GlobalVariableResource | VariableResource {
  const trimmedName = form.name.trim();
  const spec = buildVariableDefinition(form);
  if (scope === 'global') {
    return {
      kind: 'GlobalVariable',
      metadata: { name: trimmedName },
      spec,
    };
  }
  return {
    kind: 'Variable',
    metadata: { name: trimmedName, project: project ?? '' },
    spec,
  };
}

export function fetchGlobalVariables(): Promise<GlobalVariableResource[]> {
  return apiGetJson<GlobalVariableResource[]>('/api/v1/globalvariables');
}

export function createGlobalVariable(variable: GlobalVariableResource): Promise<GlobalVariableResource> {
  return apiSendJson<GlobalVariableResource>('/api/v1/globalvariables', 'POST', variable);
}

export function updateGlobalVariable(variable: GlobalVariableResource): Promise<GlobalVariableResource> {
  return apiSendJson<GlobalVariableResource>(
    `/api/v1/globalvariables/${encodeURIComponent(variable.metadata.name)}`,
    'PUT',
    variable,
  );
}

export function deleteGlobalVariable(name: string): Promise<void> {
  return apiDelete(`/api/v1/globalvariables/${encodeURIComponent(name)}`);
}

export function fetchProjectVariables(project: string): Promise<VariableResource[]> {
  return apiGetJson<VariableResource[]>(`/api/v1/projects/${encodeURIComponent(project)}/variables`);
}

export function createProjectVariable(project: string, variable: VariableResource): Promise<VariableResource> {
  return apiSendJson<VariableResource>(
    `/api/v1/projects/${encodeURIComponent(project)}/variables`,
    'POST',
    variable,
  );
}

export function updateProjectVariable(project: string, variable: VariableResource): Promise<VariableResource> {
  return apiSendJson<VariableResource>(
    `/api/v1/projects/${encodeURIComponent(project)}/variables/${encodeURIComponent(variable.metadata.name)}`,
    'PUT',
    variable,
  );
}

export function deleteProjectVariable(project: string, name: string): Promise<void> {
  return apiDelete(
    `/api/v1/projects/${encodeURIComponent(project)}/variables/${encodeURIComponent(name)}`,
  );
}
