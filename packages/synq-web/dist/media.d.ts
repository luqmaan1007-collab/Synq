/** Synq encrypted real-time media primitives.
 * Wire payloads are SGN-encrypted before peer media transport. WebCodecs support is feature-detected.
 */
export type MediaSend = (encrypted: Uint8Array, metadata?: {
    stream: number;
    frameId: number;
}) => Promise<void>;
export type MediaEncrypt = (plain: Uint8Array) => Promise<Uint8Array>;
export type MediaDecrypt = (cipher: Uint8Array) => Promise<Uint8Array>;
export declare function encodeSynqMediaFragmentHeader(stream: number, frame: number, part: number, parts: number, timestamp: number, keyFrame: boolean): Uint8Array;
export declare function decodeSynqMediaFragmentHeader(b: Uint8Array): {
    stream: number;
    frame: number;
    part: number;
    parts: number;
    timestamp: number;
    keyFrame: boolean;
};
export declare function splitSynqMediaUnit(data: Uint8Array, stream: number, frameId: number, timestamp: number, keyFrame?: boolean): Uint8Array[];
/** Opus 48 kHz mono/stereo encoder+decoder using browser WebCodecs. */
export declare class SynqWebOpus {
    private encrypt;
    private decrypt;
    private send;
    private onError;
    private encoder;
    private decoder;
    private context?;
    private stream?;
    private source?;
    private processor?;
    private nextFrame;
    private assembler;
    private playAt;
    private closed;
    private jitter;
    private playoutTimer;
    private bitrate;
    constructor(encrypt: MediaEncrypt, decrypt: MediaDecrypt, send: MediaSend, onError?: (e: Error) => void, onLoss?: (missing: number, firstSequence: number) => void);
    start(): Promise<void>;
    receive(encrypted: Uint8Array): Promise<void>;
    private playDecoded;
    updateNetworkQuality(sample: {
        rttMs: number;
        lossRate: number;
        sendQueueMs: number;
    }): import("./qos.js").SynqQosDecision;
    stop(): Promise<void>;
}
/** H.264/AVC video sender and receiver. Encoded NAL access units are SGN encrypted and fragmented. */
export declare class SynqWebH264 {
    private localPreview;
    private remoteCanvas;
    private encrypt;
    private decrypt;
    private send;
    private onError;
    private encoder;
    private decoder;
    private stream?;
    private video?;
    private assembler;
    private frameId;
    private configDescription?;
    private activeConfig?;
    private encoderCodec;
    private jitter;
    private forceKeyFrame;
    private bitrate;
    constructor(localPreview: HTMLVideoElement, remoteCanvas: HTMLCanvasElement, encrypt: MediaEncrypt, decrypt: MediaDecrypt, send: MediaSend, onError?: (e: Error) => void, onLoss?: (missing: number, firstSequence: number) => void);
    start(): Promise<void>;
    receive(encrypted: Uint8Array): Promise<void>;
    private draw;
    requestKeyFrame(): void;
    updateNetworkQuality(sample: {
        rttMs: number;
        lossRate: number;
        sendQueueMs: number;
    }): import("./qos.js").SynqQosDecision;
    stop(): void;
}
/** Transport-neutral media channel supplied by the host application's peer adapter. */
export type SynqWebMediaVoiceFrame = {
    from: string;
    to: string;
    callId: string;
    sequence: number;
    payload: Uint8Array;
};
export interface SynqWebMediaVoiceChannel {
    onFrame?: (frame: SynqWebMediaVoiceFrame) => void;
    sendFrame(to: string, callId: string, encryptedPayload: Uint8Array, metadata?: {
        stream: number;
        frameId: number;
    }): Promise<void>;
    retransmitMediaFrame(stream: number, frameId: number): Promise<boolean>;
}
/** Complete browser A/V media session over a host-provided peer channel. */
export declare class SynqWebRealtimeMedia {
    private voice;
    private peerId;
    private callId;
    readonly audio: SynqWebOpus;
    readonly video: SynqWebH264;
    private prior?;
    constructor(voice: SynqWebMediaVoiceChannel, localVideo: HTMLVideoElement, remoteVideo: HTMLCanvasElement, encrypt: MediaEncrypt, decrypt: MediaDecrypt, send: MediaSend, peerId: string, callId: string, onError?: (e: Error) => void, onFeedback?: (stream: 'audio' | 'video', firstMissing: number, count: number, action: 'nack' | 'pli') => void);
    start(): Promise<void>;
    updateNetworkQuality(sample: {
        rttMs: number;
        lossRate: number;
        sendQueueMs: number;
    }): {
        audio: import("./qos.js").SynqQosDecision;
        video: import("./qos.js").SynqQosDecision;
    };
    handleMediaFeedback(packet: {
        from: string;
        to: string;
        kind: string;
        payload?: any;
    }): Promise<boolean>;
    stop(): Promise<void>;
}
