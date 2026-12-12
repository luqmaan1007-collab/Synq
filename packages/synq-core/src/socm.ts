/**
 * Shared SOCM v1 offline frame contract.
 * Byte layout is intentionally identical to SOCMOffline.kt and SOCMOffline.swift.
 * Transport is supplied by the platform adapter (LAN TCP, local bridge, or BLE).
 * No WebRTC, hosted relay, or server endpoint is used by this codec.
 */
export const SOCM_FRAME_VERSION = 1;
export const SOCM_MAX_PAYLOAD_BYTES = 60 * 1024;
export const SOCM_MAX_TRANSFER_BYTES = 32 * 1024 * 1024;
export const SOCM_MAX_CHUNK_BYTES = 48 * 1024;
export const SOCM_HEADER_BYTES = 38;

export const SOCMFrameType = Object.freeze({
  INVITE: 1, ACCEPT: 2, REJECT: 3, END: 4, AUDIO: 5,
  TEXT: 6, IMAGE: 7, FILE: 8, VIDEO: 9, GROUP_JOIN: 10,
  GROUP_LEAVE: 11, GROUP_END: 12, RECEIPT: 13, TRANSFER_CHUNK: 14
} as const);
export type SOCMFrameKind = typeof SOCMFrameType[keyof typeof SOCMFrameType];
export type SOCMFrame = Readonly<{
  type: SOCMFrameKind; sequence: bigint; from: string; to: string;
  sessionId: string; payload: Uint8Array; flags?: number;
}>;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function assertId(value: string, label: string) {
  const size=encoder.encode(value).byteLength;
  if (!size || size>64) throw new RangeError(`${label} must be 1..64 UTF-8 bytes`);
}
function uuidBytes(value:string):Uint8Array {
  if (!UUID.test(value)) throw new TypeError('sessionId must be a UUID');
  return Uint8Array.from(value.replaceAll('-','').match(/../g)!,x=>parseInt(x,16));
}
function bytesUuid(bytes:Uint8Array):string {
  const h=[...bytes].map(x=>x.toString(16).padStart(2,'0')).join('');
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
function putU64(view:DataView,offset:number,value:bigint) { view.setBigUint64(offset,value,false); }

export function encodeSOCMFrame(frame:SOCMFrame):Uint8Array {
  assertId(frame.from,'from'); assertId(frame.to,'to');
  if (!Number.isInteger(frame.type) || frame.type<1 || frame.type>14) throw new RangeError('Unsupported SOCM frame type');
  if (frame.payload.byteLength>SOCM_MAX_PAYLOAD_BYTES) throw new RangeError('SOCM payload exceeds 60 KiB');
  if (frame.sequence<0n || frame.sequence>0xffffffffffffffffn) throw new RangeError('Invalid SOCM sequence');
  const from=encoder.encode(frame.from),to=encoder.encode(frame.to),sid=uuidBytes(frame.sessionId);
  const out=new Uint8Array(SOCM_HEADER_BYTES+from.length+to.length+frame.payload.length);
  const view=new DataView(out.buffer);
  out.set([83,79,67,77,1,frame.type,((frame.flags??0)>>8)&255,(frame.flags??0)&255],0);
  putU64(view,8,frame.sequence); out[16]=from.length; out[17]=to.length;
  view.setUint32(18,frame.payload.length,false); out.set(sid,22);
  out.set(from,38); out.set(to,38+from.length); out.set(frame.payload,38+from.length+to.length);
  return out;
}

export function decodeSOCMFrame(packet:Uint8Array):SOCMFrame {
  if (packet.byteLength<SOCM_HEADER_BYTES+2) throw new RangeError('Truncated SOCM frame');
  const v=new DataView(packet.buffer,packet.byteOffset,packet.byteLength);
  if (packet[0]!==83||packet[1]!==79||packet[2]!==67||packet[3]!==77||packet[4]!==1) throw new TypeError('Invalid SOCM magic/version');
  const type=packet[5]; if(type<1||type>14) throw new TypeError('Unknown SOCM frame type');
  const fromLength=packet[16],toLength=packet[17],payloadLength=v.getUint32(18,false);
  if(!fromLength||fromLength>64||!toLength||toLength>64||payloadLength>SOCM_MAX_PAYLOAD_BYTES||
    packet.byteLength!==SOCM_HEADER_BYTES+fromLength+toLength+payloadLength) throw new RangeError('Invalid SOCM frame lengths');
  const fromStart=38,toStart=fromStart+fromLength,payloadStart=toStart+toLength;
  return Object.freeze({
    type:type as SOCMFrameKind,sequence:v.getBigUint64(8,false),
    from:decoder.decode(packet.subarray(fromStart,toStart)),
    to:decoder.decode(packet.subarray(toStart,payloadStart)),
    sessionId:bytesUuid(packet.subarray(22,38)),
    flags:v.getUint16(6,false),payload:packet.slice(payloadStart)
  });
}

export type SOCMTransferChunk = Readonly<{
  transferId:string; index:number; count:number; totalBytes:number;
  mimeType:string; fileName:string; bytes:Uint8Array;
}>;
const textEncoder=new TextEncoder(), textDecoder=new TextDecoder();
export function encodeSOCMTransferChunk(chunk:SOCMTransferChunk):Uint8Array {
  if(!UUID.test(chunk.transferId)||!Number.isInteger(chunk.index)||!Number.isInteger(chunk.count)||
    chunk.count<1||chunk.index<0||chunk.index>=chunk.count||chunk.totalBytes<0||
    chunk.totalBytes>SOCM_MAX_TRANSFER_BYTES||chunk.bytes.byteLength>SOCM_MAX_CHUNK_BYTES) throw new RangeError('Invalid SOCM transfer chunk');
  const meta=textEncoder.encode(JSON.stringify({id:chunk.transferId,i:chunk.index,n:chunk.count,t:chunk.totalBytes,m:chunk.mimeType.slice(0,128),f:chunk.fileName.slice(0,255)}));
  if(meta.length>1024) throw new RangeError('SOCM transfer metadata too large');
  const out=new Uint8Array(2+meta.length+chunk.bytes.length),v=new DataView(out.buffer);
  v.setUint16(0,meta.length,false);out.set(meta,2);out.set(chunk.bytes,2+meta.length);return out;
}
export function decodeSOCMTransferChunk(payload:Uint8Array):SOCMTransferChunk {
  if(payload.length<2)throw new RangeError('Truncated transfer chunk');
  const n=new DataView(payload.buffer,payload.byteOffset,payload.byteLength).getUint16(0,false);
  if(n>1024||payload.length<2+n)throw new RangeError('Invalid transfer metadata');
  const m=JSON.parse(textDecoder.decode(payload.subarray(2,2+n)));
  const bytes=payload.slice(2+n);
  if(!UUID.test(m.id)||!Number.isInteger(m.i)||!Number.isInteger(m.n)||m.n<1||m.i<0||m.i>=m.n||
    !Number.isInteger(m.t)||m.t<0||m.t>SOCM_MAX_TRANSFER_BYTES||bytes.length>SOCM_MAX_CHUNK_BYTES)throw new RangeError('Invalid transfer chunk');
  return {transferId:m.id,index:m.i,count:m.n,totalBytes:m.t,mimeType:String(m.m??''),fileName:String(m.f??''),bytes};
}

/** Bounded, in-memory reassembly. The application must persist completed data itself. */
export class SOCMTransferAssembler {
  private transfers=new Map<string,{count:number;total:number;mime:string;name:string;parts:Map<number,Uint8Array>;received:number}>();
  constructor(private readonly maxConcurrent=4,private readonly maxBytes=SOCM_MAX_TRANSFER_BYTES) {}
  add(c:SOCMTransferChunk):{complete:false;receivedBytes:number}|{complete:true;blob:Blob;fileName:string;mimeType:string} {
    let t=this.transfers.get(c.transferId);
    if(!t){if(this.transfers.size>=this.maxConcurrent)throw new Error('Too many concurrent SOCM transfers');
      t={count:c.count,total:c.totalBytes,mime:c.mimeType,name:c.fileName,parts:new Map(),received:0};this.transfers.set(c.transferId,t);}
    if(t.count!==c.count||t.total!==c.totalBytes||t.parts.has(c.index))throw new Error('Conflicting or duplicate SOCM transfer chunk');
    t.parts.set(c.index,c.bytes.slice());t.received+=c.bytes.length;
    if(t.received>t.total||t.received>this.maxBytes){this.transfers.delete(c.transferId);throw new RangeError('SOCM transfer size exceeded');}
    if(t.parts.size!==t.count)return {complete:false,receivedBytes:t.received};
    if(t.received!==t.total){this.transfers.delete(c.transferId);throw new Error('SOCM transfer length mismatch');}
    const data=new Uint8Array(t.total);let offset=0;
    for(let i=0;i<t.count;i++){const part=t.parts.get(i);if(!part){this.transfers.delete(c.transferId);throw new Error('Missing SOCM transfer chunk');}data.set(part,offset);offset+=part.length;}
    this.transfers.delete(c.transferId);
    return {complete:true,blob:new Blob([data],{type:t.mime}),fileName:t.name,mimeType:t.mime};
  }
  discard(transferId:string){this.transfers.delete(transferId);}
}
