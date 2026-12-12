/** WebCrypto device identity: Ed25519 signing identity and X25519 agreement identity. */
export type SynqIdentity = {
    deviceId: string;
    signingPublicKey: JsonWebKey;
    signingPrivateKey: CryptoKey;
    agreementPublicKey: JsonWebKey;
    agreementPrivateKey: CryptoKey;
};
export declare function createIdentity(): Promise<SynqIdentity>;
export declare function signBytes(identity: SynqIdentity, data: Uint8Array): Promise<Uint8Array<ArrayBuffer>>;
export declare function verifyBytes(publicJwk: JsonWebKey, data: Uint8Array, signature: Uint8Array): Promise<boolean>;
export declare function deriveSessionKey(identity: SynqIdentity, remotePublicJwk: JsonWebKey, context?: string): Promise<CryptoKey>;
export declare function seal(key: CryptoKey, plain: Uint8Array, aad?: Uint8Array): Promise<{
    nonce: Uint8Array<ArrayBuffer>;
    ciphertext: Uint8Array<ArrayBuffer>;
}>;
export declare function openSealed(key: CryptoKey, nonce: Uint8Array, ciphertext: Uint8Array, aad?: Uint8Array): Promise<Uint8Array<ArrayBuffer>>;
/** SGN voice-frame format shared by web, Android and iOS: nonce(12) || AES-GCM ciphertext+tag.
 * The 16-byte call UUID is authenticated as additional data. */
export declare function sealSgnFrame(key: CryptoKey, callId: string, plaintext: Uint8Array): Promise<Uint8Array>;
export declare function openSgnFrame(key: CryptoKey, callId: string, frame: Uint8Array): Promise<Uint8Array>;
/** Export the raw 32-byte X25519 public key for native SDKs. */
export declare function exportAgreementPublicKey(identity: SynqIdentity): string;
/** Derive the same SGN/1 AES-256 key from a native SDK's base64url X25519 public key. */
export declare function deriveSessionKeyFromRaw(identity: SynqIdentity, remotePublicKey: string, context?: string): Promise<CryptoKey>;
