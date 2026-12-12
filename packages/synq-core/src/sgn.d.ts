import { SynqIdentity } from './identity.js';
export type SgnHello = {
    protocol: 'SGN/1';
    deviceId: string;
    nonce: string;
    signingKey: JsonWebKey;
    agreementKey: JsonWebKey;
    capabilities: string[];
    signature: string;
};
export declare function createSgnHello(identity: SynqIdentity, nonce?: `${string}-${string}-${string}-${string}-${string}`): Promise<SgnHello>;
export declare function verifySgnHello(h: SgnHello): Promise<boolean>;
