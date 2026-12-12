import test from 'node:test';
import assert from 'node:assert/strict';
import { VoidMeshSession } from '../packages/synq-core/dist/voidmesh.js';
import { TextMesh } from '../packages/synq-core/dist/textmesh.js';
import { VideoMesh } from '../packages/synq-core/dist/videomesh.js';
function pair() {
 const aListeners=new Set(),bListeners=new Set();
 const a={peerId:'peer-b',connected:true,async send(bytes){queueMicrotask(()=>bListeners.forEach(fn=>fn(bytes.slice())));},close(){this.connected=false;},onData(fn){aListeners.add(fn);return()=>aListeners.delete(fn);}};
 const b={peerId:'peer-a',connected:true,async send(bytes){queueMicrotask(()=>aListeners.forEach(fn=>fn(bytes.slice())));},close(){this.connected=false;},onData(fn){bListeners.add(fn);return()=>bListeners.delete(fn);}};
 const cipher={async seal(bytes){return bytes.slice();},async open(bytes){return bytes.slice();}};
 return {a,b,cipher};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
test('TextMesh sends a message and clears it after acknowledgement',async()=>{
 const p=pair();let received;
 const a=new VoidMeshSession({localPeerId:'peer-a',link:p.a,cipher:p.cipher});
 const b=new VoidMeshSession({localPeerId:'peer-b',link:p.b,cipher:p.cipher,onMessage:(text,id)=>{received={text,id};}});
 const id=await new TextMesh(a).send('hello over TextMesh');await tick();await tick();
 assert.equal(received.text,'hello over TextMesh');assert.equal(received.id,id);assert.equal(a.pending.size,0);
 await a.close();await b.close();
});
test('VoidMesh transports 2 MiB media with stream and frame metadata',async()=>{
 const p=pair();const a=new VoidMeshSession({localPeerId:'peer-a',link:p.a,cipher:p.cipher});const b=new VoidMeshSession({localPeerId:'peer-b',link:p.b,cipher:p.cipher});
 let received;b.addFrameListener(frame=>{received=frame;});
 const payload=new Uint8Array(2*1024*1024-5);payload[0]=17;payload[payload.length-1]=91;
 await a.sendMedia(payload,{stream:2,frameId:0x10203040});await tick();
 assert.equal(received.type,'media');assert.equal(received.payload[0],2);
 assert.equal(new DataView(received.payload.buffer,received.payload.byteOffset).getUint32(1,false),0x10203040);
 assert.equal(received.payload.length,payload.length+5);assert.equal(received.payload[5],17);assert.equal(received.payload.at(-1),91);
 await a.close();await b.close();
});
test('VideoMesh negotiates a call and transports encoded frames',async()=>{
 const p=pair();const a=new VoidMeshSession({localPeerId:'peer-a',link:p.a,cipher:p.cipher});const b=new VoidMeshSession({localPeerId:'peer-b',link:p.b,cipher:p.cipher});
 const makeEngine=()=>({started:false,send:null,received:[],async start(send){this.started=true;this.send=send;},async receive(frame){this.received.push(frame);},async stop(){this.started=false;}});
 const ea=makeEngine(),eb=makeEngine(),va=new VideoMesh(a,ea,'call-123',true),vb=new VideoMesh(b,eb,'call-123',true);
 vb.onIncomingCall=()=>{void vb.accept();};await va.call();await tick();await tick();
 assert.equal(ea.started,true);assert.equal(eb.started,true);
 await ea.send({stream:2,frameId:77,payload:new Uint8Array([1,2,3])});await tick();
 assert.equal(eb.received[0].stream,2);assert.equal(eb.received[0].frameId,77);assert.deepEqual([...eb.received[0].payload],[1,2,3]);
 await va.close();await vb.close();await a.close();await b.close();
});
