export type Region = 'europe' | 'asia' | 'africa' | 'north-america' | 'oceania';
export declare const REGION_POLICY: Readonly<{
    launch: Region[];
    planned: Region[];
}>;
export declare const REGION_COUNTRIES: Readonly<Record<Region, readonly string[]>>;
export declare function isRegionSupported(region: Region, includeFuture?: boolean): boolean;
export declare function isCountrySupported(countryCode: string, includeFuture?: boolean): boolean;
export declare function getSupportedCountries(region: Region, includeFuture?: boolean): readonly string[];
export type SynqEnvelope<T = unknown> = {
    v: 1;
    id: string;
    from: string;
    to: string;
    kind: 'message' | 'call-invite' | 'call-signal' | 'receipt';
    createdAt: number;
    expiresAt: number;
    hops: number;
    maxHops: number;
    payload: T;
};
export interface Transport {
    readonly id: string;
    send(peerId: string, packet: SynqEnvelope): Promise<void>;
}
export interface Store {
    put(packet: SynqEnvelope): Promise<void>;
    listFor(deviceId: string, now?: number): Promise<SynqEnvelope[]>;
    remove(id: string): Promise<void>;
}
export interface SynqOptions {
    deviceId: string;
    transport: Transport;
    store?: Store;
    maxHops?: number;
    ttlMs?: number;
}
export declare class MemoryStore implements Store {
    private items;
    put(p: SynqEnvelope): Promise<void>;
    listFor(deviceId: string, now?: number): Promise<SynqEnvelope<unknown>[]>;
    remove(id: string): Promise<void>;
}
export declare class Synq {
    readonly deviceId: string;
    readonly transport: Transport;
    readonly store: Store;
    readonly maxHops: number;
    readonly ttlMs: number;
    private peers;
    private seen;
    constructor(o: SynqOptions);
    addPeer(peerId: string): void;
    removePeer(peerId: string): void;
    get connectedPeers(): string[];
    createEnvelope<T>(to: string, kind: SynqEnvelope['kind'], payload: T): SynqEnvelope<T>;
    sendMessage(to: string, text: string): Promise<string>;
    inviteCall(to: string, callId: string): Promise<string>;
    receive(packet: SynqEnvelope, onDeliver: (p: SynqEnvelope) => void | Promise<void>): Promise<void>;
    syncPending(): Promise<void>;
    private route;
}
export interface CallMedia {
    start(peerId: string, callId: string): Promise<void>;
    stop(callId: string): Promise<void>;
}
export declare class SynqCall {
    private media;
    constructor(media: CallMedia);
    connect(peerId: string, callId?: `${string}-${string}-${string}-${string}-${string}`): Promise<`${string}-${string}-${string}-${string}-${string}`>;
    hangup(callId: string): Promise<void>;
}
export declare function createDeviceId(random?: Uint8Array<ArrayBuffer>): string;
export * from './identity.js';
export * from './vault.js';
export * from './sgn.js';
export * from './handshake.js';
export * from './voidmesh.js';
