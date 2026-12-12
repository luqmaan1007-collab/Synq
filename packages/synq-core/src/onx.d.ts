import type { SynqEnvelope, Transport } from './index.js';
export type OnxConfig = {
    baseUrl: string;
    deviceId: string;
    token: string;
    pollIntervalMs?: number;
};
/** Authenticated ONX HTTP client. Use pollOnce() from a foreground/background scheduler. */
export declare class OnxClient implements Transport {
    private config;
    readonly id = "onx";
    private stopped;
    constructor(config: OnxConfig);
    private headers;
    send(_peerId: string, packet: SynqEnvelope): Promise<void>;
    pollOnce(): Promise<SynqEnvelope[]>;
    startPolling(onPacket: (p: SynqEnvelope) => void | Promise<void>, onError?: (e: unknown) => void): Promise<void>;
    acknowledge(ids: string[]): Promise<void>;
    stopPolling(): void;
}
