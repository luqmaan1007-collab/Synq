import type { SynqEnvelope, Transport } from './index.js';

export type OnxConfig = { baseUrl: string; deviceId: string; token: string; pollIntervalMs?: number };
/** Authenticated ONX HTTP client. Use pollOnce() from a foreground/background scheduler. */
export class OnxClient implements Transport {
  readonly id = 'onx';
  private stopped = false;
  constructor(private config: OnxConfig) {
    if (!config.baseUrl || !config.deviceId || !config.token) throw new Error('ONX baseUrl, deviceId and token are required');
  }
  private headers() { return { 'content-type': 'application/json', 'X-Synq-Device': this.config.deviceId, Authorization: `Bearer ${this.config.token}` }; }
  async send(_peerId: string, packet: SynqEnvelope): Promise<void> {
    const r = await fetch(`${this.config.baseUrl.replace(/\/$/, '')}/v1/message`, { method: 'POST', headers: this.headers(), body: JSON.stringify(packet) });
    if (!r.ok) throw new Error(`ONX message rejected: ${r.status}`);
  }
  async pollOnce(): Promise<SynqEnvelope[]> {
    const r = await fetch(`${this.config.baseUrl.replace(/\/$/, '')}/v1/poll`, { headers: this.headers() });
    if (!r.ok) throw new Error(`ONX poll failed: ${r.status}`);
    return await r.json() as SynqEnvelope[];
  }
  async startPolling(onPacket: (p: SynqEnvelope) => void | Promise<void>, onError: (e: unknown) => void = () => {}) {
    this.stopped = false;
    while (!this.stopped) {
      try { for (const p of await this.pollOnce()) await onPacket(p); }
      catch (e) { onError(e); }
      await new Promise(resolve => setTimeout(resolve, this.config.pollIntervalMs ?? 2500));
    }
  }
  async acknowledge(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const r = await fetch(`${this.config.baseUrl.replace(/\/$/, '')}/v1/ack`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ ids }) });
    if (!r.ok) throw new Error(`ONX acknowledgement failed: ${r.status}`);
  }
  stopPolling() { this.stopped = true; }
}
