export type SynqPacket = {
    v: 1;
    id: string;
    from: string;
    to: string;
    kind: string;
    createdAt: number;
    expiresAt: number;
    hops: number;
    maxHops: number;
    payload: unknown;
};
export declare class SynqWebONX {
    private baseUrl;
    readonly deviceId: string;
    private token;
    private mediaCallHandlers;
    constructor(baseUrl: string, deviceId: string, token: string);
    private headers;
    send(packet: SynqPacket): Promise<void>;
    poll(): Promise<SynqPacket[]>;
    registerMediaCall(callId: string, peerId: string, handle: (packet: SynqPacket) => Promise<boolean>): () => void;
    dispatchMediaFeedback(packets: SynqPacket[]): Promise<{
        handled: string[];
        remaining: SynqPacket[];
    }>;
    pollAndDispatchMediaFeedback(): Promise<{
        packets: SynqPacket[];
        handled: string[];
    }>;
    acknowledge(ids: string[]): Promise<void>;
    inviteCall(to: string, callId: string): Promise<void>;
    sendMediaFeedback(to: string, callId: string, stream: 'audio' | 'video', firstMissing: number, count: number, action: 'nack' | 'pli'): Promise<void>;
    uploadEncryptedAttachment(to: string, attachmentId: string, ciphertext: Uint8Array): Promise<void>;
    downloadEncryptedAttachment(attachmentId: string): Promise<Uint8Array>;
}
export type SynqWebVoiceFrame = {
    from: string;
    to: string;
    callId: string;
    sequence: number;
    payload: Uint8Array;
};
/** Browser ODC/1 endpoint. Uses the same authenticated ODC binary frames as native UDP clients,
 * carried over an authenticated WebSocket gateway because browsers cannot open raw UDP sockets.
 * Payload encryption is supplied by the SGN session cipher before sendFrame(). */
export declare class SynqWebODCVoice {
    private baseUrl;
    private deviceId;
    private token;
    onFrame: (frame: SynqWebVoiceFrame) => void;
    private onError;
    private socket?;
    private sequence;
    private key?;
    private closed;
    private sentFrames;
    private mediaFrames;
    constructor(baseUrl: string, deviceId: string, token: string, onFrame: (frame: SynqWebVoiceFrame) => void, onError?: (error: Error) => void);
    connect(): Promise<void>;
    sendFrame(to: string, callId: string, encryptedPayload: Uint8Array, metadata?: {
        stream: number;
        frameId: number;
    }): Promise<void>;
    retransmit(sequence: number): Promise<boolean>;
    retransmitMediaFrame(stream: number, frameId: number): Promise<boolean>;
    close(): void;
    private encode;
    private decode;
}
/** Browser SNC capture/playback engine. Emits 20 ms mono PCM16 frames at 16 kHz.
 * Supply SGN encrypt/decrypt callbacks; plaintext audio is never sent by this class. */
export declare class SynqWebSNC {
    private encrypt;
    private decrypt;
    private sendEncryptedFrame;
    private context?;
    private stream?;
    private source?;
    private processor?;
    private pending;
    private playbackAt;
    private resamplePhase;
    constructor(encrypt: (pcm16: Uint8Array) => Promise<Uint8Array>, decrypt: (ciphertext: Uint8Array) => Promise<Uint8Array>, sendEncryptedFrame: (frame: Uint8Array) => Promise<void>);
    start(): Promise<void>;
    receiveEncryptedFrame(frame: Uint8Array): Promise<void>;
    stop(): Promise<void>;
}
/** Creates the common SGN AES-GCM frame codec used by SynqWebSNC. */
export declare function createSynqWebSgnFrameCodec(sessionKey: CryptoKey, callId: string): {
    encrypt(pcm16: Uint8Array): Promise<Uint8Array>;
    decrypt(frame: Uint8Array): Promise<Uint8Array>;
};
/** End-to-end browser A/V call coordinator using the same Opus/H.264 SNM1 media wire as native apps.
 * localPreview is the local <video>; remoteCanvas displays the decrypted remote H.264 stream. */
export declare class SynqWebCall {
    private onx;
    private voice;
    private peerId;
    readonly callId: string;
    private media;
    constructor(onx: SynqWebONX, voice: SynqWebODCVoice, peerId: string, sessionKey: CryptoKey, localPreview: HTMLVideoElement, remoteCanvas: HTMLCanvasElement, callId?: `${string}-${string}-${string}-${string}-${string}`, onError?: (error: Error) => void);
    private unregisterFeedback?;
    start(): Promise<void>;
    updateNetworkQuality(sample: {
        rttMs: number;
        lossRate: number;
        sendQueueMs: number;
    }): {
        audio: import("./qos.js").SynqQosDecision;
        video: import("./qos.js").SynqQosDecision;
    };
    stop(): Promise<void>;
}
/** E2E-encrypted ONX text messages. conversationId is a UUID shared by both peers. */
export declare function sendSynqEncryptedMessage(onx: SynqWebONX, to: string, text: string, sessionKey: CryptoKey, conversationId: string): Promise<void>;
export declare function openSynqEncryptedMessage(payload: unknown, sessionKey: CryptoKey): Promise<string>;
export type SynqAttachmentMessage = {
    attachmentId: string;
    name: string;
    mime: string;
    size: number | string;
    fileNonce: string;
    wrappedKey: string;
    wrapNonce: string;
    encryption: 'SGN/1-AES256GCM';
};
/** Encrypts an image/file locally, uploads only ciphertext, then sends the wrapped file key in ONX. */
export declare function sendEncryptedAttachment(onx: SynqWebONX, to: string, file: File, sessionKey: CryptoKey, conversationId: string): Promise<SynqAttachmentMessage>;
/** Downloads and decrypts an attachment message. The ONX server stores only ciphertext. */
export declare function openEncryptedAttachment(onx: SynqWebONX, message: SynqAttachmentMessage, sessionKey: CryptoKey): Promise<{
    blob: Blob;
    name: string;
    mime: string;
}>;
