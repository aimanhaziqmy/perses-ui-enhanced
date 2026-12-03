import { beforeEach, describe, expect, it, vi } from 'vitest';

const { persesFetchFnMock } = vi.hoisted(() => ({
  persesFetchFnMock: vi.fn(),
}));

vi.mock('@/lib/api/http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../http')>();
  return {
    ...actual,
    persesFetchFn: persesFetchFnMock,
  };
});

import { extractInstanceHost, fetchLiveClusterHosts, resolveSampleNode } from '../metrics';

describe('extractInstanceHost', () => {
  it('extracts host from IPv4, hostname, bracketed IPv6, and bare IPv6', () => {
    expect(extractInstanceHost('10.0.0.11:9100')).toBe('10.0.0.11');
    expect(extractInstanceHost('worker-01:9100')).toBe('worker-01');
    expect(extractInstanceHost('[fd00::1]:9100')).toBe('fd00::1');
    expect(extractInstanceHost('fd00::1')).toBe('fd00::1');
    expect(extractInstanceHost('')).toBe('');
    expect(extractInstanceHost(undefined)).toBe('');
  });
});

describe('resolveSampleNode', () => {
  it('prefers direct node/nodename/Hostname labels over IP lookup maps', () => {
    const maps = {
      ipToNode: new Map([['10.0.0.11', 'from-ip']]),
      instanceToNode: new Map([['10.0.0.11', 'from-instance']]),
      podIpToNode: new Map([['10.0.0.11', 'from-pod']]),
    };

    expect(resolveSampleNode({ node: 'n1', nodename: 'n2', Hostname: 'n3', instance: '10.0.0.11:9100' }, maps)).toBe(
      'n1',
    );
    expect(resolveSampleNode({ nodename: 'n2', Hostname: 'n3', instance: '10.0.0.11:9100' }, maps)).toBe('n2');
    expect(resolveSampleNode({ Hostname: 'n3', instance: '10.0.0.11:9100' }, maps)).toBe('n3');
  });

  it('falls through ipToNode -> instanceToNode -> podIpToNode -> raw IP', () => {
    expect(
      resolveSampleNode(
        { instance: '10.0.0.11:9100' },
        {
          ipToNode: new Map([['10.0.0.11', 'node-a']]),
          instanceToNode: new Map([['10.0.0.11', 'node-b']]),
          podIpToNode: new Map([['10.0.0.11', 'node-c']]),
        },
      ),
    ).toBe('node-a');

    expect(
      resolveSampleNode(
        { instance: '10.0.0.11:9100' },
        {
          ipToNode: new Map(),
          instanceToNode: new Map([['10.0.0.11', 'node-b']]),
          podIpToNode: new Map([['10.0.0.11', 'node-c']]),
        },
      ),
    ).toBe('node-b');

    expect(
      resolveSampleNode(
        { instance: '10.244.1.25:9400' },
        {
          ipToNode: new Map(),
          instanceToNode: new Map(),
          podIpToNode: new Map([['10.244.1.25', 'node-c']]),
        },
      ),
    ).toBe('node-c');

    expect(resolveSampleNode({ instance: '10.0.0.99:9100' }, {})).toBe('10.0.0.99');
    expect(resolveSampleNode({})).toBe('');
  });
});

describe('fetchLiveClusterHosts', () => {
  beforeEach(() => {
    persesFetchFnMock.mockReset();
  });

  it('issues 7 batched/filtered PromQL queries and merges kube-prometheus-stack labels into 1 row per node', async () => {
    const queriedUrls: string[] = [];

    persesFetchFnMock.mockImplementation(async (url: string) => {
      queriedUrls.push(url);
      const q = new URL(url, 'http://localhost').searchParams.get('query') ?? '';

      const jsonResp = (payload: unknown) =>
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });

      if (q.includes('kube_node_info|kube_node_role|kube_pod_info')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [
              {
                metric: {
                  __name__: 'kube_node_info',
                  node: 'worker-01',
                  internal_ip: '10.0.0.11',
                  os_image: 'Ubuntu 24.04',
                  kubelet_version: 'v1.31.0',
                  container_runtime_version: 'containerd://1.7',
                },
                value: [1, '1'],
              },
              {
                metric: {
                  __name__: 'kube_node_role',
                  node: 'worker-01',
                  role: 'gpu-worker',
                },
                value: [1, '1'],
              },
              {
                metric: {
                  __name__: 'kube_pod_info',
                  node: 'worker-01',
                  pod: 'nvidia-dcgm-exporter-abc12',
                  pod_ip: '10.244.1.25',
                },
                value: [1, '1'],
              },
            ],
          },
        });
      }

      if (q.includes('node_uname_info|node_memory_MemTotal_bytes|DCGM_FI_DEV_GPU_UTIL|DCGM_FI_DEV_GPU_TEMP')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [
              {
                metric: {
                  __name__: 'node_uname_info',
                  instance: '10.0.0.11:9100',
                  nodename: 'worker-01',
                },
                value: [1, '1'],
              },
              {
                metric: {
                  __name__: 'node_memory_MemTotal_bytes',
                  instance: '10.0.0.11:9100',
                },
                value: [1, String(64 * 1024 * 1024 * 1024)],
              },
              {
                metric: {
                  __name__: 'DCGM_FI_DEV_GPU_UTIL',
                  instance: '10.244.1.25:9400',
                  gpu: '0',
                  modelName: 'NVIDIA A100',
                },
                value: [1, '82'],
              },
              {
                metric: {
                  __name__: 'DCGM_FI_DEV_GPU_TEMP',
                  instance: '10.244.1.25:9400',
                  gpu: '0',
                },
                value: [1, '67'],
              },
            ],
          },
        });
      }

      if (q.includes('count by')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { instance: '10.0.0.11:9100' }, value: [1, '16'] }],
          },
        });
      }

      if (q.includes('node_cpu_seconds_total')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { instance: '10.0.0.11:9100' }, value: [1, '37.5'] }],
          },
        });
      }

      if (q.includes('node_memory_MemAvailable_bytes')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { instance: '10.0.0.11:9100' }, value: [1, '50'] }],
          },
        });
      }

      if (q.includes('node_boot_time_seconds')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { instance: '10.0.0.11:9100' }, value: [1, '86400'] }],
          },
        });
      }

      if (q.includes('up{job=~".*(node|host|unix).*"}')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { instance: '10.0.0.11:9100', job: 'node-exporter' }, value: [1, '1'] }],
          },
        });
      }

      return jsonResp({ status: 'success', data: { resultType: 'vector', result: [] } });
    });

    const hosts = await fetchLiveClusterHosts('vm-global');

    // Batched & filtered down from 11 queries to 7
    expect(queriedUrls).toHaveLength(7);
    expect(hosts).toHaveLength(1);

    const worker = hosts[0];
    expect(worker).toMatchObject({
      hostname: 'worker-01',
      ip: '10.0.0.11',
      roles: ['gpu-worker'],
      online: true,
      cores: 16,
      cpuPct: 37.5,
      memoryPct: 50,
      memoryTotalBytes: 64 * 1024 * 1024 * 1024,
      uptimeSeconds: 86400,
      gpus: [{ model: 'NVIDIA A100', utilizationPct: 82, temperatureC: 67 }],
    });
  });

  it('merges multi-node cluster signals without duplicate IP or pod-IP rows', async () => {
    persesFetchFnMock.mockImplementation(async (url: string) => {
      const q = new URL(url, 'http://localhost').searchParams.get('query') ?? '';
      const jsonResp = (result: unknown[]) =>
        new Response(JSON.stringify({ status: 'success', data: { resultType: 'vector', result } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });

      if (q.includes('kube_node_info|kube_node_role|kube_pod_info')) {
        return jsonResp([
          { metric: { __name__: 'kube_node_info', node: 'cp-01', internal_ip: '10.0.0.10' }, value: [1, '1'] },
          { metric: { __name__: 'kube_node_info', node: 'worker-01', internal_ip: '10.0.0.11' }, value: [1, '1'] },
          { metric: { __name__: 'kube_node_info', node: 'worker-02', internal_ip: '10.0.0.12' }, value: [1, '1'] },
          { metric: { __name__: 'kube_node_role', node: 'cp-01', role: 'control-plane' }, value: [1, '1'] },
          {
            metric: { __name__: 'kube_pod_info', node: 'worker-01', pod: 'dcgm-w1', pod_ip: '10.244.1.10' },
            value: [1, '1'],
          },
          {
            metric: { __name__: 'kube_pod_info', node: 'worker-02', pod: 'dcgm-w2', pod_ip: '10.244.2.10' },
            value: [1, '1'],
          },
        ]);
      }

      if (q.includes('node_uname_info')) {
        return jsonResp([
          { metric: { __name__: 'node_uname_info', instance: '10.0.0.10:9100', nodename: 'cp-01' }, value: [1, '1'] },
          {
            metric: { __name__: 'node_uname_info', instance: '10.0.0.11:9100', nodename: 'worker-01' },
            value: [1, '1'],
          },
          {
            metric: { __name__: 'node_uname_info', instance: '10.0.0.12:9100', nodename: 'worker-02' },
            value: [1, '1'],
          },
          {
            metric: { __name__: 'DCGM_FI_DEV_GPU_UTIL', instance: '10.244.1.10:9400', gpu: '0', modelName: 'H100' },
            value: [1, '55'],
          },
          {
            metric: { __name__: 'DCGM_FI_DEV_GPU_TEMP', instance: '10.244.1.10:9400', gpu: '0' },
            value: [1, '60'],
          },
          {
            metric: { __name__: 'DCGM_FI_DEV_GPU_UTIL', instance: '10.244.2.10:9400', gpu: '0', modelName: 'H100' },
            value: [1, '70'],
          },
        ]);
      }

      if (q.includes('count by')) {
        return jsonResp([
          { metric: { instance: '10.0.0.10:9100' }, value: [1, '8'] },
          { metric: { instance: '10.0.0.11:9100' }, value: [1, '32'] },
          { metric: { instance: '10.0.0.12:9100' }, value: [1, '32'] },
        ]);
      }

      if (q.includes('up{job=~".*(node|host|unix).*"}')) {
        return jsonResp([
          { metric: { instance: '10.0.0.10:9100', job: 'node-exporter' }, value: [1, '1'] },
          { metric: { instance: '10.0.0.11:9100', job: 'node-exporter' }, value: [1, '1'] },
          { metric: { instance: '10.0.0.12:9100', job: 'node-exporter' }, value: [1, '0'] },
        ]);
      }

      return jsonResp([]);
    });

    const hosts = await fetchLiveClusterHosts('prometheus-test');
    expect(hosts).toHaveLength(3);
    expect(hosts.map((h) => h.hostname)).toEqual(['cp-01', 'worker-01', 'worker-02']);
    expect(hosts[0]).toMatchObject({ hostname: 'cp-01', ip: '10.0.0.10', cores: 8, online: true, gpus: [] });
    expect(hosts[1]).toMatchObject({
      hostname: 'worker-01',
      ip: '10.0.0.11',
      cores: 32,
      online: true,
      gpus: [{ model: 'H100', utilizationPct: 55, temperatureC: 60 }],
    });
    expect(hosts[2]).toMatchObject({
      hostname: 'worker-02',
      ip: '10.0.0.12',
      cores: 32,
      online: false,
      gpus: [{ model: 'H100', utilizationPct: 70, temperatureC: null }],
    });
  });

  it('falls back to instanceToNode from node_uname_info when kube_node_info is absent', async () => {
    persesFetchFnMock.mockImplementation(async (url: string) => {
      const q = new URL(url, 'http://localhost').searchParams.get('query') ?? '';
      const jsonResp = (result: unknown[]) =>
        new Response(JSON.stringify({ status: 'success', data: { resultType: 'vector', result } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });

      if (q.includes('node_uname_info')) {
        return jsonResp([
          {
            metric: { __name__: 'node_uname_info', instance: '192.168.1.50:9100', nodename: 'baremetal-01' },
            value: [1, '1'],
          },
        ]);
      }
      if (q.includes('count by')) {
        return jsonResp([{ metric: { instance: '192.168.1.50:9100' }, value: [1, '24'] }]);
      }
      if (q.includes('up{job=~".*(node|host|unix).*"}')) {
        return jsonResp([{ metric: { instance: '192.168.1.50:9100', job: 'node-exporter' }, value: [1, '1'] }]);
      }
      return jsonResp([]);
    });

    const hosts = await fetchLiveClusterHosts('baremetal-prom');
    expect(hosts).toHaveLength(1);
    expect(hosts[0]).toMatchObject({ hostname: 'baremetal-01', cores: 24, online: true });
  });

  it('merges node_uname_info into kube_node_info node name when nodename differs from k8s node name', async () => {
    persesFetchFnMock.mockImplementation(async (url: string) => {
      const q = new URL(url, 'http://localhost').searchParams.get('query') ?? '';
      const jsonResp = (result: unknown[]) =>
        new Response(JSON.stringify({ status: 'success', data: { resultType: 'vector', result } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });

      if (q.includes('kube_node_info|kube_node_role|kube_pod_info')) {
        return jsonResp([
          {
            metric: { __name__: 'kube_node_info', node: 'k8s-worker-01', internal_ip: 'fd00::11' },
            value: [1, '1'],
          },
        ]);
      }
      if (q.includes('node_uname_info')) {
        return jsonResp([
          {
            metric: {
              __name__: 'node_uname_info',
              instance: '[fd00::11]:9100',
              nodename: 'worker01.corp.local',
              machine: 'x86_64',
            },
            value: [1, '1'],
          },
        ]);
      }
      if (q.includes('count by')) {
        return jsonResp([{ metric: { instance: '[fd00::11]:9100' }, value: [1, '16'] }]);
      }
      return jsonResp([]);
    });

    const hosts = await fetchLiveClusterHosts('ipv6-prom');
    expect(hosts).toHaveLength(1);
    expect(hosts[0]).toMatchObject({
      hostname: 'k8s-worker-01',
      ip: 'fd00::11',
      arch: 'x86_64',
      cores: 16,
    });
  });
});
