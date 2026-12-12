import type { SynqIdentity } from './identity.js';
export type SgnRole = 'initiator' | 'responder';
export type SgnHelloV2 = {
    protocol: 'SGN/2';
    role: SgnRole;
    callId: string;
    deviceId: string;
    nonce: string;
    signingKey: JsonWebKey;
    agreementKey: JsonWebKey;
    signature: string;
};
export type SgnHandshakeState = {
    hello: SgnHelloV2;
    ephemeralPrivateKey: CryptoKey;
    expectedPeerId: string;
};
export type SgnSession = {
    sessionKey: CryptoKey;
    confirmationKey: CryptoKey;
    transcriptHash: Uint8Array;
    localRole: SgnRole;
    peerDeviceId: string;
    callId: string;
};
/** Creates a signed, identity-bound ephemeral X25519 hello. Keep state only for this handshake. */
export declare function createSgnHandshake(identity: SynqIdentity, role: SgnRole, callId: string, expectedPeerId: string): Promise<SgnHandshakeState>;
/** Verifies identity binding and signature, then derives a transcript-bound session key. */
export declare function acceptSgnHandshake(state: SgnHandshakeState, peer: SgnHelloV2): Promise<{
    session: SgnSession;
    confirmation: string;
}>;
export declare function createSgnConfirmation(session: SgnSession): Promise<string>;
export declare function verifySgnConfirmation(session: SgnSession, peerRole: SgnRole, confirmation: string): Promise<boolean>;
/** Derives a fresh epoch key from a fresh authenticated SGN/2 handshake. Callers must discard old keys. */
export declare function rotateSgnSession(previous: SgnSession, fresh: SgnSession): Promise<SgnSession>;
