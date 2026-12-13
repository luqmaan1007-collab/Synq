import type { BeaconDirectory, SignedBeaconRecord } from '@luqmaan772/synq-core';

const MAX_RESPONSE_BYTES = 256 * 1024;

/**
 * HTTP adapter for independently operated BeaconMesh community nodes.
 * Nodes exchange signed discovery metadata only; this adapter never sends
 * message bodies, call signalling, audio, or video to a directory.
 */
export class BeaconMeshHttpDirectory implements BeaconDirectory {
  private readonly nodes: URL[];
  constructor(nodeUrls: string[], private readonly timeoutMs = 8_000) {
    if (!nodeUrls.length || nodeUrls.length > 12) throw new Error('Configure between 1 and 12 community BeaconMesh nodes');
    this.nodes = nodeUrls.map(value => {
      const url = new URL(value);
      if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
        throw new Error('BeaconMesh directory nodes must use HTTPS');
      }
      url.pathname = url.pathname.replace(/\/$/, '');
      return url;
    });
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 30_000) throw new Error('Invalid BeaconMesh timeout');
  }

  async publish(lookupToken: string, record: SignedBeaconRecord): Promise<void> {
    const results = await Promise.allSettled(this.nodes.map(node => this.request(node, lookupToken, {
      method: 'PUT',
      body: JSON.stringify({ record })
    })));
    const successes = results.filter(result => result.status === 'fulfilled').length;
    if (successes < Math.floor(this.nodes.length / 2) + 1) {
      throw new Error('BeaconMesh publish did not reach a majority of configured discovery nodes');
    }
  }

  async resolve(lookupToken: string): Promise<SignedBeaconRecord[]> {
    const results = await Promise.allSettled(this.nodes.map(node => this.request(node, lookupToken)));
    const successes = results.filter(result => result.status === 'fulfilled') as PromiseFulfilledResult<SignedBeaconRecord[]>[];
    if (!successes.length) throw new Error('All configured BeaconMesh discovery nodes are unavailable');
    const records = new Map<string, SignedBeaconRecord>();
    for (const result of successes) for (const record of result.value) {
      const key = record.deviceId + ':' + record.sequence;
      if (!records.has(key)) records.set(key, record);
    }
    return [...records.values()];
  }

  async withdraw(lookupToken: string, deviceId: string): Promise<void> {
    const results = await Promise.allSettled(this.nodes.map(node => this.request(node, lookupToken, {
      method: 'DELETE',
      body: JSON.stringify({ deviceId })
    })));
    if (!results.some(result => result.status === 'fulfilled')) throw new Error('Could not withdraw BeaconMesh record from any discovery node');
  }

  private async request(node: URL, token: string, init?: { method: string; body: string }): Promise<SignedBeaconRecord[]> {
    const url = new URL(node.toString());
    url.pathname += '/v1/beacon/records';
    url.searchParams.set('token', token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(url, {
        method: init?.method ?? 'GET',
        headers: init?.body ? { 'content-type': 'application/json' } : undefined,
        body: init?.body,
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error'
      });
      if (!response.ok) throw new Error('BeaconMesh node returned HTTP ' + response.status);
      const text = await response.text();
      if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) throw new Error('BeaconMesh node response is oversized');
      if (init?.method === 'PUT' || init?.method === 'DELETE') return [];
      const value = JSON.parse(text) as { records?: unknown };
      if (!Array.isArray(value.records)) throw new Error('Malformed BeaconMesh node response');
      return value.records as SignedBeaconRecord[];
    } finally {
      clearTimeout(timer);
    }
  }
}
