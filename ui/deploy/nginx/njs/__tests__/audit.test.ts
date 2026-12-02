import fs from 'fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import audit from '../audit.js';

const {
  apiV1WithGuestShare,
  extractActor,
  hasBalancedTraceQLSyntax,
  isAdminPermissions,
  isAllowedTenantProxyPath,
  isAuthenticated,
  proxyWithTenantScope,
  resolveAllowedNamespaces,
  rewriteProxyTarget,
} = audit;

function makeJwtCookie(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `jwtPayload=${header}.${payload}`;
}

function makeWorkspaceMap(items: unknown[] = []) {
  return JSON.stringify({
    enabled: true,
    data: {
      items:
        items.length > 0
          ? items
          : [
              {
                metadata: { name: 'ws-a', labels: { 'user.otterscale.io/alice': 'true' } },
                spec: { namespace: 'team-a', members: [{ name: 'alice', role: 'editor' }] },
              },
              {
                metadata: { name: 'ws-b', labels: { 'user.otterscale.io/alice': 'true' } },
                spec: { namespace: 'team-b', members: [{ name: 'alice', role: 'editor' }] },
              },
            ],
    },
  });
}

function makeAuthedReq(opts: {
  uri: string;
  method?: string;
  body?: string;
  headers?: Record<string, string>;
  actor?: string;
  permsStatus?: number;
  permsBody?: unknown;
  permsThrows?: boolean;
}) {
  let returnedStatus: number | null = null;
  let returnedBody: unknown = null;
  let redirectedTo: string | null = null;
  const subrequests: Array<{ path: string; method?: string; body?: string }> = [];
  const actor = opts.actor ?? 'alice';

  const req = {
    method: opts.method ?? 'GET',
    variables: { trusted_proxy: '0', request_uri: opts.uri },
    headersIn: {
      Cookie: makeJwtCookie({ usr: actor, sub: actor }),
      ...(opts.headers ?? {}),
    },
    headersOut: {} as Record<string, string>,
    requestText: opts.body ?? '',
    subrequest: async (path: string, subOpts?: { method?: string; body?: string }) => {
      subrequests.push({ path, method: subOpts?.method, body: subOpts?.body });
      if (path.includes('/permissions')) {
        if (opts.permsThrows) {
          throw new Error('upstream network failure');
        }
        return {
          status: opts.permsStatus ?? 200,
          responseText:
            typeof opts.permsBody === 'string'
              ? opts.permsBody
              : JSON.stringify(opts.permsBody ?? { '*': [{ scopes: ['Dashboard'], actions: ['read'] }] }),
        };
      }
      if (path.includes('/api/v1/users/')) {
        return { status: 200, responseText: JSON.stringify({ spec: {} }) };
      }
      return {
        status: 200,
        headersOut: { 'Content-Type': 'application/json' },
        responseBuffer: Buffer.from('ok'),
      };
    },
    return: (status: number, body?: unknown) => {
      returnedStatus = status;
      returnedBody = body;
    },
    internalRedirect: (target: string) => {
      redirectedTo = target;
    },
  };

  return {
    req,
    subrequests,
    getStatus: () => returnedStatus,
    getBody: () => returnedBody,
    getRedirect: () => redirectedTo,
  };
}

describe('nginx njs gateway enforcement (audit.js)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.WORKSPACE_ISOLATION_ENABLED;
  });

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

  it('requires true cluster-admin wildcard permissions (* / *) and rejects GlobalVariable writers', () => {
    expect(
      isAdminPermissions({
        '*': [{ scopes: ['*'], actions: ['*'] }],
      }),
    ).toBe(true);

    expect(
      isAdminPermissions({
        '*': [{ scopes: ['GlobalVariable'], actions: ['create', 'update', 'read'] }],
      }),
    ).toBe(false);

    expect(
      isAdminPermissions({
        '*': [{ scopes: ['*'], actions: ['read'] }],
      }),
    ).toBe(false);

    expect(
      isAdminPermissions({
        observability: [{ scopes: ['*'], actions: ['*'] }],
      }),
    ).toBe(false);
  });

  it('rejects ALL unauthenticated /api/v1/* and /proxy/* requests even with X-Perses-Share-Token', async () => {
    const makeUnauthed = (uri: string, token?: string) => {
      let returnedStatus: number | null = null;
      let redirectedTo: string | null = null;
      const req = {
        method: 'GET',
        variables: { trusted_proxy: '0', request_uri: uri },
        headersIn: {
          Cookie: '',
          ...(token ? { 'X-Perses-Share-Token': token } : {}),
        },
        headersOut: {},
        requestText: '',
        subrequest: async () => ({ status: 200, responseText: '{}' }),
        return: (status: number) => {
          returnedStatus = status;
        },
        internalRedirect: (target: string) => {
          redirectedTo = target;
        },
      };
      return { req, getStatus: () => returnedStatus, getRedirect: () => redirectedTo };
    };

    const apiNoTok = makeUnauthed('/api/v1/projects/observability/dashboards/logs-and-k8s-events');
    await apiV1WithGuestShare(apiNoTok.req);
    expect(apiNoTok.getStatus()).toBe(401);
    expect(apiNoTok.getRedirect()).toBeNull();

    const apiWithTok = makeUnauthed('/api/v1/projects/observability/dashboards/logs-and-k8s-events', 'tok-admin');
    await apiV1WithGuestShare(apiWithTok.req);
    expect(apiWithTok.getStatus()).toBe(401);
    expect(apiWithTok.getRedirect()).toBeNull();

    const proxyWithTok = makeUnauthed('/proxy/globaldatasources/vm/api/v1/query?query=up', 'tok-admin');
    await proxyWithTenantScope(proxyWithTok.req);
    expect(proxyWithTok.getStatus()).toBe(401);
    expect(proxyWithTok.getRedirect()).toBeNull();
  });

  it('fails closed on non-2xx permissions checks (403 on 401/403, 503 on 404/5xx/network error/bad JSON)', async () => {
    vi.spyOn(fs, 'readFileSync').mockReturnValue(makeWorkspaceMap());

    const res401 = makeAuthedReq({ uri: '/proxy/globaldatasources/vm/api/v1/query?query=up', permsStatus: 401 });
    await proxyWithTenantScope(res401.req);
    expect(res401.getStatus()).toBe(403);

    const res403 = makeAuthedReq({ uri: '/proxy/globaldatasources/vm/api/v1/query?query=up', permsStatus: 403 });
    await proxyWithTenantScope(res403.req);
    expect(res403.getStatus()).toBe(403);

    const res404 = makeAuthedReq({ uri: '/proxy/globaldatasources/vm/api/v1/query?query=up', permsStatus: 404 });
    await proxyWithTenantScope(res404.req);
    expect(res404.getStatus()).toBe(503);

    const res500 = makeAuthedReq({ uri: '/proxy/globaldatasources/vm/api/v1/query?query=up', permsStatus: 500 });
    await proxyWithTenantScope(res500.req);
    expect(res500.getStatus()).toBe(503);

    const resThrows = makeAuthedReq({ uri: '/proxy/globaldatasources/vm/api/v1/query?query=up', permsThrows: true });
    await proxyWithTenantScope(resThrows.req);
    expect(resThrows.getStatus()).toBe(503);

    const resBadJson = makeAuthedReq({
      uri: '/proxy/globaldatasources/vm/api/v1/query?query=up',
      permsStatus: 200,
      permsBody: 'not-json{',
    });
    await proxyWithTenantScope(resBadJson.req);
    expect(resBadJson.getStatus()).toBe(503);
  });

  it('fails closed (503) when WORKSPACE_ISOLATION_ENABLED=true and workspace-map.json is missing or unreadable', async () => {
    process.env.WORKSPACE_ISOLATION_ENABLED = 'true';
    vi.spyOn(fs, 'readFileSync').mockImplementation(() => {
      throw new Error('ENOENT');
    });

    const missingMapReq = makeAuthedReq({ uri: '/proxy/globaldatasources/vm/api/v1/query?query=up' });
    await proxyWithTenantScope(missingMapReq.req);
    expect(missingMapReq.getStatus()).toBe(503);
    expect(missingMapReq.getRedirect()).toBeNull();

    vi.spyOn(fs, 'readFileSync').mockReturnValue('{"enabled":false,"data":{"items":[]}}');
    const disabledMapReq = makeAuthedReq({ uri: '/proxy/globaldatasources/vm/api/v1/query?query=up' });
    await proxyWithTenantScope(disabledMapReq.req);
    expect(disabledMapReq.getStatus()).toBe(503);
    expect(disabledMapReq.getRedirect()).toBeNull();
  });

  it('enforces default-deny endpoint allowlist on /proxy/* for namespace-scoped tenants', async () => {
    vi.spyOn(fs, 'readFileSync').mockReturnValue(makeWorkspaceMap());

    // Allowed endpoints
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vm/api/v1/query')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vm/api/v1/query_range')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vm/api/v1/series')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vm/api/v1/labels')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vm/api/v1/label/pod/values')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vm/api/v1/metadata')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vm/api/v1/rules')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vm/api/v1/alerts')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vl/select/logsql/query')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vl/select/logsql/hits')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vl/select/logsql/stats_query')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vl/select/logsql/stats_query_range')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vl/select/logsql/field_names')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vl/select/logsql/field_values')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vl/select/logsql/streams')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vl/select/logsql/stream_ids')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/globaldatasources/vl/select/logsql/tail')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/projects/obs/datasources/vt/api/services')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/projects/obs/datasources/vt/api/services/api/operations')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/projects/obs/datasources/vt/api/traces')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/projects/obs/datasources/vt/api/v3/traces')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/projects/obs/datasources/tempo/api/search')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/projects/obs/datasources/tempo/api/search/tag/service.name/values')).toBe(true);
    expect(isAllowedTenantProxyPath('/proxy/projects/obs/datasources/tempo/api/v2/search/tag/service.name/values')).toBe(true);

    // Blocked endpoints (admin/debug/vmui/IDOR trace-by-id/traversal)
    const blockedPaths = [
      '/proxy/globaldatasources/vl/select/vmui/',
      '/proxy/globaldatasources/vl/select/logsql/facets',
      '/proxy/globaldatasources/vm/api/v1/admin/tsdb/delete_series',
      '/proxy/globaldatasources/vm/flags',
      '/proxy/globaldatasources/vm/metrics',
      '/proxy/globaldatasources/jaeger/api/traces/other-tenant-trace-id',
      '/proxy/globaldatasources/jaeger/api/v3/traces/other-tenant-trace-id',
      '/proxy/globaldatasources/vm/api/v1/query/../../flags',
      '/proxy/globaldatasources/vm/%2e%2e/flags',
    ];
    for (const badPath of blockedPaths) {
      expect(isAllowedTenantProxyPath(badPath)).toBe(false);
      const r = makeAuthedReq({ uri: badPath });
      await proxyWithTenantScope(r.req);
      expect(r.getStatus()).toBe(403);
      expect(r.getRedirect()).toBeNull();
    }

    // Disallowed HTTP method (DELETE) -> 403
    const delReq = makeAuthedReq({
      uri: '/proxy/globaldatasources/vm/api/v1/query?query=up',
      method: 'DELETE',
    });
    await proxyWithTenantScope(delReq.req);
    expect(delReq.getStatus()).toBe(403);
  });

  it('strips client extra_filters/extra_label and defends against VictoriaLogs, PromQL, and TraceQL bypasses', async () => {
    vi.spyOn(fs, 'readFileSync').mockReturnValue(makeWorkspaceMap());

    // 1. VictoriaLogs: strips client extra_filters & extra_stream_filters from URL + POST body,
    //    sets native extra_filters across all 4 namespace fields (covering union/join subqueries)
    const vlUnion = rewriteProxyTarget(
      '/proxy/globaldatasources/vl/select/logsql/query?extra_filters=' +
        encodeURIComponent('namespace:*') +
        '&extra_stream_filters=' +
        encodeURIComponent('{namespace=~".*"}'),
      'POST',
      'query=' +
        encodeURIComponent('* | union (* | fields _msg)') +
        '&extra_filters=' +
        encodeURIComponent('kubernetes.pod_namespace:*') +
        '&extra_label=' +
        encodeURIComponent('namespace=kube-system'),
      ['team-a'],
    );
    expect(vlUnion.bodyModified).toBe(true);
    const vlUrl = new URL(vlUnion.uri, 'http://localhost');
    const vlExtraFilters = vlUrl.searchParams.get('extra_filters') || '';
    expect(vlExtraFilters).toContain('kubernetes.pod_namespace:~"^(team-a)$"');
    expect(vlExtraFilters).toContain('kubernetes.namespace_name:~"^(team-a)$"');
    expect(vlExtraFilters).toContain('namespace:~"^(team-a)$"');
    expect(vlExtraFilters).toContain('objectRef.namespace:~"^(team-a)$"');
    expect(vlUrl.searchParams.has('extra_stream_filters')).toBe(false);
    expect(vlUrl.searchParams.has('extra_label')).toBe(false);
    const vlBodyParams = new URLSearchParams(vlUnion.body);
    expect(vlBodyParams.has('extra_filters')).toBe(false);
    expect(vlBodyParams.has('extra_label')).toBe(false);
    expect(vlBodyParams.get('query')).toContain('| union (* | fields _msg)');

    // 2. Metrics: strips client extra_filters[]/extra_label from URL + POST body, sets server extra_filters[]
    const vmStrip = rewriteProxyTarget(
      '/proxy/globaldatasources/vm/api/v1/query?extra_filters%5B%5D=' +
        encodeURIComponent('{namespace=~".*"}') +
        '&extra_label=' +
        encodeURIComponent('namespace=kube-system') +
        '&query=up',
      'POST',
      'query=up&extra_filters[]=' + encodeURIComponent('{namespace!=""}') + '&extra_label=namespace=kube-system',
      ['team-a', 'team-b'],
    );
    expect(vmStrip.bodyModified).toBe(true);
    const vmUrl = new URL(vmStrip.uri, 'http://localhost');
    expect(vmUrl.searchParams.getAll('extra_filters[]')).toEqual(['{namespace=~"^(team-a|team-b)$"}']);
    expect(vmUrl.searchParams.has('extra_label')).toBe(false);
    const vmBody = new URLSearchParams(vmStrip.body);
    expect(vmBody.has('extra_filters[]')).toBe(false);
    expect(vmBody.has('extra_label')).toBe(false);
    expect(vmBody.get('query')).toBe('up{namespace=~"^(team-a|team-b)$"}');

    // 3. PromQL group_left (up) bypass defense vs real group_left(label) rhs
    const groupLeftRhsBypass = rewriteProxyTarget(
      '/proxy/globaldatasources/vm/api/v1/query?query=' + encodeURIComponent('vector(1) + on() group_left (up)'),
      'GET',
      '',
      ['team-a'],
    );
    expect(new URL(groupLeftRhsBypass.uri, 'http://localhost').searchParams.get('query')).toBe(
      'vector(1) + on() group_left (up{namespace="team-a"})',
    );

    const groupLeftParenBypass = rewriteProxyTarget(
      '/proxy/globaldatasources/vm/api/v1/query?query=' + encodeURIComponent('(vector(1) + on() group_left (up))'),
      'GET',
      '',
      ['team-a'],
    );
    expect(new URL(groupLeftParenBypass.uri, 'http://localhost').searchParams.get('query')).toBe(
      '(vector(1) + on() group_left (up{namespace="team-a"}))',
    );

    const validGroupLeft = rewriteProxyTarget(
      '/proxy/globaldatasources/vm/api/v1/query?query=' +
        encodeURIComponent('kube_pod_status_phase * on(pod) group_left(node) kube_pod_info'),
      'GET',
      '',
      ['team-a'],
    );
    expect(new URL(validGroupLeft.uri, 'http://localhost').searchParams.get('query')).toBe(
      'kube_pod_status_phase{namespace="team-a"} * on(pod) group_left(node) kube_pod_info{namespace="team-a"}',
    );

    // 4. POST match[] unencoded smuggling on /api/v1/series & /api/v1/labels
    const postSeriesUnencoded = rewriteProxyTarget(
      '/proxy/globaldatasources/vm/api/v1/series',
      'POST',
      'match[]={__name__=~".*"}',
      ['team-a'],
    );
    expect(postSeriesUnencoded.bodyModified).toBe(true);
    expect(new URLSearchParams(postSeriesUnencoded.body).getAll('match[]')).toEqual([
      '{__name__=~".*",namespace="team-a"}',
    ]);

    const postSeriesEncodedPlus = rewriteProxyTarget(
      '/proxy/globaldatasources/vm/api/v1/series',
      'POST',
      'match[]=' + encodeURIComponent('{__name__=~".+"}'),
      ['team-a'],
    );
    expect(postSeriesEncodedPlus.bodyModified).toBe(true);
    expect(new URLSearchParams(postSeriesEncodedPlus.body).getAll('match[]')).toEqual([
      '{__name__=~".+",namespace="team-a"}',
    ]);

    const postLabelsUnencoded = rewriteProxyTarget(
      '/proxy/globaldatasources/vm/api/v1/labels',
      'POST',
      'match[]=up',
      ['team-a'],
    );
    expect(postLabelsUnencoded.bodyModified).toBe(true);
    expect(new URLSearchParams(postLabelsUnencoded.body).getAll('match[]')).toEqual(['up{namespace="team-a"}']);

    // 5. TraceQL unbalanced parenthesis breakout -> 403
    expect(hasBalancedTraceQLSyntax('{true) || (true}')).toBe(false);
    expect(hasBalancedTraceQLSyntax('{service.name="api" && (status=error}')).toBe(false);
    expect(hasBalancedTraceQLSyntax('{(k8s.namespace.name="team-a")}')).toBe(true);

    const unbalancedTrace = makeAuthedReq({
      uri: '/proxy/globaldatasources/tempo/api/search?q=' + encodeURIComponent('{true) || (true}'),
    });
    await proxyWithTenantScope(unbalancedTrace.req);
    expect(unbalancedTrace.getStatus()).toBe(403);

    // 6. TraceQL multi-block rewriting across |, ||, &&, >>
    const tracePipeAndOr = rewriteProxyTarget(
      '/proxy/globaldatasources/tempo/api/search?q=' +
        encodeURIComponent('{k8s.namespace.name="team-a"} | count() > 0 || {k8s.namespace.name="kube-system"} >> {status=error}'),
      'GET',
      '',
      ['team-a'],
    );
    expect(new URL(tracePipeAndOr.uri, 'http://localhost').searchParams.get('q')).toBe(
      '{k8s.namespace.name="team-a"} | count() > 0 || {k8s.namespace.name="kube-system" && k8s.namespace.name="team-a"} >> {status=error && k8s.namespace.name="team-a"}',
    );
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
  });

  it('scopes Jaeger and Tempo trace endpoints for single and multi-workspace users', () => {
    const j2Single = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/traces?service=api&tags=' +
        encodeURIComponent(JSON.stringify({ 'http.method': 'GET', 'k8s.namespace.name': 'kube-system' })),
      'GET',
      '',
      ['team-a'],
    );
    expect(JSON.parse(new URL(j2Single.uri, 'http://localhost').searchParams.get('tags') || '{}')).toEqual({
      'http.method': 'GET',
      'k8s.namespace.name': 'team-a',
    });

    const j3MultiMissing = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/v3/traces?query.service_name=api',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(j3MultiMissing.uri, 'http://localhost').searchParams.get('query.attributes[k8s.namespace.name]')).toBe(
      'team-a',
    );

    const svcMultiMissing = rewriteProxyTarget(
      '/proxy/globaldatasources/jaeger/api/services',
      'GET',
      '',
      ['team-a', 'team-b'],
    );
    expect(new URL(svcMultiMissing.uri, 'http://localhost').searchParams.get('namespace')).toBe('team-a');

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
  });
});
