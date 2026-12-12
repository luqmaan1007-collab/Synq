/** VoidMesh v1: authenticated direct-peer framing and bounded session. */
export const VOIDMESH_VERSION = 1 as const;
export const VOIDMESH_MAX_PAYLOAD = 2 * 1024 * 1024;
export const VOIDMESH_MAX_PEER_ID_BYTES = 96;
export const VOIDMESH_MAX_QUEUE = 128;
export const VOIDMESH_MEDIA_CACHE = 256;
export type VoidMeshFrameType = 'hello'|'message'|'ack'|'call-offer'|'call-answer'|'hangup'|'media';
const TYPES:Record<VoidMeshFrameType,number>={hello:1,message:2,ack:3,'call-offer':4,'call-answer':5,hangup:6,media:7};
const TYPE_NAMES=new Map(Object.entries(TYPES).map(([k,v])=>[v,k as VoidMeshFrameType]));
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const MAGIC=[0x56,0x4d,0x53,0x48],HEADER=18;
export type VoidMeshFrame={version:1;type:VoidMeshFrameType;sequence:number;sender:string;recipient:string;payload:Uint8Array};
export function encodeVoidMeshFrame(frame:VoidMeshFrame):Uint8Array{
 if(frame.version!==1||!Number.isInteger(frame.sequence)||frame.sequence<0||frame.sequence>0xffffffff)throw new Error('Invalid VoidMesh frame header');
 const sender=encoder.encode(frame.sender),recipient=encoder.encode(frame.recipient);
 if(!sender.length||sender.length>96||!recipient.length||recipient.length>96)throw new Error('Invalid VoidMesh peer identity length');
 if(!(frame.payload instanceof Uint8Array)||frame.payload.length>VOIDMESH_MAX_PAYLOAD)throw new Error('VoidMesh payload exceeds 2 MiB');
 const type=TYPES[frame.type];if(!type)throw new Error('Unsupported VoidMesh frame type');
 const out=new Uint8Array(HEADER+sender.length+recipient.length+frame.payload.length),view=new DataView(out.buffer);
 out.set(MAGIC,0);out[4]=1;out[5]=type;view.setUint32(6,frame.sequence,false);view.setUint16(10,sender.length,false);view.setUint16(12,recipient.length,false);view.setUint32(14,frame.payload.length,false);
 let offset=HEADER;out.set(sender,offset);offset+=sender.length;out.set(recipient,offset);offset+=recipient.length;out.set(frame.payload,offset);return out;
}
export function decodeVoidMeshFrame(bytes:Uint8Array):VoidMeshFrame{
 if(bytes.length<HEADER+2)throw new Error('Truncated VoidMesh frame');
 for(let i=0;i<4;i++)if(bytes[i]!==MAGIC[i])throw new Error('Invalid VoidMesh magic');
 if(bytes[4]!==1)throw new Error('Unsupported VoidMesh version');
 const type=TYPE_NAMES.get(bytes[5]);if(!type)throw new Error('Unknown VoidMesh frame type');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),sequence=view.getUint32(6,false),senderLength=view.getUint16(10,false),recipientLength=view.getUint16(12,false),payloadLength=view.getUint32(14,false);
 if(!senderLength||senderLength>96||!recipientLength||recipientLength>96||payloadLength>VOIDMESH_MAX_PAYLOAD)throw new Error('Invalid VoidMesh frame lengths');
 if(bytes.length!==HEADER+senderLength+recipientLength+payloadLength)throw new Error('VoidMesh frame length mismatch');
 let offset=HEADER;const sender=decoder.decode(bytes.subarray(offset,offset+=senderLength)),recipient=decoder.decode(bytes.subarray(offset,offset+=recipientLength));
 return{version:1,type,sequence,sender,recipient,payload:bytes.slice(offset)};
}
export interface VoidMeshDirectLink{
 readonly peerId:string;readonly connected:boolean;send(bytes:Uint8Array):Promise<void>;close():Promise<void>|void;
 onData?(listener:(bytes:Uint8Array)=>void):()=>void;
}
export interface VoidMeshCipher{seal(plaintext:Uint8Array,context:string):Promise<Uint8Array>;open(ciphertext:Uint8Array,context:string):Promise<Uint8Array>;}
export type VoidMeshReceivedFrame={type:'call-offer'|'call-answer'|'hangup'|'media';payload:Uint8Array;sequence:number;sender:string};
export type VoidMeshSessionOptions={localPeerId:string;link:VoidMeshDirectLink;cipher:VoidMeshCipher;onMessage?:(text:string,id:string)=>void|Promise<void>;onFrame?:(frame:VoidMeshReceivedFrame)=>void|Promise<void>;onError?:(error:Error)=>void;maxQueue?:number;};
export class VoidMeshSession{
 private sequence=0;private pending=new Map<string,Uint8Array>();private mediaCache=new Map<string,Uint8Array>();private listeners=new Set<(frame:VoidMeshReceivedFrame)=>void|Promise<void>>();private seenSequences=new Set<number>();private ackCache=new Map<string,Uint8Array>();private processingMessages=new Set<string>();private closed=false;private readonly maxQueue:number;private unsubscribe?:()=>void;
 constructor(private options:VoidMeshSessionOptions){
  if(!options.localPeerId||!options.link.peerId||options.localPeerId===options.link.peerId)throw new Error('Distinct local and remote peer IDs are required');
  if(!options.link.connected)throw new Error('VoidMesh requires an established direct peer link');
  this.maxQueue=options.maxQueue??VOIDMESH_MAX_QUEUE;if(!Number.isInteger(this.maxQueue)||this.maxQueue<1||this.maxQueue>VOIDMESH_MAX_QUEUE)throw new Error('Invalid VoidMesh queue limit');
  if(options.link.onData)this.unsubscribe=options.link.onData(bytes=>{void this.receive(bytes).catch(e=>this.report(e));});
 }
 async sendText(text:string):Promise<string>{
  this.assertOpen();if(!text.trim())throw new Error('Message cannot be empty');if(this.pending.size>=this.maxQueue)throw new Error('VoidMesh send queue is full');
  const id=createMessageId(),payload=encoder.encode(JSON.stringify({id,text,sentAt:Date.now()})),frame=await this.encode('message',payload);
  this.pending.set(id,frame);try{await this.options.link.send(frame);}catch(error){this.pending.delete(id);throw error;}return id;
 }
 async sendControl(type:'call-offer'|'call-answer'|'hangup',value:unknown):Promise<void>{await this.sendPayload(type,encoder.encode(JSON.stringify(value)));}
 async sendMedia(payload:Uint8Array,metadata?:{stream:number;frameId:number}):Promise<void>{
  this.assertOpen();let wirePayload=payload;
  if(metadata){if(!Number.isInteger(metadata.stream)||metadata.stream<1||metadata.stream>2||!Number.isInteger(metadata.frameId)||metadata.frameId<0)throw new Error('Invalid media retransmission metadata');wirePayload=new Uint8Array(5+payload.length);wirePayload[0]=metadata.stream;new DataView(wirePayload.buffer).setUint32(1,metadata.frameId>>>0,false);wirePayload.set(payload,5);}
  const frame=await this.encode('media',wirePayload);
  if(metadata){const key=mediaKey(metadata.stream,metadata.frameId);this.mediaCache.set(key,frame);while(this.mediaCache.size>VOIDMESH_MEDIA_CACHE)this.mediaCache.delete(this.mediaCache.keys().next().value!);}
  await this.options.link.send(frame);
 }
 async retransmitMediaFrame(stream:number,frameId:number):Promise<boolean>{this.assertOpen();const frame=this.mediaCache.get(mediaKey(stream,frameId));if(!frame)return false;await this.options.link.send(frame);return true;}
 async retryPending():Promise<number>{this.assertOpen();let sent=0;for(const frame of this.pending.values()){await this.options.link.send(frame);sent++;}return sent;}
 addFrameListener(listener:(frame:VoidMeshReceivedFrame)=>void|Promise<void>):()=>void{this.listeners.add(listener);return()=>this.listeners.delete(listener);}
 async receive(bytes:Uint8Array):Promise<void>{
  this.assertOpen();const frame=decodeVoidMeshFrame(bytes);
  if(frame.sender!==this.options.link.peerId||frame.recipient!==this.options.localPeerId)throw new Error('VoidMesh peer identity mismatch');
  if(frame.type==='ack'){
   if(this.rememberSequence(frame.sequence))return;
   const clear=await this.options.cipher.open(frame.payload,this.context('ack',frame.sender,frame.recipient));const value=JSON.parse(decoder.decode(clear)) as{id?:unknown};if(typeof value.id==='string')this.pending.delete(value.id);return;
  }
  if(frame.type==='message'){
   const clear=await this.options.cipher.open(frame.payload,this.context('message',frame.sender,frame.recipient));const value=JSON.parse(decoder.decode(clear)) as{id?:unknown;text?:unknown};
   if(typeof value.id!=='string'||typeof value.text!=='string')throw new Error('Invalid TextMesh message payload');
   const cachedAck=this.ackCache.get(value.id);if(cachedAck){await this.options.link.send(cachedAck);return;}
   if(this.processingMessages.has(value.id))return;
   this.processingMessages.add(value.id);
   try {
    await this.options.onMessage?.(value.text,value.id);
    const ack=await this.encode('ack',encoder.encode(JSON.stringify({id:value.id})));
    this.ackCache.set(value.id,ack);while(this.ackCache.size>512)this.ackCache.delete(this.ackCache.keys().next().value!);
    this.rememberSequence(frame.sequence);await this.options.link.send(ack);
   } finally { this.processingMessages.delete(value.id); }
   return;
  }
  if(frame.type==='hello'){if(this.rememberSequence(frame.sequence))return;return;}
  if(this.rememberSequence(frame.sequence))return;
  const clear=await this.options.cipher.open(frame.payload,this.context(frame.type,frame.sender,frame.recipient));
  const event:VoidMeshReceivedFrame={type:frame.type as VoidMeshReceivedFrame['type'],payload:clear,sequence:frame.sequence,sender:frame.sender};
  await this.options.onFrame?.(event);for(const listener of this.listeners)await listener(event);
 }
 async close():Promise<void>{if(this.closed)return;this.closed=true;this.unsubscribe?.();this.pending.clear();this.mediaCache.clear();this.listeners.clear();this.seenSequences.clear();this.ackCache.clear();this.processingMessages.clear();await this.options.link.close();}
 private async sendPayload(type:VoidMeshFrameType,payload:Uint8Array):Promise<void>{const frame=await this.encode(type,payload);await this.options.link.send(frame);}
 private async encode(type:VoidMeshFrameType,payload:Uint8Array):Promise<Uint8Array>{this.assertOpen();const encrypted=await this.options.cipher.seal(payload,this.context(type,this.options.localPeerId,this.options.link.peerId));return encodeVoidMeshFrame({version:1,type,sequence:this.sequence++>>>0,sender:this.options.localPeerId,recipient:this.options.link.peerId,payload:encrypted});}
 private context(kind:string,sender:string,recipient:string){return'voidmesh/1|'+kind+'|'+sender+'|'+recipient;}
 private rememberSequence(sequence:number):boolean{if(this.seenSequences.has(sequence))return true;this.seenSequences.add(sequence);while(this.seenSequences.size>4096)this.seenSequences.delete(this.seenSequences.values().next().value!);return false;}
 private report(error:unknown){this.options.onError?.(error instanceof Error?error:new Error(String(error)));}
 private assertOpen(){if(this.closed||!this.options.link.connected)throw new Error('VoidMesh direct link is not connected');}
}
function mediaKey(stream:number,frameId:number){return stream+':'+(frameId>>>0);}
function createMessageId():string{const bytes=new Uint8Array(16);if(!globalThis.crypto?.getRandomValues)throw new Error('Secure randomness is unavailable');globalThis.crypto.getRandomValues(bytes);return[...bytes].map(x=>x.toString(16).padStart(2,'0')).join('');}
