import type { VoidMeshCipher, VoidMeshDirectLink } from '@luqmaan772/synq-core';
const MAX_BUFFERED_BYTES=8*1024*1024;
/**
 * Browser WebSocket direct-peer adapter. The peer must expose a compatible
 * WebSocket endpoint; no Synq server, relay, WebRTC or NAT traversal is provided.
 */
export class VoidMeshWebSocketLink implements VoidMeshDirectLink {
  private listeners=new Set<(bytes:Uint8Array)=>void>();
  private isClosed=false;
  private constructor(readonly peerId:string,private socket:WebSocket) {
    socket.binaryType='arraybuffer';
    socket.addEventListener('message',event=>{
      if(event.data instanceof ArrayBuffer)this.dispatch(new Uint8Array(event.data));
      else if(event.data instanceof Blob)void event.data.arrayBuffer().then(b=>this.dispatch(new Uint8Array(b)));
      else void this.close();
    });
    socket.addEventListener('close',()=>{this.isClosed=true;});
  }
  static connect(url:string,peerId:string,timeoutMs=10000):Promise<VoidMeshWebSocketLink> {
    if(!peerId.trim())return Promise.reject(new Error('Remote peer ID is required'));
    let parsed:URL; try{parsed=new URL(url);}catch{return Promise.reject(new Error('A valid peer WebSocket URL is required'));}
    if(parsed.protocol!=='ws:'&&parsed.protocol!=='wss:')return Promise.reject(new Error('VoidMesh browser links require ws:// or wss://'));
    if(globalThis.location?.protocol==='https:'&&parsed.protocol!=='wss:')return Promise.reject(new Error('HTTPS pages require a secure wss:// peer endpoint'));
    return new Promise((resolve,reject)=>{
      const socket=new WebSocket(parsed.toString());let settled=false;
      const timer=setTimeout(()=>{if(!settled){settled=true;socket.close();reject(new Error('Peer WebSocket connection timed out'));}},Math.max(1000,Math.min(timeoutMs,30000)));
      socket.addEventListener('open',()=>{if(settled)return;settled=true;clearTimeout(timer);resolve(new VoidMeshWebSocketLink(peerId,socket));},{once:true});
      socket.addEventListener('error',()=>{if(settled)return;settled=true;clearTimeout(timer);reject(new Error('Could not connect to peer WebSocket endpoint'));},{once:true});
    });
  }
  get connected():boolean{return !this.isClosed&&this.socket.readyState===WebSocket.OPEN;}
  async send(bytes:Uint8Array):Promise<void>{
    if(!this.connected)throw new Error('Peer WebSocket is not connected');
    if(!(bytes instanceof Uint8Array)||bytes.byteLength>2*1024*1024+256)throw new Error('Invalid or oversized VoidMesh frame');
    if(this.socket.bufferedAmount+bytes.byteLength>MAX_BUFFERED_BYTES)throw new Error('VoidMesh browser send buffer is full');
    this.socket.send(bytes.slice().buffer);
  }
  onData(listener:(bytes:Uint8Array)=>void):()=>void{this.listeners.add(listener);return()=>this.listeners.delete(listener);}
  async close():Promise<void>{if(this.isClosed)return;this.isClosed=true;this.listeners.clear();this.socket.close(1000,'VoidMesh link closed');}
  private dispatch(bytes:Uint8Array){if(!this.isClosed)for(const listener of this.listeners)listener(bytes);}
}
/** AES-GCM adapter. The key must already have been securely authenticated and exchanged. */
export class VoidMeshWebCryptoCipher implements VoidMeshCipher {
  constructor(private readonly key:CryptoKey){}
  async seal(plaintext:Uint8Array,context:string):Promise<Uint8Array>{
    const nonce=crypto.getRandomValues(new Uint8Array(12));
    const iv=new Uint8Array(nonce).buffer as ArrayBuffer;
    const aad=new TextEncoder().encode(context).buffer as ArrayBuffer;
    const data=new Uint8Array(plaintext).buffer as ArrayBuffer;
    const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},this.key,data);
    const out=new Uint8Array(12+sealed.byteLength);out.set(nonce);out.set(new Uint8Array(sealed),12);return out;
  }
  async open(ciphertext:Uint8Array,context:string):Promise<Uint8Array>{
    if(ciphertext.length<28)throw new Error('Truncated VoidMesh AES-GCM payload');
    const iv=new Uint8Array(ciphertext.subarray(0,12)).buffer as ArrayBuffer;
    const aad=new TextEncoder().encode(context).buffer as ArrayBuffer;
    const data=new Uint8Array(ciphertext.subarray(12)).buffer as ArrayBuffer;
    const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},this.key,data);
    return new Uint8Array(clear);
  }
}
