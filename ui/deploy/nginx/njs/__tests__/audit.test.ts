import { describe, expect, it } from 'vitest';
import audit from '../audit.js';

const {
  apiV1WithGuestShare,
  extractActor,
  findMatchingPublicShare,
  isAdminPermissions,
  isAllowedGuestApiPath,
  isAuthenticated,
  isGuestDashboardsAllowed,
  proxyWithTenantScope,
  resolveAllowedNamespaces,
  rewriteProxyTarget,
} = audit;

describe('nginx njs gateway enforcement (audit.js)', () => {
  it('ignores spoofed X-Forwarded-User when remote is not a trusted proxy', () => {
    const untrustedReq = {
      variables: { trusted_proxy: '0' },
      headersIn: {
        'X-Forwarded-User': 'admin',
        Cookie: '',
      },
    };
    expect(extractActor(untrustedReq)).toBe('anonymous');
    expect(isAuthenticated(untrustedReq)).toBe('0');

    const trustedReq = {
      variables: { trusted_proxy: '1' },
      headersIn: {
        'X-Forwarded-User': 'alice',
        Cookie: '',
      },
    };
    expect(extractActor(trustedReq)).toBe('alice');
    expect(isAuthenticated(trustedReq)).toBe('1');
  });

  it('detects site admin permissions from Perses permissions map', () => {
    expect(
      isAdminPermissions({
        '*': [{ scopes: ['GlobalVariable'], actions: ['create', 'read'] }],
      }),
    ).toBe(true);
    expect(
      isAdminPermissions({
        '*': [{ scopes: ['GlobalVariable'], actions: ['read'] }],
      }),
    ).toBe(false);
  });

  it('resolves allowed namespaces and falls back to sentinel for unassigned users', () => {
    const map = {
      enabled: true,
      data: {
        items: [
          {
            metadata: { name: 'ws-a', labels: { 'otterscale.io/bob': 'true' } },
            spec: { namespace: 'team-a', members: [{ name: 'alice', role: 'editor' }] },
          },
        ],
      },
    };
    expect(resolveAllowedNamespaces(map, 'alice', 'alice')).toEqual(['team-a']);
    expect(resolveAllowedNamespaces(map, 'bob', 'bob')).toEqual(['team-a']);
    expect(resolveAllowedNamespaces(map, 'eve', 'eve')).toEqual(['__no_workspace_assigned__']);

    const oidcMap = {
      enabled: true,
      data: {
        items: [
          {
            metadata: { name: 'ws-opkang', labels: { 'user.otterscale.io/c944c09a-uuid': 'true' } },
            spec: {
              namespace: 'ns-opkang',
              members: [{ name: 'opkang opkang', subject: 'c944c09a-uuid', role: 'admin' }],
            },
          },
        ],
      },
    };
    expect(resolveAllowedNamespaces(oidcMap, 'opkang', ['opkang'])).toEqual(['ns-opkang']);
    expect(resolveAllowedNamespaces(oidcMap, 'chloh', ['chloh', 'c944c09a-uuid'])).toEqual(['ns-opkang']);

    const namespaceListMap = {
      enabled: true,
      data: {
        kind: 'NamespaceList',
        items: [
          {
            metadata: {
              name: 'bq52f6',
              labels: { 'user.otterscale.io/alice': 'true' },
            },
          },
        ],
      },
    };
    expect(resolveAllowedNamespaces(namespaceListMap, 'alice', ['alice'])).toEqual(['bq52f6']);
  });

  it('rewrites VictoriaLogs, Prometheus, and Jaeger proxy requests server-side', () => {
    const vlPost = rewriteProxyTarget(
      '/proxy/globaldatasources/vl/select/logsql/query_range',
      'POST',
      'query=error&limit=50',
      ['team-a'],
    );
    expect(vlPost.bodyModified).toBe(true);
    expect(decodeURIComponent(vlPost.body)).toContain('kubernetes.pod_namespace:~"^(team-a)$"');
    expect(vlPost.uri).toBe('/proxy/globaldatasources/vl/select/logsql/query_range');

    const vlFieldNames = rewriteProxyTarget(
      '/proxy/globaldatasources/vl/select/logsql/field_names?start=2026-11-18T00:00:00Z&end=2026-11-18T01:00:00Z',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(decodeURIComponent(vlFieldNames.uri)).toContain('query=kubernetes.pod_namespace:~"^(team-a|team-b)$"');

    const vlFieldValues = rewriteProxyTarget(
      '/proxy/globaldatasources/vl/select/logsql/field_values?field=level',
      'GET',
      '',
      ['team-a'],
    );
    expect(decodeURIComponent(vlFieldValues.uri)).toContain('query=kubernetes.pod_namespace:~"^(team-a)$"');

    const vlFacets = rewriteProxyTarget(
      '/proxy/globaldatasources/vl/select/logsql/facets',
      'GET',
      '',
      ['team-a'],
    );
    expect(decodeURIComponent(vlFacets.uri)).toContain('query=kubernetes.pod_namespace:~"^(team-a)$"');

    const vlPostSubqueryBypass = rewriteProxyTarget(
      '/proxy/globaldatasources/vl/select/logsql/field_names',
      'POST',
      'subquery=foo',
      ['team-a'],
    );
    expect(vlPostSubqueryBypass.bodyModified).toBe(false);
    expect(decodeURIComponent(vlPostSubqueryBypass.uri)).toContain('query=kubernetes.pod_namespace:~"^(team-a)$"');

    const promLabels = rewriteProxyTarget(
      '/proxy/globaldatasources/vm/api/v1/label/pod/values',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(decodeURIComponent(promLabels.uri)).toContain('match[]={namespace=~"^(team-a|team-b)$"}');

    const jaeger = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/traces?service=api',
      'GET',
      '',
      ['team-a'],
    );
    expect(decodeURIComponent(jaeger.uri)).toContain('"k8s.namespace.name":"team-a"');

    const complexProm = rewriteProxyTarget(
      '/proxy/globaldatasources/vm/api/v1/query_range',
      'POST',
      'query=' + encodeURIComponent('100 - (avg by (node) (rate(node_cpu_seconds_total{mode="idle",namespace="j784rt"}[2m])) * 100)'),
      ['j784rt'],
    );
    expect(complexProm.bodyModified).toBe(true);
    const decodedProm = decodeURIComponent(complexProm.body);
    expect(decodedProm).toBe(
      'query=100 - (avg by (node) (rate(node_cpu_seconds_total{mode="idle",namespace="j784rt"}[2m])) * 100)',
    );
  });

  it('enforces guest role permissions, exact dashboard allowlist, and namespace scope on public share tokens', async () => {
    expect(isGuestDashboardsAllowed({ roles: { guest: [] } })).toBe(false);
    expect(isGuestDashboardsAllowed({ roles: { guest: ['dashboards'] } })).toBe(true);

    const share = {
      token: 'tok-abc123',
      project: 'observability',
      dashboard: 'logs-and-k8s-events',
      allowedNamespaces: ['team-a'],
      enabled: true,
    };

    expect(findMatchingPublicShare({ shares: [share] }, 'tok-abc123')).toEqual(share);
    expect(findMatchingPublicShare({ shares: [share] }, 'wrong-token')).toBeNull();

    // Allowed read paths for this exact share
    expect(isAllowedGuestApiPath('/api/v1/projects/observability/dashboards/logs-and-k8s-events', 'GET', share)).toBe(true);
    expect(isAllowedGuestApiPath('/api/v1/globaldatasources', 'GET', share)).toBe(true);
    expect(isAllowedGuestApiPath('/api/v1/projects/observability/datasources', 'GET', share)).toBe(true);
    // Blocked paths / mutations
    expect(isAllowedGuestApiPath('/api/v1/projects/observability/dashboards/other-dash', 'GET', share)).toBe(false);
    expect(isAllowedGuestApiPath('/api/v1/projects/observability/dashboards/logs-and-k8s-events', 'PUT', share)).toBe(false);
    expect(isAllowedGuestApiPath('/api/v1/globalvariables/perses_ui_public_shares', 'GET', share)).toBe(false);
    expect(isAllowedGuestApiPath('/api/v1/users', 'GET', share)).toBe(false);

    const makeGlobalVar = (obj: unknown) => ({
      status: 200,
      responseText: JSON.stringify({
        kind: 'GlobalVariable',
        spec: { kind: 'TextVariable', spec: { value: JSON.stringify(obj) } },
      }),
    });

    const makeReq = (opts: {
      uri: string;
      method?: string;
      token?: string;
      guestRoles?: string[];
      shares?: unknown[];
    }) => {
      let returnedStatus: number | null = null;
      let redirectedTo: string | null = null;
      const req = {
        method: opts.method ?? 'GET',
        variables: { trusted_proxy: '0', request_uri: opts.uri },
        headersIn: {
          Cookie: '',
          ...(opts.token ? { 'X-Perses-Share-Token': opts.token } : {}),
        },
        headersOut: {} as Record<string, string>,
        requestText: '',
        subrequest: async (path: string) => {
          if (path.includes('role_view_permissions_config')) {
            return makeGlobalVar({ roles: { guest: opts.guestRoles ?? [] } });
          }
          if (path.includes('perses_ui_public_shares')) {
            return makeGlobalVar({ shares: opts.shares ?? [share] });
          }
          return { status: 404, responseText: '' };
        },
        return: (status: number) => {
          returnedStatus = status;
        },
        internalRedirect: (target: string) => {
          redirectedTo = target;
        },
      };
      return {
        req,
        getStatus: () => returnedStatus,
        getRedirect: () => redirectedTo,
      };
    };

    // 1. No token -> 401
    const noTok = makeReq({ uri: '/api/v1/projects/observability/dashboards/logs-and-k8s-events' });
    await apiV1WithGuestShare(noTok.req);
    expect(noTok.getStatus()).toBe(401);

    // 2. Valid token, but guest role has dashboards disabled -> 403
    const disabledGuest = makeReq({
      uri: '/api/v1/projects/observability/dashboards/logs-and-k8s-events',
      token: 'tok-abc123',
      guestRoles: [],
    });
    await apiV1WithGuestShare(disabledGuest.req);
    expect(disabledGuest.getStatus()).toBe(403);

    // 3. Valid token + guest role enabled -> allowed dashboard redirects upstream
    const validDash = makeReq({
      uri: '/api/v1/projects/observability/dashboards/logs-and-k8s-events',
      token: 'tok-abc123',
      guestRoles: ['dashboards'],
    });
    await apiV1WithGuestShare(validDash.req);
    expect(validDash.getRedirect()).toBe('/_perses_upstream/api/v1/projects/observability/dashboards/logs-and-k8s-events');

    // 4. Proxy query with tenant-scoped token -> enforces team-a namespace
    const scopedProxy = makeReq({
      uri: '/proxy/globaldatasources/vm/api/v1/query?query=up',
      token: 'tok-abc123',
      guestRoles: ['dashboards'],
    });
    await proxyWithTenantScope(scopedProxy.req);
    expect(decodeURIComponent(scopedProxy.getRedirect() ?? '')).toContain('namespace="team-a"');

    // 5. Proxy query with admin wildcard token -> unscoped upstream redirect
    const wildcardProxy = makeReq({
      uri: '/proxy/globaldatasources/vm/api/v1/query?query=up',
      token: 'tok-admin',
      guestRoles: ['dashboards'],
      shares: [{ ...share, token: 'tok-admin', allowedNamespaces: ['*'] }],
    });
    await proxyWithTenantScope(wildcardProxy.req);
    expect(wildcardProxy.getRedirect()).toBe('/_perses_upstream/proxy/globaldatasources/vm/api/v1/query?query=up');
  });

  it('scopes Jaeger and Tempo trace endpoints for single and multi-workspace users without duplicate namespace tags', async () => {
    // 1. Jaeger v2 single-workspace overwrites disallowed/missing k8s.namespace.name
    const j2Single = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/traces?service=api&tags=' +
        encodeURIComponent(JSON.stringify({ 'http.method': 'GET', 'k8s.namespace.name': 'kube-system' })),
      'GET',
      '',
      ['team-a'],
    );
    const j2SingleParams = new URL(j2Single.uri, 'http://localhost').searchParams;
    expect(JSON.parse(j2SingleParams.get('tags') || '{}')).toEqual({
      'http.method': 'GET',
      'k8s.namespace.name': 'team-a',
    });

    // 2. Jaeger v2 multi-workspace preserves allowed client namespace and fails closed otherwise
    const j2MultiAllowed = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/traces?tags=' +
        encodeURIComponent(JSON.stringify({ 'k8s.namespace.name': 'team-b' })),
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(JSON.parse(new URL(j2MultiAllowed.uri, 'http://localhost').searchParams.get('tags') || '{}')).toEqual({
      'k8s.namespace.name': 'team-b',
    });

    const j2MultiMissing = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/traces?service=api',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(JSON.parse(new URL(j2MultiMissing.uri, 'http://localhost').searchParams.get('tags') || '{}')).toEqual({
      'k8s.namespace.name': 'team-a',
    });

    const j2MultiSpoofed = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/traces?tags=' +
        encodeURIComponent(JSON.stringify({ 'k8s.namespace.name': 'kube-system' })),
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(JSON.parse(new URL(j2MultiSpoofed.uri, 'http://localhost').searchParams.get('tags') || '{}')).toEqual({
      'k8s.namespace.name': 'team-a',
    });

    // 3. Jaeger v3 multi-workspace
    const j3MultiAllowed = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/v3/traces?query.attributes%5Bk8s.namespace.name%5D=team-b',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(j3MultiAllowed.uri, 'http://localhost').searchParams.get('query.attributes[k8s.namespace.name]')).toBe(
      'team-b',
    );

    const j3MultiMissing = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/v3/traces?query.service_name=api',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(j3MultiMissing.uri, 'http://localhost').searchParams.get('query.attributes[k8s.namespace.name]')).toBe(
      'team-a',
    );

    // 4. Jaeger /api/services and /api/v3/services single & multi-workspace
    const svcMultiAllowed = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/services?namespace=team-b',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(svcMultiAllowed.uri, 'http://localhost').searchParams.get('namespace')).toBe('team-b');

    const svcMultiMissing = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/v3/services',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(svcMultiMissing.uri, 'http://localhost').searchParams.get('namespace')).toBe('team-a');

    // 5. Tempo /api/search single-workspace: appends once and avoids duplicate k8s.namespace.name
    const tempoSingleNew = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?tags=' + encodeURIComponent('service.name="api"'),
      'GET',
      '',
      ['team-a'],
    );
    expect(new URL(tempoSingleNew.uri, 'http://localhost').searchParams.get('tags')).toBe(
      'service.name="api" k8s.namespace.name="team-a"',
    );

    const tempoSingleDedup = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?tags=' +
        encodeURIComponent('service.name="api" k8s.namespace.name="team-a"'),
      'GET',
      '',
      ['team-a'],
    );
    expect(new URL(tempoSingleDedup.uri, 'http://localhost').searchParams.get('tags')).toBe(
      'service.name="api" k8s.namespace.name="team-a"',
    );

    const tempoSingleOverwrite = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?tags=' +
        encodeURIComponent('service.name="api" k8s.namespace.name="kube-system"'),
      'GET',
      '',
      ['team-a'],
    );
    expect(new URL(tempoSingleOverwrite.uri, 'http://localhost').searchParams.get('tags')).toBe(
      'service.name="api" k8s.namespace.name="team-a"',
    );

    // 6. Tempo /api/search multi-workspace: preserves allowed subset in `tags` without duplication,
    //    or promotes unscoped `tags` to TraceQL `q` with regex matcher
    const tempoMultiSubset = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?tags=' +
        encodeURIComponent('service.name="api" k8s.namespace.name="team-b"'),
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    const tempoMultiSubsetUrl = new URL(tempoMultiSubset.uri, 'http://localhost');
    expect(tempoMultiSubsetUrl.searchParams.get('tags')).toBe('service.name="api" k8s.namespace.name="team-b"');
    expect(tempoMultiSubsetUrl.searchParams.has('q')).toBe(false);

    const tempoMultiPromote = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?tags=' + encodeURIComponent('service.name="api" error=true'),
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    const tempoMultiPromoteUrl = new URL(tempoMultiPromote.uri, 'http://localhost');
    expect(tempoMultiPromoteUrl.searchParams.has('tags')).toBe(false);
    expect(tempoMultiPromoteUrl.searchParams.get('q')).toBe(
      '{service.name="api" && error=true && k8s.namespace.name=~"^(team-a|team-b)$"}',
    );

    // 7. Tempo /api/search TraceQL `q`: regex injection + deduplication + OR-bypass defense
    const tempoQMulti = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?q=' + encodeURIComponent('{service.name="api"}'),
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(tempoQMulti.uri, 'http://localhost').searchParams.get('q')).toBe(
      '{service.name="api" && k8s.namespace.name=~"^(team-a|team-b)$"}',
    );

    const tempoQDedup = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?q=' +
        encodeURIComponent('{service.name="api" && k8s.namespace.name="team-b"}'),
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(tempoQDedup.uri, 'http://localhost').searchParams.get('q')).toBe(
      '{service.name="api" && k8s.namespace.name="team-b"}',
    );

    const tempoQOrBypass = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?q=' +
        encodeURIComponent('{k8s.namespace.name="team-a" || k8s.namespace.name="kube-system"}'),
      'GET',
      '',
      ['team-a'],
    );
    expect(new URL(tempoQOrBypass.uri, 'http://localhost').searchParams.get('q')).toBe(
      '{(k8s.namespace.name="team-a" || k8s.namespace.name="kube-system") && k8s.namespace.name="team-a"}',
    );

    const tempoQNegationBypass = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?q=' +
        encodeURIComponent('{ !( k8s.namespace.name="team-a" ) }'),
      'GET',
      '',
      ['team-a'],
    );
    expect(new URL(tempoQNegationBypass.uri, 'http://localhost').searchParams.get('q')).toBe(
      '{(!( k8s.namespace.name="team-a" )) && k8s.namespace.name="team-a"}',
    );

    const tempoQParenthesizedExact = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?q=' +
        encodeURIComponent('{(k8s.namespace.name=~"^(team-a|team-b)$") && status=error}'),
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(tempoQParenthesizedExact.uri, 'http://localhost').searchParams.get('q')).toBe(
      '{(k8s.namespace.name=~"^(team-a|team-b)$") && status=error}',
    );

    // Duplicate query-param array smuggling on Tempo tags, Jaeger v3, and /api/services
    const tempoSmuggledTags = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?tags=' +
        encodeURIComponent('k8s.namespace.name="team-a"') +
        '&tags=' +
        encodeURIComponent('k8s.namespace.name="kube-system"'),
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    const tempoSmuggledUrl = new URL(tempoSmuggledTags.uri, 'http://localhost');
    expect(tempoSmuggledUrl.searchParams.has('tags')).toBe(false);
    expect(tempoSmuggledUrl.searchParams.get('q')).toBe('{k8s.namespace.name=~"^(team-a|team-b)$"}');

    const svcSmuggledNs = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/services?namespace=team-a&namespace=kube-system',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(svcSmuggledNs.uri, 'http://localhost').searchParams.getAll('namespace')).toEqual(['team-a']);

    const j3SmuggledNs = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/v3/traces?query.attributes%5Bk8s.namespace.name%5D=team-b&query.attributes%5Bk8s.namespace.name%5D=kube-system',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(
      new URL(j3SmuggledNs.uri, 'http://localhost').searchParams.getAll('query.attributes[k8s.namespace.name]'),
    ).toEqual(['team-b']);

    // 8. Tempo /api/search/tag/service.name/values scoping
    const tempoTagVals = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search/tag/service.name/values',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(tempoTagVals.uri, 'http://localhost').searchParams.get('q')).toBe(
      '{k8s.namespace.name=~"^(team-a|team-b)$"}',
    );

    // 9. Unassigned user (no workspace) is blocked with 403 on trace-by-id & operations
    let blockedStatus: number | null = null;
    await proxyWithTenantScope({
      method: 'GET',
      variables: {
        trusted_proxy: '0',
        request_uri: '/proxy/globaldatasources/jaeger/api/traces/abc123',
      },
      headersIn: { Cookie: '', 'X-Perses-Share-Token': 'tok-empty' },
      headersOut: {},
      requestText: '',
      subrequest: async (path: string) => {
        if (path.includes('role_view_permissions_config')) {
          return {
            status: 200,
            responseText: JSON.stringify({
              kind: 'GlobalVariable',
              spec: { kind: 'TextVariable', spec: { value: JSON.stringify({ roles: { guest: ['dashboards'] } }) } },
            }),
          };
        }
        return {
          status: 200,
          responseText: JSON.stringify({
            kind: 'GlobalVariable',
            spec: {
              kind: 'TextVariable',
              spec: {
                value: JSON.stringify({
                  shares: [{ token: 'tok-empty', project: 'p', dashboard: 'd', allowedNamespaces: [], enabled: true }],
                }),
              },
            },
          }),
        };
      },
      return: (status: number) => {
        blockedStatus = status;
      },
      internalRedirect: () => {},
    });
    expect(blockedStatus).toBe(403);
  });
});
