
// Convert typed arrays to a standalone ArrayBuffer for WebCrypto.
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return Uint8Array.from(bytes).buffer as ArrayBuffer;
}

/** WebCrypto device identity: Ed25519 signing identity and X25519 agreement identity. */
export type SynqIdentity = { deviceId:string; signingPublicKey:JsonWebKey; signingPrivateKey:CryptoKey; agreementPublicKey:JsonWebKey; agreementPrivateKey:CryptoKey };
const enc = new TextEncoder();
function b64(bytes:Uint8Array){ let s=''; for(const b of bytes)s+=String.fromCharCode(b); return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); }
export async function createIdentity():Promise<SynqIdentity>{
 const signing=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']) as CryptoKeyPair;
 const agreement=await crypto.subtle.generateKey({name:'X25519'},true,['deriveKey','deriveBits']) as CryptoKeyPair;
 const deviceId=await deriveDeviceIdFromSigningKey(await crypto.subtle.exportKey('jwk',signing.publicKey));
 return {deviceId,signingPublicKey:await crypto.subtle.exportKey('jwk',signing.publicKey),signingPrivateKey:signing.privateKey,agreementPublicKey:await crypto.subtle.exportKey('jwk',agreement.publicKey),agreementPrivateKey:agreement.privateKey};
}
export async function signBytes(identity:SynqIdentity,data:Uint8Array){return new Uint8Array(await crypto.subtle.sign('Ed25519',identity.signingPrivateKey,toArrayBuffer(data)));}
export async function verifyBytes(publicJwk:JsonWebKey,data:Uint8Array,signature:Uint8Array){const key=await crypto.subtle.importKey('jwk',publicJwk,{name:'Ed25519'},false,['verify']);return crypto.subtle.verify('Ed25519',key,toArrayBuffer(signature),toArrayBuffer(data));}
export async function deriveSessionKey(identity:SynqIdentity,remotePublicJwk:JsonWebKey,context='synq-sgn-v1'){
 const remote=await crypto.subtle.importKey('jwk',remotePublicJwk,{name:'X25519'},false,[]);
 const bits=await crypto.subtle.deriveBits({name:'X25519',public:remote},identity.agreementPrivateKey,256);
 const material=await crypto.subtle.importKey('raw',bits,'HKDF',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode(context),info:enc.encode('Synq SGN session')},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(key:CryptoKey,plain:Uint8Array,aad: Uint8Array = new Uint8Array()){const nonce=crypto.getRandomValues(new Uint8Array(12));const data=await crypto.subtle.encrypt({name:'AES-GCM',iv:toArrayBuffer(nonce),additionalData:toArrayBuffer(aad)},key,toArrayBuffer(plain));return {nonce,ciphertext:new Uint8Array(data)};}
export async function openSealed(key:CryptoKey,nonce:Uint8Array,ciphertext:Uint8Array,aad: Uint8Array = new Uint8Array()){return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:toArrayBuffer(nonce),additionalData:toArrayBuffer(aad)},key,toArrayBuffer(ciphertext)));}

/** SGN voice-frame format shared by web, Android and iOS: nonce(12) || AES-GCM ciphertext+tag.
 * The 16-byte call UUID is authenticated as additional data. */
export async function sealSgnFrame(key: CryptoKey, callId: string, plaintext: Uint8Array): Promise<Uint8Array> {
 const aad=uuidBytes(callId); const sealed=await seal(key,plaintext,aad); const out=new Uint8Array(12+sealed.ciphertext.length); out.set(sealed.nonce); out.set(sealed.ciphertext,12); return out;
}
export async function openSgnFrame(key: CryptoKey, callId: string, frame: Uint8Array): Promise<Uint8Array> {
 if(frame.length<28) throw new Error('Invalid SGN frame'); return openSealed(key,frame.slice(0,12),frame.slice(12),uuidBytes(callId));
}
function uuidBytes(value:string):Uint8Array { const h=value.replace(/-/g,''); if(!/^[0-9a-fA-F]{32}$/.test(h)) throw new Error('callId must be a UUID'); return Uint8Array.from(h.match(/../g)!,x=>parseInt(x,16)); }

/** Export the raw 32-byte X25519 public key for native SDKs. */
export function exportAgreementPublicKey(identity: SynqIdentity): string {
 const x=identity.agreementPublicKey.x; if(!x) throw new Error('Agreement public key missing'); return x;
}
/** Derive the same SGN/1 AES-256 key from a native SDK's base64url X25519 public key. */
export async function deriveSessionKeyFromRaw(identity: SynqIdentity, remotePublicKey: string, context='synq-sgn-v1'): Promise<CryptoKey> {
 const remoteJwk:JsonWebKey={kty:'OKP',crv:'X25519',x:remotePublicKey,ext:true}; return deriveSessionKey(identity,remoteJwk,context);
}

/** Recomputes the stable device identifier from an Ed25519 public identity key. */
export async function deriveDeviceIdFromSigningKey(publicJwk: JsonWebKey): Promise<string> {
 if (publicJwk.kty !== 'OKP' || publicJwk.crv !== 'Ed25519' || !publicJwk.x) throw new Error('Invalid Ed25519 signing public key');
 const raw = fromB64Url(publicJwk.x);
 if (raw.length !== 32) throw new Error('Invalid Ed25519 public key length');
 const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', toArrayBuffer(raw)));
 return 'synq:' + b64(digest).slice(0,32);
}
function fromB64Url(value: string): Uint8Array {
 if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid base64url key');
 const binary = atob(value.replace(/-/g,'+').replace(/_/g,'/') + '='.repeat((4-value.length%4)%4));
 return Uint8Array.from(binary, c => c.charCodeAt(0));
}
