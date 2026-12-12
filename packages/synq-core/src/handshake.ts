import type { SynqIdentity } from './identity.js';
import { signBytes, verifyBytes } from './identity.js';

export type SgnRole = 'initiator' | 'responder';
export type SgnHelloV2 = {
  protocol: 'SGN/2'; role: SgnRole; callId: string; deviceId: string;
  nonce: string; signingKey: JsonWebKey; agreementKey: JsonWebKey; signature: string;
};
export type SgnHandshakeState = {
  hello: SgnHelloV2; ephemeralPrivateKey: CryptoKey; expectedPeerId: string;
};
export type SgnSession = {
  sessionKey: CryptoKey; confirmationKey: CryptoKey; transcriptHash: Uint8Array;
  localRole: SgnRole; peerDeviceId: string; callId: string;
};
const enc = new TextEncoder();
const b64 = (b: Uint8Array) => { let s=''; for (const x of b) s+=String.fromCharCode(x); return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); };
const un64 = (s: string) => { const raw=atob(s.replace(/-/g,'+').replace(/_/g,'/')); return Uint8Array.from(raw,c=>c.charCodeAt(0)); };
const canonical = (h: Omit<SgnHelloV2,'signature'>) => enc.encode(JSON.stringify([
  h.protocol,h.role,h.callId,h.deviceId,h.nonce,h.signingKey.x ?? '',h.agreementKey.x ?? ''
]));
function uuidBytes(id: string): Uint8Array { const h=id.replace(/-/g,''); if(!/^[0-9a-f]{32}$/i.test(h)) throw new Error('callId must be a UUID'); return Uint8Array.from(h.match(/../g)!,x=>parseInt(x,16)); }
async function deviceIdFor(jwk: JsonWebKey): Promise<string> {
  if(!jwk.x) throw new Error('SGN signing public key missing');
  const raw=un64(jwk.x);
  return 'synq:'+b64(new Uint8Array(await crypto.subtle.digest('SHA-256',raw))).slice(0,32);
}

/** Creates a signed, identity-bound ephemeral X25519 hello. Keep state only for this handshake. */
export async function createSgnHandshake(identity: SynqIdentity, role: SgnRole, callId: string, expectedPeerId: string): Promise<SgnHandshakeState> {
  uuidBytes(callId);
  if (!expectedPeerId || expectedPeerId === identity.deviceId) throw new Error('Invalid peer identity');
  const ephemeral=await crypto.subtle.generateKey({name:'X25519'},true,['deriveBits']) as CryptoKeyPair;
  const agreementKey=await crypto.subtle.exportKey('jwk',ephemeral.publicKey);
  const body={protocol:'SGN/2' as const,role,callId,deviceId:identity.deviceId,nonce:b64(crypto.getRandomValues(new Uint8Array(32))),signingKey:identity.signingPublicKey,agreementKey};
  const signature=b64(await signBytes(identity,canonical(body)));
  return {hello:{...body,signature},ephemeralPrivateKey:ephemeral.privateKey,expectedPeerId};
}

/** Verifies identity binding and signature, then derives a transcript-bound session key. */
export async function acceptSgnHandshake(state: SgnHandshakeState, peer: SgnHelloV2): Promise<{session:SgnSession; confirmation:string}> {
  const local=state.hello;
  if(peer.protocol!=='SGN/2'||peer.callId!==local.callId||peer.deviceId!==state.expectedPeerId||peer.role===local.role||!peer.nonce) throw new Error('SGN peer identity or session mismatch');
  if(await deviceIdFor(peer.signingKey)!==peer.deviceId) throw new Error('SGN signing identity does not match device ID');
  const {signature,...peerBody}=peer;
  if(!await verifyBytes(peer.signingKey,canonical(peerBody),un64(signature))) throw new Error('SGN hello signature invalid');
  const peerAgreement=await crypto.subtle.importKey('jwk',peer.agreementKey,{name:'X25519'},false,[]);
  const shared=await crypto.subtle.deriveBits({name:'X25519',public:peerAgreement},state.ephemeralPrivateKey,256);
  const initiator=local.role==='initiator'?local:peer;
  const responder=local.role==='responder'?local:peer;
  const transcript=new Uint8Array(canonical(initiator).length+canonical(responder).length+16);
  transcript.set(uuidBytes(local.callId),0);
  transcript.set(canonical(initiator),16);
  transcript.set(canonical(responder),16+canonical(initiator).length);
  const transcriptHash=new Uint8Array(await crypto.subtle.digest('SHA-256',transcript));
  const material=await crypto.subtle.importKey('raw',shared,'HKDF',false,['deriveBits']);
  const bits=new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt:transcriptHash,info:enc.encode('Synq SGN/2 session keys')},material,512));
  const sessionKey=await crypto.subtle.importKey('raw',bits.slice(0,32),{name:'AES-GCM'},false,['encrypt','decrypt']);
  const confirmationKey=await crypto.subtle.importKey('raw',bits.slice(32),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  const session:SgnSession={sessionKey,confirmationKey,transcriptHash,localRole:local.role,peerDeviceId:peer.deviceId,callId:local.callId};
  const confirmation=await createSgnConfirmation(session);
  bits.fill(0);
  return {session,confirmation};
}

export async function createSgnConfirmation(session:SgnSession):Promise<string> {
  const role=session.localRole;
  return b64(new Uint8Array(await crypto.subtle.sign('HMAC',session.confirmationKey,concat(enc.encode(`Synq SGN/2 key-confirm|${role}|`),session.transcriptHash))));
}
export async function verifySgnConfirmation(session:SgnSession, peerRole:SgnRole, confirmation:string):Promise<boolean> {
  if(peerRole===session.localRole) return false;
  return crypto.subtle.verify('HMAC',session.confirmationKey,un64(confirmation),concat(enc.encode(`Synq SGN/2 key-confirm|${peerRole}|`),session.transcriptHash));
}
function concat(a:Uint8Array,b:Uint8Array){const out=new Uint8Array(a.length+b.length);out.set(a);out.set(b,a.length);return out;}

/** Derives a fresh epoch key from a fresh authenticated SGN/2 handshake. Callers must discard old keys. */
export async function rotateSgnSession(previous:SgnSession, fresh:SgnSession):Promise<SgnSession> {
  if(previous.callId!==fresh.callId||previous.peerDeviceId!==fresh.peerDeviceId||previous.localRole!==fresh.localRole) throw new Error('SGN rotation context mismatch');
  return fresh;
}
