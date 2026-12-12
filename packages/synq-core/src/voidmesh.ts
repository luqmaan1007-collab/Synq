/**
 * VoidMesh v1: serverless direct-peer protocol primitives.
 *
 * This module contains framing and a bounded direct-link session. It does not
 * discover arbitrary internet peers, bypass NAT/firewalls, or store messages
 * for offline recipients. Platform adapters must provide a reachable
 * peer-to-peer byte stream and authenticated encryption.
 */
export const VOIDMESH_VERSION = 1 as const;
export const VOIDMESH_MAX_PAYLOAD = 2 * 1024 * 1024;
export const VOIDMESH_MAX_PEER_ID_BYTES = 96;
export const VOIDMESH_MAX_QUEUE = 128;

export type VoidMeshFrameType = 'hello' | 'message' | 'ack' | 'call-offer' | 'call-answer' | 'hangup' | 'media';
const TYPES: Record<VoidMeshFrameType, number> = {
  hello: 1, message: 2, ack: 3, 'call-offer': 4, 'call-answer': 5, hangup: 6, media: 7
};
const TYPE_NAMES = new Map(Object.entries(TYPES).map(([k, v]) => [v, k as VoidMeshFrameType]));
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const MAGIC = [0x56, 0x4d, 0x53, 0x48]; // VMSH

export type VoidMeshFrame = {
  version: 1;
  type: VoidMeshFrameType;
  sequence: number;
  sender: string;
  recipient: string;
  payload: Uint8Array;
};

export function encodeVoidMeshFrame(frame: VoidMeshFrame): Uint8Array {
  if (frame.version !== 1 || !Number.isInteger(frame.sequence) || frame.sequence < 0 || frame.sequence > 0xffffffff) throw new Error('Invalid VoidMesh frame header');
  const sender = encoder.encode(frame.sender), recipient = encoder.encode(frame.recipient);
  if (!sender.length || sender.length > VOIDMESH_MAX_PEER_ID_BYTES || !recipient.length || recipient.length > VOIDMESH_MAX_PEER_ID_BYTES) throw new Error('Invalid VoidMesh peer identity length');
  if (frame.payload.length > VOIDMESH_MAX_PAYLOAD) throw new Error('VoidMesh payload exceeds 2 MiB');
  const type = TYPES[frame.type]; if (!type) throw new Error('Unsupported VoidMesh frame type');
  const out = new Uint8Array(18 + sender.length + recipient.length + frame.payload.length);
  const view = new DataView(out.buffer);
  out.set(MAGIC, 0); out[4] = 1; out[5] = type; view.setUint32(6, frame.sequence, false);
  view.setUint16(10, sender.length, false); view.setUint16(12, recipient.length, false); view.setUint32(14, frame.payload.length, false);
  let offset = 18; out.set(sender, offset); offset += sender.length; out.set(recipient, offset); offset += recipient.length; out.set(frame.payload, offset);
  return out;
}

export function decodeVoidMeshFrame(bytes: Uint8Array): VoidMeshFrame {
  if (bytes.length < 20) throw new Error('Truncated VoidMesh frame');
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC[i]) throw new Error('Invalid VoidMesh magic');
  if (bytes[4] !== 1) throw new Error('Unsupported VoidMesh version');
  const type = TYPE_NAMES.get(bytes[5]); if (!type) throw new Error('Unknown VoidMesh frame type');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sequence = view.getUint32(6, false), senderLength = view.getUint16(10, false);
  const recipientLength = view.getUint16(12, false), payloadLength = view.getUint32(14, false);
  if (!senderLength || senderLength > VOIDMESH_MAX_PEER_ID_BYTES || !recipientLength || recipientLength > VOIDMESH_MAX_PEER_ID_BYTES || payloadLength > VOIDMESH_MAX_PAYLOAD) throw new Error('Invalid VoidMesh frame lengths');
  if (bytes.length !== 18 + senderLength + recipientLength + payloadLength) throw new Error('VoidMesh frame length mismatch');
  let offset = 18;
  const sender = decoder.decode(bytes.subarray(offset, offset += senderLength));
  const recipient = decoder.decode(bytes.subarray(offset, offset += recipientLength));
  return { version: 1, type, sequence, sender, recipient, payload: bytes.slice(offset) };
}

/** A platform adapter backed by an already-established direct peer link. */
export interface VoidMeshDirectLink {
  readonly peerId: string;
  readonly connected: boolean;
  send(bytes: Uint8Array): Promise<void>;
  close(): Promise<void> | void;
}
export interface VoidMeshCipher {
  seal(plaintext: Uint8Array, context: string): Promise<Uint8Array>;
  open(ciphertext: Uint8Array, context: string): Promise<Uint8Array>;
}
export type VoidMeshSessionOptions = {
  localPeerId: string;
  link: VoidMeshDirectLink;
  cipher: VoidMeshCipher;
  onMessage?: (text: string, messageId: string) => void | Promise<void>;
  maxQueue?: number;
};

/**
 * Encrypted direct-link messaging. No URL, HTTP request, relay, polling,
 * background worker, or offline mailbox is created by this class.
 */
export class VoidMeshSession {
  private sequence = 0;
  private pending = new Map<string, Uint8Array>();
  private closed = false;
  private readonly maxQueue: number;
  constructor(private options: VoidMeshSessionOptions) {
    if (!options.localPeerId || !options.link.peerId || options.localPeerId === options.link.peerId) throw new Error('Distinct local and remote peer IDs are required');
    if (!options.link.connected) throw new Error('VoidMesh requires an established direct peer link');
    this.maxQueue = options.maxQueue ?? VOIDMESH_MAX_QUEUE;
    if (!Number.isInteger(this.maxQueue) || this.maxQueue < 1 || this.maxQueue > VOIDMESH_MAX_QUEUE) throw new Error('Invalid VoidMesh queue limit');
  }
  async sendText(text: string): Promise<string> {
    this.assertOpen();
    if (!text.trim()) throw new Error('Message cannot be empty');
    if (this.pending.size >= this.maxQueue) throw new Error('VoidMesh send queue is full');
    const id = createMessageId(), plaintext = encoder.encode(JSON.stringify({ id, text, sentAt: Date.now() }));
    const encrypted = await this.options.cipher.seal(plaintext, this.context('message'));
    const frame = encodeVoidMeshFrame({ version: 1, type: 'message', sequence: this.sequence++ >>> 0, sender: this.options.localPeerId, recipient: this.options.link.peerId, payload: encrypted });
    this.pending.set(id, frame);
    try { await this.options.link.send(frame); this.pending.delete(id); }
    catch (error) { this.pending.delete(id); throw error; }
    return id;
  }
  async receive(bytes: Uint8Array): Promise<void> {
    this.assertOpen();
    const frame = decodeVoidMeshFrame(bytes);
    if (frame.sender !== this.options.link.peerId || frame.recipient !== this.options.localPeerId) throw new Error('VoidMesh peer identity mismatch');
    if (frame.type !== 'message') return;
    const clear = await this.options.cipher.open(frame.payload, this.context('message'));
    const value = JSON.parse(decoder.decode(clear)) as { id?: unknown; text?: unknown };
    if (typeof value.id !== 'string' || typeof value.text !== 'string') throw new Error('Invalid VoidMesh message payload');
    await this.options.onMessage?.(value.text, value.id);
  }
  async close(): Promise<void> { if (this.closed) return; this.closed = true; this.pending.clear(); await this.options.link.close(); }
  private context(kind: string) { return `voidmesh/1|${kind}|${this.options.localPeerId}|${this.options.link.peerId}`; }
  private assertOpen() { if (this.closed || !this.options.link.connected) throw new Error('VoidMesh direct link is not connected'); }
}
function createMessageId(): string {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else throw new Error('Secure randomness is unavailable');
  return [...bytes].map(x => x.toString(16).padStart(2, '0')).join('');
}
