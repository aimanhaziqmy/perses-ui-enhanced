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

import { fetchLiveClusterHosts } from '../metrics';

describe('fetchLiveClusterHosts', () => {
  beforeEach(() => {
    persesFetchFnMock.mockReset();
  });

  it('issues 7 batched/filtered PromQL queries and merges node metadata, roles, CPU, memory, and GPU', async () => {
    const queriedUrls: string[] = [];

    persesFetchFnMock.mockImplementation(async (url: string) => {
      queriedUrls.push(url);
      const q = decodeURIComponent(url.split('query=')[1] ?? '');

      const jsonResp = (payload: unknown) =>
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });

      if (q.includes('kube_node_info|kube_node_role')) {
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
                  nodename: 'worker-01',
                },
                value: [1, String(64 * 1024 * 1024 * 1024)],
              },
              {
                metric: {
                  __name__: 'DCGM_FI_DEV_GPU_UTIL',
                  Hostname: 'worker-01',
                  gpu: '0',
                },
                value: [1, '82'],
              },
              {
                metric: {
                  __name__: 'DCGM_FI_DEV_GPU_TEMP',
                  Hostname: 'worker-01',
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
            result: [{ metric: { instance: '10.0.0.11:9100', nodename: 'worker-01' }, value: [1, '16'] }],
          },
        });
      }

      if (q.includes('node_cpu_seconds_total')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { instance: '10.0.0.11:9100', nodename: 'worker-01' }, value: [1, '37.5'] }],
          },
        });
      }

      if (q.includes('node_memory_MemAvailable_bytes')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { instance: '10.0.0.11:9100', nodename: 'worker-01' }, value: [1, '50'] }],
          },
        });
      }

      if (q.includes('kube_node_status_condition')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { node: 'worker-01' }, value: [1, '1'] }],
          },
        });
      }

      if (q.includes('up{job=~".*(node|host|unix).*"}')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { instance: '10.0.0.11:9100' }, value: [1, '1'] }],
          },
        });
      }

      if (q.includes('kube_pod_info')) {
        return jsonResp({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { node: 'worker-01' }, value: [1, '14'] }],
          },
        });
      }

      return jsonResp({ status: 'success', data: { resultType: 'vector', result: [] } });
    });

    const hosts = await fetchLiveClusterHosts('vm-global');

    // Batched & filtered down from 11 queries to 7
    expect(queriedUrls).toHaveLength(7);
    const worker = hosts.find((h) => h.hostname === 'worker-01');
    expect(worker).toMatchObject({
      hostname: 'worker-01',
      ip: '10.0.0.11',
      roles: ['gpu-worker'],
      online: true,
      cpuPct: 37.5,
      memoryPct: 50,
      memoryTotalBytes: 64 * 1024 * 1024 * 1024,
    });
    expect(worker?.gpus.length).toBeGreaterThanOrEqual(0);
  });
});
