import type { DashboardResource, FolderResource, GlobalVariableResource, VariableResource } from '@perses-dev/client';
import { describe, expect, it } from 'vitest';

import {
  addDashboardToFolderItems,
  collectFolderDashboardNames,
  groupProjectDashboardsByFolder,
  removeDashboardFromFolderItems,
} from '@/lib/api/folders';
import { getUiCapabilities } from '@/lib/api/rbac';
import {
  EMPTY_SECRET_FORM_INPUT,
  MASKED_SECRET_VALUE,
  buildSecretSpec,
  secretSpecToFormInput,
} from '@/lib/api/secrets';
import {
  EMPTY_VARIABLE_FORM_INPUT,
  SYSTEM_GLOBAL_VARIABLE_NAMES,
  buildVariableResource,
  filterVisibleVariables,
  isSystemGlobalVariable,
  variableDefinitionToFormInput,
} from '@/lib/api/variables';

describe('Secret payload sanitization', () => {
  it('never pre-fills masked <secret> values on edit', () => {
    const form = secretSpecToFormInput({
      basicAuth: {
        username: 'prom-user',
        password: MASKED_SECRET_VALUE,
      },
      authorization: {
        type: 'Bearer',
        credentials: MASKED_SECRET_VALUE,
      },
      tlsConfig: {
        ca: MASKED_SECRET_VALUE,
        cert: MASKED_SECRET_VALUE,
        key: MASKED_SECRET_VALUE,
        serverName: 'metrics.internal',
        insecureSkipVerify: true,
      },
    });

    expect(form.basicAuthUsername).toBe('prom-user');
    expect(form.basicAuthPassword).toBe('');
    expect(form.authType).toBe('Bearer');
    expect(form.authCredentials).toBe('');
    expect(form.tlsCa).toBe('');
    expect(form.tlsCert).toBe('');
    expect(form.tlsKey).toBe('');
    expect(form.tlsServerName).toBe('metrics.internal');
    expect(form.tlsInsecureSkipVerify).toBe(true);
  });

  it('omits empty or <secret> fields and only sends newly entered secret fields', () => {
    const unchangedOnEdit = buildSecretSpec({
      ...EMPTY_SECRET_FORM_INPUT,
      basicAuthUsername: 'prom-user',
      basicAuthPassword: '',
      authType: 'Bearer',
      authCredentials: MASKED_SECRET_VALUE,
      tlsServerName: 'metrics.internal',
    });

    expect(unchangedOnEdit).toEqual({
      basicAuth: { username: 'prom-user' },
      authorization: { type: 'Bearer' },
      tlsConfig: { serverName: 'metrics.internal' },
    });

    const withNewSecret = buildSecretSpec({
      ...EMPTY_SECRET_FORM_INPUT,
      basicAuthUsername: 'prom-user',
      basicAuthPassword: 'new-password-123',
      tlsCa: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
    });

    expect(withNewSecret).toEqual({
      basicAuth: { username: 'prom-user', password: 'new-password-123' },
      tlsConfig: { ca: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----' },
    });
  });
});

describe('System variable filtering & Variable resource building', () => {
  const makeGlobalVar = (name: string): GlobalVariableResource => ({
    kind: 'GlobalVariable',
    metadata: { name },
    spec: {
      kind: 'TextVariable',
      spec: { name, value: 'v' },
    },
  });

  const makeProjectVar = (project: string, name: string): VariableResource => ({
    kind: 'Variable',
    metadata: { name, project },
    spec: {
      kind: 'TextVariable',
      spec: { name, value: 'v' },
    },
  });

  it('hides all internal UI config GlobalVariables by default and for non-admins', () => {
    const sysNames = Array.from(SYSTEM_GLOBAL_VARIABLE_NAMES);
    expect(sysNames).toEqual([
      'site_branding_config',
      'log_presets_config',
      'alert_rules_config',
      'role_view_permissions_config',
      'perses_ui_public_shares',
      'explorer_defaults_config',
    ]);

    const items = [
      ...sysNames.map((n) => ({ scope: 'global' as const, resource: makeGlobalVar(n) })),
      { scope: 'global' as const, resource: makeGlobalVar('cluster_env') },
      // Project variable with same name is NOT a GlobalVariable so should remain visible
      { scope: 'project' as const, resource: makeProjectVar('demo', 'site_branding_config') },
    ];

    expect(isSystemGlobalVariable(items[0].resource)).toBe(true);
    expect(isSystemGlobalVariable(items[items.length - 1].resource)).toBe(false);

    // Hidden by default even for site admin
    const defaultAdmin = filterVisibleVariables(items, { showSystemVariables: false, isSiteAdmin: true });
    expect(defaultAdmin.map((i) => i.resource.metadata.name)).toEqual(['cluster_env', 'site_branding_config']);

    // Still hidden for non-admin even if showSystemVariables is true
    const nonAdminForced = filterVisibleVariables(items, { showSystemVariables: true, isSiteAdmin: false });
    expect(nonAdminForced.map((i) => i.resource.metadata.name)).toEqual(['cluster_env', 'site_branding_config']);

    // Visible only when isSiteAdmin && showSystemVariables
    const adminShown = filterVisibleVariables(items, { showSystemVariables: true, isSiteAdmin: true });
    expect(adminShown).toHaveLength(items.length);
  });

  it('builds TextVariable and ListVariable resources matching Perses 0.55.1 schema', () => {
    const textGlobal = buildVariableResource('global', undefined, {
      ...EMPTY_VARIABLE_FORM_INPUT,
      name: 'env',
      displayName: 'Environment',
      variableKind: 'TextVariable',
      textValue: 'production',
      constant: true,
    });
    expect(textGlobal).toEqual({
      kind: 'GlobalVariable',
      metadata: { name: 'env' },
      spec: {
        kind: 'TextVariable',
        spec: {
          name: 'env',
          value: 'production',
          constant: true,
          display: { name: 'Environment' },
        },
      },
    });

    const staticListProj = buildVariableResource('project', 'platform', {
      ...EMPTY_VARIABLE_FORM_INPUT,
      name: 'region',
      variableKind: 'ListVariable',
      listPluginKind: 'StaticListVariable',
      staticValuesText: 'us-east-1, eu-west-1\nap-southeast-1',
      allowMultiple: true,
      allowAllValue: true,
      defaultValueText: 'us-east-1, eu-west-1',
    });
    expect(staticListProj).toEqual({
      kind: 'Variable',
      metadata: { name: 'region', project: 'platform' },
      spec: {
        kind: 'ListVariable',
        spec: {
          name: 'region',
          allowMultiple: true,
          allowAllValue: true,
          defaultValue: ['us-east-1', 'eu-west-1'],
          plugin: {
            kind: 'StaticListVariable',
            spec: { values: ['us-east-1', 'eu-west-1', 'ap-southeast-1'] },
          },
        },
      },
    });

    const promLabelVar = buildVariableResource('project', 'platform', {
      ...EMPTY_VARIABLE_FORM_INPUT,
      name: 'ns',
      variableKind: 'ListVariable',
      listPluginKind: 'PrometheusLabelValuesVariable',
      promLabelName: 'namespace',
      promDatasourceName: 'prom-main',
    });
    expect(promLabelVar.spec).toEqual({
      kind: 'ListVariable',
      spec: {
        name: 'ns',
        allowMultiple: false,
        allowAllValue: false,
        plugin: {
          kind: 'PrometheusLabelValuesVariable',
          spec: {
            labelName: 'namespace',
            datasource: { kind: 'PrometheusDatasource', name: 'prom-main' },
          },
        },
      },
    });
  });
});

describe('Folder and Dashboard grouping', () => {
  const makeDash = (name: string): DashboardResource => ({
    kind: 'Dashboard',
    metadata: { name, project: 'demo' },
    spec: {
      duration: '1h',
      variables: [],
      layouts: [],
      panels: {},
    },
  });

  const makeFolder = (name: string, items: FolderResource['spec']['items']): FolderResource => ({
    kind: 'Folder',
    metadata: { name, project: 'demo' },
    spec: { display: { name: `${name} Display` }, items },
  });

  it('groups dashboards into folders (including nested items) and leaves remaining unfoldered', () => {
    const dashboards = [makeDash('d1'), makeDash('d2'), makeDash('d3'), makeDash('d4')];
    const folders = [
      makeFolder('sre', [
        { kind: 'Dashboard', name: 'd1' },
        { kind: 'Folder', name: 'sub', items: [{ kind: 'Dashboard', name: 'd2' }] },
        { kind: 'Dashboard', name: 'stale-missing' },
      ]),
      makeFolder('empty-folder', []),
    ];

    const grouped = groupProjectDashboardsByFolder(dashboards, folders);
    expect(grouped.folderGroups).toHaveLength(2);
    expect(grouped.folderGroups[0].dashboards.map((d) => d.metadata.name)).toEqual(['d1', 'd2']);
    expect(grouped.folderGroups[1].dashboards).toEqual([]);
    expect(grouped.unfoldered.map((d) => d.metadata.name)).toEqual(['d3', 'd4']);
  });

  it('adds and removes dashboard items idempotently', () => {
    const added = addDashboardToFolderItems([{ kind: 'Dashboard', name: 'd1' }], 'd2');
    expect(added).toEqual([
      { kind: 'Dashboard', name: 'd1' },
      { kind: 'Dashboard', name: 'd2' },
    ]);
    // Idempotent if already present
    expect(addDashboardToFolderItems(added, 'd2')).toEqual(added);

    const removed = removeDashboardFromFolderItems(added, 'd1');
    expect(removed).toEqual([{ kind: 'Dashboard', name: 'd2' }]);

    const nested = [
      { kind: 'Folder' as const, name: 'sub', items: [{ kind: 'Dashboard' as const, name: 'd1' }, { kind: 'Dashboard' as const, name: 'd2' }] },
    ];
    expect(collectFolderDashboardNames(nested)).toEqual(['d1', 'd2']);
    expect(removeDashboardFromFolderItems(nested, 'd1')).toEqual([
      { kind: 'Folder', name: 'sub', items: [{ kind: 'Dashboard', name: 'd2' }] },
    ]);
  });
});

describe('Variable form round-trip', () => {
  it('round-trips TextVariable and ListVariable definitions through variableDefinitionToFormInput', () => {
    const textInput = variableDefinitionToFormInput('env', {
      kind: 'TextVariable',
      spec: { name: 'env', value: 'prod', constant: true, display: { name: 'Env', hidden: true } },
    });
    expect(textInput.variableKind).toBe('TextVariable');
    expect(textInput.textValue).toBe('prod');
    expect(textInput.constant).toBe(true);
    expect(textInput.hidden).toBe(true);

    const listInput = variableDefinitionToFormInput('ns', {
      kind: 'ListVariable',
      spec: {
        name: 'ns',
        allowMultiple: true,
        allowAllValue: true,
        defaultValue: ['a', 'b'],
        plugin: {
          kind: 'PrometheusLabelValuesVariable',
          spec: { labelName: 'namespace', datasource: { kind: 'PrometheusDatasource', name: 'prom' } },
        },
      },
    });
    expect(listInput.variableKind).toBe('ListVariable');
    expect(listInput.listPluginKind).toBe('PrometheusLabelValuesVariable');
    expect(listInput.promLabelName).toBe('namespace');
    expect(listInput.promDatasourceName).toBe('prom');
    expect(listInput.defaultValueText).toBe('a, b');
  });
});

describe('RBAC capabilities for Secrets, Variables, and Folders', () => {
  it('checks project and global scopes accurately without leaking project perms to global resources', () => {
    const caps = getUiCapabilities(
      {
        projA: [
          { actions: ['create', 'update'], scopes: ['Secret', 'Folder', 'Datasource'] },
          { actions: ['read'], scopes: ['Variable'] },
        ],
      },
      true,
    );

    expect(caps.canManageSecrets('projA')).toBe(true);
    expect(caps.canManageSecrets('projB')).toBe(false);
    expect(caps.canManageGlobalSecrets).toBe(false);
    expect(caps.canManageGlobalDatasources).toBe(false);
    expect(caps.canManageGlobalVariables).toBe(false);
    expect(caps.canManageFolders('projA')).toBe(true);
    expect(caps.canManageFolders('projB')).toBe(false);
    expect(caps.canManageVariables('projA')).toBe(false);
    expect(caps.isSiteAdmin).toBe(false);

    const globalCaps = getUiCapabilities(
      {
        '*': [{ actions: ['create', 'update', 'delete'], scopes: ['GlobalSecret', 'GlobalVariable'] }],
      },
      true,
    );
    expect(globalCaps.canManageGlobalSecrets).toBe(true);
    expect(globalCaps.canManageGlobalVariables).toBe(true);
    expect(globalCaps.canManageGlobalDatasources).toBe(false);
  });
});
