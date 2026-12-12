// Convert typed arrays to a standalone ArrayBuffer for WebCrypto.
function toArrayBuffer(bytes) {
    return Uint8Array.from(bytes).buffer;
}
const enc = new TextEncoder();
function b64(bytes) { let s = ''; for (const b of bytes)
    s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
export async function createIdentity() {
    const signing = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    const agreement = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveKey', 'deriveBits']);
    const pub = await crypto.subtle.exportKey('raw', signing.publicKey);
    const deviceId = 'synq:' + b64(new Uint8Array(await crypto.subtle.digest('SHA-256', pub))).slice(0, 32);
    return { deviceId, signingPublicKey: await crypto.subtle.exportKey('jwk', signing.publicKey), signingPrivateKey: signing.privateKey, agreementPublicKey: await crypto.subtle.exportKey('jwk', agreement.publicKey), agreementPrivateKey: agreement.privateKey };
}
export async function signBytes(identity, data) { return new Uint8Array(await crypto.subtle.sign('Ed25519', identity.signingPrivateKey, toArrayBuffer(data))); }
export async function verifyBytes(publicJwk, data, signature) { const key = await crypto.subtle.importKey('jwk', publicJwk, { name: 'Ed25519' }, false, ['verify']); return crypto.subtle.verify('Ed25519', key, toArrayBuffer(signature), toArrayBuffer(data)); }
export async function deriveSessionKey(identity, remotePublicJwk, context = 'synq-sgn-v1') {
    const remote = await crypto.subtle.importKey('jwk', remotePublicJwk, { name: 'X25519' }, false, []);
    const bits = await crypto.subtle.deriveBits({ name: 'X25519', public: remote }, identity.agreementPrivateKey, 256);
    const material = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode(context), info: enc.encode('Synq SGN session') }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(key, plain, aad = new Uint8Array()) { const nonce = crypto.getRandomValues(new Uint8Array(12)); const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(nonce), additionalData: toArrayBuffer(aad) }, key, toArrayBuffer(plain)); return { nonce, ciphertext: new Uint8Array(data) }; }
export async function openSealed(key, nonce, ciphertext, aad = new Uint8Array()) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toArrayBuffer(nonce), additionalData: toArrayBuffer(aad) }, key, toArrayBuffer(ciphertext))); }
/** SGN voice-frame format shared by web, Android and iOS: nonce(12) || AES-GCM ciphertext+tag.
 * The 16-byte call UUID is authenticated as additional data. */
export async function sealSgnFrame(key, callId, plaintext) {
    const aad = uuidBytes(callId);
    const sealed = await seal(key, plaintext, aad);
    const out = new Uint8Array(12 + sealed.ciphertext.length);
    out.set(sealed.nonce);
    out.set(sealed.ciphertext, 12);
    return out;
}
export async function openSgnFrame(key, callId, frame) {
    if (frame.length < 28)
        throw new Error('Invalid SGN frame');
    return openSealed(key, frame.slice(0, 12), frame.slice(12), uuidBytes(callId));
}
function uuidBytes(value) { const h = value.replace(/-/g, ''); if (!/^[0-9a-fA-F]{32}$/.test(h))
    throw new Error('callId must be a UUID'); return Uint8Array.from(h.match(/../g), x => parseInt(x, 16)); }
/** Export the raw 32-byte X25519 public key for native SDKs. */
export function exportAgreementPublicKey(identity) {
    const x = identity.agreementPublicKey.x;
    if (!x)
        throw new Error('Agreement public key missing');
    return x;
}
/** Derive the same SGN/1 AES-256 key from a native SDK's base64url X25519 public key. */
export async function deriveSessionKeyFromRaw(identity, remotePublicKey, context = 'synq-sgn-v1') {
    const remoteJwk = { kty: 'OKP', crv: 'X25519', x: remotePublicKey, ext: true };
    return deriveSessionKey(identity, remoteJwk, context);
}
