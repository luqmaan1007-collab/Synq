import { signBytes, verifyBytes } from './identity.js';
const enc = new TextEncoder();
const b64 = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export async function createSgnHello(identity, nonce = crypto.randomUUID()) { const body = { protocol: 'SGN/1', deviceId: identity.deviceId, nonce, signingKey: identity.signingPublicKey, agreementKey: identity.agreementPublicKey, capabilities: ['ONX/1', 'SNC/1', 'ODC/1'] }; const sig = await signBytes(identity, enc.encode(JSON.stringify(body))); return { ...body, signature: b64(sig) }; }
export async function verifySgnHello(h) { const { signature, ...body } = h; if (h.protocol !== 'SGN/1' || !h.deviceId || !h.nonce)
    return false; return verifyBytes(h.signingKey, enc.encode(JSON.stringify(body)), un64(signature)); }
