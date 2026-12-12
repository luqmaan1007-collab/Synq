export type Region = 'europe' | 'asia' | 'africa' | 'north-america' | 'oceania';
// Region eligibility controls account/address acceptance only. It does NOT imply offline reachability.
export const REGION_POLICY = Object.freeze({ launch: ['europe','asia','africa','north-america'] as Region[], planned: ['oceania'] as Region[] });

/** SOCM proximity-mode policy target. Radio range is hardware/environment dependent and is not guaranteed. */
export const SOCM_OFFLINE_MAX_DISTANCE_METERS = 15_000;
/** Coordinate-based measurement for the optional 15 km SOCM offline proximity policy. */
export type SOCMGeoPoint = Readonly<{ latitude: number; longitude: number }>;
export function socmDistanceMeters(a: SOCMGeoPoint, b: SOCMGeoPoint): number {
  const valid = (p: SOCMGeoPoint) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude) &&
    p.latitude >= -90 && p.latitude <= 90 && p.longitude >= -180 && p.longitude <= 180;
  if (!valid(a) || !valid(b)) throw new RangeError('Invalid SOCM coordinates');
  const rad = (v: number) => v * Math.PI / 180;
  const lat1 = rad(a.latitude), lat2 = rad(b.latitude);
  const dLat = lat2 - lat1, dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}
export function isWithinSOCMOfflineRange(a: SOCMGeoPoint, b: SOCMGeoPoint): boolean {
  return socmDistanceMeters(a, b) <= SOCM_OFFLINE_MAX_DISTANCE_METERS;
}


// ISO 3166-1 alpha-2 country codes. Transcontinental countries are intentionally
// present in both relevant regions so regional policy never excludes their users.
export const REGION_COUNTRIES: Readonly<Record<Region, readonly string[]>> = Object.freeze({
  africa: Object.freeze('DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW'.split(' ')),
  asia: Object.freeze('AF AM AZ BH BD BT BN KH CN CY GE IN ID IR IQ IL JP JO KZ KW KG LA LB MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TW TJ TH TL TR TM AE UZ VN YE RU'.split(' ')),
  europe: Object.freeze('AL AD AT BY BE BA BG HR CY CZ DK EE FI FR GE DE GR HU IS IE IT KZ LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SE CH TR UA GB VA XK AM AZ'.split(' ')),
  'north-america': Object.freeze('AG BS BB BZ CA CR CU DM DO SV GD GT HT HN JM MX NI PA KN LC VC TT US'.split(' ')),
  oceania: Object.freeze('AU FJ KI MH FM NR NZ PW PG WS SB TO TV VU'.split(' '))
});
export function isRegionSupported(region: Region, includeFuture = false): boolean {
  return REGION_POLICY.launch.includes(region) || (includeFuture && REGION_POLICY.planned.includes(region));
}
export function isCountrySupported(countryCode: string, includeFuture = false): boolean {
  const code = countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return false;
  const regions: Region[] = [...REGION_POLICY.launch];
  if (includeFuture) regions.push(...REGION_POLICY.planned);
  return regions.some(region => REGION_COUNTRIES[region].includes(code));
}
export function getSupportedCountries(region: Region, includeFuture = false): readonly string[] {
  return isRegionSupported(region, includeFuture) ? REGION_COUNTRIES[region] : Object.freeze([]);
}

export type SynqEnvelope<T = unknown> = {
  v: 1; id: string; from: string; to: string; kind: 'message'|'call-invite'|'call-signal'|'receipt';
  createdAt: number; expiresAt: number; hops: number; maxHops: number; payload: T;
};
export interface Transport { readonly id: string; send(peerId: string, packet: SynqEnvelope): Promise<void>; }
export interface Store { put(packet: SynqEnvelope): Promise<void>; listFor(deviceId: string, now?: number): Promise<SynqEnvelope[]>; remove(id: string): Promise<void>; }
export interface SynqOptions { deviceId: string; transport: Transport; store?: Store; maxHops?: number; ttlMs?: number; }

export class MemoryStore implements Store {
  private items = new Map<string, SynqEnvelope>();
  async put(p: SynqEnvelope) { this.items.set(p.id, p); }
  async listFor(deviceId: string, now = Date.now()) { return [...this.items.values()].filter(p => p.to === deviceId && p.expiresAt > now); }
  async remove(id: string) { this.items.delete(id); }
}

export class Synq {
  readonly deviceId: string; readonly transport: Transport; readonly store: Store;
  readonly maxHops: number; readonly ttlMs: number;
  private peers = new Set<string>(); private seen = new Set<string>();
  constructor(o: SynqOptions) { if (!o.deviceId) throw new Error('deviceId is required'); this.deviceId=o.deviceId; this.transport=o.transport; this.store=o.store ?? new MemoryStore(); this.maxHops=o.maxHops ?? 12; this.ttlMs=o.ttlMs ?? 7*24*60*60*1000; }
  addPeer(peerId: string) { if (peerId && peerId !== this.deviceId) this.peers.add(peerId); }
  removePeer(peerId: string) { this.peers.delete(peerId); }
  get connectedPeers() { return [...this.peers]; }
  createEnvelope<T>(to: string, kind: SynqEnvelope['kind'], payload: T): SynqEnvelope<T> {
    const now=Date.now(); return {v:1,id:crypto.randomUUID(),from:this.deviceId,to,kind,createdAt:now,expiresAt:now+this.ttlMs,hops:0,maxHops:this.maxHops,payload};
  }
  async sendMessage(to: string, text: string) { if (!to || !text.trim()) throw new Error('recipient and message are required'); const p=this.createEnvelope(to,'message',{text}); await this.store.put(p); await this.route(p); return p.id; }
  async inviteCall(to: string, callId: string) { const p=this.createEnvelope(to,'call-invite',{callId,codec:'opus-48khz-mono+h264-avc-sgn2',mode:'realtime'}); await this.store.put(p); await this.route(p); return p.id; }
  async receive(packet: SynqEnvelope, onDeliver: (p: SynqEnvelope)=>void|Promise<void>) {
    if (packet.v!==1 || packet.expiresAt<=Date.now() || packet.hops>packet.maxHops || this.seen.has(packet.id)) return;
    this.seen.add(packet.id);
    if (packet.to===this.deviceId) { await onDeliver(packet); await this.store.remove(packet.id); return; }
    if (packet.hops>=packet.maxHops) return;
    const forwarded={...packet,hops:packet.hops+1}; await this.store.put(forwarded); await this.route(forwarded);
  }
  async syncPending() { for (const p of await this.store.listFor(this.deviceId)) await this.route(p); }
  private async route(p: SynqEnvelope) { try { await this.transport.send(p.to, p); } catch { /* retain for later store-and-forward */ } }
}

export interface CallMedia { start(peerId:string, callId:string):Promise<void>; stop(callId:string):Promise<void>; }
export class SynqCall {
  constructor(private media: CallMedia) {}
  async connect(peerId:string, callId=crypto.randomUUID()) { await this.media.start(peerId,callId); return callId; }
  async hangup(callId:string) { await this.media.stop(callId); }
}

export function createDeviceId(random = crypto.getRandomValues(new Uint8Array(16))) {
  return 'synq:' + [...random].map(x=>x.toString(16).padStart(2,'0')).join('');
}

export * from './identity.js';
export * from './vault.js';
export * from './sgn.js';
export * from './onx.js';
export * from './handshake.js';

export * from './pulse.js';

export * from './socm.js';
