/** Synq QOS/1: bounded adaptive playout and congestion control shared by all transports. */
export type SynqMediaKind = 'audio' | 'video';
export interface SynqQosSample {
    rttMs: number;
    lossRate: number;
    sendQueueMs: number;
}
export interface SynqQosDecision {
    targetBitrate: number;
    audioBitrate: number;
    videoBitrate: number;
    frameRate: number;
    width: number;
    height: number;
    requestKeyFrame: boolean;
}
/** RFC3550-style inter-arrival jitter estimator with a bounded target delay. */
export declare class SynqAdaptiveJitterBuffer<T> {
    private readonly kind;
    private readonly onLoss;
    private readonly maxItems;
    private items;
    private lastTransit?;
    private jitter;
    private target;
    private lastSeq?;
    private expected?;
    private lastPopAt;
    constructor(kind: SynqMediaKind, onLoss?: (missing: number, firstSequence: number) => void, maxItems?: number);
    get targetDelayMs(): number;
    get estimatedJitterMs(): number;
    push(sequence: number, mediaTimestampMs: number, value: T, arrivalMs?: number): boolean;
    /** Returns the next due unit. Call repeatedly from a 5–10 ms playout tick. */
    pop(nowMs?: number): T | undefined;
    reset(): void;
}
/** Conservative AIMD-style encoder adaptation. It never raises bitrate on a congested path. */
export declare class SynqAdaptiveBitrate {
    private readonly minVideo;
    private readonly maxVideo;
    private loss;
    private rtt;
    private queue;
    private lastChange;
    private current;
    constructor(minVideo?: number, maxVideo?: number);
    update(sample: SynqQosSample, now?: number): SynqQosDecision;
    get bitrate(): number;
}
export interface SynqDeviceCapabilities {
    opus: boolean;
    h264Encode: boolean;
    h264Decode: boolean;
    camera: boolean;
    microphone: boolean;
    maxWidth: number;
    maxHeight: number;
}
export declare function detectSynqWebCapabilities(): Promise<SynqDeviceCapabilities>;
/** Bounded short-lived cache for selective NACK recovery. Cache authenticated ciphertext only. */
export declare class SynqRetransmitCache {
    private readonly capacity;
    private readonly maxAgeMs;
    private packets;
    constructor(capacity?: number, maxAgeMs?: number);
    remember(sequence: number, authenticatedCiphertext: Uint8Array, now?: number): void;
    get(sequence: number, now?: number): Uint8Array | undefined;
    private expire;
    clear(): void;
}
