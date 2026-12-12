export const REGION_POLICY = Object.freeze({ launch: ['europe', 'asia', 'africa'], planned: ['north-america', 'oceania'] });
// ISO 3166-1 alpha-2 country codes. Transcontinental countries are intentionally
// present in both relevant regions so regional policy never excludes their users.
export const REGION_COUNTRIES = Object.freeze({
    africa: Object.freeze('DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW'.split(' ')),
    asia: Object.freeze('AF AM AZ BH BD BT BN KH CN CY GE IN ID IR IQ IL JP JO KZ KW KG LA LB MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TW TJ TH TL TR TM AE UZ VN YE RU'.split(' ')),
    europe: Object.freeze('AL AD AT BY BE BA BG HR CY CZ DK EE FI FR GE DE GR HU IS IE IT KZ LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SE CH TR UA GB VA XK AM AZ'.split(' ')),
    'north-america': Object.freeze('AG BS BB BZ CA CR CU DM DO SV GD GT HT HN JM MX NI PA KN LC VC TT US'.split(' ')),
    oceania: Object.freeze('AU FJ KI MH FM NR NZ PW PG WS SB TO TV VU'.split(' '))
});
export function isRegionSupported(region, includeFuture = false) {
    return REGION_POLICY.launch.includes(region) || (includeFuture && REGION_POLICY.planned.includes(region));
}
export function isCountrySupported(countryCode, includeFuture = false) {
    const code = countryCode.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code))
        return false;
    const regions = ['africa', 'asia', 'europe'];
    if (includeFuture)
        regions.push('north-america', 'oceania');
    return regions.some(region => REGION_COUNTRIES[region].includes(code));
}
export function getSupportedCountries(region, includeFuture = false) {
    return isRegionSupported(region, includeFuture) ? REGION_COUNTRIES[region] : Object.freeze([]);
}
export class MemoryStore {
    items = new Map();
    async put(p) { this.items.set(p.id, p); }
    async listFor(deviceId, now = Date.now()) { return [...this.items.values()].filter(p => p.to === deviceId && p.expiresAt > now); }
    async remove(id) { this.items.delete(id); }
}
export class Synq {
    deviceId;
    transport;
    store;
    maxHops;
    ttlMs;
    peers = new Set();
    seen = new Set();
    constructor(o) { if (!o.deviceId)
        throw new Error('deviceId is required'); this.deviceId = o.deviceId; this.transport = o.transport; this.store = o.store ?? new MemoryStore(); this.maxHops = o.maxHops ?? 12; this.ttlMs = o.ttlMs ?? 7 * 24 * 60 * 60 * 1000; }
    addPeer(peerId) { if (peerId && peerId !== this.deviceId)
        this.peers.add(peerId); }
    removePeer(peerId) { this.peers.delete(peerId); }
    get connectedPeers() { return [...this.peers]; }
    createEnvelope(to, kind, payload) {
        const now = Date.now();
        return { v: 1, id: crypto.randomUUID(), from: this.deviceId, to, kind, createdAt: now, expiresAt: now + this.ttlMs, hops: 0, maxHops: this.maxHops, payload };
    }
    async sendMessage(to, text) { if (!to || !text.trim())
        throw new Error('recipient and message are required'); const p = this.createEnvelope(to, 'message', { text }); await this.store.put(p); await this.route(p); return p.id; }
    async inviteCall(to, callId) { const p = this.createEnvelope(to, 'call-invite', { callId, codec: 'opus-48khz-mono+h264-avc-sgn2', mode: 'realtime' }); await this.store.put(p); await this.route(p); return p.id; }
    async receive(packet, onDeliver) {
        if (packet.v !== 1 || packet.expiresAt <= Date.now() || packet.hops > packet.maxHops || this.seen.has(packet.id))
            return;
        this.seen.add(packet.id);
        if (packet.to === this.deviceId) {
            await onDeliver(packet);
            await this.store.remove(packet.id);
            return;
        }
        if (packet.hops >= packet.maxHops)
            return;
        const forwarded = { ...packet, hops: packet.hops + 1 };
        await this.store.put(forwarded);
        await this.route(forwarded);
    }
    async syncPending() { for (const p of await this.store.listFor(this.deviceId))
        await this.route(p); }
    async route(p) { try {
        await this.transport.send(p.to, p);
    }
    catch { /* retain for later store-and-forward */ } }
}
export class SynqCall {
    media;
    constructor(media) {
        this.media = media;
    }
    async connect(peerId, callId = crypto.randomUUID()) { await this.media.start(peerId, callId); return callId; }
    async hangup(callId) { await this.media.stop(callId); }
}
export function createDeviceId(random = crypto.getRandomValues(new Uint8Array(16))) {
    return 'synq:' + [...random].map(x => x.toString(16).padStart(2, '0')).join('');
}
export * from './identity.js';
export * from './vault.js';
export * from './sgn.js';
export * from './handshake.js';
export * from './voidmesh.js';
