import { describe, expect, it } from 'vitest';

import { queryKeys } from '@/lib/api/queryKeys';
import {
  NO_WORKSPACE_SENTINEL,
  describeActiveNamespaceScope,
  getNamespaceScopeKey,
  getRequestedWorkspaceHeaderValue,
  setEnforcedNamespaces,
  splitFirstUnquotedPipe,
  subscribeEnforcedNamespaces,
} from '../workspace';

describe('workspace scope state', () => {
  it('splitFirstUnquotedPipe handles unquoted, single/double-quoted, and escaped pipes', () => {
    expect(splitFirstUnquotedPipe('* | stats count()')).toEqual({
      filterPart: '*',
      pipePart: '| stats count()',
    });
    expect(splitFirstUnquotedPipe('error OR "foo|bar" | sort by (_time desc)')).toEqual({
      filterPart: 'error OR "foo|bar"',
      pipePart: '| sort by (_time desc)',
    });
    expect(splitFirstUnquotedPipe("_msg:'a|b' AND _msg:\"c\\\"|d\" | limit 10")).toEqual({
      filterPart: "_msg:'a|b' AND _msg:\"c\\\"|d\"",
      pipePart: '| limit 10',
    });
    expect(splitFirstUnquotedPipe('_msg:"only|quoted"')).toEqual({
      filterPart: '_msg:"only|quoted"',
      pipePart: '',
    });
    expect(splitFirstUnquotedPipe('')).toEqual({
      filterPart: '',
      pipePart: '',
    });
  });

  it('scopes proxy query keys by active namespace', () => {
    setEnforcedNamespaces(['team-a']);
    const k1 = queryKeys.clusterHosts('global:vm');
    setEnforcedNamespaces(['team-b', 'team-a']);
    const k2 = queryKeys.clusterHosts('global:vm');
    setEnforcedNamespaces(null);
    const kAdmin = queryKeys.clusterHosts('global:vm');

    expect(k1).toEqual(['proxy', 'cluster-hosts', 'team-a', 'global:vm']);
    expect(k2).toEqual(['proxy', 'cluster-hosts', 'team-a,team-b', 'global:vm']);
    expect(kAdmin).toEqual(['proxy', 'cluster-hosts', '__admin__', 'global:vm']);
    expect(getNamespaceScopeKey([])).toBe(NO_WORKSPACE_SENTINEL);
  });

  it('computes X-Perses-Workspace-Namespace request header values accurately', () => {
    expect(getRequestedWorkspaceHeaderValue(null)).toBeNull();
    expect(getRequestedWorkspaceHeaderValue([])).toBeNull();
    expect(getRequestedWorkspaceHeaderValue([NO_WORKSPACE_SENTINEL])).toBeNull();
    expect(getRequestedWorkspaceHeaderValue(['team-a'])).toBe('team-a');
    expect(getRequestedWorkspaceHeaderValue([' team-a ', 'team-b', 'team-a', NO_WORKSPACE_SENTINEL])).toBe(
      'team-a,team-b',
    );
  });

  it('describeActiveNamespaceScope summarizes cluster-wide, scoped, locked, and unassigned states', () => {
    const unscoped = describeActiveNamespaceScope(null);
    expect(unscoped.mode).toBe('unscoped');
    expect(unscoped.isScoped).toBe(false);
    expect(unscoped.namespaces).toEqual([]);
    expect(unscoped.label).toBe('Active Scope: Cluster-wide');
    expect(unscoped.description).toContain('Go BFF');

    const lockedAdmin = describeActiveNamespaceScope(null, 'team-a');
    expect(lockedAdmin.mode).toBe('scoped');
    expect(lockedAdmin.isScoped).toBe(true);
    expect(lockedAdmin.namespaces).toEqual(['team-a']);
    expect(lockedAdmin.label).toBe('Active Scope: team-a');

    for (const emptyInput of [[], [NO_WORKSPACE_SENTINEL], ['  ', NO_WORKSPACE_SENTINEL]]) {
      const noWs = describeActiveNamespaceScope(emptyInput);
      expect(noWs.mode).toBe('no-workspace');
      expect(noWs.isScoped).toBe(true);
      expect(noWs.namespaces).toEqual([]);
      expect(noWs.label).toBe('Active Scope: No workspace assigned');
    }

    const single = describeActiveNamespaceScope(['team-a']);
    expect(single.mode).toBe('scoped');
    expect(single.isScoped).toBe(true);
    expect(single.namespaces).toEqual(['team-a']);
    expect(single.label).toBe('Active Scope: team-a');
    expect(single.description).toContain('Go BFF');

    const two = describeActiveNamespaceScope(['team-a', 'team-b']);
    expect(two.label).toBe('Active Scope: team-a, team-b');
    expect(two.namespaces).toEqual(['team-a', 'team-b']);

    const many = describeActiveNamespaceScope(['team-a', 'team-b', 'team-c', 'team-a']);
    expect(many.label).toBe('Active Scope: team-a, team-b +1');
    expect(many.namespaces).toEqual(['team-a', 'team-b', 'team-c']);

    const narrowed = describeActiveNamespaceScope(['team-a', 'team-b'], 'team-b');
    expect(narrowed.namespaces).toEqual(['team-b']);
    expect(narrowed.label).toBe('Active Scope: team-b');

    const ignoredDisallowedLock = describeActiveNamespaceScope(['team-a'], 'other-ns');
    expect(ignoredDisallowedLock.namespaces).toEqual(['team-a']);
    expect(ignoredDisallowedLock.label).toBe('Active Scope: team-a');

    let notifications = 0;
    const unsubscribe = subscribeEnforcedNamespaces(() => {
      notifications += 1;
    });
    setEnforcedNamespaces(['team-x']);
    expect(notifications).toBe(1);
    expect(describeActiveNamespaceScope().label).toBe('Active Scope: team-x');
    setEnforcedNamespaces(['team-y'], { notify: false });
    expect(notifications).toBe(1);
    expect(describeActiveNamespaceScope().label).toBe('Active Scope: team-y');
    unsubscribe();
    setEnforcedNamespaces(null);
  });
});
