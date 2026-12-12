import test from 'node:test';
import assert from 'node:assert/strict';
import { Synq, MemoryStore, isRegionSupported } from '../packages/synq-core/dist/index.js';

test('launch region policy enables Europe, Asia, Africa and North America',()=>{
 assert.equal(isRegionSupported('europe'),true); assert.equal(isRegionSupported('asia'),true); assert.equal(isRegionSupported('africa'),true);
 assert.equal(isRegionSupported('north-america'),true); assert.equal(isRegionSupported('oceania'),false);
 assert.equal(isRegionSupported('north-america',true),true);
});
test('message envelope is queued and routed to connected peer',async()=>{
 const sent=[]; const store=new MemoryStore(); const a=new Synq({deviceId:'a',store,transport:{id:'test',send:async(peer,p)=>sent.push({peer,p})}}); a.addPeer('b');
 const id=await a.sendMessage('b','hello'); assert.ok(id); assert.equal(sent.length,1); assert.equal(sent[0].peer,'b'); assert.equal(sent[0].p.payload.text,'hello');
});
test('forwarding increments hop count and delivers at destination',async()=>{
 const sent=[]; const relay=new Synq({deviceId:'relay',transport:{id:'test',send:async(peer,p)=>sent.push({peer,p})}}); relay.addPeer('dest');
 const packet={v:1,id:'m1',from:'origin',to:'dest',kind:'message',createdAt:Date.now(),expiresAt:Date.now()+10000,hops:0,maxHops:5,payload:{text:'mesh'}};
 await relay.receive(packet,()=>{}); assert.equal(sent.length,1); assert.equal(sent[0].p.hops,1);
});
test('expired packets are rejected',async()=>{
 const s=new Synq({deviceId:'b',transport:{id:'t',send:async()=>{}}}); let delivered=false;
 await s.receive({v:1,id:'x',from:'a',to:'b',kind:'message',createdAt:0,expiresAt:1,hops:0,maxHops:2,payload:{}},()=>{delivered=true}); assert.equal(delivered,false);
});

test('country allowlist covers all launch-region countries and excludes future regions', async()=>{
 const { isCountrySupported, getSupportedCountries } = await import('../packages/synq-core/dist/index.js');
 assert.ok(getSupportedCountries('africa').length >= 54);
 assert.ok(getSupportedCountries('asia').length >= 45);
 assert.ok(getSupportedCountries('europe').length >= 40);
 assert.equal(isCountrySupported('SE'), true);
 assert.equal(isCountrySupported('JP'), true);
 assert.equal(isCountrySupported('SO'), true);
 assert.equal(isCountrySupported('US'), true);
 assert.equal(isCountrySupported('AU'), false);
 assert.equal(isCountrySupported('US', true), true);
});

test('SGN X25519 session keys interoperate and authenticate encrypted frames', async()=>{
 const { createIdentity, deriveSessionKey, sealSgnFrame, openSgnFrame } = await import('../packages/synq-core/dist/identity.js');
 const a=await createIdentity(), b=await createIdentity();
 const ka=await deriveSessionKey(a,b.agreementPublicKey), kb=await deriveSessionKey(b,a.agreementPublicKey);
 const callId='123e4567-e89b-12d3-a456-426614174000';
 const frame=await sealSgnFrame(ka,callId,new TextEncoder().encode('cross-platform secret'));
 assert.equal(new TextDecoder().decode(await openSgnFrame(kb,callId,frame)),'cross-platform secret');
 await assert.rejects(()=>openSgnFrame(kb,'123e4567-e89b-12d3-a456-426614174001',frame));
});

test('SGN/2 authenticates both device identities and confirms the same ephemeral session', async()=>{
 const {createIdentity}=await import('../packages/synq-core/dist/identity.js');
 const {createSgnHandshake,acceptSgnHandshake,verifySgnConfirmation}=await import('../packages/synq-core/dist/handshake.js');
 const a=await createIdentity(), b=await createIdentity(), callId='123e4567-e89b-12d3-a456-426614174000';
 const ah=await createSgnHandshake(a,'initiator',callId,b.deviceId);
 const bh=await createSgnHandshake(b,'responder',callId,a.deviceId);
 const [as,bs]=await Promise.all([acceptSgnHandshake(ah,bh.hello),acceptSgnHandshake(bh,ah.hello)]);
 assert.equal(await verifySgnConfirmation(as.session,'responder',bs.confirmation),true);
 assert.equal(await verifySgnConfirmation(bs.session,'initiator',as.confirmation),true);
 const nonce=crypto.getRandomValues(new Uint8Array(12));
 const plaintext=new TextEncoder().encode('authenticated SGN media');
 const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},as.session.sessionKey,plaintext);
 const opened=await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce},bs.session.sessionKey,sealed);
 assert.equal(new TextDecoder().decode(opened),'authenticated SGN media');
 const tampered={...bh.hello,deviceId:'synq:forged'};
 await assert.rejects(()=>acceptSgnHandshake(ah,tampered));
});

test('encrypted image/file attachment round-trips through opaque ONX storage', async()=>{
 const {SynqWebONX,sendEncryptedAttachment,openEncryptedAttachment}=await import('../packages/synq-web/dist/onx.js');
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt','decrypt']);
 const original=new TextEncoder().encode('private-image-bytes'); let stored; let message;
 const oldFetch=globalThis.fetch;
 globalThis.fetch=async(url,init={})=>{
   if(String(url).includes('/v1/attachments/')&&init.method==='PUT'){stored=new Uint8Array(init.body);return new Response(JSON.stringify({id:'ok'}),{status:201});}
   if(String(url).endsWith('/v1/message')&&init.method==='POST'){message=JSON.parse(init.body);return new Response('{"accepted":true}',{status:202});}
   if(String(url).includes('/v1/attachments/')&&(!init.method||init.method==='GET'))return new Response(stored,{status:200});
   throw new Error('unexpected fetch '+url);
 };
 try {
  const onx=new SynqWebONX('https://unit.test','sender','token');
  const file={name:'picture.png',type:'image/png',size:original.length,arrayBuffer:async()=>original.buffer.slice(original.byteOffset,original.byteOffset+original.byteLength)};
  const meta=await sendEncryptedAttachment(onx,'recipient',file,key,'123e4567-e89b-12d3-a456-426614174000');
  assert.ok(stored);assert.notDeepEqual(stored,original);assert.equal(message.kind,'attachment');
  const opened=await openEncryptedAttachment(onx,meta,key);
  assert.equal(opened.name,'picture.png');assert.deepEqual(new Uint8Array(await opened.blob.arrayBuffer()),original);
 } finally {globalThis.fetch=oldFetch;}
});

test('SOCM proximity helper measures and applies the 15 km offline limit', async()=> {
 const { socmDistanceMeters, isWithinSOCMOfflineRange } = await import('../packages/synq-core/dist/index.js');
 const origin={latitude:0,longitude:0};
 assert.equal(socmDistanceMeters(origin,origin),0);
 assert.equal(isWithinSOCMOfflineRange(origin,{latitude:0,longitude:0.1}),true);
 assert.equal(isWithinSOCMOfflineRange(origin,{latitude:0,longitude:0.2}),false);
 assert.throws(()=>socmDistanceMeters(origin,{latitude:91,longitude:0}),RangeError);
});
