/** Authenticated ONX HTTP client. Use pollOnce() from a foreground/background scheduler. */
export class OnxClient {
    config;
    id = 'onx';
    stopped = false;
    constructor(config) {
        this.config = config;
        if (!config.baseUrl || !config.deviceId || !config.token)
            throw new Error('ONX baseUrl, deviceId and token are required');
    }
    headers() { return { 'content-type': 'application/json', 'X-Synq-Device': this.config.deviceId, Authorization: `Bearer ${this.config.token}` }; }
    async send(_peerId, packet) {
        const r = await fetch(`${this.config.baseUrl.replace(/\/$/, '')}/v1/message`, { method: 'POST', headers: this.headers(), body: JSON.stringify(packet) });
        if (!r.ok)
            throw new Error(`ONX message rejected: ${r.status}`);
    }
    async pollOnce() {
        const r = await fetch(`${this.config.baseUrl.replace(/\/$/, '')}/v1/poll`, { headers: this.headers() });
        if (!r.ok)
            throw new Error(`ONX poll failed: ${r.status}`);
        return await r.json();
    }
    async startPolling(onPacket, onError = () => { }) {
        this.stopped = false;
        while (!this.stopped) {
            try {
                for (const p of await this.pollOnce())
                    await onPacket(p);
            }
            catch (e) {
                onError(e);
            }
            await new Promise(resolve => setTimeout(resolve, this.config.pollIntervalMs ?? 2500));
        }
    }
    async acknowledge(ids) {
        if (!ids.length)
            return;
        const r = await fetch(`${this.config.baseUrl.replace(/\/$/, '')}/v1/ack`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ ids }) });
        if (!r.ok)
            throw new Error(`ONX acknowledgement failed: ${r.status}`);
    }
    stopPolling() { this.stopped = true; }
}
